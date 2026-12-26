import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { apply } from './index.js'
import { createSetup, workerArchive } from './setup.js'
import { createWorker } from './worker.js'
import { connectPlugin } from '../worker/setup.mjs'

function routes(connection = { requestRejection: req => req.rejection }) {
  const handlers = new Map()
  apply({
    effect: callback => callback(),
    webServer: { register: ({ path, handler, auth }) => {
      assert.equal(auth, 'required')
      handlers.set(path, handler)
    } },
    connection
  })
  return async (name, method, body, rejection, peer) => {
    const req = Object.assign(Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []), {
      method, rejection, headers: { 'content-type': 'application/json' }
    })
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(key, value) { this.headers[key] = value },
      writeHead(status) { this.statusCode = status; return this },
      end(data) { this.data = data }
    }
    await handlers.get('/news-aibase/' + name)(req, res, peer)
    return res
  }
}

test('DSH Web 通过已认证连接提供面板和部署包，拒绝缺失或失效的连接', async () => {
  const call = routes({})
  const controller = new AbortController()
  const peer = { signal: controller.signal }
  assert.equal((await call('panel', 'GET')).statusCode, 401)
  assert.equal((await call('worker', 'POST', {})).statusCode, 401)
  assert.equal((await call('personal-worker.zip', 'GET', null, null, peer)).statusCode, 200)
  assert.equal((await call('panel', 'GET', null, null, peer)).headers['Content-Type'], 'text/html; charset=utf-8')
  controller.abort()
  assert.equal((await call('panel', 'GET', null, null, peer)).statusCode, 401)
})

test('下载返回插件内的 Worker ZIP，并沿用 DSH 连接校验', async () => {
  const call = routes()
  assert.equal((await call('personal-worker.zip', 'GET', null, 403)).statusCode, 403)
  assert.equal((await call('personal-worker.zip', 'POST')).statusCode, 405)
  const result = await call('personal-worker.zip', 'GET')
  assert.equal(result.headers['Content-Type'], 'application/zip')
  assert.match(result.headers['Content-Disposition'], /attachment; filename="personal-worker.zip"/)
  assert.deepEqual(result.data, await readFile(workerArchive))
  assert.equal(result.data.subarray(0, 2).toString(), 'PK')
})

test('部署向导拒绝未授权请求、GET 请求和未知操作', async () => {
  const call = routes()
  assert.equal((await call('setup', 'POST', { intent: 'deploy' }, 403)).statusCode, 403)
  assert.equal((await call('setup', 'GET')).statusCode, 405)
  assert.match((await call('setup', 'POST', { intent: 'other' })).data, /服务连接/)
})

const url = 'https://personal-news.example.workers.dev'
const token = 'sample-'.repeat(8)

async function wizard(t, worker, started = true) {
  let env, finish
  const owner = crypto.randomUUID()
  const setup = createSetup(worker, async (options, close) => {
    env = options
    finish = close
    if (!started) close()
    return { started }
  }, [1])
  t.after(() => finish?.())
  const deploy = () => setup({ intent: 'deploy', owner })
  const initial = await deploy()
  assert.equal(initial.stage, started ? 'deploying' : 'idle')
  return {
    owner, deploy, finish,
    status: (id = owner) => setup({ intent: 'status', owner: id }),
    send: (value, key = env.NEWS_SETUP_KEY) => connectPlugin({ url, token: value }, env.NEWS_SETUP_PIPE, key)
  }
}

test('部署并验证后自动连接，密钥不返回面板，首次网络失败会重试', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'news-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const env = { LOCALAPPDATA: dir }
  const worker = createWorker(env)
  const flow = await wizard(t, worker)
  let requests = 0
  t.mock.method(globalThis, 'fetch', async (address, options) => {
    assert.equal(address, url + '/v1/news')
    assert.equal(options.headers.Authorization, 'Bearer ' + token)
    if (++requests === 1) throw new TypeError('暂时无法访问')
    return Response.json({ data: { version: 1 } })
  })
  await assert.rejects(flow.deploy(), /已打开/)
  assert.equal(await flow.send(token, 'wrong'), false)
  assert.equal(requests, 0)
  assert.equal(await flow.send(token), true)
  assert.equal(requests, 2)
  assert.deepEqual(await flow.status(crypto.randomUUID()), { stage: 'idle' })
  assert.deepEqual(await flow.status(), { stage: 'connected', address: url })
  assert.deepEqual(await flow.status(), { stage: 'idle' })
  const restored = process.platform === 'win32' ? createWorker(env) : worker
  assert.equal((await restored({ owner: flow.owner, action: 'state' })).origin, url)
})

test('已有服务无新密钥时只回填地址，可恢复同一地址的已保存连接', async t => {
  const flow = await wizard(t, async input => {
    assert.equal(input.action, 'state')
    return { connected: false }
  })
  assert.equal(await flow.send(null), false)
  assert.deepEqual(await flow.status(), { stage: 'existing', address: url })
  const saved = await wizard(t, async () => ({ origin: url }))
  assert.equal(await saved.send(null), true)
})

test('部署期间用户已连接其他服务时不替换连接', async t => {
  const worker = createWorker({})
  const flow = await wizard(t, worker)
  const address = 'https://other.example.workers.dev'
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: { version: 1 } }))
  await worker({ owner: flow.owner, action: 'connect', address, token })
  assert.equal(await flow.send(token), false)
  assert.deepEqual(await flow.status(), { stage: 'failed', address: url })
  assert.equal((await worker({ owner: flow.owner, action: 'state' })).origin, address)
})

test('取消或提前退出向导不会连接，独立部署不需要插件', async t => {
  const canceled = await wizard(t, assert.fail, false)
  assert.equal((await canceled.status()).stage, 'idle')
  const closed = await wizard(t, assert.fail)
  closed.finish()
  assert.equal((await closed.status()).stage, 'stopped')
  assert.equal(await connectPlugin({ url, token }), false)
})
