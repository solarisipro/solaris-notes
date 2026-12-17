import type { CardReqKey, CategoryKey, DealStatusKey } from '../config/site';

export interface FreeResourceItem {
  id: string;
  category: CategoryKey;
  cardRequired: CardReqKey;
  dealStatus: DealStatusKey;
  deadline?: string;
  officialUrl: string;
  guideSlug?: string;
  zh: {
    name: string;
    quota: string;
    tips: string;
  };
  en: {
    name: string;
    quota: string;
    tips: string;
  };
}

export const FREE_RESOURCES: FreeResourceItem[] = [
  {
    id: 'google-ai-studio',
    category: 'free-ai',
    cardRequired: 'no',
    dealStatus: 'evergreen',
    officialUrl: 'https://aistudio.google.com/',
    guideSlug: 'gemini-pro-free-access-guide',
    zh: {
      name: 'Google AI Studio',
      quota: 'Gemini Flash / Pro 系列网页与 API 免费额度（限 RPM/RPD）',
      tips: '免绑卡即可申请 API Key，适合开发测试与长文本分析的长期免费入口。',
    },
    en: {
      name: 'Google AI Studio',
      quota: 'Free web & API tier for Gemini Flash / Pro models (rate-limited)',
      tips: 'No credit card needed for an API key; ideal for prototyping and long-context runs.',
    },
  },
  {
    id: 'gemini-cli',
    category: 'free-ai',
    cardRequired: 'no',
    dealStatus: 'evergreen',
    officialUrl: 'https://github.com/google-gemini/gemini-cli',
    guideSlug: 'gemini-pro-free-access-guide',
    zh: {
      name: 'Gemini CLI',
      quota: '个人 Google 账号登录免费用 Gemini 代码助手（高日配额）',
      tips: '终端内直接读写项目并调用大模型，无需绑定结算账号即可开跑。',
    },
    en: {
      name: 'Gemini CLI',
      quota: 'Generous daily free coding quota with a personal Google login',
      tips: 'Terminal-native coding agent with zero billing setup required.',
    },
  },
  {
    id: 'google-ai-student',
    category: 'student-perks',
    cardRequired: 'student',
    dealStatus: 'limited',
    deadline: '2026-12-31',
    officialUrl: 'https://one.google.com/ai-student',
    guideSlug: 'gemini-student-verification-guide',
    zh: {
      name: 'Google AI 学生优惠',
      quota: '首年 $0 体验 Google AI Pro（美区）或 AI Plus（其他地区）',
      tips: '需通过 SheerID 高校验证；遇地区冲突或审核卡死可用本站自检工具排查。',
    },
    en: {
      name: 'Google AI Student Offer',
      quota: '12 months at $0 for Google AI Pro (US) or AI Plus (140+ regions)',
      tips: 'Requires SheerID college verification; cancel auto-renew right after activation.',
    },
  },
  {
    id: 'groq-free-api',
    category: 'free-ai',
    cardRequired: 'no',
    dealStatus: 'evergreen',
    officialUrl: 'https://console.groq.com/',
    zh: {
      name: 'Groq Free API',
      quota: 'Llama / Qwen / DeepSeek 等开源模型超快推理免费层',
      tips: '免绑卡注册即给 OpenAI 兼容接口，适合高并发、低延迟轻量分类任务。',
    },
    en: {
      name: 'Groq Free API',
      quota: 'Free rate-limited API for Llama, Qwen & open-weights models',
      tips: 'No card required; OpenAI-compatible endpoint with ultra-fast token throughput.',
    },
  },
  {
    id: 'openrouter-free',
    category: 'free-ai',
    cardRequired: 'no',
    dealStatus: 'evergreen',
    officialUrl: 'https://openrouter.ai/models?max_price=0',
    zh: {
      name: 'OpenRouter :free 模型池',
      quota: '多个带 :free 后缀的开源大模型每日免费调用额度',
      tips: '一个 Key 切换多家模型，筛选 max_price=0 即可只走免费通道。',
    },
    en: {
      name: 'OpenRouter :free Models',
      quota: 'Daily free requests across curated :free open-weight models',
      tips: 'One unified OpenAI-style key; filter by max_price=0 to avoid accidental spend.',
    },
  },
  {
    id: 'github-models',
    category: 'free-ai',
    cardRequired: 'no',
    dealStatus: 'evergreen',
    officialUrl: 'https://github.com/marketplace/models',
    zh: {
      name: 'GitHub Models',
      quota: '用 GitHub 个人 Token 免费试用 GPT / Llama / Mistral / DeepSeek',
      tips: '无需额外绑卡，适合在 CI 或本地脚本里小规模评测与对比主流模型。',
    },
    en: {
      name: 'GitHub Models',
      quota: 'Free playground & rate-limited API via GitHub PAT',
      tips: 'No billing setup; handy for benchmarking models inside scripts and GitHub Actions.',
    },
  },
  {
    id: 'deepseek-api-value',
    category: 'free-ai',
    cardRequired: 'no',
    dealStatus: 'evergreen',
    officialUrl: 'https://platform.deepseek.com/',
    guideSlug: 'deepseek-v4-1-flash-api-breakdown',
    zh: {
      name: 'DeepSeek 开放平台',
      quota: '新注册赠送测试额度 + 缓存命中低至极低单价',
      tips: '开源权重 + 高性价比 API，复杂推理和代码任务的低成本主力替代。',
    },
    en: {
      name: 'DeepSeek Platform',
      quota: 'Starter test credits + ultra-low per-token pricing with prompt caching',
      tips: 'Strong reasoning/coding cost-to-performance alternative to frontier closed APIs.',
    },
  },
  {
    id: 'github-student-pack',
    category: 'student-perks',
    cardRequired: 'student',
    dealStatus: 'evergreen',
    officialUrl: 'https://education.github.com/pack',
    zh: {
      name: 'GitHub Student Developer Pack',
      quota: '免费 Copilot Pro + 域名/云赠金 + JetBrains 等数十项开发者权益',
      tips: '在校开发者高价值官方礼包，注意上传清晰含日期的官方在读证明并保持地区一致。',
    },
    en: {
      name: 'GitHub Student Developer Pack',
      quota: 'Free GitHub Copilot Pro, cloud credits, domains & dev tools bundle',
      tips: 'Highest-ROI student bundle; upload dated official enrollment proof with matching region.',
    },
  },
  {
    id: 'jetbrains-student',
    category: 'student-perks',
    cardRequired: 'student',
    dealStatus: 'evergreen',
    officialUrl: 'https://www.jetbrains.com/community/education/#students',
    zh: {
      name: 'JetBrains 全家桶学生授权',
      quota: 'IntelliJ IDEA / PyCharm / WebStorm / GoLand 全套专业版免费 1 年（可续）',
      tips: '支持 .edu 邮箱或 GitHub 学生包一键联动激活，毕业前每年可免费续期。',
    },
    en: {
      name: 'JetBrains Educational License',
      quota: 'Free All Products Pack (IDEA, PyCharm, WebStorm, etc.), annually renewable',
      tips: 'Instant verification via university email or GitHub Student Pack.',
    },
  },
  {
    id: 'stanford-ai-courses',
    category: 'student-perks',
    cardRequired: 'no',
    dealStatus: 'evergreen',
    officialUrl: 'https://cs329a.stanford.edu/',
    guideSlug: 'stanford-ai-agents-open-courses',
    zh: {
      name: 'Stanford CS329Z / CS329A 公开课',
      quota: '斯坦福 AI Agent 前沿课讲义、阅读清单与工程实验全免费开放',
      tips: '不需要学籍也不需注册账号，适合系统补齐 Agent 评测与落地架构。',
    },
    en: {
      name: 'Stanford CS329Z / CS329A Open Courses',
      quota: 'Free public lecture slides, reading lists & AI Agent engineering syllabi',
      tips: 'No enrollment required; great structured curriculum on production AI agents.',
    },
  },
  {
    id: 'cloudflare-dev-stack',
    category: 'free-cloud',
    cardRequired: 'no',
    dealStatus: 'evergreen',
    officialUrl: 'https://dash.cloudflare.com/',
    guideSlug: 'zero-cost-overseas-site',
    zh: {
      name: 'Cloudflare Pages + Workers + D1',
      quota: '静态托管不限流量 + 每日 10 万次 Worker 请求 + D1 SQLite 免费库',
      tips: '免绑卡即可上线全栈出海小站，本站自身即运行在这套 $0 架构上。',
    },
    en: {
      name: 'Cloudflare Pages + Workers + D1',
      quota: 'Unlimited static bandwidth + 100k Workers req/day + free D1 SQLite',
      tips: 'No credit card required to ship a full-stack site; Solaris Notes runs on this stack.',
    },
  },
  {
    id: 'vercel-hobby',
    category: 'free-cloud',
    cardRequired: 'no',
    dealStatus: 'evergreen',
    officialUrl: 'https://vercel.com/pricing',
    zh: {
      name: 'Vercel Hobby 免费层',
      quota: '个人非商用项目免费部署 Next.js / Astro / 静态站 + 自动 HTTPS',
      tips: '绑 GitHub 推送即自动发布，适合个人门面站、文档与轻量原型验证。',
    },
    en: {
      name: 'Vercel Hobby Tier',
      quota: 'Free personal deployments for Next.js, Astro & static sites with HTTPS',
      tips: 'Push-to-deploy from GitHub; ideal for personal hubs, demos, and prototypes.',
    },
  },
  {
    id: 'supabase-free',
    category: 'free-cloud',
    cardRequired: 'no',
    dealStatus: 'evergreen',
    officialUrl: 'https://supabase.com/pricing',
    zh: {
      name: 'Supabase 免费数据库与 Auth',
      quota: '2 个活跃 Postgres 项目 + 500MB 存储 + 5 万月活鉴权',
      tips: '注意免费项目连续 7 天无请求会休眠，生产项目可用定时健康检查保活。',
    },
    en: {
      name: 'Supabase Free Tier',
      quota: '2 active Postgres projects + 500MB DB + 50k MAU auth',
      tips: 'Free projects pause after 7 days of inactivity; keep a lightweight cron ping if needed.',
    },
  },
  {
    id: 'resend-free',
    category: 'free-cloud',
    cardRequired: 'no',
    dealStatus: 'evergreen',
    officialUrl: 'https://resend.com/pricing',
    guideSlug: 'google-oauth-login-step-by-step-guide',
    zh: {
      name: 'Resend 免费事务邮件 API',
      quota: '每月 3,000 封 / 每日 100 封免费发信额度（1 个自定义域名）',
      tips: '接登录验证码与通知邮件最省心的免费通道，免绑卡即可配置 DNS 开用。',
    },
    en: {
      name: 'Resend Free Email API',
      quota: '3,000 emails/month (100/day) with 1 custom domain',
      tips: 'Clean REST API for OTP login emails without credit card setup.',
    },
  },
  {
    id: 'oracle-always-free',
    category: 'free-cloud',
    cardRequired: 'yes',
    dealStatus: 'evergreen',
    officialUrl: 'https://www.oracle.com/cloud/free/',
    zh: {
      name: 'Oracle Cloud 永久免费 ARM VPS',
      quota: '最高 4 核 Ampere ARM + 24GB 内存 + 200GB 存储 + 10TB 月流量',
      tips: '需真实外币卡验资（不扣费）；热门区资源紧张，建议用合规标准控制台创建。',
    },
    en: {
      name: 'Oracle Cloud Always Free',
      quota: 'Up to 4 Ampere ARM OCPUs + 24GB RAM + 200GB storage + 10TB egress',
      tips: 'Requires card verification; ARM capacity varies by home region.',
    },
  },
  {
    id: 'gcp-300-credit',
    category: 'free-cloud',
    cardRequired: 'yes',
    dealStatus: 'evergreen',
    officialUrl: 'https://cloud.google.com/free',
    guideSlug: 'gemini-pro-free-access-guide',
    zh: {
      name: 'Google Cloud $300 新手赠金',
      quota: '90 天内 $300 额度（可调 Vertex AI / Gemini API / Compute Engine）',
      tips: '绑卡验证后赠金用完不会自动扣费（除非手动升级付费账号），到期前记得设预算告警。',
    },
    en: {
      name: 'Google Cloud $300 Free Trial',
      quota: '$300 credits for 90 days usable on Vertex AI, Gemini API & VMs',
      tips: 'No auto-charge after trial credits expire unless you manually upgrade billing.',
    },
  },
  {
    id: 'ollama-open-webui',
    category: 'oss-deals',
    cardRequired: 'no',
    dealStatus: 'evergreen',
    officialUrl: 'https://ollama.com/',
    zh: {
      name: 'Ollama + Open WebUI 本地开源平替',
      quota: '0 API 成本本地跑 Qwen / Llama / DeepSeek 开源模型',
      tips: '隐私数据与无限次日常对话彻底脱敏免费，8GB 显存或苹果 M 系列芯片即可流畅跑。',
    },
    en: {
      name: 'Ollama + Open WebUI',
      quota: '$0 local inference with Qwen, Llama & DeepSeek open-weights models',
      tips: 'Zero API bills and full privacy on Apple Silicon or 8GB+ VRAM GPUs.',
    },
  },
  {
    id: 'vscode-cline-oss',
    category: 'oss-deals',
    cardRequired: 'no',
    dealStatus: 'evergreen',
    officialUrl: 'https://github.com/cline/cline',
    zh: {
      name: 'VS Code + Cline 开源 AI 编程组合',
      quota: '开源免费插件 + 对接 Google AI Studio / OpenRouter :free 零元写代码',
      tips: '无需订阅商业 AI IDE 时的开源替代方案，可接入自有或官方免费层 API Key。',
    },
    en: {
      name: 'VS Code + Cline (Open Source)',
      quota: 'Free open-source coding agent paired with free-tier Gemini / OpenRouter keys',
      tips: 'Zero-subscription alternative to paid AI IDEs using your own free API quotas.',
    },
  },
];
