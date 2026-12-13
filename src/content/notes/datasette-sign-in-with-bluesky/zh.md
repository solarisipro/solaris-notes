---
title: "Datasette 接入 Bluesky 登录实战"
summary: "通过全新的 datasette-auth-atproto 插件，为 Datasette 实例快速集成无需第三方 OAuth 配置的 AT Protocol 身份验证与权限控制。"
date: 2026-12-13
lang: zh
translationKey: datasette-sign-in-with-bluesky
category: ai-workflow
sourceType: digest
sourceUrl: "https://simonwillison.net/2026/Dec/12/sign-in-with-bluesky/"
sourceLabel: "AI 前沿 · SimonW"
tags:
  - "Datasette"
  - "Bluesky"
  - "OAuth"
cover: "/notes/datasette-sign-in-with-bluesky/cover-zh.png"
coverRatio: "3/4"
productCta: solaris-hub
takeaways:
  - "安装插件即用，无需配置第三方 OAuth 服务"
  - "基于 AT Protocol 实现去中心化身份验证"
  - "深度结合 Datasette 强大的权限颗粒度管理"
slides:
  - src: "/notes/datasette-sign-in-with-bluesky/cover-zh.png"
    caption: "Datasette 接入 Bluesky 登录"
  - src: "/notes/datasette-sign-in-with-bluesky/slide-2-zh.png"
    caption: "核心变化：告别繁琐的 GitHub OAuth 配置"
  - src: "/notes/datasette-sign-in-with-bluesky/slide-3-zh.png"
    caption: "三步完成插件安装、权限配置与身份验证"
---

## 场景与核心变化
| 场景 | 核心变化与原因 | 可执行方案 | 注意事项 |
| --- | --- | --- | --- |
| 内部数据安全暴露 | 传统 OAuth 配置繁琐 | 安装 datasette-auth-atproto | 确保 AT Protocol 正常访问 |

## 实施步骤
1. 安装插件：使用命令行执行 `datasette install datasette-auth-atproto`。
2. 配置实例：启动 Datasette 时插件会自动生效，支持任意 AT Protocol 身份登录。
3. 权限管理：参考官方文档配置 `permissions.json`，精细化控制用户对特定数据库和表的访问权限。

## 验证与检查清单
- [ ] 确认插件版本兼容当前的 Datasette。
- [ ] 使用你的 Bluesky 账号尝试登录实例。
- [ ] 检查无权限账号访问敏感表时是否正确拦截。
