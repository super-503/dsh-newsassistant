# DSH 资讯助手

**简体中文** · [English](README.en.md)

**DSH 资讯助手已发布。** [下载安装包](https://github.com/super-503/dsh-newsassistant/releases/download/v0.18.10/dsh-news-aibase-0.18.10.tgz) · [查看所有版本](https://github.com/super-503/dsh-newsassistant/releases)

把 AIBase、微信公众号、RSS / Atom 站点和 B 站 UP 主的更新汇集到 DSH 侧栏。你可以按时间顺序读文章、看视频，把值得回看的内容存到本机，也可以让模型按你关心的问题整理要点。

**本项目仅用于技术分享、个人学习和交流，不作任何商业用途。请勿将项目用于商业服务、付费分发或其他营利活动。**

[使用场景](#使用场景) · [界面预览](#界面预览) · [快速开始](#快速开始) · [扩展渠道](#扩展渠道) · [数据与隐私](#数据与隐私) · [开发与测试](#开发与测试)

![浅色阅读界面，左侧按时间浏览多来源资讯，右侧阅读正文、查看分析并继续提问](assets/screenshots/reading.png)

*截图来自实际插件面板，使用模拟订阅、文章、分析结果和收件人。界面跟随 DSH 的深浅主题。*

## 使用场景

| 想做的事 | 可以这样用 |
| --- | --- |
| 早上快速浏览更新 | 在「订阅动态」按来源筛选，先读图文，再切换到视频。用标题关键词找回昨天看到的文章。 |
| 持续跟踪一个技术方向 | 给技术类订阅设置「解决了什么问题」「有哪些限制」等分析字段。阅读时再追问原文中的实验条件。 |
| 整理写作和分享素材 | 点击「保存到本机」，在「本地素材」里按标题或来源查找。需要引用时，从阅读页回到原文核对。 |
| 下班后只收一份简报 | 在飞书推送里勾选关心的来源，给每个来源设置条数和发送时间。个人 Worker 在云端运行，电脑关机后仍可按计划采集和推送。 |

## 界面预览

### 给不同的来源设置不同的阅读问题

在「AI 字段 → 全局字段」定义常用问题，再到「我的订阅」为单个来源勾选字段。图中第二个公众号只保留「摘要」和「应用建议」，打开文章时自动分析。

![公众号订阅设置，展示独立字段选择、自动分析开关和下次采集时间](assets/screenshots/subscriptions.png)

### 发送前先看一眼飞书卡片

「试发预览」会按来源分组展示标题、封面和原文链接。核对收件人后，可以选择是否附带封面和本机分析。确认试发会向已绑定的本人账号发送真实消息，定时推送进度保持不变。

![深色模式的飞书试发预览，左侧选择发送内容，右侧按订阅来源预览卡片](assets/screenshots/digest.png)

## 快速开始

需要安装支持第三方插件的 DSH NEXT，并准备自己的 Cloudflare 账号。支持的 DSH 内核版本为 `0.2.1-rc.4–5`、`0.2.2-rc.1–5` 和 `0.3.0-rc.1–5`。只想试读资讯时，可以先跳过模型和飞书配置。

### 1. 安装插件

下载 [dsh-news-aibase-0.18.10.tgz](https://github.com/super-503/dsh-newsassistant/releases/download/v0.18.10/dsh-news-aibase-0.18.10.tgz)，保持压缩包原样。在 DSH NEXT 的「插件 → 安装第三方插件」中填写文件的完整本地路径。按提示安装，重启后打开侧栏的「资讯助手」。

如果你的插件市场已收录本插件，也可以搜索「资讯助手」安装。使用 DSH 命令行时，可以直接安装发行包。

```sh
dsh plugin add https://github.com/super-503/dsh-newsassistant/releases/download/v0.18.10/dsh-news-aibase-0.18.10.tgz
```

<details>
<summary>从源码构建或手动安装</summary>

已有安装包时，可以跳过构建。自行构建请准备 Node.js 24 和 pnpm 11，在项目根目录依次运行以下命令。

```sh
npm --prefix worker ci
pnpm --dir frontend install --frozen-lockfile
pnpm --dir frontend build
cd dsh-plugin
npm pack --ignore-scripts
```

构建会生成阅读面板并内置个人 Worker 部署包。最后一步将已构建的文件打包为 `dsh-plugin/dsh-news-aibase-<版本>.tgz`。

Windows 和 macOS 使用同一份安装包。在 DSH NEXT 的「插件 → 安装第三方插件」中填入安装包的完整本地路径，按提示安装，重新打开 DSH，在侧栏找到「资讯助手」。

</details>

### 2. 连接个人 Worker

进入「采集管理 → 服务连接」。

- **首次部署**　Windows 可使用一键部署。macOS 请打开「Worker 部署教程 → 手动部署」。部署完成后妥善保存服务地址和 `NEWS_TOKEN`。
- **已有服务**　填入原地址和访问密钥，点击「连接并检查」。已有订阅和采集计划随原服务保留。

部署、升级和连接排查见 [个人 Worker 指南](worker/README.md)。

### 3. 读到第一篇资讯

打开「我的订阅 → AIBase」，点击「立即采集」。看到「上次成功」时间更新后，回到「知识库 → 订阅动态」打开文章。

还可以从内置目录选择公开 RSS / Atom 站点，通过微信读书授权订阅公众号，或按昵称、UID、空间链接添加 B 站 UP 主。各来源的收录范围、更新延迟和授权要求见 [渠道和授权](worker/README.md#渠道和授权)。

### 4. 按需启用 AI 和飞书

**AI 阅读**　在「AI 字段 → 模型配置」跟随 DSH 默认模型，或选择 DSH 已配置的模型。也可以添加兼容 Chat Completions 的 HTTPS 服务。打开文章后点击「生成分析」，或在底部输入问题。切换模型后，点击「重新分析」更新已有结果。

**飞书推送**　在「推送配置 → 飞书绑定」打开接入教程，依次完成 [创建机器人](frontend/design-demos/news/feishu-guide/app.md)、[扫码绑定](frontend/design-demos/news/feishu-guide/bind.md) 和 [试发与定时](frontend/design-demos/news/feishu-guide/push.md)。已有绑定时，可直接查看 [常见问题](frontend/design-demos/news/feishu-guide/faq.md)。

## 扩展渠道

想订阅的渠道还没接入？欢迎自己动手添加，也可以在本仓库的 [Issues](https://github.com/super-503/dsh-newsassistant/issues) 里和我交流。

- **添加 RSS / Atom 站点**　参考 [订阅源目录](worker/catalog.js) 中的现有条目，填写唯一标识、站点名称和订阅地址。确认文章链接能通过域名校验，再重新构建插件并更新个人 Worker。
- **接入新的平台**　可以从 [前端渠道列表](frontend/design-demos/news/channels.js) 和 [Worker 采集服务](worker/service.js) 入手，参照现有渠道实现订阅、采集和展示。
- **在 Issues 里提建议**　写上渠道名称、公开示例链接，以及你希望收到哪些内容。如果有公开的 RSS 地址或接口文档，也欢迎一起贴上。请勿附上登录凭据、个人密钥或私有订阅链接。

## 数据与隐私

| 位置 | 涉及的数据 |
| --- | --- |
| 本机 DSH 插件 | 收藏的素材、个人字段和模型设置。Windows 使用 DPAPI 保存验证过的 Worker 连接，macOS 手动连接在退出后需重新填写。 |
| 个人 Cloudflare Worker | 订阅、采集计划、资讯索引、渠道授权会话、飞书应用凭据和绑定信息。每位使用者自行部署和管理。 |
| 模型服务 | 分析和问答会把相关正文、分析要求或问题发送给选定的模型。调用可能产生费用。自定义模型密钥保存在本机。 |
| 外部渠道与飞书 | B 站云端公开订阅会向公共 RSSHub 服务查询 UP 主 UID。启用飞书后，选定的内容会发送至绑定账号。 |

请只订阅有权访问的内容，遵守来源平台的使用规则。文章、图片和视频的权利归各自权利人所有。分享问题或截图前，请遮盖密钥、登录二维码、服务地址和个人账号信息。

## 开发与测试

| 目录 | 职责 |
| --- | --- |
| [dsh-plugin/](dsh-plugin/) | DSH 插件入口、本机存储、模型调用和服务连接 |
| [frontend/design-demos/news/](frontend/design-demos/news/) | Vue 3 正式面板、阅读器、订阅管理和内置教程 |
| [worker/](worker/) | Cloudflare Workers、SQLite Durable Object、定时采集和飞书推送 |

安装依赖后，在仓库根目录运行类型检查和自动化测试。

```sh
pnpm --dir frontend type-check
node --test worker/*.test.js worker/*.test.mjs dsh-plugin/*.test.js
```

`pnpm --dir frontend dev` 监听源码变化并重新构建 DSH 面板。新增 Worker 运行文件时，请同步更新 [构建脚本](frontend/design-demos/news/build-live.mjs) 中的 `workerFiles` 清单。
