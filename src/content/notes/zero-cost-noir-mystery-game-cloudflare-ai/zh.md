---
title: "0 成本上线原创悬疑推理网页游戏：Cloudflare 双仓代理 + Canvas2D 活体灵宠 + AI 苏格拉底推演实战"
summary: "完整复盘 KARVETHIUM（烬誓界）如何以 $0 服务器成本合并进主站 /karvethium/：公私双仓物理隔离案件答案、Cloudflare Pages Functions 同源反代、60fps 纯 Canvas2D 多关节活体灵宠引擎，以及无剧透 AI 推演与 D1 匿名漏斗。"
date: 2026-12-28
lang: zh
translationKey: zero-cost-noir-mystery-game-cloudflare-ai
category: free-cloud
sourceType: original
tags:
  - "Cloudflare Pages"
  - "Cloudflare D1"
  - "Canvas2D"
  - "AI 游戏"
  - "独立开发"
productCta: solaris-hub
takeaways:
  - "通过「公开主站仓薄反代 + 私有游戏仓托管答案与校验」的同源架构，在不泄漏任何谜底的前提下直接复用主站域名、SEO 与用户体系。"
  - "相比带抠图边缘瑕疵的静态图片，纯 Canvas2D 多关节骨骼动画（呼吸、眨眼、实时眼神追踪、双尾/翅翼/S形游动）能零边框融入油画场景，且包体几乎为零。"
  - "AI 提示必须克制：把 LLM 限制为只接收公开线索与玩家提问的「苏格拉底反问官」，配合服务端校验与本地规则降级，既防剧透又守住 $0 成本。"
cover: "/notes/zero-cost-noir-mystery-game-cloudflare-ai/cover.webp"
coverRatio: "16/9"
dealStatus: evergreen
cardRequired: no
benefitHighlight: "$0 服务器成本 · 可直接试玩的双语悬疑推理游戏 + 完整架构复盘"
---

很多独立开发者做网页小游戏时，容易陷入两个误区：要么新开一个域名和一套新后端，结果既增加了续费与运维成本，又把本来就不多的流量割裂了；要么图省事把所有关卡逻辑和答案塞进前端 JSON，打开 DevTools 一看全剧透。

这篇复盘记录了我们如何以 **$0 额外服务器成本**，把原创悬疑逻辑推理游戏 **[KARVETHIUM（烬誓界）](/karvethium/)** 无缝并入 Solaris Notes 主站同源路径，并解决「谜底防泄漏、角色抠图割裂、AI 剧透、静态页难统计留存」四个核心问题。

---

## 一、公私双仓物理隔离 + 同源薄代理

由于主站仓库是 **公开（Public）** 的，而悬疑游戏的标准答案、破绽配对表、三档提示与真相复盘绝不能暴露在公开代码里，我们采用了双仓同源架构：

| 层级 | 所在位置 | 可见性 | 职责 |
| :--- | :--- | :--- | :--- |
| 前端游戏包 | `solaris-notes/public/karvethium/` | 公开 | 仅包含案件背景、线索、证词等**纯公开数据**与构建产物 |
| SPA 深链回退 | `functions/karvethium/[[path]].js` | 公开 | 仅对无扩展名深链回退 `index.html`，保留真实静态资源 404 |
| API 薄代理 | `functions/api/cases/[[path]].js` | 公开 | 将 `/api/cases/*` 透传到私有后端域 |
| 谜底与校验 | `karvethium/functions/_data/*` | **私有** | 存放全部 `contradictions`、`timelineOrder`、`verdictAnswers` 与 AI 提示词 |

> **踩坑记录**：Cloudflare Pages 存在 `404.html` 时会忽略 `_redirects` 里的 `200` 内部重写，导致直接刷新 `/karvethium/cases/fs-01-seventh-bell` 返回 404。改用精确匹配 `functions/karvethium/[[path]].js` 后彻底解决，同时不破坏缺失 `.webp` / `.js` 文件的真实 404 语义。

构建阶段还会强制跑一遍 `verify-no-answer-leak.mjs` 扫描 `dist/` 和 `dist/karvethium/`，确保没有任何锁定线索、隐藏破绽 ID 或真相标题混入前端产物。

---

## 二、为什么放弃静态抠图，重写 60fps 纯 Canvas2D「活体灵宠」

早期版本尝试用「生成图 + Python BFS 去背景抠图」来展示随行灵宠。但在亮窗油画场景下，暗色毛发极易产生抠图白边、内部空洞与「贴纸粘贴感」——人物一动，图片痕迹非常突兀。

最终我们用纯 Canvas2D 重写了约 1000 行的多关节骨骼渲染器，并同步到 **[云枢灵宠](/pet/)** 与 **[烬誓界](/karvethium/)**：

1. **零图片边缘残留**：完全由径向/线性体积渐变与暖金轮廓光（Rim Light）绘制，叠加在任何明暗背景上都自然融为一体。
2. **四大物种独立骨骼动作**：
   - 烬影玄狐 / 青竹灵狐：蓬松双尾摆动、独立颤耳、扑跃伸爪姿态；
   - 铭文石龙 / 青瓷小龙：双翼扇动、胸口灵晶呼吸脉冲、环绕灵珠；
   - 血契幽鲤 / 朱砂锦鲤：3 段相位延迟 S 形游动鱼身、半透明鳍脉；
   - 渡鸦灵雀 / 翠羽竹雀：振翅、飘逸红绸围巾与金坠。
3. **实时活体感**：随鼠标/提灯位置动态追踪瞳孔与头部微倾，非均匀周期自然眨眼（约 3.6s），支持点击弹跳与「经典国风 / 暗黑契约」双形态切换。

---

## 三、AI 苏格拉底推演：防剧透 + 零预算兜底

直接把答案丢给大模型很容易「一问就漏底」。我们的做法是：

- **只给公开上下文**：服务端组装 AI Prompt 时，绝不注入任何 `verdictAnswers` 或未发现的锁定证据，只传当前玩家已收集的证物与已质询供词；
- **强制反问风格**：让灵宠以角色口吻提出「两条线索哪里在时间或物理上互斥？」，而不是直接报凶手；
- **本地规则降级**：当免费 AI 网关偶发超时或达到日限额时，接口自动回退到服务端本地规则引擎（`engine: "local"`），保证玩家永远不会卡在白屏报错上。

同时与 **[云枢灵宠](/pet/)** 联动：在栖息地把灵宠亲密度培养到 **≥ 50**，每天在烬誓界可额外获得 **+2 次 AI 推演/提示额度**。

---

## 四、用 Cloudflare D1 搭匿名转化漏斗

为了知道「玩家到底在哪一关流失、有没有人点 AI 分析」，我们在 D1 新建了 `karvethium_events` 表：

- **零个人隐私**：只存 `SHA-256` 截断后的 `session_hash`、白名单事件名（`case_open` / `clue_found` / `contradiction_hit` / `case_solved` / `ai_analyze` / `waitlist_join` 等）与案件 ID；
- **超管可视化**：复用主站管理后台，实时查看 7 日活跃会话、启封→搜证→击破→结案转化漏斗、分案件完案率以及早鸟预约人数。

---

## 五、立即体验

- 悬疑逻辑推理主舞台：**[打开 KARVETHIUM（烬誓界）](/karvethium/)**（主线案件 + 7 日轮换每日仪式，免费体验）
- 灵宠养成栖息地：**[进入云枢灵宠](/pet/)**（双形态 60fps 活体灵宠互动、洗髓进化与亲密度联动）
- 更多免费全栈工具：**[浏览开发者免费工具台](/tools/)**
