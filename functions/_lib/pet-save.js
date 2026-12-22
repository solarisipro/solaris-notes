/**
 * 云端灵宠存档校验与白名单清洗工具（Cloudflare Pages Functions 共用）
 */

import {
  SAVE_VERSION,
  MAX_SAVE_BYTES,
  MAX_PETS,
  MIN_PETS,
  MAX_SKILLS,
  MAX_LEVEL,
  MAX_TEAM_SIZE,
  MAX_RESOURCE,
  MAX_FLOOR,
  MAX_SWEEP_DAILY,
  MAX_EASTER_EGG_DAILY,
  SPECIES,
  SPECIES_IDS,
  VARIANTS,
  SKILLS,
  CODEX_MILESTONES,
} from '../../src/lib/pet-data.js';

export { MAX_SAVE_BYTES };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const VALID_MILESTONES = new Set(CODEX_MILESTONES.map((m) => m.id));

function clampInt(val, min, max, fallback = min) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

function clampFloat(val, min, max, fallback = min, decimals = 3) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.max(min, Math.min(max, n));
  return Number(clamped.toFixed(decimals));
}

function cleanNickname(raw, fallback) {
  const str = String(raw ?? '')
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .trim();
  if (!str) return fallback;
  return Array.from(str).slice(0, 12).join('');
}

function cleanDate(val) {
  const s = String(val || '').trim();
  return DATE_RE.test(s) ? s : '';
}

function sanitizePendingWash(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const variant = VARIANTS[raw.variant] ? raw.variant : 'normal';
  const skills = Array.isArray(raw.skills)
    ? Array.from(new Set(raw.skills.filter((s) => typeof s === 'string' && SKILLS[s]))).slice(0, MAX_SKILLS)
    : [];
  if (skills.length === 0) return null;
  return {
    variant,
    atkApt: clampInt(raw.atkApt, 500, 2600, 1000),
    magApt: clampInt(raw.magApt, 500, 2600, 1000),
    hpApt: clampInt(raw.hpApt, 1000, 5200, 2200),
    spdApt: clampInt(raw.spdApt, 500, 2400, 1000),
    growth: clampFloat(raw.growth, 1.0, 1.5, 1.15, 3),
    skills,
  };
}

function sanitizePet(raw, idx) {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: `Invalid pet entry at index ${idx}` };
  }
  const speciesId = raw.speciesId;
  if (typeof speciesId !== 'string' || !SPECIES[speciesId]) {
    return { ok: false, error: `Invalid speciesId: ${String(speciesId)}` };
  }
  const id = typeof raw.id === 'string' && SAFE_ID_RE.test(raw.id) ? raw.id : `pet_san_${idx}`;
  const variant = typeof raw.variant === 'string' && VARIANTS[raw.variant] ? raw.variant : 'normal';
  const stage = clampInt(raw.stage, 1, 3, 1);
  const level = clampInt(raw.level, 1, MAX_LEVEL, 1);

  if (raw.skills !== undefined && !Array.isArray(raw.skills)) {
    return { ok: false, error: `Invalid skills for pet ${id}` };
  }
  const skillsRaw = Array.isArray(raw.skills) ? raw.skills : [];
  for (const s of skillsRaw) {
    if (typeof s !== 'string' || !SKILLS[s]) {
      return { ok: false, error: `Invalid skillId: ${String(s)}` };
    }
  }
  const skills = Array.from(new Set(skillsRaw)).slice(0, MAX_SKILLS);
  const lockedSkillId =
    typeof raw.lockedSkillId === 'string' && skills.includes(raw.lockedSkillId) ? raw.lockedSkillId : null;

  return {
    ok: true,
    pet: {
      id,
      speciesId,
      nickname: cleanNickname(raw.nickname, SPECIES[speciesId].nameZh),
      level,
      exp: clampInt(raw.exp, 0, 10000000, 0),
      stage,
      variant,
      atkApt: clampInt(raw.atkApt, 500, 2600, 1000),
      magApt: clampInt(raw.magApt, 500, 2600, 1000),
      hpApt: clampInt(raw.hpApt, 1000, 5200, 2200),
      spdApt: clampInt(raw.spdApt, 500, 2400, 1000),
      growth: clampFloat(raw.growth, 1.0, 1.5, 1.15, 3),
      skills: skills.length > 0 ? skills : [SPECIES[speciesId].starterSkills[0]],
      lockedSkillId,
      mood: clampInt(raw.mood, 0, 100, 80),
      hunger: clampInt(raw.hunger, 0, 100, 80),
      affection: clampInt(raw.affection, 0, 99999, 0),
      washCount: clampInt(raw.washCount, 0, 1000000, 0),
      washPity: clampInt(raw.washPity, 0, 10, 0),
      pendingWash: sanitizePendingWash(raw.pendingWash),
      createdAt: clampInt(raw.createdAt, 0, 9999999999999, Date.now()),
    },
  };
}

export function getUtf8ByteLength(text) {
  return new TextEncoder().encode(String(text || '')).length;
}

export function sanitizePetSave(rawSave) {
  if (!rawSave || typeof rawSave !== 'object' || Array.isArray(rawSave)) {
    return { ok: false, error: 'Save payload must be an object' };
  }
  const serialized = JSON.stringify(rawSave);
  if (getUtf8ByteLength(serialized) > MAX_SAVE_BYTES) {
    return { ok: false, error: 'Save payload exceeds 64KB limit' };
  }

  if (!Array.isArray(rawSave.pets) || rawSave.pets.length < MIN_PETS || rawSave.pets.length > MAX_PETS) {
    return { ok: false, error: `pets must contain ${MIN_PETS}-${MAX_PETS} entries` };
  }

  const pets = [];
  const seenIds = new Set();
  for (let i = 0; i < rawSave.pets.length; i += 1) {
    const res = sanitizePet(rawSave.pets[i], i);
    if (!res.ok) return { ok: false, error: res.error };
    if (seenIds.has(res.pet.id)) {
      res.pet.id = `${res.pet.id}_${i}`;
    }
    seenIds.add(res.pet.id);
    pets.push(res.pet);
  }

  const activePetId =
    typeof rawSave.activePetId === 'string' && seenIds.has(rawSave.activePetId)
      ? rawSave.activePetId
      : pets[0].id;

  const teamIds = Array.isArray(rawSave.teamIds)
    ? Array.from(new Set(rawSave.teamIds.filter((id) => typeof id === 'string' && seenIds.has(id)))).slice(0, MAX_TEAM_SIZE)
    : [activePetId];
  if (teamIds.length === 0) teamIds.push(activePetId);

  const books = {};
  if (rawSave.books && typeof rawSave.books === 'object' && !Array.isArray(rawSave.books)) {
    for (const [k, v] of Object.entries(rawSave.books)) {
      if (!SKILLS[k]) continue;
      const count = clampInt(v, 0, 9999, 0);
      if (count > 0) books[k] = count;
    }
  }

  const codexRaw = rawSave.codex && typeof rawSave.codex === 'object' ? rawSave.codex : {};
  const speciesCodex = Array.isArray(codexRaw.species)
    ? Array.from(new Set(codexRaw.species.filter((id) => SPECIES[id])))
    : [];
  const formsCodex = Array.isArray(codexRaw.forms)
    ? Array.from(
        new Set(
          codexRaw.forms.filter((f) => {
            if (typeof f !== 'string') return false;
            const [sp, st] = f.split(':');
            return Boolean(SPECIES[sp] && ['1', '2', '3'].includes(st));
          }),
        ),
      )
    : [];
  const variantsCodex = Array.isArray(codexRaw.variants)
    ? Array.from(new Set(codexRaw.variants.filter((v) => VARIANTS[v] && v !== 'normal')))
    : [];
  const claimedMilestones = Array.isArray(codexRaw.claimedMilestones)
    ? Array.from(new Set(codexRaw.claimedMilestones.filter((m) => VALID_MILESTONES.has(m))))
    : [];

  const eggRaw = rawSave.easterEgg && typeof rawSave.easterEgg === 'object' ? rawSave.easterEgg : {};
  const eggPages = Array.isArray(eggRaw.pages)
    ? Array.from(
        new Set(
          eggRaw.pages
            .filter((p) => typeof p === 'string')
            .map((p) => p.replace(/[\u0000-\u001F\u007F<>]/g, '').trim().slice(0, 120))
            .filter(Boolean),
        ),
      ).slice(0, MAX_EASTER_EGG_DAILY)
    : [];

  const now = Date.now();
  const sanitized = {
    version: SAVE_VERSION,
    pets,
    activePetId,
    teamIds,
    resources: {
      dew: clampInt(rawSave.resources?.dew, 0, MAX_RESOURCE, 0),
      stones: clampInt(rawSave.resources?.stones, 0, MAX_RESOURCE, 0),
      washPills: clampInt(rawSave.resources?.washPills, 0, MAX_RESOURCE, 0),
    },
    books,
    trial: {
      highestFloor: clampInt(rawSave.trial?.highestFloor, 0, MAX_FLOOR, 0),
      sweepDate: cleanDate(rawSave.trial?.sweepDate),
      sweepUsed: clampInt(rawSave.trial?.sweepUsed, 0, MAX_SWEEP_DAILY, 0),
    },
    checkin: {
      streak: clampInt(rawSave.checkin?.streak, 0, 7, 0),
      lastDate: cleanDate(rawSave.checkin?.lastDate),
    },
    codex: {
      species: speciesCodex,
      forms: formsCodex,
      variants: variantsCodex,
      claimedMilestones,
    },
    easterEgg: {
      date: cleanDate(eggRaw.date),
      count: clampInt(eggRaw.count, 0, MAX_EASTER_EGG_DAILY, 0),
      pages: eggPages,
    },
    interaction: {
      lastPatAt: clampInt(rawSave.interaction?.lastPatAt, 0, 9999999999999, 0),
    },
    lastHarvestAt: clampInt(rawSave.lastHarvestAt, 0, 9999999999999, now),
    updatedAt: clampInt(rawSave.updatedAt, 0, 9999999999999, now),
  };

  const activePet = pets.find((p) => p.id === activePetId) || pets[0];
  return {
    ok: true,
    save: sanitized,
    summary: {
      activeSpecies: SPECIES_IDS.includes(activePet.speciesId) ? activePet.speciesId : SPECIES_IDS[0],
      activeStage: activePet.stage,
      highestFloor: sanitized.trial.highestFloor,
      petCount: pets.length,
    },
  };
}
