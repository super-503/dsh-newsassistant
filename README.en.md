# DSH News Assistant

[简体中文](README.md) · **English**

**DSH News Assistant is available.** [Download the plugin](https://github.com/super-503/dsh-newsassistant/releases/download/v0.18.10/dsh-news-aibase-0.18.10.tgz) · [All releases](https://github.com/super-503/dsh-newsassistant/releases)

Read articles and watch videos from AIBase, WeChat Official Accounts, RSS and Atom feeds, and Bilibili creators in one chronological feed in the DSH sidebar. Save articles on your device, ask questions about what you’re reading, or have a model pull out the details that matter to you.

**For non-commercial use only.** This project is for sharing technical knowledge, personal learning, and discussion. Please do not use it for commercial services, paid distribution, or other for-profit activities.

[Use cases](#use-cases) · [Screenshots](#screenshots) · [Getting started](#getting-started) · [Adding sources](#adding-sources) · [Data and privacy](#data-and-privacy) · [Development and testing](#development-and-testing)

![Light theme with a chronological feed on the left and an article, AI analysis, and a follow-up question box on the right](assets/screenshots/reading.png)

*These screenshots show the plugin running with sample subscriptions, articles, analysis results, and a fictional recipient. The panel follows the light or dark theme in DSH.*

## Use cases

| Goal | How to use the plugin |
| --- | --- |
| Catch up over breakfast | Filter your feed by source. Read the articles first, then switch to videos. Search by title to find a story you saw yesterday. |
| Follow a technical topic | Set up recurring questions such as “What problem does this solve?” and “What are its limitations?” Ask about the experiment settings as you read. |
| Collect material for a talk | Choose **Save locally** (保存到本机). Search your saved items by title or source, then open the original to verify a quote. |
| Get one evening briefing | Choose the sources, item count per source, and delivery time for your Feishu digest. Your personal Worker can collect and deliver updates while your computer is off. |

## Screenshots

### Ask different questions for each source

Define reusable analysis fields under **AI 字段 → 全局字段**, then choose which ones to apply to each subscription under **我的订阅**. In this example, opening an article from the second WeChat account automatically generates a summary and practical suggestions.

![WeChat subscription settings with two analysis fields selected, automatic analysis enabled, and the next collection time](assets/screenshots/subscriptions.png)

### Preview a Feishu digest

The preview groups headlines, cover images, and original links by source. Check the recipient and choose whether to include covers and locally saved analysis. Confirming a test sends a real message to your linked Feishu account and leaves scheduled delivery progress unchanged.

![Dark theme with Feishu delivery options on the left and a digest preview grouped by source on the right](assets/screenshots/digest.png)

## Getting started

You’ll need a version of DSH NEXT that supports third-party plugins and a Cloudflare account of your own. Supported DSH core versions are `0.2.1-rc.4–5`, `0.2.2-rc.1–5`, and `0.3.0-rc.1–5`. You can start reading without configuring AI or Feishu.

The instructions below use the Chinese labels shown in the plugin. The linked setup guides are in Chinese.

### 1. Install the plugin

Download [dsh-news-aibase-0.18.10.tgz](https://github.com/super-503/dsh-newsassistant/releases/download/v0.18.10/dsh-news-aibase-0.18.10.tgz) and leave it compressed. In DSH NEXT, open **插件 → 安装第三方插件**, enter the full local path to the file, and follow the prompts. Restart DSH and open **资讯助手** from the sidebar.

If your marketplace lists this plugin, search for **资讯助手**. You can also install the release directly from the DSH CLI.

```sh
dsh plugin add https://github.com/super-503/dsh-newsassistant/releases/download/v0.18.10/dsh-news-aibase-0.18.10.tgz
```

<details>
<summary>Build from source or install a local package</summary>

If you already have the plugin package, skip the build. To build it yourself, install Node.js 24 and pnpm 11, then run these commands from the repository root.

```sh
npm --prefix worker ci
pnpm --dir frontend install --frozen-lockfile
pnpm --dir frontend build
cd dsh-plugin
npm pack --ignore-scripts
```

The build generates the reading panel and bundles the files needed to deploy your personal Worker. The last command creates `dsh-plugin/dsh-news-aibase-<version>.tgz`.

The same package works on Windows and macOS. In DSH NEXT, go to **插件 → 安装第三方插件**, enter the full local path to the `.tgz` file, and follow the prompts. Restart DSH and open **资讯助手** from the sidebar.

</details>

### 2. Connect your personal Worker

Open **采集管理 → 服务连接** (Collection → Service connection).

- **First deployment** — On Windows, use the one-click deployment option. On macOS, open **Worker 部署教程 → 手动部署** for manual setup. Keep the service URL and `NEWS_TOKEN` in a safe place.
- **Existing deployment** — Enter your existing URL and access token, then select **连接并检查** to verify the connection. Your subscriptions and collection schedules stay with that Worker.

See the [personal Worker guide](worker/README.md) for deployment, upgrades, and troubleshooting.

### 3. Read your first article

Go to **我的订阅 → AIBase** and select **立即采集** (Fetch now). Once **上次成功** shows a new timestamp, open **知识库 → 订阅动态** and choose an article.

You can also pick RSS and Atom feeds from the built-in directory, authorize access through WeRead to follow WeChat Official Accounts, or add Bilibili creators by name, UID, or profile URL. See [sources and authorization](worker/README.md#渠道和授权) for coverage, update delays, and sign-in requirements.

### 4. Set up AI and Feishu if you want them

**AI reading.** Under **AI 字段 → 模型配置**, follow the DSH default model, choose another model configured in DSH, or add an HTTPS endpoint compatible with the Chat Completions API. Open an article and select **生成分析** (Generate analysis), or type a question at the bottom of the page. After switching models, select **重新分析** to refresh the results.

**Feishu digests.** Open the setup guide under **推送配置 → 飞书绑定**. [Create a bot](frontend/design-demos/news/feishu-guide/app.md), [link your account by QR code](frontend/design-demos/news/feishu-guide/bind.md), then [test and schedule delivery](frontend/design-demos/news/feishu-guide/push.md). If your account is already linked, see the [FAQ](frontend/design-demos/news/feishu-guide/faq.md).

## Adding sources

Missing a source you’d like to follow? You’re welcome to add it yourself or [open an issue](https://github.com/super-503/dsh-newsassistant/issues) to discuss it with me.

- **Add an RSS or Atom feed.** Follow the examples in the [feed directory](worker/catalog.js). Give the feed a unique key, a display name, and a URL. Check that article links pass domain validation, then rebuild the plugin and update your Worker.
- **Integrate a new platform.** Start with the [channel list](frontend/design-demos/news/channels.js) and the [Worker collection service](worker/service.js). Use an existing channel as a reference for subscriptions, collection, and display.
- **Suggest a source in Issues.** Include its name, a public example URL, and the kind of updates you’d like to receive. A public feed URL or API documentation is helpful. Leave out credentials, personal keys, and private feed links.

## Data and privacy

| Location | What it stores or receives |
| --- | --- |
| DSH plugin on your device | Saved reading material, custom analysis fields, and model settings. Windows uses DPAPI to protect verified Worker connection details. On macOS, re-enter manual connection details after restarting DSH. |
| Your Cloudflare Worker | Subscriptions, collection schedules, the article index, source login sessions, Feishu app credentials, and account links. Each user deploys and manages their own Worker. |
| Model provider | The selected model receives relevant article text and your analysis instructions or questions. Requests may incur charges. Custom model API keys are stored locally. |
| External services | When you enable public Bilibili subscriptions in the cloud, the Worker sends creator UIDs to a public RSSHub service. Feishu delivers selected content to your linked account. |

Only subscribe to content you have permission to access and follow each platform’s terms. Rights to articles, images, and videos remain with their respective owners. Before posting an issue or screenshot, redact keys, sign-in QR codes, service URLs, and personal account details.

## Development and testing

| Directory | Contents |
| --- | --- |
| [dsh-plugin/](dsh-plugin/) | DSH plugin entry point, local storage, model requests, and service connections |
| [frontend/design-demos/news/](frontend/design-demos/news/) | Vue 3 plugin panel, reader, subscription settings, and built-in guides |
| [worker/](worker/) | Cloudflare Worker, SQLite-backed Durable Object, scheduled collection, and Feishu delivery |

After installing dependencies, run the type check and automated tests from the repository root.

```sh
pnpm --dir frontend type-check
node --test worker/*.test.js worker/*.test.mjs dsh-plugin/*.test.js
```

Run `pnpm --dir frontend dev` to watch for changes and rebuild the DSH panel. When you add a runtime file to the Worker, include it in the `workerFiles` list in the [build script](frontend/design-demos/news/build-live.mjs).
