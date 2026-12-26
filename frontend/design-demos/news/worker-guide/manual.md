**已有 Worker 地址和访问密钥？** 直接看第 4 步。换电脑也可以沿用原服务，订阅、飞书绑定和定时任务都会保留。

首次部署请准备好 <a href="https://dash.cloudflare.com/sign-up" target="_blank" rel="noopener noreferrer">Cloudflare 账号</a>，点击下方 **下载部署包**，完整解压 `personal-worker.zip`。

### 1. 打开终端并登录

安装 <a href="https://nodejs.org/zh-cn/download" target="_blank" rel="noopener noreferrer">Node.js 24</a>。在解压后的 `worker` 目录打开终端，确认目录中有 `wrangler.jsonc`。

**Mac**　<a href="https://developers.cloudflare.com/workers/wrangler/install-and-update/" target="_blank" rel="noopener noreferrer">Wrangler 要求 macOS 13.5 或以上</a>。打开「终端」，输入 `cd` 和一个空格，从访达将 `worker` 文件夹拖进终端，再按回车。跳过包里的 Windows 脚本。

**Windows**　在该文件夹的地址栏输入 `cmd` 并按回车。

逐行运行以下命令，按提示在浏览器中授权，核对最后一条命令显示的账号。

```sh
npm ci
npx wrangler login --device
npx wrangler whoami
```

### 2. 首次发布 Worker

如果只需重设密钥，确认 `wrangler.jsonc` 中的 `name` 与原 Worker 名称一致，直接去第 3 步。

首次发布前，确认账号下没有其他服务使用 `personal-news` 这个名称。如有重名，先将配置中的 `name` 改成未使用的名称。

```sh
npm run deploy
```

若提示注册子域名，选择 `yes`，输入一个可用的名称，无需填写域名后缀。保存发布结果中以 `.workers.dev` 结尾的 HTTPS 地址。

### 3. 设置或重设访问密钥

用密码管理器生成并保存 64 位随机字母和数字。运行下方命令，等出现输入提示后粘贴密钥并按回车。

```sh
npx wrangler secret put NEWS_TOKEN
```

> 重设后旧密钥会失效。请在所有使用此 Worker 的设备上更新连接。

### 4. 返回「服务连接」

填写完整的 HTTPS 地址（例如 `https://personal-news.example.workers.dev`）和对应的 `NEWS_TOKEN`，点击 **连接并检查**。进入「我的订阅」后，选择 **AIBase → 立即采集**，查看上次成功时间。

> Mac 请在密码管理器中保留这两项。完全退出并重新打开 DSH 后，只需重新连接，无需再次部署。
