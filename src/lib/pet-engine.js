/**
 * 《云枢灵宠》（Spirit Pets）核心纯逻辑引擎
 * 所有随机操作均支持 rng = Math.random 参数注入，便于确定性单测。
 */

import {
  SAVE_VERSION,
  MAX_PETS,
  MIN_PETS,
  MAX_SKILLS,
  MAX_LEVEL,
  MAX_TEAM_SIZE,
  MAX_OFFLINE_MS,
  PET_HEAD_COOLDOWN_MS,
  WASH_PITY_LIMIT,
  MAX_SWEEP_DAILY,
  MAX_EASTER_EGG_DAILY,
  ADOPT_COST_STONES,
  FEED_COST_DEW,
  FEED_EXP_GAIN,
  SPECIES,
  SPECIES_IDS,
  EVOLUTION_STAGES,
  VARIANTS,
  BASE_APT_RANGES,
  GRADES,
  SKILLS,
  SKILL_IDS,
  COMMON_SKILL_IDS,
  ADV_SKILL_IDS,
  BOOK_OPEN_SLOT_RATES,
  DAILY_CHECKIN_REWARDS,
  CODEX_MILESTONES,
  expForNextLevel,
} from './pet-data.js';

function rand(rng) {
  const v = typeof rng === 'function' ? Number(rng()) : Math.random();
  return Number.isFinite(v) ? Math.min(0.999999, Math.max(0, v)) : Math.random();
}

function randInt(min, max, rng) {
  return min + Math.floor(rand(rng) * (max - min + 1));
}

function pick(list, rng) {
  return list[Math.floor(rand(rng) * list.length)];
}

export function cloneSave(save) {
  return JSON.parse(JSON.stringify(save));
}

export function todayDateStr(now = Date.now()) {
  const d = new Date(now);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function sanitizeNickname(raw, fallback = '小灵宠') {
  const cleaned = String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .trim();
  if (!cleaned) return fallback;
  return Array.from(cleaned).slice(0, 12).join('');
}

export function makePetId(rng = Math.random) {
  const ts = Date.now().toString(36);
  const suffix = Math.floor(rand(rng) * 0xffffff)
    .toString(36)
    .padStart(4, '0');
  return `pet_${ts}_${suffix}`;
}

function rollAptitudes(speciesId, variantId = 'normal', rng = Math.random, minRatio = 0) {
  const sp = SPECIES[speciesId] || SPECIES.bamboo_fox;
  const variant = VARIANTS[variantId] || VARIANTS.normal;
  const capMult = variant.aptCapBonus;

  const rollRange = (range, bias) => {
    const rawMin = Math.round(range.min * bias);
    const rawMax = Math.round(range.max * bias * capMult);
    const floor = minRatio > 0 ? Math.round(rawMin + (rawMax - rawMin) * minRatio) : rawMin;
    return randInt(Math.min(floor, rawMax), rawMax, rng);
  };

  const growthMin = minRatio > 0
    ? BASE_APT_RANGES.growth.min + (BASE_APT_RANGES.growth.max - BASE_APT_RANGES.growth.min) * minRatio
    : BASE_APT_RANGES.growth.min;
  const growthRaw = growthMin + rand(rng) * (BASE_APT_RANGES.growth.max - growthMin);
  const growth = Number(Math.min(BASE_APT_RANGES.growth.max, growthRaw).toFixed(3));

  return {
    atkApt: rollRange(BASE_APT_RANGES.atkApt, sp.aptBias.atk),
    magApt: rollRange(BASE_APT_RANGES.magApt, sp.aptBias.mag),
    hpApt: rollRange(BASE_APT_RANGES.hpApt, sp.aptBias.hp),
    spdApt: rollRange(BASE_APT_RANGES.spdApt, sp.aptBias.spd),
    growth,
  };
}

function rollVariant(rng = Math.random) {
  const r = rand(rng);
  if (r < VARIANTS.gilded_seal.washRate) return 'gilded_seal';
  if (r < VARIANTS.gilded_seal.washRate + VARIANTS.jade_ink.washRate) return 'jade_ink';
  return 'normal';
}

function rollWashSkills(rng = Math.random, minCount = 1) {
  const target = Math.max(minCount, randInt(1, 4, rng));
  const pool = [...SKILL_IDS];
  const result = [];
  while (result.length < target && pool.length > 0) {
    const idx = Math.floor(rand(rng) * pool.length);
    const skillId = pool.splice(idx, 1)[0];
    const def = SKILLS[skillId];
    if (result.some((existing) => SKILLS[existing]?.group === def.group)) continue;
    result.push(skillId);
  }
  return result.length > 0 ? result : [COMMON_SKILL_IDS[0]];
}

export function createPet(speciesId, options = {}, rng = Math.random) {
  const spId = SPECIES[speciesId] ? speciesId : SPECIES_IDS[0];
  const sp = SPECIES[spId];
  const variant = VARIANTS[options.variant] ? options.variant : 'normal';
  const stage = EVOLUTION_STAGES[options.stage] ? Number(options.stage) : 1;
  const level = Math.max(1, Math.min(MAX_LEVEL, Math.floor(Number(options.level) || 1)));
  const apts = rollAptitudes(spId, variant, rng, options.minRatio || 0);
  const skills = Array.isArray(options.skills)
    ? options.skills.filter((s) => SKILLS[s]).slice(0, MAX_SKILLS)
    : [...sp.starterSkills];

  return {
    id: options.id || makePetId(rng),
    speciesId: spId,
    nickname: sanitizeNickname(options.nickname || sp.nameZh, sp.nameZh),
    level,
    exp: Math.max(0, Math.floor(Number(options.exp) || 0)),
    stage,
    variant,
    atkApt: apts.atkApt,
    magApt: apts.magApt,
    hpApt: apts.hpApt,
    spdApt: apts.spdApt,
    growth: apts.growth,
    skills: skills.length > 0 ? skills : [COMMON_SKILL_IDS[0]],
    lockedSkillId: null,
    mood: 88,
    hunger: 88,
    affection: 10,
    washCount: 0,
    washPity: 0,
    pendingWash: null,
    createdAt: options.createdAt || Date.now(),
  };
}

export function computePetStats(pet) {
  if (!pet) return { hp: 0, atk: 0, mag: 0, def: 0, spd: 0, power: 0 };
  const lv = Math.max(1, Math.min(MAX_LEVEL, Number(pet.level) || 1));
  const stageMult = EVOLUTION_STAGES[pet.stage]?.multiplier || 1.0;
  const growth = Number(pet.growth) || 1.1;
  const skills = Array.isArray(pet.skills) ? pet.skills : [];

  let hp = (110 + lv * 24 * growth + (Number(pet.hpApt) || 2000) * (0.04 + lv * 0.008)) * stageMult;
  let atk = (24 + lv * 4.4 * growth + (Number(pet.atkApt) || 1000) * (0.02 + lv * 0.0055)) * stageMult;
  let mag = (24 + lv * 4.4 * growth + (Number(pet.magApt) || 1000) * (0.02 + lv * 0.0055)) * stageMult;
  let def = (16 + lv * 2.8 * growth + (Number(pet.hpApt) || 2000) * (0.008 + lv * 0.002)) * stageMult;
  let spd = (24 + lv * 2.2 * growth + (Number(pet.spdApt) || 1000) * (0.015 + lv * 0.0032)) * stageMult;

  if (skills.includes('might')) atk *= 1.12;
  if (skills.includes('wisdom')) mag *= 1.15;
  if (skills.includes('spirit_aura')) def *= 1.12;
  if (skills.includes('agility_adv')) spd *= 1.2;
  else if (skills.includes('agility')) spd *= 1.1;

  hp = Math.round(hp);
  atk = Math.round(atk);
  mag = Math.round(mag);
  def = Math.round(def);
  spd = Math.round(spd);

  const skillBonus = skills.reduce((sum, sid) => sum + (SKILLS[sid]?.scoreBonus || 0) * 18, 0);
  const power = Math.round(hp * 0.45 + Math.max(atk, mag) * 2.4 + Math.min(atk, mag) * 0.6 + def * 1.4 + spd * 1.8 + skillBonus);

  return { hp, atk, mag, def, spd, power };
}

export function computePetScore(pet) {
  if (!pet) return 0;
  const sp = SPECIES[pet.speciesId] || SPECIES.bamboo_fox;
  const norm = (val, range, bias) => {
    const min = range.min * bias;
    const max = range.max * bias;
    if (max <= min) return 0.5;
    return Math.max(0, Math.min(1.25, (Number(val) - min) / (max - min)));
  };
  const aptAvg =
    (norm(pet.atkApt, BASE_APT_RANGES.atkApt, sp.aptBias.atk) +
      norm(pet.magApt, BASE_APT_RANGES.magApt, sp.aptBias.mag) +
      norm(pet.hpApt, BASE_APT_RANGES.hpApt, sp.aptBias.hp) +
      norm(pet.spdApt, BASE_APT_RANGES.spdApt, sp.aptBias.spd)) /
    4;
  const growthNorm = Math.max(
    0,
    Math.min(1.2, (Number(pet.growth) - BASE_APT_RANGES.growth.min) / (BASE_APT_RANGES.growth.max - BASE_APT_RANGES.growth.min)),
  );
  const skillPoints = (Array.isArray(pet.skills) ? pet.skills : []).reduce(
    (sum, id) => sum + (SKILLS[id]?.scoreBonus || 0),
    0,
  );
  const variantBonus = pet.variant === 'gilded_seal' ? 12 : pet.variant === 'jade_ink' ? 8 : 0;
  return Number((aptAvg * 58 + growthNorm * 24 + Math.min(28, skillPoints) + variantBonus).toFixed(1));
}

export function getPetGrade(score, pet = null) {
  const s = Number(score) || 0;
  if (s >= GRADES.mythic.minScore || (pet && pet.variant === 'gilded_seal' && s >= 82)) return GRADES.mythic;
  if (s >= GRADES.rare.minScore || (pet && pet.variant && pet.variant !== 'normal' && s >= 68)) return GRADES.rare;
  if (s >= GRADES.fine.minScore) return GRADES.fine;
  return GRADES.common;
}

export function recordCodexForPet(codex, pet) {
  if (!codex || !pet) return codex;
  if (!codex.species.includes(pet.speciesId)) codex.species.push(pet.speciesId);
  const formKey = `${pet.speciesId}:${pet.stage}`;
  if (!codex.forms.includes(formKey)) codex.forms.push(formKey);
  if (pet.variant && pet.variant !== 'normal' && !codex.variants.includes(pet.variant)) {
    codex.variants.push(pet.variant);
  }
  return codex;
}

export function createDefaultSave(now = Date.now(), rng = Math.random, starterSpeciesId = 'bamboo_fox') {
  const starter = createPet(starterSpeciesId, { level: 1, stage: 1, variant: 'normal' }, rng);
  const save = {
    version: SAVE_VERSION,
    pets: [starter],
    activePetId: starter.id,
    teamIds: [starter.id],
    resources: {
      dew: 180,
      stones: 100,
      washPills: 5,
    },
    books: {
      combo: 1,
      crit: 1,
      lifesteal: 1,
    },
    trial: {
      highestFloor: 0,
      sweepDate: '',
      sweepUsed: 0,
    },
    checkin: {
      streak: 0,
      lastDate: '',
    },
    codex: {
      species: [],
      forms: [],
      variants: [],
      claimedMilestones: [],
    },
    easterEgg: {
      date: '',
      count: 0,
      pages: [],
    },
    interaction: {
      lastPatAt: 0,
    },
    lastHarvestAt: now,
    updatedAt: now,
  };
  recordCodexForPet(save.codex, starter);
  return save;
}

function getPet(save, petId) {
  return save.pets.find((p) => p.id === petId) || null;
}

function addBook(save, skillId, count = 1) {
  if (!SKILLS[skillId] || count <= 0) return;
  save.books[skillId] = (save.books[skillId] || 0) + count;
}

export function grantExpToPet(pet, amount) {
  const gain = Math.max(0, Math.floor(Number(amount) || 0));
  let leveledUp = 0;
  if (!pet || pet.level >= MAX_LEVEL) return { leveledUp: 0 };
  pet.exp = (pet.exp || 0) + gain;
  while (pet.level < MAX_LEVEL) {
    const need = expForNextLevel(pet.level);
    if (pet.exp >= need) {
      pet.exp -= need;
      pet.level += 1;
      leveledUp += 1;
    } else {
      break;
    }
  }
  if (pet.level >= MAX_LEVEL) pet.exp = 0;
  return { leveledUp };
}

export function petHeadInteraction(save, now = Date.now()) {
  const next = cloneSave(save);
  const lastPat = Number(next.interaction?.lastPatAt) || 0;
  const elapsed = now - lastPat;
  if (elapsed < PET_HEAD_COOLDOWN_MS) {
    return {
      ok: false,
      error: 'cooldown',
      retryAfterMs: PET_HEAD_COOLDOWN_MS - elapsed,
      save,
    };
  }
  const pet = getPet(next, next.activePetId) || next.pets[0];
  if (!pet) return { ok: false, error: 'no_pet', save };
  pet.mood = Math.min(100, (Number(pet.mood) || 0) + 8);
  pet.affection = Math.min(99999, (Number(pet.affection) || 0) + 2);
  next.interaction = { lastPatAt: now };
  next.updatedAt = now;
  return { ok: true, save: next, petId: pet.id };
}

export function feedPet(save, petId, count = 1, now = Date.now()) {
  const c = Math.max(1, Math.min(20, Math.floor(Number(count) || 1)));
  const cost = c * FEED_COST_DEW;
  const next = cloneSave(save);
  const pet = getPet(next, petId || next.activePetId);
  if (!pet) return { ok: false, error: 'no_pet', save };
  if ((next.resources.dew || 0) < cost) {
    return { ok: false, error: 'insufficient_dew', needed: cost, save };
  }
  next.resources.dew -= cost;
  pet.hunger = Math.min(100, (Number(pet.hunger) || 0) + 22 * c);
  pet.mood = Math.min(100, (Number(pet.mood) || 0) + 10 * c);
  pet.affection = Math.min(99999, (Number(pet.affection) || 0) + c);
  const { leveledUp } = grantExpToPet(pet, FEED_EXP_GAIN * c);
  next.updatedAt = now;
  return { ok: true, save: next, leveledUp, expGained: FEED_EXP_GAIN * c, costDew: cost };
}

export function renamePet(save, petId, rawName, now = Date.now()) {
  const cleaned = String(rawName ?? '')
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .trim();
  const len = Array.from(cleaned).length;
  if (len < 1 || len > 12) {
    return { ok: false, error: 'invalid_name', save };
  }
  const next = cloneSave(save);
  const pet = getPet(next, petId);
  if (!pet) return { ok: false, error: 'no_pet', save };
  pet.nickname = cleaned;
  next.updatedAt = now;
  return { ok: true, save: next, nickname: cleaned };
}

export function evolvePet(save, petId, now = Date.now()) {
  const next = cloneSave(save);
  const pet = getPet(next, petId);
  if (!pet) return { ok: false, error: 'no_pet', save };
  const nextStage = (pet.stage || 1) + 1;
  const req = EVOLUTION_STAGES[nextStage];
  if (!req) return { ok: false, error: 'max_stage', save };
  if (pet.level < req.minLevel) return { ok: false, error: 'level_too_low', reqLevel: req.minLevel, save };
  if (next.resources.dew < req.costDew) return { ok: false, error: 'insufficient_dew', needed: req.costDew, save };
  if (next.resources.stones < req.costStones) return { ok: false, error: 'insufficient_stones', needed: req.costStones, save };
  if (next.resources.washPills < req.costWashPills) return { ok: false, error: 'insufficient_pills', needed: req.costWashPills, save };

  next.resources.dew -= req.costDew;
  next.resources.stones -= req.costStones;
  next.resources.washPills -= req.costWashPills;
  pet.stage = nextStage;
  pet.mood = Math.min(100, (pet.mood || 0) + 15);
  recordCodexForPet(next.codex, pet);
  next.updatedAt = now;
  return { ok: true, save: next, stage: nextStage };
}

export function adoptPet(save, speciesId, rng = Math.random, now = Date.now()) {
  if (!SPECIES[speciesId]) return { ok: false, error: 'invalid_species', save };
  const next = cloneSave(save);
  if (next.pets.length >= MAX_PETS) return { ok: false, error: 'bag_full', save };
  if (next.resources.stones < ADOPT_COST_STONES) {
    return { ok: false, error: 'insufficient_stones', needed: ADOPT_COST_STONES, save };
  }
  next.resources.stones -= ADOPT_COST_STONES;
  const pet = createPet(speciesId, { level: 1, stage: 1, variant: 'normal' }, rng);
  next.pets.push(pet);
  recordCodexForPet(next.codex, pet);
  if (next.teamIds.length < MAX_TEAM_SIZE) {
    next.teamIds.push(pet.id);
  }
  next.updatedAt = now;
  return { ok: true, save: next, pet };
}

export function releasePet(save, petId, now = Date.now()) {
  const next = cloneSave(save);
  if (next.pets.length <= MIN_PETS) return { ok: false, error: 'last_pet', save };
  const idx = next.pets.findIndex((p) => p.id === petId);
  if (idx === -1) return { ok: false, error: 'no_pet', save };
  const [removed] = next.pets.splice(idx, 1);
  const refundDew = Math.round(40 + removed.level * 6 + (removed.stage - 1) * 80);
  next.resources.dew += refundDew;
  next.teamIds = next.teamIds.filter((id) => id !== petId);
  if (next.activePetId === petId) {
    next.activePetId = next.pets[0].id;
  }
  if (next.teamIds.length === 0) {
    next.teamIds = [next.activePetId];
  }
  next.updatedAt = now;
  return { ok: true, save: next, refundDew };
}

export function setActivePet(save, petId, now = Date.now()) {
  const next = cloneSave(save);
  if (!getPet(next, petId)) return { ok: false, error: 'no_pet', save };
  next.activePetId = petId;
  next.updatedAt = now;
  return { ok: true, save: next };
}

export function toggleTeamMember(save, petId, now = Date.now()) {
  const next = cloneSave(save);
  if (!getPet(next, petId)) return { ok: false, error: 'no_pet', save };
  const idx = next.teamIds.indexOf(petId);
  if (idx >= 0) {
    if (next.teamIds.length <= 1) return { ok: false, error: 'min_team', save };
    next.teamIds.splice(idx, 1);
  } else {
    if (next.teamIds.length >= MAX_TEAM_SIZE) return { ok: false, error: 'max_team', save };
    next.teamIds.push(petId);
  }
  next.updatedAt = now;
  return { ok: true, save: next, teamIds: next.teamIds };
}

export function calculateOfflineReward(save, now = Date.now()) {
  const rawLast = Number(save?.lastHarvestAt);
  const last = Number.isFinite(rawLast) && rawLast >= 0 ? rawLast : now;
  const elapsedMs = Math.max(0, Math.min(MAX_OFFLINE_MS, now - last));
  const elapsedMin = Math.floor(elapsedMs / 60000);
  if (elapsedMin < 1) {
    return { elapsedMs, elapsedMin: 0, dew: 0, stones: 0, capped: elapsedMs >= MAX_OFFLINE_MS };
  }
  const stageBonus = 1 + (save.pets?.reduce((m, p) => Math.max(m, p.stage || 1), 1) - 1) * 0.25;
  const floorBonus = 1 + Math.min(200, save.trial?.highestFloor || 0) * 0.03;
  const dew = Math.round(elapsedMin * 0.85 * stageBonus * floorBonus);
  const stones = Math.floor(elapsedMin * 0.18 * floorBonus);
  return {
    elapsedMs,
    elapsedMin,
    dew: Math.max(0, dew),
    stones: Math.max(0, stones),
    capped: now - last >= MAX_OFFLINE_MS,
  };
}

export function claimOfflineReward(save, now = Date.now()) {
  const reward = calculateOfflineReward(save, now);
  if (reward.dew <= 0 && reward.stones <= 0) {
    return { ok: false, error: 'nothing_to_claim', reward, save };
  }
  const next = cloneSave(save);
  next.resources.dew += reward.dew;
  next.resources.stones += reward.stones;
  next.lastHarvestAt = now;
  next.updatedAt = now;
  return { ok: true, save: next, reward };
}

export function washPet(save, petId, rng = Math.random, now = Date.now()) {
  const next = cloneSave(save);
  const pet = getPet(next, petId);
  if (!pet) return { ok: false, error: 'no_pet', save };
  if (next.resources.washPills < 1) {
    return { ok: false, error: 'insufficient_pills', save };
  }
  next.resources.washPills -= 1;

  const pityBefore = Number(pet.washPity) || 0;
  const forcePity = pityBefore >= WASH_PITY_LIMIT - 1;

  let variant = rollVariant(rng);
  let apts = rollAptitudes(pet.speciesId, variant, rng, forcePity ? 0.65 : 0);
  let skills = rollWashSkills(rng, forcePity ? 3 : 1);

  let candidate = {
    variant,
    ...apts,
    skills,
  };
  let score = computePetScore({ ...pet, ...candidate });
  let grade = getPetGrade(score, { ...pet, ...candidate });

  if (forcePity && grade.id !== 'rare' && grade.id !== 'mythic' && variant === 'normal') {
    variant = rand(rng) < 0.25 ? 'gilded_seal' : 'jade_ink';
    apts = rollAptitudes(pet.speciesId, variant, rng, 0.72);
    skills = rollWashSkills(rng, 3);
    candidate = { variant, ...apts, skills };
    score = computePetScore({ ...pet, ...candidate });
    grade = getPetGrade(score, { ...pet, ...candidate });
  }

  const hitRareOrVariant = grade.id === 'rare' || grade.id === 'mythic' || variant !== 'normal';
  pet.washCount = (Number(pet.washCount) || 0) + 1;
  pet.washPity = hitRareOrVariant ? 0 : pityBefore + 1;
  pet.pendingWash = candidate;
  next.updatedAt = now;

  return {
    ok: true,
    save: next,
    candidate,
    score,
    grade,
    pityTriggered: forcePity,
    washPity: pet.washPity,
  };
}

export function confirmWash(save, petId, accept, now = Date.now()) {
  const next = cloneSave(save);
  const pet = getPet(next, petId);
  if (!pet) return { ok: false, error: 'no_pet', save };
  if (!pet.pendingWash) return { ok: false, error: 'no_pending_wash', save };

  const pending = pet.pendingWash;
  pet.pendingWash = null;
  if (accept) {
    pet.variant = VARIANTS[pending.variant] ? pending.variant : 'normal';
    pet.atkApt = pending.atkApt;
    pet.magApt = pending.magApt;
    pet.hpApt = pending.hpApt;
    pet.spdApt = pending.spdApt;
    pet.growth = pending.growth;
    pet.skills = pending.skills.filter((s) => SKILLS[s]).slice(0, MAX_SKILLS);
    if (pet.lockedSkillId && !pet.skills.includes(pet.lockedSkillId)) {
      pet.lockedSkillId = null;
    }
    recordCodexForPet(next.codex, pet);
  }
  next.updatedAt = now;
  return { ok: true, save: next, accepted: Boolean(accept), variant: pet.variant };
}

export function toggleSkillLock(save, petId, skillId, now = Date.now()) {
  const next = cloneSave(save);
  const pet = getPet(next, petId);
  if (!pet) return { ok: false, error: 'no_pet', save };
  if (!pet.skills.includes(skillId)) return { ok: false, error: 'skill_not_owned', save };
  pet.lockedSkillId = pet.lockedSkillId === skillId ? null : skillId;
  next.updatedAt = now;
  return { ok: true, save: next, lockedSkillId: pet.lockedSkillId };
}

export function applySkillBook(save, petId, skillId, rng = Math.random, now = Date.now()) {
  if (!SKILLS[skillId]) return { ok: false, error: 'invalid_skill', save };
  const next = cloneSave(save);
  const pet = getPet(next, petId);
  if (!pet) return { ok: false, error: 'no_pet', save };
  if (pet.skills.includes(skillId)) {
    return { ok: false, error: 'duplicate_skill', save };
  }
  if ((next.books[skillId] || 0) < 1) {
    return { ok: false, error: 'no_book', save };
  }

  next.books[skillId] -= 1;
  if (next.books[skillId] <= 0) delete next.books[skillId];

  const currentCount = pet.skills.length;
  const openRate = currentCount < MAX_SKILLS ? (BOOK_OPEN_SLOT_RATES[currentCount] || 0) : 0;

  if (currentCount < MAX_SKILLS && rand(rng) < openRate) {
    pet.skills.push(skillId);
    next.updatedAt = now;
    return { ok: true, save: next, mode: 'opened', added: skillId, replaced: null };
  }

  const replaceableIndices = [];
  for (let i = 0; i < pet.skills.length; i += 1) {
    if (pet.skills[i] !== pet.lockedSkillId) replaceableIndices.push(i);
  }
  if (replaceableIndices.length === 0) {
    pet.skills.push(skillId);
    next.updatedAt = now;
    return { ok: true, save: next, mode: 'opened', added: skillId, replaced: null };
  }
  const replaceIdx = pick(replaceableIndices, rng);
  const replaced = pet.skills[replaceIdx];
  pet.skills[replaceIdx] = skillId;
  next.updatedAt = now;
  return { ok: true, save: next, mode: 'replaced', added: skillId, replaced };
}

export function claimDailyCheckin(save, todayStr = todayDateStr(), rng = Math.random, now = Date.now()) {
  const next = cloneSave(save);
  if (next.checkin.lastDate === todayStr) {
    return { ok: false, error: 'already_checked', save };
  }
  const nextStreak = (Number(next.checkin.streak) || 0) % 7 + 1;
  const reward = DAILY_CHECKIN_REWARDS[nextStreak - 1];
  next.checkin.streak = nextStreak;
  next.checkin.lastDate = todayStr;
  next.resources.dew += reward.dew;
  next.resources.stones += reward.stones;
  next.resources.washPills += reward.washPills;

  let book = null;
  if (reward.bookTier === 1) {
    book = pick(COMMON_SKILL_IDS, rng);
    addBook(next, book, 1);
  } else if (reward.bookTier === 2) {
    book = pick(ADV_SKILL_IDS, rng);
    addBook(next, book, 1);
  }
  next.updatedAt = now;
  return { ok: true, save: next, day: nextStreak, reward: { ...reward, book } };
}

export function getCodexProgress(save, milestone) {
  if (!save?.codex || !milestone) return 0;
  if (milestone.type === 'species') return save.codex.species.length;
  if (milestone.type === 'forms') return save.codex.forms.length;
  if (milestone.type === 'variants') return save.codex.variants.length;
  return 0;
}

export function claimCodexMilestone(save, milestoneId, rng = Math.random, now = Date.now()) {
  const milestone = CODEX_MILESTONES.find((m) => m.id === milestoneId);
  if (!milestone) return { ok: false, error: 'invalid_milestone', save };
  const next = cloneSave(save);
  if (next.codex.claimedMilestones.includes(milestoneId)) {
    return { ok: false, error: 'already_claimed', save };
  }
  if (getCodexProgress(next, milestone) < milestone.target) {
    return { ok: false, error: 'not_reached', save };
  }
  next.codex.claimedMilestones.push(milestoneId);
  next.resources.dew += milestone.reward.dew;
  next.resources.stones += milestone.reward.stones;
  next.resources.washPills += milestone.reward.washPills;
  let book = null;
  if (milestone.reward.bookTier === 1) {
    book = pick(COMMON_SKILL_IDS, rng);
    addBook(next, book, 1);
  } else if (milestone.reward.bookTier === 2) {
    book = pick(ADV_SKILL_IDS, rng);
    addBook(next, book, 1);
  }
  next.updatedAt = now;
  return { ok: true, save: next, reward: { ...milestone.reward, book } };
}

export function claimReadingEasterEgg(save, pageKey, todayStr = todayDateStr(), rng = Math.random, now = Date.now()) {
  const cleanKey = String(pageKey || '').trim().slice(0, 120);
  if (!cleanKey) return { ok: false, error: 'invalid_page', save };
  const next = cloneSave(save);
  if (next.easterEgg.date !== todayStr) {
    next.easterEgg = { date: todayStr, count: 0, pages: [] };
  }
  if (next.easterEgg.pages.includes(cleanKey)) {
    return { ok: false, error: 'page_already_claimed', save };
  }
  if (next.easterEgg.count >= MAX_EASTER_EGG_DAILY) {
    return { ok: false, error: 'daily_limit_reached', save };
  }
  const dew = randInt(35, 65, rng);
  const stones = randInt(10, 22, rng);
  next.easterEgg.count += 1;
  next.easterEgg.pages.push(cleanKey);
  next.resources.dew += dew;
  next.resources.stones += stones;
  next.updatedAt = now;
  return {
    ok: true,
    save: next,
    reward: { dew, stones },
    remaining: MAX_EASTER_EGG_DAILY - next.easterEgg.count,
  };
}

export function applyBattleResult(save, report, now = Date.now()) {
  if (!report || !report.rewards) return { ok: false, error: 'invalid_report', save };
  const next = cloneSave(save);
  next.resources.dew += report.rewards.dew || 0;
  next.resources.stones += report.rewards.stones || 0;
  next.resources.washPills += report.rewards.washPills || 0;
  for (const bookId of report.rewards.books || []) {
    addBook(next, bookId, 1);
  }
  for (const petId of next.teamIds) {
    const pet = getPet(next, petId);
    if (pet) grantExpToPet(pet, report.rewards.exp || 0);
  }
  if (report.won && report.floor > (next.trial.highestFloor || 0)) {
    next.trial.highestFloor = report.floor;
  }
  next.updatedAt = now;
  return { ok: true, save: next };
}

export function sweepTrial(save, todayStr = todayDateStr(), rng = Math.random, now = Date.now()) {
  const next = cloneSave(save);
  const floor = Number(next.trial?.highestFloor) || 0;
  if (floor < 1) return { ok: false, error: 'no_cleared_floor', save };
  if (next.trial.sweepDate !== todayStr) {
    next.trial.sweepDate = todayStr;
    next.trial.sweepUsed = 0;
  }
  if (next.trial.sweepUsed >= MAX_SWEEP_DAILY) {
    return { ok: false, error: 'sweep_limit_reached', save };
  }
  next.trial.sweepUsed += 1;
  const dew = Math.round(35 + floor * 7);
  const stones = Math.round(14 + floor * 3);
  const washPills = rand(rng) < 0.25 ? 1 : 0;
  const exp = Math.round(35 + floor * 6);
  const books = [];
  if (rand(rng) < 0.12) {
    const book = pick(COMMON_SKILL_IDS, rng);
    addBook(next, book, 1);
    books.push(book);
  }
  next.resources.dew += dew;
  next.resources.stones += stones;
  next.resources.washPills += washPills;
  for (const petId of next.teamIds) {
    const pet = getPet(next, petId);
    if (pet) grantExpToPet(pet, exp);
  }
  next.updatedAt = now;
  return {
    ok: true,
    save: next,
    floor,
    remaining: MAX_SWEEP_DAILY - next.trial.sweepUsed,
    reward: { dew, stones, washPills, exp, books },
  };
}

function unionStrings(a = [], b = []) {
  return Array.from(new Set([...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]));
}

export function mergePetSaves(localSave, remoteSave) {
  if (!localSave && !remoteSave) return { save: null, merged: false, overflowCount: 0 };
  if (!localSave) return { save: cloneSave(remoteSave), merged: false, overflowCount: 0 };
  if (!remoteSave) return { save: cloneSave(localSave), merged: false, overflowCount: 0 };

  const localTs = Number(localSave.updatedAt) || 0;
  const remoteTs = Number(remoteSave.updatedAt) || 0;
  const primary = cloneSave(remoteTs >= localTs ? remoteSave : localSave);
  const secondary = remoteTs >= localTs ? localSave : remoteSave;

  const petMap = new Map();
  const pickBetterPet = (a, b) => {
    const scoreA = (a.stage || 1) * 1000 + (a.level || 1) * 10 + computePetScore(a);
    const scoreB = (b.stage || 1) * 1000 + (b.level || 1) * 10 + computePetScore(b);
    return scoreB > scoreA ? cloneSave(b) : cloneSave(a);
  };
  for (const p of [...(primary.pets || []), ...(secondary.pets || [])]) {
    if (!p || !p.id) continue;
    if (!petMap.has(p.id)) {
      petMap.set(p.id, cloneSave(p));
    } else {
      petMap.set(p.id, pickBetterPet(petMap.get(p.id), p));
    }
  }
  const allPets = Array.from(petMap.values());
  let overflowCount = 0;
  let finalPets = allPets;
  if (allPets.length > MAX_PETS) {
    overflowCount = allPets.length - MAX_PETS;
    finalPets = [...allPets]
      .sort((a, b) => {
        const sA = (a.stage || 1) * 1000 + (a.level || 1) * 10 + computePetScore(a);
        const sB = (b.stage || 1) * 1000 + (b.level || 1) * 10 + computePetScore(b);
        return sB - sA;
      })
      .slice(0, MAX_PETS);
  }
  primary.pets = finalPets;

  const validIds = new Set(finalPets.map((p) => p.id));
  if (!validIds.has(primary.activePetId)) {
    primary.activePetId = finalPets[0]?.id || '';
  }
  primary.teamIds = (primary.teamIds || []).filter((id) => validIds.has(id)).slice(0, MAX_TEAM_SIZE);
  if (primary.teamIds.length === 0 && primary.activePetId) {
    primary.teamIds = [primary.activePetId];
  }

  primary.resources = {
    dew: Math.max(Number(localSave.resources?.dew) || 0, Number(remoteSave.resources?.dew) || 0),
    stones: Math.max(Number(localSave.resources?.stones) || 0, Number(remoteSave.resources?.stones) || 0),
    washPills: Math.max(Number(localSave.resources?.washPills) || 0, Number(remoteSave.resources?.washPills) || 0),
  };

  const mergedBooks = { ...(secondary.books || {}) };
  for (const [k, v] of Object.entries(primary.books || {})) {
    mergedBooks[k] = Math.max(Number(mergedBooks[k]) || 0, Number(v) || 0);
  }
  primary.books = mergedBooks;

  const sweepDate =
    (localSave.trial?.sweepDate || '') >= (remoteSave.trial?.sweepDate || '')
      ? (localSave.trial?.sweepDate || '')
      : (remoteSave.trial?.sweepDate || '');
  const sweepUsed =
    localSave.trial?.sweepDate === remoteSave.trial?.sweepDate
      ? Math.max(Number(localSave.trial?.sweepUsed) || 0, Number(remoteSave.trial?.sweepUsed) || 0)
      : sweepDate === localSave.trial?.sweepDate
        ? Number(localSave.trial?.sweepUsed) || 0
        : Number(remoteSave.trial?.sweepUsed) || 0;
  primary.trial = {
    highestFloor: Math.max(Number(localSave.trial?.highestFloor) || 0, Number(remoteSave.trial?.highestFloor) || 0),
    sweepDate,
    sweepUsed,
  };

  primary.codex = {
    species: unionStrings(localSave.codex?.species, remoteSave.codex?.species),
    forms: unionStrings(localSave.codex?.forms, remoteSave.codex?.forms),
    variants: unionStrings(localSave.codex?.variants, remoteSave.codex?.variants),
    claimedMilestones: unionStrings(localSave.codex?.claimedMilestones, remoteSave.codex?.claimedMilestones),
  };
  for (const p of finalPets) {
    recordCodexForPet(primary.codex, p);
  }

  const lastDate =
    (localSave.checkin?.lastDate || '') >= (remoteSave.checkin?.lastDate || '')
      ? (localSave.checkin?.lastDate || '')
      : (remoteSave.checkin?.lastDate || '');
  primary.checkin = {
    streak: Math.max(Number(localSave.checkin?.streak) || 0, Number(remoteSave.checkin?.streak) || 0),
    lastDate,
  };

  const eggDate =
    (localSave.easterEgg?.date || '') >= (remoteSave.easterEgg?.date || '')
      ? (localSave.easterEgg?.date || '')
      : (remoteSave.easterEgg?.date || '');
  const eggPages =
    localSave.easterEgg?.date === remoteSave.easterEgg?.date
      ? unionStrings(localSave.easterEgg?.pages, remoteSave.easterEgg?.pages)
      : eggDate === localSave.easterEgg?.date
        ? (localSave.easterEgg?.pages || [])
        : (remoteSave.easterEgg?.pages || []);
  primary.easterEgg = {
    date: eggDate,
    pages: eggPages.slice(0, MAX_EASTER_EGG_DAILY),
    count: Math.min(MAX_EASTER_EGG_DAILY, eggPages.length),
  };

  primary.lastHarvestAt = Math.min(
    Number(localSave.lastHarvestAt) || Date.now(),
    Number(remoteSave.lastHarvestAt) || Date.now(),
  );
  primary.updatedAt = Math.max(localTs, remoteTs, Date.now());

  return { save: primary, merged: true, overflowCount };
}
