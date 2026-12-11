---
title: "0 成本搭建独立开发者图文复盘站：Astro + Cloudflare Pages 实操"
summary: "不买服务器、不搭数据库，用 Astro 静态生成 + 自动大字封面脚本 + Giscus + Cloudflare Pages 跑通双语操作分享站。"
date: 2026-12-07
lang: zh
translationKey: zero-cost-overseas-site
category: indie-dev
tags:
  - Astro
  - CloudflarePages
  - 独立开发
cover: "/notes/zero-cost-overseas-site/cover-zh.png"
coverRatio: "4/3"
productCta: solaris-hub
takeaways:
  - "纯静态生成 + Cloudflare Pages：0 元不限流量，且免费层允许产品导流"
  - "本地 Markdown + Python 自动封面脚本：每篇 3 分钟出图上线"
  - "Giscus 依托 GitHub Discussions，公开库即可白嫖安全评论区"
slides:
  - src: "/notes/zero-cost-overseas-site/cover-zh.png"
    caption: "为什么选 Astro + Cloudflare Pages 而不是动态博客"
  - src: "/notes/zero-cost-overseas-site/slide-2-zh.png"
    caption: "三大零成本核心组件拆解"
  - src: "/notes/zero-cost-overseas-site/slide-3-zh.png"
    caption: "从建库到绑域名的完整上线步骤"
---

很多独立开发者想把日常踩坑和产品实操沉淀下来，但一上来就容易陷入两个极端：要么选重型 CMS 还要维护数据库，要么全靠手写 HTML 更新两篇就弃坑。

这次搭建 **Solaris Notes** 时，我们把目标定得很死：**零服务器成本、像小红书一样好逛、写一篇笔记不超过 10 分钟**。

## 为什么选这套技术组合

- **Astro 静态输出**：Markdown 直接编译成纯 HTML，首屏加载极快，同时天然支持每篇独立 SEO 链接与 RSS。
- **Cloudflare Pages 托管**：相比部分平台对免费版商业用途的限制，Cloudflare Pages 免费层不限带宽且支持直接为旗下工具产品导流。
- **Giscus 评论区**：把 GitHub 仓库设为 Public 并开启 Discussions，评论自动归档在对应主题下，无需自己写防垃圾评论接口。

## 解决“配图劝退”：自动封面脚本

小红书式瀑布流最怕没有图，但如果每次写复盘都要打开设计软件排版，更新频率很快会归零。

我们的做法是写一个 `scripts/gen-covers.py` 脚本：只要在 Markdown 头部填好 `title`、`summary` 和 3 条 `takeaways`，构建前跑一行 `npm run covers`，就会按统一的设计令牌自动生成封面和步骤摘要卡；如果有真实界面截图，直接覆盖对应路径即可。

## 上线与绑定子域

1. 将代码推送到公开 GitHub 仓库 `solarisipro/solaris-notes`。
2. 在 Cloudflare Pages 关联该仓库，构建命令填 `npm run build`，输出目录填 `dist`。
3. 在根域名 DNS 面板加一条 `CNAME` 记录指向 `*.pages.dev`，即完成全站 HTTPS 上线。
