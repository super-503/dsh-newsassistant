import test from 'node:test'
import assert from 'node:assert/strict'
import { setup, domain } from './setup.mjs'

function fixture({ existing = false, key = false, conflict = false, fail = '', loggedIn = true } = {}) {
  const calls = []
  let token
  const ok = value => ({ status: 0, stdout: JSON.stringify(value) })
  function cli(cmd, options) {
    calls.push(cmd)
    if (cmd === fail) return { status: 1, stderr: 'Forbidden' }
    if (cmd === 'whoami --json') return ok({ loggedIn, accounts: [{ name: 'test', id: 'id' }] })
    if (cmd === 'login --device') { loggedIn = true; return ok() }
    assert.equal(options.env.CLOUDFLARE_ACCOUNT_ID, 'id')
    if (cmd === 'secret list --format json') return existing ? ok(key ? [{name:'NEWS_TOKEN'}] : []) : { status: 1, stderr: 'Worker "demo" not found.' }
    if (cmd === 'deploy' || cmd === 'deploy --keep-vars') { existing = true; return ok() }
    assert.equal(cmd, 'secret put NEWS_TOKEN')
    token = options.input
    return ok()
  }
  async function api(path, body) {
    assert.equal(body, undefined)
    if (path === 'subdomain') return {subdomain:'example'}
    if (path === 'scripts/demo/settings') return {bindings: conflict ? [] : [{name:'LIBRARY',type:'durable_object_namespace',class_name:'PersonalLibrary'}]}
    assert.equal(path, 'scripts/demo/subdomain')
    return {enabled:true}
  }
  return {start: (upgrade=false) => setup('demo', cli, () => assert.fail('不应询问'), () => api, upgrade), calls, getToken: () => token}
}

test('首次授权后返回 URL 和新密钥', async () => {
  const flow = fixture({loggedIn:false})
  const result = await flow.start()
  assert.equal(result.url, 'https://demo.example.workers.dev')
  assert.match(result.token, /^[0-9a-f]{64}$/)
  assert.equal(result.token, flow.getToken())
  assert.equal(flow.calls.filter(c => c === 'deploy').length, 1)
  assert.ok(flow.calls.includes('login --device'))
})

for (const key of [true,false]) test(key ? '保留原密钥' : '已有资讯助手只补缺失密钥', async () => {
  const flow = fixture({existing:true,key})
  const result = await flow.start()
  assert.equal(result.token, key ? null : flow.getToken())
  assert.equal(flow.calls.includes('secret put NEWS_TOKEN'), !key)
  assert.ok(!flow.calls.includes('deploy'))
})

test('同名服务拒绝写入', async () => {
  const flow = fixture({existing:true,conflict:true})
  await assert.rejects(flow.start(), /同名/)
  assert.ok(!flow.calls.includes('deploy'))
  assert.equal(flow.getToken(), undefined)
})

for (const fail of ['secret list --format json','deploy','secret put NEWS_TOKEN']) test(fail + ' 失败不返回结果', async () => {
  const flow = fixture({fail})
  await assert.rejects(flow.start(), /无法检查|发布失败|未确认/)
  assert.equal(flow.getToken(), undefined)
})

test('仅在明确缺少子域名时自动注册，冲突时重新检查并换名', async () => {
  let reads = 0
  const names = []
  const name = await domain(async (path, body) => {
    assert.equal(path,'subdomain')
    if (!body) { reads++; throw {code:10007} }
    names.push(body.subdomain)
    if (names.length === 1) throw {code:10031}
    return body
  }, true)
  assert.match(name,/^news-[a-f0-9]{12}$/)
  assert.equal(reads,2)
  assert.notEqual(...names)
})

test('权限异常不注册子域名', async () => {
  let writes = 0
  await assert.rejects(domain(async (_, body) => {
    if (body) writes++
    throw Error('403')
  },true), /403/)
  assert.equal(writes,0)
})

test('原地升级保留密钥与原地址', async () => {
  const flow = fixture({existing:true,key:true})
  const result = await flow.start(true)
  assert.deepEqual(result,{url:'https://demo.example.workers.dev',token:null,upgraded:true})
  assert.ok(flow.calls.includes('deploy --keep-vars'))
  assert.equal(flow.getToken(),undefined)
})
test('找不到原服务、密钥或绑定时禁止升级', async () => {
  for(const flags of [{},{existing:true},{existing:true,key:true,conflict:true}]){
    const flow=fixture(flags)
    await assert.rejects(flow.start(true))
    assert.ok(!flow.calls.some(c=>c.startsWith('deploy')))
  }
})
