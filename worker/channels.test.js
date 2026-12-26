import {test} from 'node:test'
import assert from 'node:assert/strict'
import {NewsService} from './service.js'
import {LoginExpired,NewsError,renew} from './sources.js'
import {biliRss,biliRssHost,parseFeed,rss} from './rss.js'
import {allowedLink,sites} from './catalog.js'
import {videos} from './social.js'

const previous={wr_vid:'test',wr_skey:'expired',wr_rt:'refresh'}
function fixture() {
  const store=new Map()
  store.put=(key,item)=>store.set(key,structuredClone(item))
  let time=1800000000000
  store.put('session',{id:'existing',auth:previous,verified:time})
  store.put('feeds',[{key:'MP_WXS_1',name:'公众号'}])
  const client={aiBase:async()=>[],latest:async()=>[],renew:async auth=>auth}
  const service=new NewsService(store,client,()=>time)
  store.put('wx',{...store.get('wx'),enabled:true})
  const call=(action,args={})=>service.handle({action,...args})
  return {store,call,client,advance:minutes=>{time+=minutes*60000}}
}

test('WeRead expired login renews on the dedicated endpoint and validates rotated credentials',async t=>{
  let n=0
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    n++
    if (n===1) return Response.json({errcode:-2010})
    if (n===2) {
      assert.equal(url,'https://weread.qq.com/web/login/renewal')
      assert.equal(options.method,'POST')
      assert.equal(options.redirect,'manual')
      assert.ok(options.headers.Cookie.includes('wr_rt=refresh'))
      return Response.json({},{headers:[['Set-Cookie','wr_skey=new; Secure'],['Set-Cookie','wr_rt=rotated; HttpOnly']]})
    }
    assert.ok(url.startsWith('https://weread.qq.com/web/shelf/sync?'))
    assert.ok(options.headers.Cookie.includes('wr_skey=new'))
    return Response.json({books:[]})
  })
  assert.deepEqual(await renew(previous),{wr_vid:'test',wr_skey:'new',wr_rt:'rotated'})
  assert.equal(n,3)
})

test('login expiry during a pull retries once and concurrent searches share renewal',async()=>{
  const {client,call}=fixture()
  let refreshes=0,attempts=0
  client.latest=async(_,auth)=>{
    attempts++
    if (auth.wr_skey!=='ok') throw new LoginExpired('expired')
    return []
  }
  client.searchAccounts=async(_,auth)=>client.latest({},auth)
  client.renew=async(auth,force)=>{
    assert.equal(force,true)
    refreshes++
    return {...auth,wr_skey:'ok'}
  }
  await Promise.all([call('tick'),call('searchAccounts',{keyword:'文章'})])
  assert.equal(refreshes,1)
  assert.equal(attempts,4)
  const state=await call('state')
  assert.equal(state.wx.success,1800000000000)
  assert.equal(state.wx.health.refreshed,state.wx.success)
  assert.ok(!JSON.stringify(state).includes('wr_rt'))
})

test('failed renewal retries without deleting login or subscriptions and survives a restart',async()=>{
  const {client,call,advance,store}=fixture()
  advance(30)
  let checks=0
  client.renew=async auth=>{
    if (++checks===1) throw new NewsError('来源返回 HTTP 500')
    return auth
  }
  assert.equal((await call('tick')).failed,true)
  const state=await call('state')
  assert.equal(state.authorized,true)
  assert.equal(state.wx.enabled,true)
  assert.equal(state.wx.health.next,state.heartbeat+300000)
  advance(4)
  await call('tick')
  assert.equal(checks,1)
  const next=new NewsService(store,client,()=>state.wx.health.next)
  assert.equal((await next.handle({action:'tick'})).failed,false)
  assert.equal(next.state().wx.health.error,'')
  assert.ok(next.state().wx.success)
  assert.equal(next.state().feeds.length,1)
})

test('reauthorization resumes an expired schedule, explicit pause is preserved',async()=>{
  const {client,call,advance}=fixture()
  advance(30)
  client.renew=async()=>{throw new LoginExpired('过期')}
  await call('tick')
  assert.equal((await call('state')).wx.resume,true)
  client.begin=async()=>({uid:'demo',url:'demo'})
  client.poll=async()=>({auth:previous})
  const login=async()=>call('poll',{id:(await call('begin')).id})
  await login()
  assert.equal((await call('state')).wx.enabled,true)
  await call('update',{channel:'wx',interval:60,enabled:false})
  await login()
  assert.equal((await call('state')).wx.enabled,false)
})

test('RSS, Atom and link boundaries',()=>{
  const site=sites.find(s=>s.key==='SSPAI')
  const atom='<feed><entry><title>少数派</title><link href="https://sspai.com/post/123"/><updated>2026-12-01T00:00:00Z</updated></entry></feed>'
  assert.equal(parseFeed(site,atom)[0].title,'少数派')
  const rss='<rss><channel><item><title><![CDATA[标题]]></title><link>https://sspai.com/post/123</link><pubDate>Fri, 18 Dec 2026 00:00:00 GMT</pubDate></item></channel></rss>'
  assert.equal(parseFeed(site,rss)[0].title,'标题')
  assert.throws(()=>parseFeed(site,rss.replace('sspai.com','example.com')),NewsError)
  assert.throws(()=>parseFeed(site,'<!DOCTYPE rss>'+rss),NewsError)
  assert.throws(()=>parseFeed(site,'<!DOCTYPE rss>'+rss),/不支持带文档类型声明/)
  assert.throws(()=>parseFeed(site,'<!doctype html><html><body>访问验证</body></html>'),/订阅源返回网页/)
  assert.throws(()=>parseFeed(site,'<rss><channel></rss>'),/XML 格式异常（第 \d+ 行，第 \d+ 列）/)
  assert.equal(sites.length,26)
  for(const link of ['https://sspai.com.evil.org/','https://sspai.com@127.0.0.1','http://sspai.com','javascript:bad']) assert.equal(allowedLink(link),false)
})

test('RSS requests identify the reader and request XML without following redirects',async t=>{
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,'https://juejin.cn/rss')
    assert.match(options.headers.Accept,/application\/rss\+xml/)
    assert.equal(options.headers['User-Agent'],'NewsAssistant/1.0 (RSS reader)')
    assert.equal(options.redirect,'manual')
    return new Response('<rss><channel><item><title>资讯</title><link>https://juejin.cn/post/123</link><pubDate>2026-12-21T00:00:00Z</pubDate></item></channel></rss>',
      {headers:{'Content-Type':'text/xml'}})
  })
  assert.equal((await rss('JUEJIN'))[0].title,'资讯')
})

test('RSS retries an intermittent HTML response once and reports persistent failures',async t=>{
  t.mock.method(console,'warn',()=>{})
  let calls=0
  const feed='<rss><channel><item><title>资讯</title><link>https://juejin.cn/post/123</link><pubDate>2026-12-21T00:00:00Z</pubDate></item></channel></rss>'
  t.mock.method(globalThis,'fetch',async()=>new Response(++calls===1?'<html>暂不可用</html>':feed))
  assert.equal((await rss('JUEJIN'))[0].title,'资讯')
  assert.equal(calls,2)
  calls=0
  globalThis.fetch.mock.mockImplementation(async()=>{calls++;return new Response('<html>暂不可用</html>')})
  await assert.rejects(rss('JUEJIN'),/订阅源返回网页/)
  assert.equal(calls,2)
  calls=0
  globalThis.fetch.mock.mockImplementation(async()=>{calls++;return new Response('unavailable',{status:503})})
  await assert.rejects(rss('JUEJIN'),/HTTP 503/)
  assert.equal(calls,1)
})

test('independent feeds keep successes despite a failed site and unsubscribe clears only its index',async()=>{
  const {call,client,advance}=fixture()
  for (const key of ['SSPAI','SSPAI','QBITAI']) await call('subscribe',{channel:'rss',key})
  client.rss=async key=>{
    if (key==='QBITAI') throw new NewsError('来源返回 HTTP 403')
    return [{title:'新文章',link:'https://sspai.com/post/123',time:1800000000000}]
  }
  advance(5)
  await call('tick')
  const state=await call('state')
  assert.equal(state.rss.feeds.length,2)
  assert.equal(state.rss.added,1)
  assert.match(state.rss.error,/量子位/)
  assert.equal((await call('index')).length,1)
  await call('unsubscribe',{channel:'rss',key:'SSPAI'})
  assert.equal((await call('index')).length,0)
  assert.equal((await call('state')).feeds.length,1)
})

test('Bilibili only return public index fields',async t=>{
  const id='a'.repeat(24)
  const item={type:'DYNAMIC_TYPE_AV',modules:{module_author:{mid:2,pub_ts:1800000000},
    module_dynamic:{major:{archive:{bvid:'BV12345678AB',title:'投稿',cover:'https://i0.hdslb.com/bfs/archive/123.jpg'}}}}}
  t.mock.method(globalThis,'fetch',async url=>{
    if (url.startsWith('https://api.bilibili.com/')) return Response.json({data:{items:[item]},code:0})
  })
  const rows=await videos('2','test')
  assert.equal(rows.length,1)
  assert.equal(rows[0].cover,'https://i0.hdslb.com/bfs/archive/123.jpg')
  assert.ok(rows.every(item=>item.video && allowedLink(item.link)))
  assert.ok(!JSON.stringify(rows).includes('private'))
})

const videoRss='<rss><channel><link>https://space.bilibili.com/2</link>'+
  '<lastBuildDate>Fri, 25 Dec 2026 02:35:00 GMT</lastBuildDate>'+
  '<item><title>公开投稿</title><link>https://www.bilibili.com/video/BV12345678AB?from=rss</link>'+
  '<pubDate>Fri, 25 Dec 2026 02:30:00 GMT</pubDate>'+
  '<description>&lt;iframe src="https://example.net"&gt;&lt;/iframe&gt;'+
  '&lt;img src="https://i2.hdslb.com/bfs/archive/poster.jpg"&gt;</description></item></channel></rss>'

test('公开投稿源只查询指定 UID，校验频道、更新时间、BV 链接和封面',async t=>{
  const now=Date.parse('2026-12-25T02:40:00Z')
  let xml=videoRss
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,'https://'+biliRssHost+'/bilibili/user/video/2')
    assert.equal(options.redirect,'manual')
    assert.deepEqual(Object.keys(options.headers).sort(),['Accept','User-Agent'])
    return new Response(xml)
  })
  await assert.rejects(biliRss('2/other',now),/UID/)
  const [video]=await biliRss('2',now)
  assert.deepEqual(video,{title:'公开投稿',time:Date.parse('2026-12-25T02:30:00Z'),
    link:'https://www.bilibili.com/video/BV12345678AB',cover:'https://i2.hdslb.com/bfs/archive/poster.jpg'})
  await assert.rejects(biliRss('2',now+86400000),/缓存/)
  for (const [field,wrong] of [['.com/2','.com/3'],['www.bilibili.com','www.bilibili.com.evil.test'],
    ['BV12345678AB','BVshort'],['25 Dec 2026 02:30','26 Dec 2026 02:30']]) {
    xml=videoRss.replace(field,wrong)
    await assert.rejects(biliRss('2',now),NewsError)
  }
  xml=videoRss.replace('i2.hdslb.com','evil.test')
  assert.equal((await biliRss('2',now))[0].cover,undefined)
  xml='<html><title>Security Verification</title></html>'
  await assert.rejects(biliRss('2',now),/返回网页/)
})

test('RSSHub 覆盖已有和新增 UP 主，单个失败不阻塞其他订阅，关闭后恢复原渠道',async()=>{
  const {store,call,client,advance}=fixture()
  const channel='bili'
  store.put('biliFeeds',[{key:'1',name:'甲'}])
  await call('authorizeBili',{channel,session:'test'})
  await call('update',{channel,interval:30,enabled:true})
  const requests=[]
  client.videos=async key=>{ requests.push('direct:'+key);throw new NewsError('来源返回 HTTP 412') }
  client.biliRss=async (key,now)=>{
    requests.push('rss:'+key)
    if (key==='1') throw new NewsError('来源返回 HTTP 412')
    return [{link:'https://www.bilibili.com/video/BV12345678AB',title:'公开投稿',time:now-60000,
      cover:'https://i2.hdslb.com/bfs/archive/poster.jpg'}]
  }
  const change=host=>call('setBiliRss',{channel,host})
  await assert.rejects(change('evil.invalid'),/核对/)
  const first=await call('pull',{channel})
  assert.ok(first.bili.localRequest)
  assert.deepEqual(requests,['direct:1'])
  const changed=await change(biliRssHost)
  assert.equal(changed.bili.localRequest,undefined)
  assert.equal(changed.bili.rssHost,biliRssHost)
  await call('subscribe',{channel,localAuthor:true,key:'2',name:'乙'})
  advance(5)
  await call('tick')
  assert.deepEqual(requests,['direct:1','rss:1','rss:2'])
  const mixed=(await call('state')).bili
  assert.equal(mixed.added,1)
  assert.match(mixed.error,/甲.*RSSHub.*412/)
  assert.equal(mixed.localRequest,undefined)
  assert.equal(mixed.statuses.find(s=>s.key==='2').count,1)
  assert.equal((await call('index'))[0].kind,'视频')
  await call('unsubscribe',{channel,key:'1'})
  advance(30)
  await call('tick')
  const state=await call('state')
  assert.equal(state.bili.added,0)
  assert.equal(state.bili.error,'')
  assert.equal(state.bili.localRequest,undefined)
  assert.equal((await call('index')).length,1)
  await change('')
  assert.ok((await call('pull',{channel})).bili.localRequest)
  assert.equal(requests.at(-1),'direct:2')
})

test('不依赖 B 站会话，Worker 重启后仍按计划采集公开投稿',async()=>{
  const {store,call,client,advance}=fixture()
  const channel='bili'
  await call('setBiliRss',{channel,host:biliRssHost})
  await call('subscribe',{channel,localAuthor:true,key:'2',name:'UP 主'})
  await call('update',{channel,enabled:true,interval:30})
  client.biliRss=async (...args)=>{
    assert.deepEqual(args,['2',1800000300000])
    return [{title:'投稿',link:'https://www.bilibili.com/video/BV12345678AB',time:1800000000000}]
  }
  advance(5)
  const service=new NewsService(store,client,()=>1800000300000)
  await service.handle({action:'tick'})
  const state=await call('state')
  assert.equal(state.bili.authorized,false)
  assert.equal(state.bili.success,1800000300000)
  assert.equal(state.bili.added,1)
  assert.equal(state.bili.localRequest,undefined)
  const reader=await call('reader',{url:'https://www.bilibili.com/video/BV12345678AB'})
  assert.equal(reader.video,true)
  assert.equal((await call('setBiliRss',{channel,host:''})).bili.enabled,false)
})

test('B 站仅接受当前受限轮次、当前订阅及有效投稿，登出后不能补采',async()=>{
  const {store,call,client}=fixture()
  const channel='bili'
  store.put('biliFeeds',[{key:'2',name:'作者'}])
  await call('authorizeBili',{channel,session:'test'})
  client.videos=async()=>{throw new NewsError('来源返回 HTTP 412')}
  const {bili}=await call('pull',{channel})
  assert.ok(bili.localRequest)
  const row={link:'https://www.bilibili.com/video/BV12345678AB',title:'视频',time:1799999999000,cover:'https://example.org/p.jpg'}
  const submit=(key,items,requestId=bili.localRequest)=>call('importBili',{channel,requestId,batches:[{key,items}]})
  await assert.rejects(submit('3',[row]),/订阅/)
  await assert.rejects(submit('2',[{...row,link:'https://example.org/'}]),/订阅/)
  await assert.rejects(submit('2',[row],'old'),/状态已变化/)
  const result=await submit('2',[row,row,{...row,time:1}])
  assert.equal(result.bili.added,1)
  assert.equal((await call('index'))[0].cover,undefined)
  await assert.rejects(submit('2',[row]),/状态已变化/)
  const retry=await call('pull',{channel})
  await call('logout',{channel})
  await assert.rejects(submit('2',[row],retry.bili.localRequest),/状态已变化/)
})

test('AIBase unsubscribe prevents schedule and manual pulls and preserves other channels',async()=>{
  const {call,client,store,advance}=fixture()
  client.aiBase=async()=>[{canonicalUrl:'https://news.aibase.com/zh/news/2',originTitle:'AIBase'}]
  assert.equal((await call('state')).ai.subscribed,true)
  await call('pull',{channel:'ai'})
  await call('unsubscribe',{channel:'ai'})
  advance(30)
  await call('tick')
  assert.equal(store.has('aiIndex'),false)
  assert.equal((await call('state')).wx.feeds.length,1)
  assert.equal((await call('state')).ai.enabled,false)
  await assert.rejects(call('pull',{channel:'ai'}),NewsError)
  await call('subscribe',{channel:'ai'})
  assert.equal((await call('state')).ai.enabled,true)
})

test('retired channel is excluded from schedules and the index',async()=>{
  const {store,call}=fixture()
  store.set('xhs',{enabled:true,next:1})
  store.set('xhsIndex',[{source:'retired'}])
  assert.equal((await call('state')).xhs,undefined)
  assert.deepEqual(await call('index'),[])
  await assert.rejects(call('pull',{channel:'xhs'}),/未知渠道/)
})

test('公众号正文识别以文本返回的登录超时，触发会话续期',async t=>{
  const {weReadArticle}=await import('./sources.js')
  t.mock.method(globalThis,'fetch',async()=>new Response('{"errCode":-2012,"errMsg":"登录超时"}'))
  await assert.rejects(weReadArticle({canonicalUrl:'https://mp.weixin.qq.com/s/test',feed:'123'},previous),LoginExpired)
})
