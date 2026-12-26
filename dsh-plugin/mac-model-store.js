import { execFile } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

const service = 'dsh-news-aibase.models.v1'
const itemNotFound = 44 // errSecItemNotFound (-25300) 的进程退出码

function keychain(args, input) {
  if (process.platform !== 'darwin') throw Error('当前系统无法访问 macOS 钥匙串')
  return new Promise((resolve, reject) => {
    const child = execFile('/usr/bin/security', args, { timeout: 30000 }, (error, output) => {
      if (error?.code === itemNotFound && !input) return resolve(undefined)
      if (error) return reject(Error('无法访问 macOS 钥匙串'))
      resolve(output.trim())
    })
    child.stdin.on('error', () => reject(Error('无法写入 macOS 钥匙串')))
    child.stdin.end(input)
  })
}

// 钥匙串按 DSH 配置目录保存独立密钥，模型凭据只写入经认证加密的本机文件。
export function macModelStore({
  dir = join(homedir(), '.config', 'NewsAssistant', 'models'),
  security = keychain
} = {}) {
  function file(owner) {
    if (typeof owner !== 'string' || !/^[a-f0-9]{64}$/.test(owner)) {
      throw Error('无效的本机配置')
    }
    return join(dir, owner + '.bin')
  }

  async function key(owner, savePath) {
    const find = () => security(['find-generic-password', '-s', service, '-a', owner, '-w'])
    let hex = await find()
    if (hex === undefined && savePath) {
      // 钥匙串未解锁或缺少密钥时保留已有密文。
      try {
        await stat(savePath)
        throw Error('无法读取 macOS 钥匙串中的模型密钥')
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
      const generated = randomBytes(32).toString('hex')
      // 只通过标准输入写入密钥，不在进程参数中包含密钥或覆盖已有条目。
      await security(['-i'], `add-generic-password -s ${service} -a ${owner} -w ${generated}\n`)
      hex = await find()
      if (hex !== generated) throw Error('无法确认 macOS 钥匙串中的模型密钥')
    }
    if (!/^[a-f0-9]{64}$/.test(hex)) throw Error('无法读取 macOS 钥匙串中的模型密钥')
    return Buffer.from(hex, 'hex')
  }

  return {
    async load(owner) {
      const path = file(owner)
      let bytes
      try { bytes = await readFile(path) }
      catch (error) {
        if (error.code === 'ENOENT') return
        throw error
      }
      if (bytes.length <= 28) throw Error('本机模型配置不完整')
      const decipher = createDecipheriv('aes-256-gcm', await key(owner), bytes.subarray(0, 12))
      decipher.setAAD(Buffer.from(service + '/' + owner))
      decipher.setAuthTag(bytes.subarray(12, 28))
      const data = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()])
      return JSON.parse(data.toString())
    },
    async save(owner, value) {
      const path = file(owner)
      const temp = path + '.' + randomUUID()
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', await key(owner, path), iv)
      cipher.setAAD(Buffer.from(service + '/' + owner))
      const data = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()])
      await mkdir(dir, { recursive: true, mode: 0o700 })
      try {
        await writeFile(temp, Buffer.concat([iv, cipher.getAuthTag(), data]), { flag: 'wx', mode: 0o600 })
        await rename(temp, path)
      } finally { await rm(temp, { force: true }) }
    },
    async clear(owner) {
      const path = file(owner)
      await security(['delete-generic-password', '-s', service, '-a', owner])
      await rm(path, { force: true })
    }
  }
}
