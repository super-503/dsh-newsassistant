import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { apply } from './index.js'
import { createModelProfiles } from './model-profiles.js'

const first = { name: '工作', endpoint: 'https://one.example/v1', model: 'demo', apiKey: 'test-only-first' }
const second = { name: '个人', endpoint: 'https://two.example/v1', model: 'demo', apiKey: 'test-only-second' }
const builtin = 'dsh:deepseek/chat'

function fixture(t) {
  const records = new Map()
  const store = {
    async load(key) { return structuredClone(records.get(key)) },
    async save(key, value) { records.set(key, structuredClone(value)) },
    async clear(key) { records.delete(key) }
  }
  const restart = (dir = 'desktop') => createModelProfiles(dir, store)
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ choices: [{ message: { content: 'ok' } }] }))
  return { restart, fetch, ...restart() }
}

function reference({ id, revision }) {
  return { profileId: id, revision }
}

function assertPrivate(state) {
  const json = JSON.stringify(state)
  for (const secret of ['"apiKey"', first.apiKey, second.apiKey]) assert.ok(!json.includes(secret))
}

test('并发保存同名模型后，可在两套 API 和 DSH 间切换，重启恢复所选配置', async t => {
  const { configure, restart, fetch } = fixture(t)
  const [one, both] = await Promise.all([first, second].map(item => configure({ ...item, intent: 'save' })))
  assertPrivate(one)
  assertPrivate(both)
  const [a, b] = both.profiles
  assert.notEqual(a.id, b.id)
  assert.equal(both.active, b.id)
  assert.deepEqual(await restart().configure({ intent: 'list' }), both)
  const selected = await configure({ intent: 'select', ...a })
  assert.equal(selected.active, a.id)
  assert.equal(await restart().complete(reference(a), 'system', 'text'), 'ok')
  assert.equal(fetch.mock.calls[0].arguments[1].headers.Authorization, 'Bearer ' + first.apiKey)
  await configure({ intent: 'select', id: builtin })
  assert.equal((await restart().configure({ intent: 'list' })).active, builtin)
  await assert.rejects(restart().complete(reference(a), 'system', 'text'), /切换/)
  await configure({ intent: 'select', ...b })
  assert.equal(await restart().complete(reference(b), 'system', 'text'), 'ok')
  assert.equal(fetch.mock.calls[1].arguments[1].headers.Authorization, 'Bearer ' + second.apiKey)
  assert.equal(fetch.mock.callCount(), 2)
})

test('编辑同一地址可保留密钥，更换地址必须提供新密钥，旧版本无法调用、覆盖或删除', async t => {
  const { configure, complete, fetch } = fixture(t)
  const [original] = (await configure({ intent: 'save', ...first })).profiles
  const [edited] = (await configure({ intent: 'save', ...original, model: 'demo-2', apiKey: '' })).profiles
  assert.equal(edited.id, original.id)
  assert.notEqual(edited.revision, original.revision)
  await assert.rejects(complete(reference(original), 'system', 'text'), /变更/)
  for (const intent of ['save', 'select', 'remove', 'test']) {
    await assert.rejects(configure({ intent, ...original }), /变更/)
  }
  for (const intent of ['save', 'test']) {
    await assert.rejects(configure({ intent, ...edited, endpoint: second.endpoint }), /API Key/)
    for (const endpoint of ['http://one.example', 'https://user@one.example', 'https://one.example/?token=abc']) {
      await assert.rejects(configure({ intent, ...first, endpoint }), /HTTPS/)
    }
  }
  assert.equal(fetch.mock.callCount(), 0)
  await complete(reference(edited), 'system', 'text')
  assert.equal(fetch.mock.calls[0].arguments[1].headers.Authorization, 'Bearer ' + first.apiKey)
  const result = await configure({ intent: 'save', ...edited, ...second })
  assertPrivate(result)
  await complete(reference(result.profiles[0]), 'system', 'text')
  assert.equal(fetch.mock.calls[1].arguments[1].headers.Authorization, 'Bearer ' + second.apiKey)
})

test('测试连接仅发送测试提示，不提交草稿、不切换当前模型', async t => {
  const { configure, fetch } = fixture(t)
  const state = await configure({ intent: 'save', ...first })
  const result = await configure({ intent: 'test', ...state.profiles[0], model: 'trial',
    title: '文章标题', source: '文章正文', question: '个人问题' })
  assert.deepEqual(result, { ok: true })
  const [url, options] = fetch.mock.calls[0].arguments
  assert.equal(url.href, first.endpoint + '/chat/completions')
  assert.equal(options.headers.Authorization, 'Bearer ' + first.apiKey)
  const body = JSON.parse(options.body)
  assert.equal(body.model, 'trial')
  assert.doesNotMatch(options.body, /文章标题|文章正文|个人问题/)
  assert.match(body.messages.at(-1).content, /测试/)
  assert.deepEqual(await configure({ intent: 'list' }), state)
})

test('模型同名时提示区分名称，不覆盖已有配置或密钥', async t => {
  const { configure, complete, fetch } = fixture(t)
  const state = await configure({ intent: 'save', ...first, name: '' })
  await assert.rejects(configure({ intent: 'save', ...second, name: '' }), /配置名称已存在/)
  assert.deepEqual(await configure({ intent: 'list' }), state)
  await complete(reference(state.profiles[0]), 'system', 'text')
  assert.equal(fetch.mock.calls[0].arguments[1].headers.Authorization, 'Bearer ' + first.apiKey)
})

test('删除任一模型会撤销对应引用，其他 DSH 配置保持隔离', async t => {
  const { configure, restart, fetch } = fixture(t)
  const [a] = (await configure({ intent: 'save', ...first })).profiles
  const b = (await configure({ intent: 'save', ...second })).profiles[1]
  const other = restart('other')
  assert.deepEqual((await other.configure({ intent: 'list' })).profiles, [])
  await assert.rejects(other.complete(reference(b), 'system', 'text'))
  await assert.rejects(other.configure({ intent: 'remove', ...a }))
  const current = await configure({ intent: 'remove', ...a })
  assert.equal(current.active, b.id)
  assert.deepEqual(current.profiles, [b])
  await configure({ intent: 'remove', ...b })
  assert.deepEqual((await restart().configure({ intent: 'list' })).profiles, [])
  await assert.rejects(restart().complete(reference(b), 'system', 'text'))
  assert.equal(fetch.mock.callCount(), 0)
})

function routes(dir, llm, defaultModel) {
  const handlers = new Map()
  apply({
    llm,
    get: key => ({ profileContext: { dir }, agentDefaultModel: defaultModel })[key],
    effect: callback => callback(),
    webServer: { register: ({ path, handler }) => handlers.set(path, handler) },
    connection: { requestRejection: req => req.rejection }
  })
  return async (name, body, method = 'POST', rejection) => {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
      method, rejection, headers: { 'content-type': 'application/json' }
    })
    const res = {
      statusCode: 200,
      setHeader(key, value) { this[key] = value },
      writeHead(status) { this.statusCode = status; return this },
      end(data) { this.body = data && JSON.parse(data) }
    }
    await handlers.get('/news-aibase/' + name)(req, res)
    return res
  }
}

test('DSH 自定义模型按服务商与模型 ID 匹配默认值，跟随或固定均交给 DSH 调用', async () => {
  const calls = []
  const model = 'team/chat'
  const selection = { provider: 'work', model, reasoningEffort: 'high' }
  const llm = {
    listProviders: () => [
      { id: 'deepseek', name: 'DeepSeek' },
      { id: 'work', name: '公司模型', apiKey: 'not-for-panel' },
      { id: 'offline', name: '离线来源' }
    ],
    listModels(provider) {
      if (provider === 'offline') throw Error('offline')
      return [
        { provider, id: model, name: '对话', inputModalities: ['text'], baseURL: 'private' },
        { provider, id: 'image', name: '图片', inputModalities: ['image'] }
      ]
    },
    async *stream(input) {
      calls.push(input)
      yield { type: 'text-delta', text: '已完成' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    }
  }
  const call = routes('dsh-profile', llm, { currentSelection: () => selection })
  const catalog = async () => (await call('models', {}, 'GET')).body.data
  assert.deepEqual(await catalog(), [
    { provider: 'deepseek', providerName: 'DeepSeek', id: model, name: '对话', isDefault: false },
    { provider: 'work', providerName: '公司模型', id: model, name: '对话', isDefault: true }
  ])
  const input = { title: '测试', question: '概括', provider: 'work', model }
  assert.equal((await call('analyze', { ...input, followDefault: true })).body.data, '已完成')
  assert.equal(calls[0].provider, 'work')
  assert.equal(calls[0].model, model)
  assert.equal(calls[0].reasoningEffort, 'high')
  selection.provider = 'deepseek'
  assert.equal((await catalog()).find(item => item.isDefault).provider, 'deepseek')
  assert.match((await call('analyze', { ...input, followDefault: true })).body.error, /默认模型已变化/)
  assert.equal(calls.length, 1)
  assert.equal((await call('analyze', input)).body.data, '已完成')
  assert.equal(calls[1].provider, 'work')
  assert.equal(calls[1].reasoningEffort, undefined)
})

test('重启后区分固定的 DSH 自定义模型与跟随 DSH 默认模型', async t => {
  const { configure, restart } = fixture(t)
  for (const id of ['dsh:work/team/chat', 'dsh:default']) {
    await configure({ intent: 'select', id })
    assert.equal((await restart().configure({ intent: 'list' })).active, id)
  }
})

test('Windows 插件重启后只用本机加密存储的模型、地址和密钥分析', { skip: process.platform !== 'win32' }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'news-models-'))
  const previous = process.env.LOCALAPPDATA
  process.env.LOCALAPPDATA = dir
  t.after(async () => {
    if (previous === undefined) delete process.env.LOCALAPPDATA
    else process.env.LOCALAPPDATA = previous
    await rm(dir, { recursive: true, force: true })
  })
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ choices: [{ message: { content: '模拟结果' } }] }))
  const call = routes(dir)
  const input = { intent: 'save', ...first, owner: crypto.randomUUID() }
  assert.equal((await call('model-profiles', input, 'GET')).statusCode, 405)
  assert.equal((await call('model-profiles', input, 'POST', 403)).statusCode, 403)
  const saved = await call('model-profiles', input)
  assert.equal(saved.statusCode, 200)
  assert.equal(saved['Cache-Control'], 'no-store')
  assertPrivate(saved.body)
  const folder = join(dir, 'NewsAssistant', 'models')
  const files = await readdir(folder)
  assert.equal(files.length, 1)
  assert.match(files[0], /\.dpapi$/)
  const bytes = await readFile(join(folder, files[0]))
  for (const value of [first.apiKey, first.endpoint, Buffer.from(first.apiKey).toString('base64')]) {
    assert.ok(!bytes.includes(value))
  }
  const restarted = routes(dir)
  const list = { intent: 'list', owner: crypto.randomUUID() }
  assert.deepEqual((await restarted('model-profiles', list)).body, saved.body)
  const other = routes(join(dir, 'other'))
  assert.deepEqual((await other('model-profiles', list)).body.data.profiles, [])
  const profile = saved.body.data.profiles[0]
  const maliciousOverrides = { ...second, model: 'other-model', custom: true }
  const result = await restarted('analyze', { ...reference(profile), ...maliciousOverrides,
    owner: list.owner, title: '文章', source: '正文', question: '概括' })
  assert.deepEqual(result.body, { data: '模拟结果' })
  assert.equal(fetch.mock.callCount(), 1)
  const [url, options] = fetch.mock.calls[0].arguments
  assert.equal(url.href, first.endpoint + '/chat/completions')
  assert.equal(options.headers.Authorization, 'Bearer ' + first.apiKey)
  assert.equal(JSON.parse(options.body).model, first.model)
  assert.match(options.body, /正文/)
  assertPrivate(options.body)
})
