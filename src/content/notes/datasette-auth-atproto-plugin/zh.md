---
title: "Datasette 迎来了 AT Protocol 认证插件"
summary: "Simon Willison 推出了 datasette-auth-atproto 0.1，允许用户使用 Bluesky 等 AT Protocol 账号无缝登录 Datasette 实例。"
date: 2026-12-14
lang: zh
translationKey: datasette-auth-atproto-plugin
category: indie-dev
sourceType: digest
sourceUrl: "https://simonwillison.net/2026/Dec/12/datasette-auth-atproto/"
sourceLabel: "AI 前沿 · SimonW"
tags:
  - "Datasette"
  - "ATProtocol"
  - "Bluesky"
cover: "/notes/datasette-auth-atproto-plugin/cover-zh.png"
coverRatio: "4/3"
productCta: solaris-hub
takeaways:
  - "零配置：无需像 GitHub/Google OAuth 那样繁琐注册。"
  - "URL 标识：直接使用如 simonwillison.net 作为身份入口。"
  - "极致体验：登录流程向 OpenAI 的轻量授权看齐。"
slides:
  - src: "/notes/datasette-auth-atproto-plugin/cover-zh.png"
    caption: "封面：Datasette 认证新选择"
  - src: "/notes/datasette-auth-atproto-plugin/slide-2-zh.png"
    caption: "核心变化：告别传统 OAuth 的繁琐配置"
  - src: "/notes/datasette-auth-atproto-plugin/slide-3-zh.png"
    caption: "落地指南：如何快速接入 AT Protocol 登录"
---

## 场景与核心变化
| 场景 | 核心变化与原因 | 可执行方案 | 注意事项 |
| --- | --- | --- | --- |
| 独立数据库实例认证 | 传统 OAuth 需要配置重定向域名与密钥 | 使用 datasette-auth-atproto 0.1 | 依赖 AT Protocol 兼容身份提供商 |

## 实施步骤
1. 确认你的 Datasette 实例环境已准备就绪。
2. 安装认证插件：执行 pip install datasette-auth-atproto。
3. 在配置文件中启用该插件并设定相关路由参数。
4. 启动服务，在登录界面输入你的 AT Protocol 句柄（如 handle.bsky.social 或自定义域）。

## 验证与边界
- 检查登录重定向是否正常流转，标识解析是否正确。
- 确保客户端与 AT Protocol 节点之间的网络连通性，防止身份验证超时。
