---
title: "把日常踩坑变成公开资产：我的 AI 辅助开发与复盘工作流"
summary: "分享我在开发出海插件与工具站时，如何把零散的排错记录、架构权衡快速整理成中英双语图文卡片。"
date: 2026-12-03
lang: zh
translationKey: ai-workflow-to-public-assets
category: ai-workflow
tags:
  - AI工作流
  - 复盘沉淀
  - 内容增长
cover: "/notes/ai-workflow-to-public-assets/cover-zh.png"
coverRatio: "4/3"
productCta: redditlead
takeaways:
  - "好内容不用凭空憋：直接从每天真实的排错记录和 Git 提交里提炼"
  - "先写中文理顺逻辑，再让 AI 按术语表产出英文版，双语成本降到最低"
  - "发布前固定过一遍脱敏清单，公开仓库绝不带入真实密钥与隐私截图"
slides:
  - src: "/notes/ai-workflow-to-public-assets/cover-zh.png"
    caption: "为什么大多数技术博客写了三篇就断更"
  - src: "/notes/ai-workflow-to-public-assets/slide-2-zh.png"
    caption: "四步把一次排错变成双语卡片笔记"
  - src: "/notes/ai-workflow-to-public-assets/slide-3-zh.png"
    caption: "公开内容上线前的安全脱敏检查"
---

做产品最宝贵的副产品，其实是每天解决的具体问题：为什么某次 DNS 切换把子域打断、怎么把一个 Chrome MV3 插件的授权链路精简到最短、某个功能为什么最后砍掉了。

这些内容如果不整理，过两周自己都会忘；整理出来，既能当团队和自己的操作手册，也能在社区里帮到遇到同样问题的开发者。

## 四步复盘流水线

- **第一步：保留原始现场**。每次解决完一个棘手问题，顺手记下「报错现象 + 根因 + 最终验证命令」。
- **第二步：用结构化模板写中文**。固定只写三段：背景踩坑、解决思路、可复用检查清单，不追求长篇大论。
- **第三步：同步生成英文版**。保持同一 `translationKey`，让英文读者和海外社区也能直接看懂并切换语言。
- **第四步：一键出图推送**。跑完封面脚本并做本地构建检查后，直接 `git push` 发布。

## 公开仓库的脱敏底线

因为内容仓库本身是公开的（用于支撑 Giscus 讨论和开源协作），任何截图与命令示例在提交前都必须剔除真实 Token、私有配置路径和用户隐私数据。
