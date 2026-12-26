import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { macModelStore } from './mac-model-store.js'

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'news-model-mac-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const keys = new Map()
  const security = t.mock.fn(async (args, input) => {
    if (input) {
      assert.deepEqual(args, ['-i'])
      const pattern = /^add-generic-password -s dsh-news-aibase\.models\.v1 -a ([a-f0-9]{64}) -w ([a-f0-9]{64})\n$/
      const [, account, key] = input.match(pattern)
      assert.ok(!keys.has(account))
      keys.set(account, key)
      return ''
    }
    const account = args[4]
    const entry = ['-s', 'dsh-news-aibase.models.v1', '-a', account]
    if (args[0] === 'find-generic-password') {
      assert.deepEqual(args, ['find-generic-password', ...entry, '-w'])
      return keys.get(account)
    }
    assert.deepEqual(args, ['delete-generic-password', ...entry])
    keys.delete(account)
  })
  const owner = randomBytes(32).toString('hex')
  return { owner, dir, path: join(dir, owner + '.bin'), keys, security, store: macModelStore({ dir, security }) }
}

test('macOS 模型配置在重启后恢复，写入时只将独立密钥交给钥匙串', async t => {
  const { owner, path, dir, keys, security, store } = await fixture(t)
  const config = { name: '示例', apiKey: 'example-only'.repeat(400), endpoint: 'https://example.org/v1' }
  assert.equal(await store.load(owner), undefined)
  assert.equal(security.mock.callCount(), 0)
  await store.save(owner, config)
  const encrypted = await readFile(path)
  const key = keys.get(owner)
  for (const text of [config.endpoint, config.apiKey, key, Buffer.from(key, 'hex')]) {
    assert.ok(!encrypted.includes(text))
  }
  const restart = macModelStore({ dir, security })
  assert.deepEqual(await restart.load(owner), config)
  await restart.save(owner, config)
  assert.equal(keys.get(owner), key)
  assert.notDeepEqual(await readFile(path), encrypted)
  assert.deepEqual(await readdir(dir), [owner + '.bin'])
  const other = randomBytes(32).toString('hex')
  await restart.save(other, { name: '另一配置' })
  assert.notEqual(keys.get(other), key)
  await restart.clear(owner)
  assert.equal(keys.has(owner), false)
  assert.equal(await store.load(owner), undefined)
  assert.deepEqual(await store.load(other), { name: '另一配置' })
})

test('macOS 钥匙串异常时不落明文、不覆盖已有配置，拒绝篡改的记录', async t => {
  const { owner, path, dir, keys, security, store } = await fixture(t)
  const config = { apiKey: 'for-tests-only' }
  const denied = macModelStore({ dir, security: async () => { throw Error('访问被拒绝') } })
  await assert.rejects(denied.save(owner, config), /拒绝/)
  assert.deepEqual(await readdir(dir), [])
  await store.save(owner, config)
  await assert.rejects(denied.save(owner, { apiKey: 'new' }), /拒绝/)
  await assert.rejects(denied.clear(owner), /拒绝/)
  assert.deepEqual(await store.load(owner), config)
  const bytes = await readFile(path)
  bytes[bytes.length - 1] ^= 1
  await writeFile(path, bytes)
  await assert.rejects(store.load(owner))
  keys.clear()
  await assert.rejects(store.load(owner), /钥匙串/)
  await assert.rejects(store.save(owner, config), /钥匙串/)
  assert.deepEqual(await readFile(path), bytes)
  assert.equal(keys.size, 0)
  security.mock.resetCalls()
  for (const invalid of ['../file', owner + '\n', [owner]]) {
    await assert.rejects(store.load(invalid), /无效/)
    await assert.rejects(store.clear(invalid), /无效/)
    await assert.rejects(store.save(invalid, config), /无效/)
  }
  assert.equal(security.mock.callCount(), 0)
})
