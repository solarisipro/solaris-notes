import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  SPECIES_LIST,
  SKILLS_LIST,
  MAX_OFFLINE_MS,
  MAX_SWEEP_DAILY,
  MAX_EASTER_EGG_DAILY,
  WASH_PITY_LIMIT,
  MAX_PETS,
} from '../src/lib/pet-data.js';
import {
  createDefaultSave,
  createPet,
  computePetStats,
  computePetScore,
  getPetGrade,
  feedPet,
  evolvePet,
  renamePet,
  calculateOfflineReward,
  claimOfflineReward,
  washPet,
  confirmWash,
  toggleSkillLock,
  applySkillBook,
  claimDailyCheckin,
  claimReadingEasterEgg,
  sweepTrial,
  mergePetSaves,
  adoptPet,
  releasePet,
  petHeadInteraction,
} from '../src/lib/pet-engine.js';
import { simulateTrialBattle, generateTrialEnemies } from '../src/lib/pet-battle.js';
import { getPetDialogue } from '../src/lib/pet-dialogue.js';
import {
  AVAILABLE_SPRITE_ASSETS,
  getPetSpriteUrl,
  getEggSpriteUrl,
  getEnemySpriteUrl,
  getStageBgUrl,
} from '../src/lib/pet-sprite.js';
import { sanitizePetSave, MAX_SAVE_BYTES } from '../functions/_lib/pet-save.js';
import { SESSION_COOKIE_NAME, SESSION_TOKEN_VERSION, SESSION_TTL_SEC, signToken } from '../functions/_lib/auth.js';
import { onRequestGet as petSaveGet, onRequestPut as petSavePut } from '../functions/api/pet/save.js';

function seqRng(values) {
  let i = 0;
  return () => {
    const v = values[i % values.length];
    i += 1;
    return v;
  };
}

function createMockDb(users = [], initialSaves = new Map()) {
  const saves = new Map(initialSaves);
  return {
    saves,
    prepare(sql) {
      const norm = sql.replace(/\s+/g, ' ').trim();
      let bound = [];
      return {
        bind(...args) {
          bound = args;
          return this;
        },
        async first() {
          if (norm.includes('FROM users WHERE id = ?')) {
            return users.find((u) => u.id === bound[0]) || null;
          }
          if (norm.includes('FROM pet_saves WHERE user_id = ?')) {
            return saves.get(bound[0]) || null;
          }
          return null;
        },
        async run() {
          if (norm.startsWith('INSERT INTO pet_saves')) {
            const [
              user_id, save_version, revision, save_json,
              active_species, active_stage, highest_floor, pet_count,
              created_at, updated_at,
            ] = bound;
            saves.set(user_id, {
              user_id, save_version, revision, save_json,
              active_species, active_stage, highest_floor, pet_count,
              created_at, updated_at,
            });
            return { success: true };
          }
          if (norm.startsWith('UPDATE pet_saves')) {
            const [
              save_version, revision, save_json,
              active_species, active_stage, highest_floor, pet_count,
              updated_at, user_id,
            ] = bound;
            const prev = saves.get(user_id);
            saves.set(user_id, {
              user_id, save_version, revision, save_json,
              active_species, active_stage, highest_floor, pet_count,
              created_at: prev?.created_at || updated_at,
              updated_at,
            });
            return { success: true };
          }
          return { success: true };
        },
      };
    },
  };
}

const TEST_ORIGIN = ['http', '://', 'localhost'].join('');
const API_URL = `${TEST_ORIGIN}/api/pet/save`;
const TEST_SECRET = 'test-pet-api-secret-v1';
const TEST_USER = { id: 'usr_pet_1', email: 'player@invalid.local', name: 'Player One', avatar_url: null };

async function makeAuthedRequest(url, method = 'GET', bodyObj = null) {
  const now = Date.now();
  const token = await signToken(
    { v: SESSION_TOKEN_VERSION, uid: TEST_USER.id, iat: now, exp: now + SESSION_TTL_SEC * 1000 },
    TEST_SECRET,
  );
  const headers = { Cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}` };
  const init = { method, headers };
  if (bodyObj !== null) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(bodyObj);
  }
  return new Request(url, init);
}

test('core data invariants: 4 species and 16 skills', () => {
  assert.equal(SPECIES_LIST.length, 4);
  assert.equal(SKILLS_LIST.length, 16);
});

test('adoption, stats calculation, grade, and nickname sanitization', () => {
  const save = createDefaultSave(1000, () => 0.5, 'bamboo_fox');
  assert.equal(save.pets.length, 1);
  const pet = save.pets[0];
  const stats = computePetStats(pet);
  assert.ok(stats.hp > 0 && stats.atk > 0 && stats.spd > 0 && stats.power > 0);
  const score = computePetScore(pet);
  const grade = getPetGrade(score, pet);
  assert.ok(['common', 'fine', 'rare', 'mythic'].includes(grade.id));

  const badRename = renamePet(save, pet.id, '   ');
  assert.equal(badRename.ok, false);
  const tooLong = renamePet(save, pet.id, '一二三四五六七八九十十一十二');
  assert.equal(tooLong.ok, false);
  const cleanRename = renamePet(save, pet.id, '<b>小狐</b>');
  assert.equal(cleanRename.ok, true);
  assert.ok(!cleanRename.nickname.includes('<') && !cleanRename.nickname.includes('>'));
  assert.ok(Array.from(cleanRename.nickname).length <= 12);

  const tagTooLong = renamePet(save, pet.id, '<script>狐</script>');
  assert.equal(tagTooLong.ok, false);
});

test('pat cooldown, feed leveling, and 3-stage evolution breakthrough', () => {
  let save = createDefaultSave(10_000, () => 0.5, 'celadon_dragon');
  const petId = save.pets[0].id;

  const pat1 = petHeadInteraction(save, 10_000);
  assert.equal(pat1.ok, true);
  const pat2 = petHeadInteraction(pat1.save, 12_000);
  assert.equal(pat2.ok, false);
  assert.equal(pat2.error, 'cooldown');
  save = pat1.save;

  save.resources.dew = 5000;
  save.resources.stones = 2000;
  save.resources.washPills = 10;

  const fed = feedPet(save, petId, 20, 20_000);
  assert.equal(fed.ok, true);
  assert.ok(fed.leveledUp >= 1);
  save = fed.save;

  save.pets[0].level = 20;
  const evo2 = evolvePet(save, petId, 30_000);
  assert.equal(evo2.ok, true);
  assert.equal(evo2.save.pets[0].stage, 2);

  evo2.save.pets[0].level = 50;
  const evo3 = evolvePet(evo2.save, petId, 40_000);
  assert.equal(evo3.ok, true);
  assert.equal(evo3.save.pets[0].stage, 3);
  assert.ok(evo3.save.codex.forms.includes('celadon_dragon:3'));
});

test('offline reward calculation is capped at 12 hours', () => {
  const start = 1_700_000_000_000;
  const save = createDefaultSave(start, () => 0.5, 'cinnabar_koi');
  const over24h = start + MAX_OFFLINE_MS * 2;
  const reward = calculateOfflineReward(save, over24h);
  assert.equal(reward.capped, true);
  assert.equal(reward.elapsedMs, MAX_OFFLINE_MS);
  assert.ok(reward.dew > 0);

  const claimed = claimOfflineReward(save, over24h);
  assert.equal(claimed.ok, true);
  assert.equal(claimed.save.lastHarvestAt, over24h);
  assert.equal(claimed.save.resources.dew, save.resources.dew + reward.dew);
});

test('wash 10th-pull pity guarantee and confirm/discard protection', () => {
  let save = createDefaultSave(1000, () => 0.5, 'bamboo_fox');
  const petId = save.pets[0].id;
  save.resources.washPills = 12;
  save.pets[0].washPity = WASH_PITY_LIMIT - 1;
  const origAtk = save.pets[0].atkApt;
  const origGrowth = save.pets[0].growth;

  const washed = washPet(save, petId, () => 0.2);
  assert.equal(washed.ok, true);
  assert.equal(washed.pityTriggered, true);
  assert.ok(
    washed.grade.id === 'rare' || washed.grade.id === 'mythic' || washed.candidate.variant !== 'normal',
  );
  assert.equal(washed.washPity, 0);

  // 放弃保留原宠
  const discarded = confirmWash(washed.save, petId, false);
  assert.equal(discarded.ok, true);
  assert.equal(discarded.save.pets[0].atkApt, origAtk);
  assert.equal(discarded.save.pets[0].growth, origGrowth);
  assert.equal(discarded.save.pets[0].pendingWash, null);

  // 确认替换
  const washed2 = washPet(discarded.save, petId, () => 0.01);
  const accepted = confirmWash(washed2.save, petId, true);
  assert.equal(accepted.ok, true);
  assert.equal(accepted.save.pets[0].variant, 'gilded_seal');
});

test('skill book opening, duplicate rejection, and free 1-slot lock protection', () => {
  let save = createDefaultSave(1000, () => 0.5, 'bamboo_fox');
  const petId = save.pets[0].id;
  save.books = { combo: 2, crit: 2, thorns: 2, lucky: 2 };

  // 重复技能拦截，不消耗兽决
  const dup = applySkillBook(save, petId, 'combo', () => 0.1);
  assert.equal(dup.ok, false);
  assert.equal(dup.error, 'duplicate_skill');
  assert.equal(save.books.combo, 2);

  // 开新格（当前 2 格，开格率 50%）
  const opened = applySkillBook(save, petId, 'crit', () => 0.1);
  assert.equal(opened.ok, true);
  assert.equal(opened.mode, 'opened');
  assert.equal(opened.save.pets[0].skills.length, 3);
  save = opened.save;

  // 锁定 combo 后强制顶书，combo 绝不会被顶掉
  const locked = toggleSkillLock(save, petId, 'combo');
  assert.equal(locked.ok, true);
  assert.equal(locked.lockedSkillId, 'combo');
  const replaced = applySkillBook(locked.save, petId, 'thorns', seqRng([0.99, 0.0]));
  assert.equal(replaced.ok, true);
  assert.equal(replaced.mode, 'replaced');
  assert.ok(replaced.save.pets[0].skills.includes('combo'));
  assert.notEqual(replaced.replaced, 'combo');
});

test('auto-turn trial battle simulation and daily 10-sweep limit', () => {
  const highPet = createPet('spirit_sparrow', {
    level: 40,
    stage: 2,
    variant: 'gilded_seal',
    skills: ['combo_adv', 'crit_adv', 'lifesteal_adv', 'revive', 'thorns', 'agility_adv'],
  }, () => 0.9);
  const f5Enemies = generateTrialEnemies(5);
  assert.equal(f5Enemies[0].isBoss, true);

  const report = simulateTrialBattle([highPet], 5, () => 0.1);
  assert.equal(report.isBoss, true);
  assert.equal(report.won, true);
  assert.ok(report.events.length > 0);
  assert.equal(report.rewards.books.length, 1);

  let save = createDefaultSave(1000, () => 0.5, 'spirit_sparrow');
  save.trial.highestFloor = 5;
  for (let i = 0; i < MAX_SWEEP_DAILY; i += 1) {
    const sw = sweepTrial(save, '2026-12-22', () => 0.5);
    assert.equal(sw.ok, true);
    save = sw.save;
  }
  const blocked = sweepTrial(save, '2026-12-22', () => 0.5);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error, 'sweep_limit_reached');
});

test('daily check-in, reading easter egg 5/day dedup cap, and adopt/release rules', () => {
  let save = createDefaultSave(1000, () => 0.5, 'bamboo_fox');
  const ck1 = claimDailyCheckin(save, '2026-12-22', () => 0.2);
  assert.equal(ck1.ok, true);
  const ckDup = claimDailyCheckin(ck1.save, '2026-12-22', () => 0.2);
  assert.equal(ckDup.ok, false);
  save = ck1.save;

  const egg1 = claimReadingEasterEgg(save, '/notes/a/', '2026-12-22', () => 0.5);
  assert.equal(egg1.ok, true);
  const eggDup = claimReadingEasterEgg(egg1.save, '/notes/a/', '2026-12-22', () => 0.5);
  assert.equal(eggDup.ok, false);
  save = egg1.save;
  for (let i = 2; i <= MAX_EASTER_EGG_DAILY; i += 1) {
    const r = claimReadingEasterEgg(save, `/notes/p${i}/`, '2026-12-22', () => 0.5);
    assert.equal(r.ok, true);
    save = r.save;
  }
  const overCap = claimReadingEasterEgg(save, '/notes/extra/', '2026-12-22', () => 0.5);
  assert.equal(overCap.ok, false);
  assert.equal(overCap.error, 'daily_limit_reached');

  // 不能放生最后一只
  const relLast = releasePet(save, save.pets[0].id);
  assert.equal(relLast.ok, false);

  save.resources.stones = 200;
  const adopted = adoptPet(save, 'celadon_dragon', () => 0.5);
  assert.equal(adopted.ok, true);
  assert.equal(adopted.save.pets.length, 2);
});

test('mergePetSaves preserves union codex, max floor, and caps at 6 pets', () => {
  const local = createDefaultSave(1000, () => 0.4, 'bamboo_fox');
  local.trial.highestFloor = 8;
  local.codex.species = ['bamboo_fox', 'celadon_dragon'];
  local.pets = [
    createPet('bamboo_fox', { id: 'p1', level: 10 }, () => 0.3),
    createPet('celadon_dragon', { id: 'p2', level: 12 }, () => 0.3),
    createPet('cinnabar_koi', { id: 'p3', level: 14 }, () => 0.3),
    createPet('spirit_sparrow', { id: 'p4', level: 16 }, () => 0.3),
  ];

  const remote = createDefaultSave(2000, () => 0.6, 'cinnabar_koi');
  remote.trial.highestFloor = 12;
  remote.codex.species = ['cinnabar_koi', 'spirit_sparrow'];
  remote.pets = [
    createPet('bamboo_fox', { id: 'p5', level: 25, stage: 2 }, () => 0.7),
    createPet('celadon_dragon', { id: 'p6', level: 28, stage: 2 }, () => 0.7),
    createPet('cinnabar_koi', { id: 'p7', level: 30, stage: 2 }, () => 0.7),
  ];

  const merged = mergePetSaves(local, remote);
  assert.equal(merged.save.trial.highestFloor, 12);
  assert.equal(merged.save.codex.species.length, 4);
  assert.equal(merged.save.pets.length, MAX_PETS);
  assert.equal(merged.overflowCount, 1);
  assert.ok(merged.save.pets.some((p) => p.id === 'p7'));
});

test('local dialogue engine returns bilingual lines without LLM', () => {
  const zhLine = getPetDialogue({ speciesId: 'bamboo_fox', event: 'pat', lang: 'zh', rng: () => 0.1 });
  const enLine = getPetDialogue({ speciesId: 'bamboo_fox', event: 'pat', lang: 'en', rng: () => 0.1 });
  assert.ok(zhLine.length > 0 && enLine.length > 0);
  assert.notEqual(zhLine, enLine);
});

test('sanitizePetSave blocks invalid species, skills, oversize payload, and cleans XSS nickname', () => {
  const base = createDefaultSave(1000, () => 0.5, 'bamboo_fox');
  base.pets[0].nickname = '<img src=x>小狐';
  base.resources.dew = 999999999999;
  const cleaned = sanitizePetSave(base);
  assert.equal(cleaned.ok, true);
  assert.ok(!cleaned.save.pets[0].nickname.includes('<'));
  assert.ok(cleaned.save.resources.dew <= 100000000);

  const badSpecies = structuredClone(base);
  badSpecies.pets[0].speciesId = 'hacked_dragon';
  assert.equal(sanitizePetSave(badSpecies).ok, false);

  const badSkill = structuredClone(base);
  badSkill.pets[0].skills = ['god_mode'];
  assert.equal(sanitizePetSave(badSkill).ok, false);

  const huge = structuredClone(base);
  huge.codex.forms = Array.from({ length: 10000 }, (_, i) => `bamboo_fox:${i}`);
  assert.ok(JSON.stringify(huge).length > MAX_SAVE_BYTES);
  assert.equal(sanitizePetSave(huge).ok, false);
});

test('API /api/pet/save covers 401, 400, 200 GET/PUT, and 409 conflict', async () => {
  const db = createMockDb([TEST_USER]);
  const env = { DB: db, SESSION_SECRET: TEST_SECRET, ADMIN_EMAIL: 'admin@invalid.local' };

  // 未登录 401（先鉴权后解析 JSON）
  const unauthGet = await petSaveGet({
    request: new Request(API_URL),
    env,
  });
  assert.equal(unauthGet.status, 401);

  const unauthPut = await petSavePut({
    request: new Request(API_URL, { method: 'PUT', body: '{bad json' }),
    env,
  });
  assert.equal(unauthPut.status, 401);

  // 已登录初始 GET -> 200 save: null
  const initGet = await petSaveGet({
    request: await makeAuthedRequest(API_URL),
    env,
  });
  assert.equal(initGet.status, 200);
  const initData = await initGet.json();
  assert.equal(initData.save, null);
  assert.equal(initData.revision, 0);

  // 非法载荷 PUT -> 400
  const badPut = await petSavePut({
    request: await makeAuthedRequest(API_URL, 'PUT', { save: { pets: [] } }),
    env,
  });
  assert.equal(badPut.status, 400);

  // 正常首次 PUT -> 200 rev 1
  const validSave = createDefaultSave(1000, () => 0.5, 'bamboo_fox');
  const put1 = await petSavePut({
    request: await makeAuthedRequest(API_URL, 'PUT', { save: validSave, baseRevision: 0 }),
    env,
  });
  assert.equal(put1.status, 200);
  const put1Data = await put1.json();
  assert.equal(put1Data.revision, 1);

  // 过期 baseRevision -> 409 Conflict
  const put2 = await petSavePut({
    request: await makeAuthedRequest(API_URL, 'PUT', { save: validSave, baseRevision: 0 }),
    env,
  });
  assert.equal(put2.status, 409);
  const conflictData = await put2.json();
  assert.equal(conflictData.conflict, true);
  assert.equal(conflictData.revision, 1);
  assert.ok(conflictData.save);

  // 正确 baseRevision -> 200 rev 2
  const put3 = await petSavePut({
    request: await makeAuthedRequest(API_URL, 'PUT', { save: validSave, baseRevision: 1 }),
    env,
  });
  assert.equal(put3.status, 200);
  const put3Data = await put3.json();
  assert.equal(put3Data.revision, 2);
});

test('pet sprite assets exist on disk and URLs never point to missing files', () => {
  const pubDir = path.resolve(process.cwd(), 'public', 'pets');
  for (const name of AVAILABLE_SPRITE_ASSETS) {
    const filePath = path.join(pubDir, `${name}.webp`);
    assert.ok(fs.existsSync(filePath), `Missing sprite asset: ${filePath}`);
    const stat = fs.statSync(filePath);
    assert.ok(stat.size > 1000, `Sprite asset unexpectedly empty: ${filePath}`);
  }
  assert.equal(getEggSpriteUrl(), '/pets/egg.webp');
  assert.equal(getStageBgUrl(), '/pets/stage_bg.webp');
  assert.equal(getEnemySpriteUrl(false), '/pets/enemy_minion.webp');
  assert.equal(getEnemySpriteUrl(true), '/pets/enemy_minion.webp');
  assert.equal(getPetSpriteUrl('bamboo_fox', 1), '/pets/bamboo_fox_1.webp');
  assert.equal(getPetSpriteUrl('bamboo_fox', 3), '/pets/bamboo_fox_3.webp');
  assert.equal(getPetSpriteUrl('cinnabar_koi', 2), '/pets/cinnabar_koi_2.webp');
  assert.equal(getPetSpriteUrl('spirit_sparrow', 2), '/pets/spirit_sparrow_1.webp');
  assert.equal(getPetSpriteUrl('celadon_dragon', 1), null);
});
