import { randomBytes } from 'node:crypto'
import { createConnection } from 'node:net'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { pathToFileURL } from 'node:url'

async function ask(message) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout })
  try {
    return (await prompt.question(message)).trim()
  } finally {
    prompt.close()
  }
}

function run(command, options = {}) {
  const { input, interactive, env } = options
  return spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', ...command.split(' ')], {
    encoding: 'utf8', input, stdio: interactive ? 'inherit' : 'pipe',
    env: { ...process.env, NODE_USE_ENV_PROXY: '1', WRANGLER_HIDE_BANNER: 'true', NO_COLOR: '1', ...env }
  })
}

function cloudflare(cli, account) {
  const auth = cli('auth token --json')
  if (auth.status !== 0) throw Error('无法获取授权，请重新登录 Cloudflare。')
  const { token } = JSON.parse(auth.stdout)
  if (!token) throw Error('请使用 Cloudflare 设备码登录。')
  const base = 'https://api.cloudflare.com/client/v4/accounts/' + encodeURIComponent(account) + '/workers/'
  return async (path, body) => {
    const response = await fetch(base + path, {
      method: body ? 'PUT' : 'GET', redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body)
    })
    const data = await response.json()
    if (response.ok && data.success) return data.result
    const code = data.errors?.[0]?.code
    throw Object.assign(Error('Cloudflare 请求失败，请核对网络和账号权限。错误码 ' + (code ?? response.status)), {code})
  }
}

export async function domain(api, create) {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const current = await api('subdomain')
      if (!current?.subdomain) throw Error('无法确认账号子域名。')
      return current.subdomain
    } catch (error) {
      if (error.code !== 10007 || !create) throw error
    }
    const subdomain = 'news-' + randomBytes(6).toString('hex')
    try {
      const registered = await api('subdomain', { subdomain })
      if (registered?.subdomain !== subdomain) throw Error('子域名注册结果未确认。')
      return subdomain
    } catch (error) {
      if (error.code !== 10031) throw error
    }
  }
  throw Error('未能注册可用的 workers.dev 子域名，请稍后重试。')
}

// 仅插件内启动的向导使用本机管道。连接未确认时保留结果窗口供用户手动连接。
export function connectPlugin(result, pipe, key) {
  if (!pipe || !key) return Promise.resolve(false)
  return new Promise(resolve => {
    const socket = createConnection(pipe)
    let reply = ''
    socket.setEncoding('utf8')
    socket.setTimeout(50000, () => socket.destroy())
    socket.once('connect', () => socket.write(JSON.stringify({ key, url: result.url, token: result.token }) + '\n'))
    socket.on('data', chunk => { reply += chunk })
    socket.once('error', () => resolve(false))
    socket.once('close', () => resolve(reply === 'connected'))
  })
}

function showResult(result) {
  const script = readFileSync('result.ps1', 'utf8')
  const window = spawnSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')
  ], { input: JSON.stringify(result), encoding: 'utf8' })
  if (window.status !== 0) throw Error('结果窗口无法打开，请在「服务连接 → Worker 部署教程 → 手动部署」查看密钥重设步骤。')
}

function secrets(run, name) {
  const result = run('secret list --format json')
  if (result.status !== 0) {
    if ((result.stderr + result.stdout).includes('Worker "' + name + '" not found.')) return null
    throw Error('无法检查已有服务，请检查网络、账号和 Worker 管理权限。未写入密钥。')
  }
  const list = JSON.parse(result.stdout)
  if (!Array.isArray(list) || list.some(entry => typeof entry?.name !== 'string')) throw Error('无法确认密钥状态。')
  return list.map(entry => entry.name)
}

export async function setup(name, cli = run, question = ask, provider = cloudflare, upgrade = false) {
  console.log('1/3  检查 Cloudflare 登录')
  let account = cli('whoami --json')
  if (account.status !== 0 || !JSON.parse(account.stdout).loggedIn) {
    console.log('请在浏览器确认设备码授权，完成后回到此窗口。')
    if (cli('login --device', { interactive: true }).status !== 0) throw Error('登录未完成。')
    account = cli('whoami --json')
  }
  if (account.status !== 0) throw Error('无法确认登录状态。')
  const { accounts, loggedIn } = JSON.parse(account.stdout)
  if (!loggedIn || !accounts?.length) throw Error('没有可用的 Cloudflare 账号。')
  let selected = accounts[0]
  if (accounts.length > 1) {
    accounts.forEach((item, i) => console.log(i + 1, item.name))
    selected = accounts[Number(await question('请选择账号序号：')) - 1]
  }
  if (!selected?.id) throw Error('请选择有效账号。')
  const scoped = (command, options) => cli(command, {
    ...options, env: { ...options?.env, CLOUDFLARE_ACCOUNT_ID: selected.id }
  })
  console.log('2/3  准备个人服务  ' + selected.name)
  const api = provider(scoped, selected.id)
  let list = secrets(scoped, name)
  if (upgrade && !list?.includes('NEWS_TOKEN')) throw Error('未找到已配置密钥的原服务，已停止升级。请核对账号和 wrangler.jsonc 中的 name。')
  if (list !== null) {
    const { bindings } = await api('scripts/' + name + '/settings')
    if (!bindings?.some(b => b.name === 'LIBRARY' && b.type === 'durable_object_namespace' && b.class_name === 'PersonalLibrary')) {
      throw Error('同名服务并非可识别的资讯助手，未作修改。请修改 wrangler.jsonc 的 name 后重试。')
    }
    const route = await api('scripts/' + name + '/subdomain')
    if (!route?.enabled) throw Error('已有服务未启用 workers.dev，请先在 Cloudflare 后台检查域名设置。')
  }
  const subdomain = await domain(api, list === null)
  if (!/^[a-z0-9-]+$/.test(subdomain)) throw Error('账号域名无效。')
  const url = 'https://' + name + '.' + subdomain + '.workers.dev'
  if (upgrade || list === null) {
    console.log(upgrade ? '正在升级 '+url : '正在发布个人服务')
    const result = scoped(upgrade ? 'deploy --keep-vars' : 'deploy')
    if (result.status !== 0) throw Error('发布失败。请检查网络和账号权限，或查看「服务连接 → Worker 部署教程 → 手动部署」。')
    list = secrets(scoped, name)
    if (!list) throw Error('暂时无法确认发布结果，请稍后重试。')
  }
  console.log('3/3  检查连接配置')
  if (upgrade) {
    if (!list.includes('NEWS_TOKEN')) throw Error('升级后未检测到原密钥，请检查服务配置。')
    return {url,token:null,upgraded:true}
  }
  if (list.includes('NEWS_TOKEN')) return { url, token: null }
  const token = randomBytes(32).toString('hex')
  if (scoped('secret put NEWS_TOKEN', { input: token }).status !== 0) {
    throw Error('密钥写入未确认。请按教程检查或重设 NEWS_TOKEN。')
  }
  return { url, token }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    const { NEWS_SETUP_PIPE: pipe, NEWS_SETUP_KEY: key } = process.env
    delete process.env.NEWS_SETUP_PIPE
    delete process.env.NEWS_SETUP_KEY
    const result = await setup(JSON.parse(readFileSync('wrangler.jsonc', 'utf8')).name, run, ask, cloudflare, process.argv[2] === '--upgrade')
    const connected = await connectPlugin(result, pipe, key)
    showResult({ ...result, connected })
  } catch (error) {
    console.error('部署向导已停止。' + (error instanceof SyntaxError ? '无法解析配置或命令结果。' : error.message))
    process.exitCode = 1
  }
}
