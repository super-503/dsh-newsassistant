import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// 本机凭据按 Windows 用户、用途和配置分别保护。
function protect(owner, input, decrypt = false) {
  const command = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Security',
    '$data=[Convert]::FromBase64String([Console]::In.ReadToEnd())',
    "$owner=[Text.Encoding]::UTF8.GetBytes('news-assistant/v1/" + owner + "')",
    '$bytes=[Security.Cryptography.ProtectedData]::' + (decrypt ? 'Unprotect' : 'Protect') + '($data,$owner,[Security.Cryptography.DataProtectionScope]::CurrentUser)',
    '[Console]::Write([Convert]::ToBase64String($bytes))'
  ].join(';')
  return new Promise((resolve,reject)=>{
    const exe = join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
    const child = execFile(exe,['-NoProfile','-NonInteractive','-Command',command],
      {windowsHide:true,timeout:12000},(error,output)=>{
        if (error || !output) reject(new Error('Windows 数据保护不可用'))
        else resolve(Buffer.from(output,'base64'))
      })
    child.stdin.on('error',reject)
    child.stdin.end(input.toString('base64'))
  })
}

export function connectionStore(env) {
  return windowsStore(env, 'connections')
}

export function windowsStore(env, kind) {
  if (process.platform !== 'win32' || !env.LOCALAPPDATA) return
  if (!['models','connections'].includes(kind)) throw Error('无效的存储类型')
  const dir = join(env.LOCALAPPDATA,'NewsAssistant',kind)
  const entropy = owner => kind === 'models' ? 'models/'+owner : owner
  const valid = kind === 'models' ? /^[a-f0-9]{64}$/ : /^[a-f0-9-]{36}$/
  function file(owner) {
    if (typeof owner !== 'string' || !valid.test(owner)) throw Error('无效的本机配置')
    return join(dir,owner+'.dpapi')
  }
  return {
    async load(owner) {
      let bytes
      try { bytes = await readFile(file(owner)) }
      catch (error) {
        if (error.code === 'ENOENT') return
        throw error
      }
      return JSON.parse((await protect(entropy(owner),bytes,true)).toString())
    },
    async save(owner,config) {
      const target = file(owner)
      const temp = target+'.'+randomUUID()
      const encrypted = await protect(entropy(owner),Buffer.from(JSON.stringify(config)))
      await mkdir(dir,{recursive:true})
      try {
        await writeFile(temp,encrypted,{flag:'wx'})
        await rename(temp,target)
      } finally {
        await rm(temp,{force:true})
      }
    },
    clear(owner) { return rm(file(owner),{force:true}) }
  }
}
