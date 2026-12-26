import { createHash, randomUUID } from 'node:crypto'
import { windowsStore } from './connection-store.js'
import { macModelStore } from './mac-model-store.js'
import { WorkerError } from './worker.js'

function completionUrl(endpoint) {
  let url
  try { url = new URL(endpoint) } catch { throw new WorkerError('请填写完整的 HTTPS API 地址') }
  if (url.protocol !== 'https:' || url.username || url.password || /[?#]/.test(endpoint)) {
    throw new WorkerError('请使用不含凭证和查询参数的 HTTPS API 地址')
  }
  if (!/\/chat\/completions\/?$/.test(url.pathname)) {
    url.pathname = url.pathname.replace(/\/+$/, '') + '/chat/completions'
  }
  return url
}

export async function customCompletion({ endpoint, apiKey, model }, system, text) {
  const url = completionUrl(endpoint)
  if (!apiKey?.trim() || !model?.trim()) throw new WorkerError('请填写模型 ID 和 API Key')
  let response
  try {
    response = await fetch(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey.trim() },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: system }, { role: 'user', content: text }], stream: false })
    })
  } catch {
    throw new WorkerError('模型连接失败，请检查服务地址或网络')
  }
  if (!response.ok) throw new WorkerError('模型请求失败（HTTP ' + response.status + '），请检查密钥、模型和额度')
  const data = await response.json().catch(() => null)
  const choice = data?.choices?.[0]
  if (choice?.finish_reason && choice.finish_reason !== 'stop') throw new WorkerError('模型未完成回答')
  const answer = choice?.message?.content
  if (typeof answer !== 'string' || !answer.trim()) throw new WorkerError('未收到文本，请检查 Chat Completions 兼容性')
  return answer.trim()
}

function findProfile(profiles, id, revision) {
  const profile = profiles.find(item => item.id === id)
  if (!profile || profile.revision !== revision) throw new WorkerError('模型配置已变更，请刷新后重新选择')
  return profile
}

function draft(input, previous) {
  const endpoint = input.endpoint?.trim()
  const model = input.model?.trim()
  const name = input.name?.trim() || model
  completionUrl(endpoint)
  if (endpoint.length > 2048 || !model || model.length > 255 || name.length > 255) {
    throw new WorkerError('请检查配置名称、API 地址和模型 ID')
  }
  let apiKey = input.apiKey?.trim()
  if (!apiKey && previous) {
    if (previous.endpoint !== endpoint) throw new WorkerError('API 地址已更改，请重新填写 API Key')
    apiKey = previous.apiKey
  }
  if (!/^[!-~]{1,8192}$/.test(apiKey || '')) throw new WorkerError('请填写有效的 API Key')
  return { id: previous?.id || randomUUID(), revision: randomUUID(), name, endpoint, model, apiKey }
}

// 同一 DSH 配置目录的模型随本机用户保存，旧宿主按面板标识隔离。
export function createModelProfiles(profileDir, store = process.platform === 'darwin'
  ? macModelStore() : windowsStore(process.env, 'models')) {
  const temporary = new Map()
  let pending = Promise.resolve()
  function scope(owner) {
    if (!profileDir && !/^[a-f0-9-]{36}$/.test(owner)) throw new WorkerError('请重新打开资讯助手')
    return createHash('sha256').update(profileDir ? 'profile/' + profileDir : 'panel/' + owner).digest('hex')
  }
  async function load(key) {
    const stored = store ? await store.load(key) : temporary.get(key)
    return stored ?? { active: null, profiles: [] }
  }
  async function update(input) {
    const { intent, id, revision } = input
    const key = scope(input.owner)
    const state = await load(key)
    const profiles = state.profiles.slice()
    let active = state.active
    if (intent === 'save') {
      const previous = id ? findProfile(profiles, id, revision) : null
      const item = draft(input, previous)
      if (profiles.some(entry => entry.id !== item.id && entry.name === item.name)) {
        throw new WorkerError('配置名称已存在，请填写不同的名称以便切换')
      }
      if (previous) profiles[profiles.indexOf(previous)] = item
      else profiles.push(item)
      if (!previous) active = item.id
    } else if (intent === 'remove') {
      const item = findProfile(profiles, id, revision)
      profiles.splice(profiles.indexOf(item), 1)
      if (id === active) active = ''
    } else if (intent === 'select') {
      if (id !== 'dsh:default' && (typeof id !== 'string' || !/^dsh:.+\/.+$/.test(id))) {
        findProfile(profiles, id, revision)
      }
      active = id
    } else if (intent !== 'list') {
      throw new WorkerError('未知的模型配置操作')
    }
    if (intent !== 'list') {
      if (store) {
        if (!profiles.length && !active) await store.clear(key)
        else await store.save(key, { profiles, active })
      } else temporary.set(key, { profiles, active })
    }
    return {
      active, persistent: !!store,
      profiles: profiles.map(({ id, revision, name, endpoint, model }) => ({ id, revision, name, endpoint, model }))
    }
  }
  return {
    async configure(input) {
      if (input.intent === 'test') {
        await pending
        const { profiles } = await load(scope(input.owner))
        const saved = input.id ? findProfile(profiles, input.id, input.revision) : null
        await customCompletion(draft(input, saved), '只回复 OK。', '连接测试')
        return { ok: true }
      }
      const task = pending.then(() => update(input))
      pending = task.catch(() => undefined)
      return task
    },
    async complete({ owner, profileId, revision }, system, text) {
      await pending
      const { profiles, active } = await load(scope(owner))
      if (active !== profileId) throw new WorkerError('当前模型已切换，请刷新模型配置')
      return customCompletion(findProfile(profiles, profileId, revision), system, text)
    }
  }
}
