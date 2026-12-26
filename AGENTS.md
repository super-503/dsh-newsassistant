# 资讯推荐助手开发指南

本仓库包含 DSH 资讯助手插件、Vue 面板和个人 Cloudflare Worker。修改前端代码前必须先读「前端项目概览」及其子节，包括工具复用流程和工程质量要求。

## 目录结构

- `dsh-plugin/` 负责 DSH 插件入口、个人服务连接、模型配置和本机数据。
- `frontend/` 负责插件面板及其构建。
- `worker/` 负责资讯采集、订阅、索引、飞书绑定和定时推送。个人数据存储在 SQLite Durable Object。

## 通用开发规则

- 动手写代码前，先在仓库内搜索是否已有同类或相似逻辑；能复用则复用，不能复用也采用相同写法，保证代码可读性和一致性。
- 代码、注释、重构方案、计划说明一律只写**现在的版本**：描述当前逻辑是什么、方案最终是什么样。不要写变更过程和取舍理由（如"因为 X 所以把这部分改成 Y"），这类内容属于 ADR / commit message，不混进代码、注释和计划本身。
- 分包/目录规范以本文的「目录结构」和「前端目录结构」为准，新增代码先确认归属的模块和目录，不要另起分包结构。
- 模块间只通过公开类型依赖，禁止复制实现形成双份逻辑
- 兜底处理，能力边界要考虑清楚，只在有必要时做。不要仅为了保证代码可运行，做太多兜底，导致代码隐藏关键问题，未被发现

- 只改与需求直接相关的文件。修改接口、数据字段和持久化结构时先检查调用方和已有用户数据的兼容性。
- 不要提交真实密钥、token、账号密码、内网凭据、连接配置、构建产物和设计草稿。
- 变更定时任务、采集、推送或外部服务交互时补充或运行对应测试。验证中使用测试数据，避免触发真实推送。
- 修改文档或注释后核对内容和引用路径。无法完整验证时说明未验证项和原因。

## 构建与验证

在仓库根目录运行以下命令。安装与部署步骤见 [README.md](README.md) 和 [个人 Worker 说明](worker/README.md)。

| 任务 | 命令 |
| --- | --- |
| 安装 Worker 依赖 | `npm --prefix worker ci` |
| 验证 Worker 和 DSH 插件 | `node --test worker/*.test.js worker/*.test.mjs dsh-plugin/*.test.js` |
| 打包插件 | 先构建面板，再在 `dsh-plugin/` 下运行 `npm pack` |

`frontend/design-demos/news/build-live.mjs` 生成面板和个人 Worker 部署包。新增 Worker 运行文件时同步更新 `workerFiles`。

## 前端项目概览（`frontend/`）

正式面板使用 Vue 3、TypeScript、Vite、pnpm、Element Plus、Axios、CSS 和 SCSS。视觉样式遵循 `design-demos/news/ink/ink.css`，通过 `theme.js` 跟随 DSH 主题。验证时检查实际面板和深浅主题。

### 前端常用命令

在 `frontend/` 下运行 `pnpm install --frozen-lockfile` 安装依赖。`pnpm dev` 监听并重新打包面板，`pnpm type-check` 执行类型检查，`pnpm build` 执行类型检查并构建插件面板。

### 前端目录结构

- `design-demos/news/main.js` 注册全局组件，`Live.vue` 是面板入口。业务组件、组合函数和教程就近放置。按需显式导入 Vue API 和组件。
- `src/axios/request.ts` 封装 HTTP 请求，业务代码复用 `get` 和 `post`。
- `src/views/newsAdmin/` 存放共享标签页、来源头像、日期格式和确认弹窗。
- `src/icons/svg/` 存放图标，`src/styles/design-system/` 存放共享样式变量。
- 通用工具函数按用途放在现有模块中。复用前按下文流程核对，新增通用工具导出后同步更新工具索引。

### 前端工具复用流程

1. **Shortlist**。先搜索 `frontend/src/`，从工具索引、同类模块和现有调用中列出候选。
2. **Confirm**。阅读候选实现及调用方，核对输入、输出和适用范围。
3. **Verdict**。符合需求时复用。没有合适的实现时，在对应模块按现有写法新增。

| 用途 | 工具入口 |
| --- | --- |
| HTTP 请求 | `src/axios/request.ts` |
| 资讯日期和时间格式化 | `src/views/newsAdmin/components/newsFormat.ts` |
| 操作确认弹窗 | `src/views/newsAdmin/newsNotify.ts` |

### 前端编码要点

- 组件用 `PascalCase`，变量/函数用 `camelCase`；格式遵循 `.prettierrc.json`（2 空格、无分号、单引号、120 列）
- 严格 TypeScript，避免 `any`；Props 用 `defineProps<{ ... }>()`
- 用户可见错误用 Element Plus 的 `ElMessage` 反馈
- 改动 `.vue` / `.ts` 后运行 `pnpm type-check` 验证。不要把无关重构混入需求改动。

### 前端组件与数据流规则

- `el-tabs` 的标签页内容要懒加载（`el-tab-pane` 加 `lazy`），避免一次性渲染所有 tab。
- 动作和其功能封装到同一个组件：例如按钮和它触发的逻辑（弹窗、请求、状态变更）封装成一个组件，父组件只关心布局，不关心逻辑。
- 单个组件尽量不超过 600 行，超过时按上一条的思路拆分。
- 数据变化流程保持清晰：在事件触发处修改主数据，在回调中修改其他关联数据，避免数据在多处交叉修改。
- 弹窗（Dialog/Drawer 等）样式复用全局样式，不要在组件内重新定义一套弹窗样式。
- 用**项目组件库**去做原型，保证还原时的一致/准确性
