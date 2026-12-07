export type Lang = 'zh' | 'en';
export type CategoryKey = 'ai-workflow' | 'indie-dev' | 'growth' | 'postmortem';
export type ProductCtaKey = 'solaris-hub' | 'cultucore' | 'redditlead' | 'mv3-kit';

export const SITE = {
  brand: 'Solaris Labs',
  subBrand: 'Notes',
  siteUrl: 'https://notes.solaris-sub.xyz',
  hubUrl: 'https://hub.solaris-sub.xyz',
  email: 'solaris.ipro@gmail.com',
  repo: 'solarisipro/solaris-notes',
  repoUrl: 'https://github.com/solarisipro/solaris-notes',
  author: {
    name: 'Solaris Labs',
    handle: '@solarisipro',
    roleZh: '独立开发 · 出海工具实操笔记',
    roleEn: 'Indie Software Studio · Field Notes',
  },
  copy: {
    zh: {
      title: 'Solaris Notes — 独立开发与 AI 实操复盘',
      description: 'Solaris Labs 的操作复盘与工程笔记：独立开发、AI 工作流、产品出海与踩坑实录。',
      searchPlaceholder: '搜索笔记、工具或关键词…',
      allCategories: '全部',
      emptyTitle: '没有找到匹配的笔记',
      emptyDesc: '换个关键词或切回全部分类试试。',
      openPermalink: '独立页打开',
      copyLink: '复制链接',
      copied: '已复制',
      close: '关闭',
      switchTranslation: 'Read in English',
      commentsHeading: '讨论与留言',
      commentsNote: '使用 GitHub 账号登录后即可评论（基于 GitHub Discussions）。',
      backToFeed: '返回全部笔记',
      ctaPrefix: '关联工具',
      digestBadge: '社区热议',
      sourceNote: '整理自公开社区高赞讨论，欢迎对照原帖查看完整上下文。',
      sourceLink: '查看原帖',
    },
    en: {
      title: 'Solaris Notes — Indie Dev & AI Operation Playbooks',
      description: 'Field notes from Solaris Labs: indie engineering, AI workflows, product launches, and honest postmortems.',
      searchPlaceholder: 'Search notes, tools, or keywords…',
      allCategories: 'All',
      emptyTitle: 'No matching notes',
      emptyDesc: 'Try another keyword or clear the active category filter.',
      openPermalink: 'Open page',
      copyLink: 'Copy link',
      copied: 'Copied',
      close: 'Close',
      switchTranslation: '阅读中文版',
      commentsHeading: 'Discussion',
      commentsNote: 'Sign in with GitHub to leave a comment (powered by GitHub Discussions).',
      backToFeed: 'Back to all notes',
      ctaPrefix: 'Related Tool',
      digestBadge: 'Community',
      sourceNote: 'Distilled from high-signal community threads. Read the original discussion for full context.',
      sourceLink: 'Original thread',
    },
  },
} as const;

export const CATEGORIES: Record<CategoryKey, { zh: string; en: string }> = {
  'ai-workflow': { zh: 'AI 工作流', en: 'AI Workflows' },
  'indie-dev': { zh: '独立开发', en: 'Indie Dev' },
  growth: { zh: '出海与增长', en: 'Growth' },
  postmortem: { zh: '踩坑复盘', en: 'Postmortems' },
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
    href: 'https://hub.solaris-sub.xyz',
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
  // 留空时仅挂载所有权校验脚本；等 AdSense 过审后填入广告单元 slot ID 即自动在详情页/工具页底部展示
  slots: {
    noteBottom: '',
    toolBottom: '',
  },
} as const;
