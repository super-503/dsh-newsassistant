资讯助手通过**飞书应用机器人**给你发单聊卡片。只需绑定自己的飞书账号，无需建群或填写 Webhook。已有发布成功的应用？核对权限后直接看「扫码绑定」。

### 1. 创建企业自建应用

登录 <a href="https://open.feishu.cn/app" target="_blank" rel="noopener noreferrer">飞书开发者后台 ↗</a>，选中接收通知的账号所在的组织。

1. 点 **创建企业自建应用**，填写名称和描述，例如「个人资讯助手」。
2. 打开 **添加应用能力**，找到 **机器人**，点 **添加**。

### 2. 给机器人开通权限

进入 **权限管理 → 开通权限**，选择 **应用身份权限**，分别搜索并勾选以下权限。

**发送卡片（必选）**　`im:message:send_as_bot`

**上传封面（按需）**　搜索 `im:resource:upload`。找不到时选 `im:resource`（获取与上传图片或文件资源）。<a href="https://open.feishu.cn/document/server-docs/im-v1/image/create" target="_blank" rel="noopener noreferrer">两项权限任选其一 ↗</a>。

只需要标题和链接时，可以只开通发送权限，试发和定时推送时分别关闭封面。

### 3. 发布并确认可用范围

进入 **版本管理与发布 → 创建版本**，填写版本号和说明，把接收通知的本人账号加入 **可用范围**。保存后申请线上发布。若需要管理员审核，等版本发布成功再绑定。

> 后续补开权限也要发布新版本。可查看<a href="https://open.feishu.cn/document/best-practices/intro-to-custom-app-review?lang=zh-CN" target="_blank" rel="noopener noreferrer">飞书发布与审核指南 ↗</a>。
