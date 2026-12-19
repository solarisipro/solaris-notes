export type Lang = 'zh' | 'en';
export type CategoryKey = 'free-ai' | 'student-perks' | 'free-cloud' | 'oss-deals';
export type DealStatusKey = 'evergreen' | 'limited' | 'alert';
export type CardReqKey = 'no' | 'yes' | 'student';
export type ProductCtaKey = 'solaris-hub' | 'cultucore' | 'redditlead' | 'mv3-kit';

export const SITE = {
  brand: '云创元枢',
  brandEn: 'YunChuang',
  subBrand: '开源工具 · 实战指南',
  subBrandEn: 'Open Tech & Tools',
  siteUrl: 'https://solaris-sub.xyz',
  hubUrl: '/about/#studio',
  email: 'solaris.ipro@gmail.com',
  repo: 'solarisipro/solaris-notes',
  repoUrl: 'https://github.com/solarisipro/solaris-notes',
  author: {
    name: '云创元枢',
    nameEn: 'YunChuang',
    handle: '@solarisipro',
    roleZh: '开源工具 · 实战指南',
    roleEn: 'Open Tech & Tools',
  },
  copy: {
    zh: {
      title: '云创元枢 — 免费 AI 额度、开源工具与独立开发实战指南',
      description: '云创元枢专注官方免费 AI 模型与 API 额度、Vertex Bridge 免部署转换、高校开发者教育优惠、无服务器云架构与开源工具实战指南。',
      searchPlaceholder: '搜索免费 AI、API 额度、学生优惠或云架构…',
      allCategories: '全部',
      emptyTitle: '没有找到匹配的文章',
      emptyDesc: '换个关键词或切回全部分类试试。',
      openPermalink: '阅读全文',
      copyLink: '复制链接',
      copied: '已复制',
      close: '关闭',
      switchTranslation: 'Read in English',
      commentsHeading: '讨论与留言',
      commentsNote: '支持 Google 或邮箱验证码登录后发表，也可免登录填写昵称直接留言（由 Cloudflare D1 托管）。',
      backToFeed: '返回文章列表',
      ctaPrefix: '推荐工具',
      digestBadge: '深度速报',
      sourceNote: '整理自官方文档与实测记录，具体额度与条款请以官方页面实时说明为准。',
      sourceLink: '官方 / 原帖入口',
    },
    en: {
      title: 'YunChuang — Free AI Tiers, Open Tools & Developer Playbooks',
      description: 'Practical bilingual playbooks and free developer tools covering official AI quotas, Vertex Bridge, student discounts, serverless cloud stacks, and open-source alternatives.',
      searchPlaceholder: 'Search free AI tiers, API quotas, cloud stacks…',
      allCategories: 'All',
      emptyTitle: 'No matching guides',
      emptyDesc: 'Try another keyword or clear the active category filter.',
      openPermalink: 'Read guide',
      copyLink: 'Copy link',
      copied: 'Copied',
      close: 'Close',
      switchTranslation: '阅读中文版',
      commentsHeading: 'Discussion',
      commentsNote: 'Sign in with Google or email OTP, or post directly as a guest with a nickname (powered by Cloudflare D1).',
      backToFeed: 'Back to all guides',
      ctaPrefix: 'Featured Tool',
      digestBadge: 'Intel',
      sourceNote: 'Distilled from official docs and verified hands-on tests. Always confirm current terms on the official page.',
      sourceLink: 'Official / Source Link',
    },
  },
} as const;

export const CATEGORIES: Record<CategoryKey, { zh: string; en: string }> = {
  'free-ai': { zh: '免费 AI 额度', en: 'Free AI Tiers' },
  'student-perks': { zh: '学生与教育优惠', en: 'Student Perks' },
  'free-cloud': { zh: '免费云与开发资源', en: 'Free Cloud & Dev' },
  'oss-deals': { zh: '开源平替与降本方案', en: 'OSS & Deals' },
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
  nameEn?: string;
  href: string;
  badge: { zh: string; en: string };
  desc: { zh: string; en: string };
  ctaLabel: { zh: string; en: string };
}

export const PRODUCT_CTAS: Record<ProductCtaKey, ProductCtaInfo> = {
  'solaris-hub': {
    name: '云创元枢 · 免费工具台',
    nameEn: 'YunChuang Tools Hub',
    href: '/tools/',
    badge: { zh: '免费工具台', en: 'Tools Hub' },
    desc: {
      zh: '免部署将 GCP $300 转为标准 OpenAI Key（Vertex Bridge），并汇集 18 项官方免费 AI 额度索引与 Gemini 学生认证自检工具。',
      en: 'Turn GCP $300 into a standard OpenAI key with zero deployment (Vertex Bridge), plus 18 verified free AI tiers and the student troubleshooter.',
    },
    ctaLabel: { zh: '打开工具台', en: 'Open Tools Hub' },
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
