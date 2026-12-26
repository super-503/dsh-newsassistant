# 资讯助手 · DSH News Assistant

AIBase、微信公众号、RSS / Atom 和 B 站订阅阅读，支持保存到本机、AI 分析和飞书定时简报。

Read articles and watch videos in DSH. A personal Cloudflare Worker collects updates and sends scheduled Feishu digests. AI and Feishu are optional.

## 安装与使用 · Installation

在 DSH NEXT 中打开「插件 → 安装第三方插件」，填写[预构建安装包](https://github.com/super-503/dsh-newsassistant/releases/download/v0.18.10/dsh-news-aibase-0.18.10.tgz)的本地路径。使用 DeepSeek Harness 命令行时也可以运行下方命令。

To install from the terminal, use the DSH CLI with the explicit version.

```sh
dsh plugin add dsh-news-aibase@0.18.10
```

安装后打开「资讯助手 → 采集管理 → 服务连接」，部署或连接自己的 Worker。不要公开访问密钥或登录二维码。

Open **资讯助手 → 采集管理 → 服务连接** and connect your own Worker. Keep access tokens and sign-in QR codes private.

[中文指南](https://github.com/super-503/dsh-newsassistant#readme) · [English guide](https://github.com/super-503/dsh-newsassistant/blob/main/README.en.md) · [Issues](https://github.com/super-503/dsh-newsassistant/issues)

仅供技术分享与个人学习，禁止商用。For non-commercial study and technical exchange only.
