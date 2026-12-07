---
title: "多产品出海怎么收口品牌与域名？Solaris Labs 伞官网结构复盘"
summary: "把散落的独立小工具、API 和内容站收拢到同一个母品牌与根域名下，解决支付审核信任感与多站互链问题。"
date: 2026-12-05
lang: zh
translationKey: umbrella-brand-architecture
category: growth
tags:
  - 出海架构
  - 品牌收口
  - DNS
cover: "/notes/umbrella-brand-architecture/cover-zh.png"
coverRatio: "4/3"
productCta: cultucore
takeaways:
  - "一个母品牌配一个主域，各产品挂子域独立部署、互不拖累"
  - "海外支付与 MoR 审核看重清晰的产品矩阵、隐私条款与真实联系邮箱"
  - "内容站与主站用顶部导航和卡片双向导流，把单次流量留存下来"
slides:
  - src: "/notes/umbrella-brand-architecture/cover-zh.png"
    caption: "散装子域为什么会影响转化与审核"
  - src: "/notes/umbrella-brand-architecture/slide-2-zh.png"
    caption: "Solaris Labs 三层子域收口结构"
  - src: "/notes/umbrella-brand-architecture/slide-3-zh.png"
    caption: "上线前必须自查的 3 个对外信任细节"
---

早期做独立产品时，最常见的状态是一个工具一个免费测试域名（比如一堆互不关联的 `*.vercel.app`），看起来像临时 Demo，申请海外收款或发海外社区推广时很容易失去信任感。

## 伞官网 + 产品子域的拆分原则

我们在整理 **Solaris Labs** 海外产品线时，把结构收口成一套简单但清晰的模式：

- **母品牌门面（`hub.solaris-sub.xyz`）**：只放工作室简介、产品卡片索引和三份基础法务页（Privacy / Terms / Refund），保持零构建负担。
- **独立产品子域（如 `cultucore.solaris-sub.xyz`）**：每个产品保留独立 Git 仓库与部署流水线，一个项目改版不会影响另一个上线中的产品。
- **内容复盘子域（`notes.solaris-sub.xyz`）**：专门承接教程、架构拆解与更新日志，并在每篇末尾挂上对应产品卡片。

## 踩过的两个小坑

1. **空头邮箱会直接影响退款与合规页面可信度**：对外写的联系邮箱必须实测能收信（例如先配置域名转发，或直接使用已验证可用的工作室邮箱）。
2. **canonical 与互链地址要同步切到正式域名**：别让主页本身用自定义域，卡片链接却还停留在默认测试域名上。
