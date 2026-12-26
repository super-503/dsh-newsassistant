import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WorkerError } from './worker.js'

export const workerArchive = fileURLToPath(new URL('./personal-worker-bundle.zip', import.meta.url))

// 用户在本机确认后，向导只运行随插件交付的部署工具。
const prepare = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$message = '将运行插件内的部署工具，联网准备依赖并在你的 Cloudflare 账号下部署个人服务。新生成的连接信息将自动验证并加密保存在本机。是否继续？'
$answer = [Windows.Forms.MessageBox]::Show($message, '资讯助手 · 一键部署', 'YesNo', 'Question', 'Button2')
if ($answer -ne 'Yes') { exit 0 }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[IO.Compression.ZipFile]::ExtractToDirectory($env:NEWS_SETUP_ARCHIVE, $PWD.Path)
$wizard = Start-Process -FilePath "$env:SystemRoot\System32\cmd.exe" -ArgumentList '/d /c 一键部署.cmd' -WorkingDirectory (Join-Path $PWD.Path 'worker') -WindowStyle Normal -PassThru
[Console]::WriteLine('started')
$wizard.WaitForExit()
exit $wizard.ExitCode
`

async function launchSetup(env, onClose) {
  if (process.platform !== 'win32') throw new WorkerError('请下载 Worker 压缩包，按「手动部署」操作')
  let dir
  try {
    dir = await mkdtemp(join(tmpdir(), 'news-worker-'))
    const helper = execFile(
      join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoProfile', '-NonInteractive', '-STA', '-EncodedCommand', Buffer.from(prepare, 'utf16le').toString('base64')],
      { cwd: dir, windowsHide: true, env: { ...process.env, NEWS_SETUP_ARCHIVE: workerArchive, ...env } }
    )
    return new Promise((resolve, reject) => {
      helper.stdout.once('data', () => resolve({ started: true }))
      helper.once('error', reject)
      helper.once('close', code => {
        onClose(code)
        rm(dir, { recursive: true, force: true, maxRetries: 3 })
          .catch(error => console.warn('清理部署临时目录失败', error))
        if (code === 0) resolve({ started: false })
        else reject(Error('部署向导启动失败'))
      })
    })
  } catch (error) {
    if (dir) await rm(dir, { recursive: true, force: true })
    throw error
  }
}

// 向导通过本次部署专用的本机管道回传结果。页面只读取进度和地址。
export function createSetup(worker, launch = launchSetup, retryDelays = [2000, 4000, 8000]) {
  let session
  return async ({ intent, owner }) => {
    if (!['deploy', 'status'].includes(intent)) throw new WorkerError('请从服务连接页启动部署')
    if (!/^[a-f0-9-]{36}$/.test(owner)) throw new WorkerError('请重新打开资讯助手')
    if (intent === 'status') {
      if (session?.owner !== owner) return { stage: 'idle' }
      const status = session.status
      if (['connected', 'failed', 'existing', 'stopped'].includes(status.stage)) session.status = { stage: 'idle' }
      return status
    }
    if (session?.running) throw new WorkerError('部署向导已打开，请查看桌面窗口')
    const task = { owner, running: true, status: { stage: 'confirm' } }
    session = task
    const key = randomUUID()
    const pipe = process.platform === 'win32'
      ? '\\\\.\\pipe\\news-worker-' + randomUUID()
      : join(tmpdir(), 'news-worker-' + randomUUID())
    const server = createServer(socket => {
      socket.setEncoding('utf8')
      socket.setTimeout(10000, () => socket.destroy())
      socket.on('error', () => socket.destroy())
      let data = ''
      socket.on('data', async chunk => {
        data += chunk
        if (data.length > 2048) return socket.destroy()
        if (!data.includes('\n')) return
        socket.pause()
        let result
        try { result = JSON.parse(data) } catch { return socket.destroy() }
        if (result?.key !== key || task.status.stage !== 'deploying') return socket.destroy()
        const { url, token } = result
        if (!/^https:\/\/[\w-]+\.[\w-]+\.workers\.dev$/.test(url)) return socket.destroy()
        server.close()
        socket.setTimeout(0)
        task.status = { stage: 'connecting', address: url }
        for (const wait of [0, ...retryDelays]) {
          if (wait) await delay(wait)
          if (!task.running) return socket.destroy()
          try {
            const state = token
              ? await worker({ action: 'connect', owner, address: url, token, automatic: true })
              : await worker({ action: 'state', owner })
            if (state.origin !== url) break
            task.status = { stage: 'connected', address: url }
            return socket.end('connected')
          } catch (error) {
            if (!token || error instanceof WorkerError) break
          }
        }
        task.status = { stage: token ? 'failed' : 'existing', address: url }
        socket.end('manual')
      })
    })
    const finish = () => {
      task.running = false
      if (server.listening) server.close()
      if (task.status.stage === 'confirm') task.status = { stage: 'idle' }
      if (['deploying', 'connecting'].includes(task.status.stage)) task.status = { stage: 'stopped' }
    }
    try {
      server.listen(pipe)
      await once(server, 'listening')
      const { started } = await launch({ NEWS_SETUP_PIPE: pipe, NEWS_SETUP_KEY: key }, finish)
      if (started && task.running) task.status = { stage: 'deploying' }
      return task.status
    } catch (error) {
      finish()
      throw error
    }
  }
}
