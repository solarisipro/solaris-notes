export type Lang = 'zh' | 'en';
export type CategoryKey = 'free-ai' | 'student-perks' | 'free-cloud' | 'oss-deals';
export type DealStatusKey = 'evergreen' | 'limited' | 'alert';
export type CardReqKey = 'no' | 'yes' | 'student';
export type ProductCtaKey = 'solaris-hub' | 'cultucore' | 'redditlead' | 'mv3-kit';

export const SITE = {
  brand: 'Solaris Labs',
  subBrand: 'Notes',
  siteUrl: 'https://notes.solaris-sub.xyz',
  hubUrl: 'https://www.solaris-sub.xyz',
  email: 'solaris.ipro@gmail.com',
  repo: 'solarisipro/solaris-notes',
  repoUrl: 'https://github.com/solarisipro/solaris-notes',
  author: {
    name: 'Solaris Labs',
    handle: '@solarisipro',
    roleZh: 'AI & 开发者白嫖情报站',
    roleEn: 'Free AI Tiers & Dev Perks',
  },
  copy: {
    zh: {
      title: 'Solaris Notes — AI & 开发者白嫖情报站',
      description: '专注免费 AI 模型与 API 额度、学生与教育优惠、免费云服务与开源平替实操攻略，附白嫖总榜与认证自检工具。',
      searchPlaceholder: '搜索免费 AI、API 额度、学生优惠或云资源…',
      allCategories: '全部',
      emptyTitle: '没有找到匹配的情报',
      emptyDesc: '换个关键词或切回全部分类试试。',
      openPermalink: '阅读全文',
      copyLink: '复制链接',
      copied: '已复制',
      close: '关闭',
      switchTranslation: 'Read in English',
      commentsHeading: '讨论与留言',
      commentsNote: '使用 GitHub 账号登录后即可评论（基于 GitHub Discussions）。',
      backToFeed: '返回情报首页',
      ctaPrefix: '关联工具',
      digestBadge: '最新情报',
      sourceNote: '整理自官方渠道或高赞社区实测，请以官方页面实时规则为准。',
      sourceLink: '官方 / 原帖入口',
    },
    en: {
      title: 'Solaris Notes — Free AI Tiers, Dev Perks & Practical Guides',
      description: 'Curated free AI model & API quotas, student discounts, always-free cloud infrastructure, and open-source alternatives with interactive tools.',
      searchPlaceholder: 'Search free AI tiers, API quotas, student perks…',
      allCategories: 'All',
      emptyTitle: 'No matching guides',
      emptyDesc: 'Try another keyword or clear the active category filter.',
      openPermalink: 'Read guide',
      copyLink: 'Copy link',
      copied: 'Copied',
      close: 'Close',
      switchTranslation: '阅读中文版',
      commentsHeading: 'Discussion',
      commentsNote: 'Sign in with GitHub to leave a comment (powered by GitHub Discussions).',
      backToFeed: 'Back to all guides',
      ctaPrefix: 'Related Tool',
      digestBadge: 'Intel',
      sourceNote: 'Distilled from official docs and verified community reports. Always verify current terms on the official page.',
      sourceLink: 'Official / Source Link',
    },
  },
} as const;

export const CATEGORIES: Record<CategoryKey, { zh: string; en: string }> = {
  'free-ai': { zh: '免费 AI 额度', en: 'Free AI Tiers' },
  'student-perks': { zh: '学生与教育优惠', en: 'Student Perks' },
  'free-cloud': { zh: '免费云与开发资源', en: 'Free Cloud & Dev' },
  'oss-deals': { zh: '开源平替与省钱攻略', en: 'OSS & Deals' },
};

export const DEAL_STATUS_LABELS: Record<DealStatusKey, { zh: string; en: string }> = {
  evergreen: { zh: '长期有效', en: 'Evergreen' },
  limited: { zh: '限时截止', en: 'Limited Time' },
  alert: { zh: '变动提醒', en: 'Policy Alert' },
};

export const CARD_REQ_LABELS: Record<CardReqKey, { zh: string; en: string }> = {
  no: { zh: '免绑卡', en: 'No Card' },
  yes: { zh: '需绑卡', en: 'Card Required' },
  student: { zh: '学生专属', en: 'Student Only' },
};

export interface ProductCtaInfo {
  name: string;
  href: string;
  badge: { zh: string; en: string };
  desc: { zh: string; en: string };
  ctaLabel: { zh: string; en: string };
}

export const PRODUCT_CTAS: Record<ProductCtaKey, ProductCtaInfo> = {
  'solaris-hub': {
    name: 'Solaris Labs',
    href: 'https://www.solaris-sub.xyz',
    badge: { zh: '工作室官网', en: 'Studio Hub' },
    desc: {
      zh: '查看 Solaris Labs 旗下的全部独立开发产品、API 与效率工具。',
      en: 'Explore all indie software products, APIs, and developer tools built by Solaris Labs.',
    },
    ctaLabel: { zh: '访问官网', en: 'Visit Hub' },
  },
  cultucore: {
    name: 'CultuCore',
    href: 'https://cultucore.solaris-sub.xyz',
    badge: { zh: 'Live API', en: 'Live API' },
    desc: {
      zh: '中英双语东方幻想世界观与游戏资产生成 API，支持导出至 Godot、Unity 与 Unreal。',
      en: 'Bilingual oriental-fantasy lore & game-asset REST API with exports for Godot, Unity & Unreal.',
    },
    ctaLabel: { zh: '了解 CultuCore', en: 'Explore CultuCore' },
  },
  redditlead: {
    name: 'RedditLead',
    href: 'https://reddit-lead-seven.vercel.app',
    badge: { zh: 'Chrome MV3', en: 'Chrome MV3' },
    desc: {
      zh: '面向出海开发者的 Reddit 高意向对话发现与 AI 辅助回复插件。',
      en: 'Social listening and AI reply copilot for Reddit — spot high-intent threads without manual scrolling.',
    },
    ctaLabel: { zh: '查看 RedditLead', en: 'Visit RedditLead' },
  },
  'mv3-kit': {
    name: 'Chrome Extension Starter Kit',
    href: 'https://redditlead.lemonsqueezy.com',
    badge: { zh: 'Starter Kit', en: 'Starter Kit' },
    desc: {
      zh: '生产级 Manifest V3 浏览器插件脚手架，内置鉴权、消息通信与过审模板。',
      en: 'Production-ready Manifest V3 scaffold with auth, messaging, build setup, and store-review templates.',
    },
    ctaLabel: { zh: '获取模板', en: 'Get the Kit' },
  },
};

export const GISCUS = {
  repo: 'solarisipro/solaris-notes',
  repoId: 'R_kgDOWJoR7Q',
  category: 'Announcements',
  categoryId: 'DIC_kwDOWJoR7c4DM2zN',
  mapping: 'specific',
  strict: '0',
  reactionsEnabled: '1',
  emitMetadata: '0',
  inputPosition: 'top',
  theme: 'light',
} as const;

export const ADSENSE = {
  publisherId: 'pub-2307390395908258',
  client: 'ca-pub-2307390395908258',
  // 留空时仅挂载所有权校验脚本；等 AdSense 过审后填入广告单元 slot ID 即自动在详情页/总榜页/工具页展示
  slots: {
    noteTop: '',
    noteBottom: '',
    toolBottom: '',
    directoryMid: '',
  },
} as const;
