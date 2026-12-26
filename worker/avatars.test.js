import {test} from 'node:test'
import assert from 'node:assert/strict'
import {accountAvatar} from './catalog.js'
import {biliUsers} from './social.js'
import {identifyAccount, searchAccounts} from './sources.js'
import {NewsService} from './service.js'

test('UP 主搜索、空间和本机订阅保留同一个头像', async t => {
  const face = '//i1.hdslb.com/bfs/face/42.jpg'
  t.mock.method(globalThis, 'fetch', async url => Response.json({code: 0, data: url.includes('search/type')
    ? {result: [{mid: 42, uname: '作者', upic: face}]}
    : {card: {mid: 42, name: '作者', face}}}))
  const [author] = await biliUsers('作者')
  assert.equal(author.avatarUrl, 'https:' + face)
  assert.deepEqual(await biliUsers('42'), [author])
  const store = new Map()
  store.put = store.set
  const service = new NewsService(store)
  await service.handle({channel: 'bili', action: 'setBiliRss', host: service.state().biliRssHost})
  const subscribe = data => service.handle({channel: 'bili', action: 'subscribe', localAuthor: true, ...data})
  assert.deepEqual((await subscribe(author)).bili.feeds, [author])
  const state = await subscribe({key: '57', name: '另一个作者', avatarUrl: 'https://example.org/bfs/face/57.jpg'})
  assert.deepEqual(state.bili.feeds[1], {key: '57', name: '另一个作者'})
})

test('公众号搜索和文章识别读取头像，拒绝跨平台地址', async t => {
  const avatar = 'https://wx.qlogo.cn/mmhead/abc/0'
  const item = {source: {title: '测试号', avatar}, doc_url: 'https://mp.weixin.qq.com/s?__biz=NDI='}
  t.mock.method(globalThis, 'fetch', async url => Response.json(url.endsWith('wx_search_broker_proxy')
    ? {content: {data: [{items: [item]}]}}
    : {reviewId: 'MP_WXS_42_post', title: '文章', name: '测试号', avatar}))
  const [account] = await searchAccounts('测试号', {})
  assert.equal(account.avatarUrl, avatar)
  assert.equal((await identifyAccount(account.key, {})).avatarUrl, avatar)
  for (const value of [undefined, 'data:text/html,x', 'https://wx.qlogo.cn.example.org/a', 'https://a@wx.qlogo.cn/a']) {
    assert.equal(accountAvatar('wx', value), undefined)
  }
  assert.equal(accountAvatar('bili', avatar), undefined)
})
