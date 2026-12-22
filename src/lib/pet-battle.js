/**
 * 竹林幻境：纯函数自动回合试炼战斗引擎
 * 完整支持：连击 / 高级连击 / 必杀 / 高级必杀 / 法连 / 高级法连 / 吸血 / 高级吸血 /
 *           神佑复生 / 敏捷 / 高级敏捷 / 慧根 / 幸运 / 反震 / 强力 / 灵动
 */

import {
  SKILLS,
  SKILL_IDS,
  COMMON_SKILL_IDS,
  ADV_SKILL_IDS,
  TRIAL_BOSS_TEMPLATES,
  TRIAL_MINION_TEMPLATES,
  MAX_FLOOR,
} from './pet-data.js';
import { computePetStats } from './pet-engine.js';

function rand(rng) {
  const v = typeof rng === 'function' ? Number(rng()) : Math.random();
  return Number.isFinite(v) ? Math.min(0.999999, Math.max(0, v)) : Math.random();
}

function pick(arr, rng) {
  return arr[Math.floor(rand(rng) * arr.length)];
}

function clampFloor(floor) {
  const f = Math.floor(Number(floor) || 1);
  return Math.max(1, Math.min(MAX_FLOOR, f));
}

export function generateTrialEnemies(floor) {
  const f = clampFloor(floor);
  const isBoss = f % 5 === 0;
  const scale = 1 + (f - 1) * 0.14 + Math.pow(f, 1.12) * 0.03;

  const baseHp = Math.round(180 * scale);
  const baseAtk = Math.round(38 * scale);
  const baseMag = Math.round(36 * scale);
  const baseDef = Math.round(18 * scale);
  const baseSpd = Math.round(28 + f * 2.2);

  if (isBoss) {
    const bossIdx = (Math.floor(f / 5) - 1) % TRIAL_BOSS_TEMPLATES.length;
    const bossTpl = TRIAL_BOSS_TEMPLATES[bossIdx];
    const guardCount = f >= 15 ? 2 : 1;
    const enemies = [
      {
        uid: `enemy_boss_${f}`,
        nameZh: bossTpl.nameZh,
        nameEn: bossTpl.nameEn,
        speciesId: bossTpl.speciesId,
        isBoss: true,
        maxHp: Math.round(baseHp * 2.15),
        hp: Math.round(baseHp * 2.15),
        atk: Math.round(baseAtk * 1.38),
        mag: Math.round(baseMag * 1.38),
        def: Math.round(baseDef * 1.25),
        spd: Math.round(baseSpd * 1.12),
        primaryType: bossIdx % 2 === 0 ? 'atk' : 'mag',
        skills: f >= 20 ? ['crit', 'thorns', 'spirit_aura'] : f >= 10 ? ['crit', 'thorns'] : ['might'],
      },
    ];
    for (let i = 0; i < guardCount; i += 1) {
      const mTpl = TRIAL_MINION_TEMPLATES[(f + i) % TRIAL_MINION_TEMPLATES.length];
      enemies.push({
        uid: `enemy_guard_${f}_${i}`,
        nameZh: `${mTpl.nameZh}·护卫`,
        nameEn: `${mTpl.nameEn} Guard`,
        speciesId: mTpl.speciesId,
        isBoss: false,
        maxHp: Math.round(baseHp * 0.92),
        hp: Math.round(baseHp * 0.92),
        atk: Math.round(baseAtk * 0.9),
        mag: Math.round(baseMag * 0.9),
        def: Math.round(baseDef * 0.9),
        spd: Math.round(baseSpd * (0.95 + i * 0.05)),
        primaryType: i % 2 === 0 ? 'atk' : 'mag',
        skills: f >= 15 ? ['lucky'] : [],
      });
    }
    return enemies;
  }

  const count = f >= 12 ? 3 : f >= 4 ? 2 : 1;
  const enemies = [];
  for (let i = 0; i < count; i += 1) {
    const mTpl = TRIAL_MINION_TEMPLATES[(f + i) % TRIAL_MINION_TEMPLATES.length];
    const unitScale = count === 1 ? 1.15 : count === 2 ? 0.9 : 0.76;
    enemies.push({
      uid: `enemy_${f}_${i}`,
      nameZh: `${mTpl.nameZh}`,
      nameEn: `${mTpl.nameEn}`,
      speciesId: mTpl.speciesId,
      isBoss: false,
      maxHp: Math.round(baseHp * unitScale),
      hp: Math.round(baseHp * unitScale),
      atk: Math.round(baseAtk * unitScale),
      mag: Math.round(baseMag * unitScale),
      def: Math.round(baseDef * unitScale),
      spd: Math.round(baseSpd * (0.9 + i * 0.06)),
      primaryType: (f + i) % 2 === 0 ? 'atk' : 'mag',
      skills: f >= 8 && i === 0 ? ['agility'] : [],
    });
  }
  return enemies;
}

function buildCombatantFromPet(pet) {
  const stats = computePetStats(pet);
  const skills = Array.isArray(pet.skills) ? pet.skills.filter((s) => SKILLS[s]) : [];
  const primaryType = stats.mag > stats.atk ? 'mag' : 'atk';
  return {
    uid: pet.id,
    side: 'ally',
    nameZh: pet.nickname || pet.speciesId,
    nameEn: pet.nickname || pet.speciesId,
    speciesId: pet.speciesId,
    stage: pet.stage || 1,
    variant: pet.variant || 'normal',
    isBoss: false,
    maxHp: stats.hp,
    hp: stats.hp,
    atk: stats.atk,
    mag: stats.mag,
    def: stats.def,
    spd: stats.spd,
    primaryType,
    skills,
    reviveUsed: false,
  };
}

function buildCombatantFromEnemy(enemy) {
  return {
    ...enemy,
    side: 'enemy',
    stage: enemy.isBoss ? 3 : 1,
    variant: enemy.isBoss ? 'jade_ink' : 'normal',
    skills: Array.isArray(enemy.skills) ? enemy.skills : [],
    reviveUsed: false,
  };
}

function hasSkill(unit, id) {
  return unit.skills.includes(id);
}

function applyDamage(attacker, target, rawDamage, isCrit, attackType, events, round, rng) {
  const dmg = Math.max(1, Math.round(rawDamage));
  target.hp = Math.max(0, target.hp - dmg);
  const flags = [];
  if (isCrit) flags.push('crit');

  // 吸血
  let healAmount = 0;
  const drainRate = hasSkill(attacker, 'lifesteal_adv') ? 0.3 : hasSkill(attacker, 'lifesteal') ? 0.18 : 0;
  if (drainRate > 0 && attacker.hp > 0 && attacker.hp < attacker.maxHp) {
    healAmount = Math.max(1, Math.round(dmg * drainRate));
    attacker.hp = Math.min(attacker.maxHp, attacker.hp + healAmount);
    flags.push('lifesteal');
  }

  // 反震（受击反弹）
  let reflectAmount = 0;
  if (hasSkill(target, 'thorns') && rand(rng) < 0.25 && attacker.hp > 0) {
    reflectAmount = Math.max(1, Math.round(dmg * 0.3));
    attacker.hp = Math.max(0, attacker.hp - reflectAmount);
    flags.push('thorns');
  }

  // 神佑复生
  let revived = false;
  if (target.hp === 0 && hasSkill(target, 'revive') && !target.reviveUsed && rand(rng) < 0.28) {
    target.reviveUsed = true;
    target.hp = Math.max(1, Math.round(target.maxHp * 0.6));
    revived = true;
    flags.push('revive');
  }

  events.push({
    round,
    type: attackType,
    attackerId: attacker.uid,
    attackerName: attacker.nameZh,
    attackerSide: attacker.side,
    targetId: target.uid,
    targetName: target.nameZh,
    targetSide: target.side,
    damage: dmg,
    heal: healAmount,
    reflect: reflectAmount,
    revived,
    flags,
    targetHpAfter: target.hp,
    attackerHpAfter: attacker.hp,
  });

  if (attacker.hp === 0 && hasSkill(attacker, 'revive') && !attacker.reviveUsed && rand(rng) < 0.28) {
    attacker.reviveUsed = true;
    attacker.hp = Math.max(1, Math.round(attacker.maxHp * 0.6));
    events.push({
      round,
      type: 'revive',
      attackerId: attacker.uid,
      attackerName: attacker.nameZh,
      attackerSide: attacker.side,
      targetId: attacker.uid,
      targetName: attacker.nameZh,
      targetSide: attacker.side,
      damage: 0,
      heal: attacker.hp,
      reflect: 0,
      revived: true,
      flags: ['revive'],
      targetHpAfter: attacker.hp,
      attackerHpAfter: attacker.hp,
    });
  }
}

export function rollSkillBookDrop(isBoss, floor, rng = Math.random) {
  if (isBoss) {
    const advChance = Math.min(0.65, 0.35 + floor * 0.005);
    return rand(rng) < advChance ? pick(ADV_SKILL_IDS, rng) : pick(COMMON_SKILL_IDS, rng);
  }
  const dropChance = Math.min(0.35, 0.14 + floor * 0.004);
  if (rand(rng) < dropChance) {
    const advChance = Math.min(0.25, 0.05 + floor * 0.003);
    return rand(rng) < advChance ? pick(ADV_SKILL_IDS, rng) : pick(COMMON_SKILL_IDS, rng);
  }
  return null;
}

export function computeTrialRewards(floor, won, rng = Math.random) {
  const f = clampFloor(floor);
  const isBoss = f % 5 === 0;
  if (!won) {
    return {
      dew: Math.round(20 + f * 3),
      stones: Math.round(5 + f),
      washPills: 0,
      books: [],
      exp: Math.round(18 + f * 4),
    };
  }
  const books = [];
  const drop = rollSkillBookDrop(isBoss, f, rng);
  if (drop && SKILL_IDS.includes(drop)) books.push(drop);
  return {
    dew: Math.round((isBoss ? 140 : 65) + f * (isBoss ? 18 : 10)),
    stones: Math.round((isBoss ? 80 : 30) + f * (isBoss ? 10 : 5)),
    washPills: isBoss ? 2 : f % 2 === 0 ? 1 : 0,
    books,
    exp: Math.round((isBoss ? 110 : 55) + f * 12),
  };
}

export function simulateTrialBattle(team, floor, rng = Math.random) {
  const f = clampFloor(floor);
  const isBoss = f % 5 === 0;
  const allies = (Array.isArray(team) ? team : []).slice(0, 3).map(buildCombatantFromPet);
  const enemies = generateTrialEnemies(f).map(buildCombatantFromEnemy);

  const teamSnapshot = allies.map((u) => ({
    uid: u.uid,
    nameZh: u.nameZh,
    nameEn: u.nameEn,
    speciesId: u.speciesId,
    stage: u.stage,
    variant: u.variant,
    maxHp: u.maxHp,
    spd: u.spd,
  }));
  const enemySnapshot = enemies.map((u) => ({
    uid: u.uid,
    nameZh: u.nameZh,
    nameEn: u.nameEn,
    speciesId: u.speciesId,
    stage: u.stage,
    variant: u.variant,
    isBoss: u.isBoss,
    maxHp: u.maxHp,
    spd: u.spd,
  }));

  const events = [];
  const maxRounds = 15;
  let round = 0;

  while (round < maxRounds) {
    const aliveAllies = allies.filter((u) => u.hp > 0);
    const aliveEnemies = enemies.filter((u) => u.hp > 0);
    if (aliveAllies.length === 0 || aliveEnemies.length === 0) break;

    round += 1;

    for (const unit of [...aliveAllies, ...aliveEnemies]) {
      if (hasSkill(unit, 'spirit_aura') && unit.hp > 0 && unit.hp < unit.maxHp) {
        const regen = Math.max(1, Math.round(unit.maxHp * 0.04));
        unit.hp = Math.min(unit.maxHp, unit.hp + regen);
        events.push({
          round,
          type: 'regen',
          attackerId: unit.uid,
          attackerName: unit.nameZh,
          attackerSide: unit.side,
          targetId: unit.uid,
          targetName: unit.nameZh,
          targetSide: unit.side,
          damage: 0,
          heal: regen,
          reflect: 0,
          revived: false,
          flags: ['spirit_aura'],
          targetHpAfter: unit.hp,
          attackerHpAfter: unit.hp,
        });
      }
    }

    const order = [...allies, ...enemies]
      .filter((u) => u.hp > 0)
      .sort((a, b) => {
        if (b.spd !== a.spd) return b.spd - a.spd;
        if (a.side !== b.side) return a.side === 'ally' ? -1 : 1;
        return 0;
      });

    for (const actor of order) {
      if (actor.hp <= 0) continue;
      const foes = (actor.side === 'ally' ? enemies : allies).filter((u) => u.hp > 0);
      if (foes.length === 0) break;
      const target = foes[Math.floor(rand(rng) * foes.length)];

      const isMag = actor.primaryType === 'mag';
      if (isMag) {
        const wisdomMult = hasSkill(actor, 'wisdom') ? 1.15 : 1;
        const variance = 0.92 + rand(rng) * 0.16;
        const baseDmg = (actor.mag * 1.12 - target.def * 0.35) * wisdomMult * variance;
        applyDamage(actor, target, baseDmg, false, 'spell', events, round, rng);

        const echoChance = hasSkill(actor, 'mag_combo_adv') ? 0.4 : hasSkill(actor, 'mag_combo') ? 0.25 : 0;
        const echoMult = hasSkill(actor, 'mag_combo_adv') ? 0.75 : 0.6;
        if (echoChance > 0 && actor.hp > 0 && target.hp > 0 && rand(rng) < echoChance) {
          applyDamage(actor, target, baseDmg * echoMult, false, 'mag_combo', events, round, rng);
        }
      } else {
        const variance = 0.92 + rand(rng) * 0.16;
        let critRate = 0.08;
        if (hasSkill(actor, 'crit_adv')) critRate += 0.28;
        else if (hasSkill(actor, 'crit')) critRate += 0.15;
        if (hasSkill(target, 'lucky')) critRate -= 0.18;
        critRate = Math.max(0.02, critRate);

        const isCrit = rand(rng) < critRate;
        const baseDmg = (actor.atk * 1.15 - target.def * 0.42) * variance * (isCrit ? 1.75 : 1);
        applyDamage(actor, target, baseDmg, isCrit, 'attack', events, round, rng);

        const comboChance = hasSkill(actor, 'combo_adv') ? 0.55 : hasSkill(actor, 'combo') ? 0.35 : 0;
        if (comboChance > 0 && actor.hp > 0 && target.hp > 0 && rand(rng) < comboChance) {
          const isCrit2 = rand(rng) < critRate;
          const comboDmg = (actor.atk * 1.0 - target.def * 0.42) * (0.92 + rand(rng) * 0.16) * (isCrit2 ? 1.75 : 1);
          applyDamage(actor, target, comboDmg, isCrit2, 'combo', events, round, rng);
        }
      }
    }
  }

  const alliesAlive = allies.some((u) => u.hp > 0);
  const enemiesAlive = enemies.some((u) => u.hp > 0);
  const won = alliesAlive && !enemiesAlive;
  const rewards = computeTrialRewards(f, won, rng);

  return {
    won,
    floor: f,
    isBoss,
    rounds: round,
    events,
    rewards,
    teamSnapshot,
    enemySnapshot,
  };
}
