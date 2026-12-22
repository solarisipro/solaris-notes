/**
 * 《云枢灵宠》（Spirit Pets）核心数据字典与数值常量
 * 纯 ESM，前后端（Astro 浏览器端 / Cloudflare Pages Functions / Node 单测）通用。
 */

export const SAVE_VERSION = 1;
export const MAX_SAVE_BYTES = 65536;
export const MAX_PETS = 6;
export const MIN_PETS = 1;
export const MAX_SKILLS = 6;
export const MAX_LEVEL = 80;
export const MAX_TEAM_SIZE = 3;
export const MAX_RESOURCE = 100000000;
export const MAX_FLOOR = 9999;

export const MAX_OFFLINE_MS = 12 * 60 * 60 * 1000; // 12 小时
export const PET_HEAD_COOLDOWN_MS = 5000; // 摸头冷却 5 秒
export const WASH_PITY_LIMIT = 10; // 第 10 次洗髓必出珍品及以上或变异
export const MAX_SWEEP_DAILY = 10; // 每日扫荡上限
export const MAX_EASTER_EGG_DAILY = 5; // 每日阅读彩蛋上限
export const ADOPT_COST_STONES = 120;
export const FEED_COST_DEW = 15;
export const FEED_EXP_GAIN = 45;

export const SPECIES_LIST = [
  {
    id: 'bamboo_fox',
    nameZh: '墨竹小狐',
    nameEn: 'Ink Bamboo Fox',
    roleZh: '高攻高敏',
    roleEn: 'High ATK & SPD',
    personalityZh: '傲娇机灵',
    personalityEn: 'Tsundere & Witty',
    stages: {
      1: { zh: '幼狐', en: 'Fox Kit' },
      2: { zh: '青竹灵狐', en: 'Bamboo Spirit Fox' },
      3: { zh: '九尾天枢狐', en: 'Nine-Tail Pivot Fox' },
    },
    aptBias: { atk: 1.08, mag: 0.96, hp: 0.94, spd: 1.08 },
    starterSkills: ['combo', 'agility'],
    primaryType: 'atk',
  },
  {
    id: 'celadon_dragon',
    nameZh: '青瓷龙崽',
    nameEn: 'Celadon Wyrmling',
    roleZh: '均衡高法',
    roleEn: 'Balanced & High MAG',
    personalityZh: '呆萌认真',
    personalityEn: 'Earnest & Adorable',
    stages: {
      1: { zh: '青瓷幼龙', en: 'Celadon Hatchling' },
      2: { zh: '苍岚蛟龙', en: 'Mist Azure Drake' },
      3: { zh: '云枢应龙', en: 'Cloud Pivot Dragon' },
    },
    aptBias: { atk: 0.98, mag: 1.1, hp: 1.02, spd: 0.98 },
    starterSkills: ['mag_combo', 'wisdom'],
    primaryType: 'mag',
  },
  {
    id: 'cinnabar_koi',
    nameZh: '朱砂锦鲤',
    nameEn: 'Cinnabar Koi',
    roleZh: '高体续航',
    roleEn: 'High HP & Sustain',
    personalityZh: '佛系锦鲤',
    personalityEn: 'Zen & Lucky',
    stages: {
      1: { zh: '朱砂鱼宝', en: 'Cinnabar Fry' },
      2: { zh: '跃门灵鲤', en: 'Gate-Leaping Koi' },
      3: { zh: '鎏金鲲灵', en: 'Gilded Kun Spirit' },
    },
    aptBias: { atk: 0.92, mag: 1.02, hp: 1.14, spd: 0.95 },
    starterSkills: ['lifesteal', 'lucky'],
    primaryType: 'mag',
  },
  {
    id: 'spirit_sparrow',
    nameZh: '云端竹雀',
    nameEn: 'Cloud Bamboo Finch',
    roleZh: '极速暴击',
    roleEn: 'Max SPD & Crit',
    personalityZh: '话痨热情',
    personalityEn: 'Chatty & Cheerful',
    stages: {
      1: { zh: '团雀雏', en: 'Chubby Chick' },
      2: { zh: '翠羽灵雀', en: 'Jade-Plume Finch' },
      3: { zh: '青鸾星使', en: 'Azure Star Phoenix' },
    },
    aptBias: { atk: 1.04, mag: 0.96, hp: 0.9, spd: 1.14 },
    starterSkills: ['crit', 'agility'],
    primaryType: 'atk',
  },
];

export const SPECIES = Object.fromEntries(SPECIES_LIST.map((s) => [s.id, s]));
export const SPECIES_IDS = SPECIES_LIST.map((s) => s.id);

export const EVOLUTION_STAGES = {
  1: { stage: 1, minLevel: 1, multiplier: 1.0, costDew: 0, costStones: 0, costWashPills: 0 },
  2: { stage: 2, minLevel: 20, multiplier: 1.18, costDew: 260, costStones: 120, costWashPills: 0 },
  3: { stage: 3, minLevel: 50, multiplier: 1.4, costDew: 900, costStones: 480, costWashPills: 3 },
};

export const VARIANTS = {
  normal: {
    id: 'normal',
    nameZh: '常规',
    nameEn: 'Normal',
    aptCapBonus: 1.0,
    washRate: 0.92,
  },
  jade_ink: {
    id: 'jade_ink',
    nameZh: '变异·墨玉',
    nameEn: 'Variant · Jade Ink',
    aptCapBonus: 1.1,
    washRate: 0.06,
  },
  gilded_seal: {
    id: 'gilded_seal',
    nameZh: '珍稀变异·朱砂鎏金',
    nameEn: 'Rare · Gilded Cinnabar',
    aptCapBonus: 1.15,
    washRate: 0.02,
  },
};
export const VARIANT_IDS = Object.keys(VARIANTS);

export const BASE_APT_RANGES = {
  atkApt: { min: 800, max: 1600 },
  magApt: { min: 800, max: 1600 },
  hpApt: { min: 1500, max: 3500 },
  spdApt: { min: 800, max: 1500 },
  growth: { min: 1.05, max: 1.3 },
};

export const GRADES = {
  common: { id: 'common', nameZh: '普通', nameEn: 'Common', minScore: 0 },
  fine: { id: 'fine', nameZh: '良品', nameEn: 'Fine', minScore: 68 },
  rare: { id: 'rare', nameZh: '珍品', nameEn: 'Rare', minScore: 80 },
  mythic: { id: 'mythic', nameZh: '极品神兽', nameEn: 'Mythic', minScore: 92 },
};

/** 16 个经典梦幻风双语技能（普通 + 高级） */
export const SKILLS_LIST = [
  { id: 'combo', tier: 1, group: 'combo', nameZh: '连击', nameEn: 'Double Strike', descZh: '普攻 35% 概率追加二连击', descEn: '35% chance to strike twice on basic attack', scoreBonus: 3 },
  { id: 'combo_adv', tier: 2, group: 'combo', nameZh: '高级连击', nameEn: 'Adv. Double Strike', descZh: '普攻 55% 概率追加二连击', descEn: '55% chance to strike twice on basic attack', scoreBonus: 6 },
  { id: 'crit', tier: 1, group: 'crit', nameZh: '必杀', nameEn: 'Critical', descZh: '物理暴击率 +15%', descEn: 'Physical crit rate +15%', scoreBonus: 3 },
  { id: 'crit_adv', tier: 2, group: 'crit', nameZh: '高级必杀', nameEn: 'Adv. Critical', descZh: '物理暴击率 +28%', descEn: 'Physical crit rate +28%', scoreBonus: 6 },
  { id: 'mag_combo', tier: 1, group: 'mag_combo', nameZh: '法术连击', nameEn: 'Spell Echo', descZh: '法术 25% 概率追加 60% 伤害', descEn: '25% chance for spells to echo at 60% power', scoreBonus: 3 },
  { id: 'mag_combo_adv', tier: 2, group: 'mag_combo', nameZh: '高级法连', nameEn: 'Adv. Spell Echo', descZh: '法术 40% 概率追加 75% 伤害', descEn: '40% chance for spells to echo at 75% power', scoreBonus: 6 },
  { id: 'lifesteal', tier: 1, group: 'lifesteal', nameZh: '吸血', nameEn: 'Life Drain', descZh: '攻击回复伤害的 18% 生命', descEn: 'Heal 18% of damage dealt', scoreBonus: 3 },
  { id: 'lifesteal_adv', tier: 2, group: 'lifesteal', nameZh: '高级吸血', nameEn: 'Adv. Life Drain', descZh: '攻击回复伤害的 30% 生命', descEn: 'Heal 30% of damage dealt', scoreBonus: 6 },
  { id: 'revive', tier: 2, group: 'revive', nameZh: '神佑复生', nameEn: 'Divine Revive', descZh: '致死时 28% 概率 60% 血复活（限1次）', descEn: '28% chance to revive at 60% HP once', scoreBonus: 7 },
  { id: 'agility', tier: 1, group: 'agility', nameZh: '敏捷', nameEn: 'Agility', descZh: '速度 +10%', descEn: 'Speed +10%', scoreBonus: 3 },
  { id: 'agility_adv', tier: 2, group: 'agility', nameZh: '高级敏捷', nameEn: 'Adv. Agility', descZh: '速度 +20%', descEn: 'Speed +20%', scoreBonus: 6 },
  { id: 'wisdom', tier: 1, group: 'wisdom', nameZh: '慧根', nameEn: 'Arcane Root', descZh: '法术伤害 +15%', descEn: 'Spell damage +15%', scoreBonus: 3 },
  { id: 'lucky', tier: 1, group: 'lucky', nameZh: '幸运', nameEn: 'Fortune', descZh: '降低 18% 被暴击概率', descEn: 'Reduce incoming crit chance by 18%', scoreBonus: 3 },
  { id: 'thorns', tier: 1, group: 'thorns', nameZh: '反震', nameEn: 'Thorn Echo', descZh: '受击 25% 概率反弹 30% 伤害', descEn: '25% chance to reflect 30% damage', scoreBonus: 3 },
  { id: 'might', tier: 1, group: 'might', nameZh: '强力', nameEn: 'Might', descZh: '物理攻击 +12%', descEn: 'Physical ATK +12%', scoreBonus: 3 },
  { id: 'spirit_aura', tier: 1, group: 'spirit_aura', nameZh: '灵动', nameEn: 'Spirit Aura', descZh: '防御 +12%，每回合微弱回血', descEn: 'DEF +12%, slight HP regen each round', scoreBonus: 4 },
];

export const SKILLS = Object.fromEntries(SKILLS_LIST.map((s) => [s.id, s]));
export const SKILL_IDS = SKILLS_LIST.map((s) => s.id);
export const COMMON_SKILL_IDS = SKILLS_LIST.filter((s) => s.tier === 1).map((s) => s.id);
export const ADV_SKILL_IDS = SKILLS_LIST.filter((s) => s.tier === 2).map((s) => s.id);

/** 开新格梯度概率（key = 当前技能数量） */
export const BOOK_OPEN_SLOT_RATES = {
  1: 0.7,
  2: 0.5,
  3: 0.35,
  4: 0.2,
  5: 0.12,
};

/** 7 日循环签到奖励 */
export const DAILY_CHECKIN_REWARDS = [
  { day: 1, dew: 120, stones: 40, washPills: 0, bookTier: 0 },
  { day: 2, dew: 150, stones: 50, washPills: 1, bookTier: 0 },
  { day: 3, dew: 180, stones: 70, washPills: 1, bookTier: 1 },
  { day: 4, dew: 220, stones: 80, washPills: 1, bookTier: 0 },
  { day: 5, dew: 260, stones: 100, washPills: 2, bookTier: 0 },
  { day: 6, dew: 300, stones: 120, washPills: 2, bookTier: 1 },
  { day: 7, dew: 420, stones: 180, washPills: 3, bookTier: 2 },
];

/** 试炼 Boss 模板 */
export const TRIAL_BOSS_TEMPLATES = [
  { id: 'bamboo_golem', nameZh: '竹影傀儡', nameEn: 'Bamboo Golem', speciesId: 'celadon_dragon' },
  { id: 'ink_fox_fiend', nameZh: '墨雾狐妖', nameEn: 'Ink-Mist Fox Fiend', speciesId: 'bamboo_fox' },
  { id: 'thunder_beast', nameZh: '雷云石兽', nameEn: 'Thunder Stone Beast', speciesId: 'spirit_sparrow' },
  { id: 'azure_warden', nameZh: '镇塔青煞', nameEn: 'Tower Azure Warden', speciesId: 'cinnabar_koi' },
];

export const TRIAL_MINION_TEMPLATES = [
  { nameZh: '青竹精', nameEn: 'Bamboo Sprite', speciesId: 'bamboo_fox' },
  { nameZh: '墨烟灵', nameEn: 'Ink Wisp', speciesId: 'celadon_dragon' },
  { nameZh: '朱叶雀', nameEn: 'Red-Leaf Finch', speciesId: 'spirit_sparrow' },
  { nameZh: '溪灯鲤', nameEn: 'Lantern Carp', speciesId: 'cinnabar_koi' },
];

/** 图鉴收集里程碑奖励 */
export const CODEX_MILESTONES = [
  {
    id: 'species_2',
    type: 'species',
    target: 2,
    titleZh: '双灵相伴（解锁 2 种物种）',
    titleEn: 'Twin Spirits (2 species)',
    reward: { dew: 150, stones: 60, washPills: 1, bookTier: 0 },
  },
  {
    id: 'species_4',
    type: 'species',
    target: 4,
    titleZh: '四象齐聚（解锁 4 种物种）',
    titleEn: 'Four Guardians (4 species)',
    reward: { dew: 320, stones: 140, washPills: 3, bookTier: 1 },
  },
  {
    id: 'forms_6',
    type: 'forms',
    target: 6,
    titleZh: '灵脉通透（解锁 6 种形态）',
    titleEn: 'Awakened Forms (6 forms)',
    reward: { dew: 400, stones: 180, washPills: 3, bookTier: 2 },
  },
  {
    id: 'variant_1',
    type: 'variants',
    target: 1,
    titleZh: '异色初现（解锁 1 种变异）',
    titleEn: 'First Variant (1 variant)',
    reward: { dew: 300, stones: 160, washPills: 2, bookTier: 2 },
  },
  {
    id: 'forms_12',
    type: 'forms',
    target: 12,
    titleZh: '万象归宗（集齐 12 种形态）',
    titleEn: 'Grand Codex (All 12 forms)',
    reward: { dew: 900, stones: 400, washPills: 6, bookTier: 2 },
  },
];

export function expForNextLevel(level) {
  const lv = Math.max(1, Math.min(MAX_LEVEL, Math.floor(Number(level) || 1)));
  if (lv >= MAX_LEVEL) return 0;
  return Math.round(50 + lv * 22 + Math.pow(lv, 1.35) * 4);
}
