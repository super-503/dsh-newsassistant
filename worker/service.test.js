import {test} from 'node:test'
import assert from 'node:assert/strict'
import {NewsService} from './service.js'
import {LoginExpired, NewsError, identify, identifyAccount, searchAccounts, aiBase} from './sources.js'

const sample = {originTitle:'示例',canonicalUrl:'https://news.aibase.com/zh/news/1',publishTime:'2026-12-12T03:00:00'}
const cardLinks=message=>JSON.parse(message.content).elements
  .flatMap(el=>el.action ? [el.action.multi_url.url] :
    [...(el.text?.content || '').matchAll(/\]\((https:\/\/[^)\s]+)\)/g)].map(m=>m[1]))
function harness() {
  const store = new Map()
  store.put = (key,val)=>store.set(key,structuredClone(val))
  const client = {
    aiBase:async()=>[sample,sample],
    begin:async()=>({uid:'session',url:'https://weread.qq.com/web/confirm?uid=session'}),
    poll:async()=>({auth:{wr_vid:'private-value'}}),
    renew:async auth=>auth,
    identify:async()=>({name:'测试公众号',key:'MP_WXS_1'}),
    latest:async feed=>[{...sample,canonicalUrl:'https://mp.weixin.qq.com/s/test',feed:feed.key}]
  }
  let now=1800000000000
  const service = new NewsService(store,client,()=>now)
  const call=(action,params={})=>service.handle({action,...params})
  const login=async()=>{
    const {id}=await call('begin')
    assert.deepEqual(await call('poll',{id}),{confirmed:true})
    await call('subscribe',{article:'https://mp.weixin.qq.com/s/test'})
  }
  return {store,call,client,login,advance:minutes=>{now+=minutes*60000}}
}

test('schedule, duplicate delivery, independent pause and restart',async()=>{
  const {call,client,store,advance}=harness()
  advance(1 / 60)
  let runs=0
  client.aiBase=async()=>{runs++;return [sample,sample]}
  await Promise.all([call('tick'),call('tick')])
  assert.equal(runs,1)
  assert.equal((await call('state')).ai.next,1800000900000)
  assert.equal((await call('state')).ai.added,1)
  advance(14)
  await call('tick')
  assert.equal(runs,1)
  advance(1)
  await call('tick')
  assert.equal(runs,2)
  assert.equal((await call('state')).ai.added,0)
  await call('update',{channel:'ai',interval:30,enabled:false})
  advance(60)
  await call('tick')
  assert.equal(runs,2)
  const restarted=new NewsService(store,client)
  assert.deepEqual(await restarted.handle({action:'index'}),[sample])
  assert.equal(restarted.state().ai.enabled,false)
  await assert.rejects(call('update',{channel:'ai',interval:-1,enabled:true}),NewsError)
})

test('cancel prevents late login, expired sessions are rejected',async()=>{
  const {call,client,advance}=harness()
  const {id}=await call('begin')
  const pending=Promise.withResolvers()
  client.poll=()=>pending.promise
  const polling=call('poll',{id})
  await call('cancel',{id})
  pending.resolve({auth:{}})
  await assert.rejects(polling,NewsError)
  const again=await call('begin')
  advance(6)
  await assert.rejects(call('poll',{id:again.id}),NewsError)
  assert.equal((await call('state')).authorized,false)
})

test('QR confirmation, subscription deduplication, pause and logout',async()=>{
  const {call,login,store}=harness()
  await login()
  await call('subscribe',{article:'https://mp.weixin.qq.com/s/test'})
  const state=await call('state')
  assert.equal(state.feeds.length,1)
  assert.equal(state.authorized,true)
  assert.ok(!JSON.stringify(state).includes('private-value'))
  await call('tick')
  assert.equal((await call('index')).length,2)
  await call('unsubscribe',{key:state.feeds[0].key})
  assert.equal((await call('index')).length,1)
  await call('logout')
  assert.equal(store.has('session'),false)
  assert.equal((await call('state')).wx.enabled,false)
})

test('one unavailable upstream does not block the other, renewal expiry pauses only WeChat',async()=>{
  const {call,login,advance,client}=harness()
  await login()
  client.latest=async()=>{throw new NewsError('来源返回 HTTP 429')}
  assert.equal((await call('tick')).failed,true)
  assert.equal((await call('state')).authorized,true)
  assert.equal((await call('index')).length,1)
  advance(30)
  client.renew=async()=>{throw new LoginExpired('登录失效')}
  await call('tick')
  const state=await call('state')
  assert.equal(state.authorized,false)
  assert.equal(state.wx.enabled,false)
  assert.equal(state.ai.enabled,true)
})

test('article recognition rejects external destinations before fetch',async()=>{
  await assert.rejects(identify('https://mp.weixin.qq.com.example.com/s/test',{}),NewsError)
  await assert.rejects(identify('http://127.0.0.1/s/',{}),NewsError)
})

test('AIBase 读取超过五页并在来源重复整页时停止',async t=>{
  const now=Date.parse('2026-12-14T00:00:00Z')
  let n=0
  t.mock.method(globalThis,'fetch',async()=>{
    n++
    assert.ok(n<=7)
    return Response.json(Array.from({length:100},(_,id)=>({Id:Math.min(n,6)*100+id,title:'新闻',summary:'正文',thumb:'图片',addtime:'2026-12-13 10:00:00'})))
  })
  const result=await aiBase(now)
  assert.equal(result.length,600)
  assert.equal(n,7)
  assert.deepEqual(Object.keys(result[0]).sort(),['canonicalUrl','originTitle','publishTime','source'])
})

test('旧索引追加后跨块保留全部历史，重启、重复采集和分批同步不丢条目',async()=>{
  const {call,client,store}=harness()
  const rows=Array.from({length:1307},(_,i)=>({...sample,canonicalUrl:sample.canonicalUrl+i,
    publishTime:new Date(1700000000000+i*60000).toISOString().slice(0,19)}))
  store.put('aiIndex',rows.slice(0,500))
  assert.equal((await call('index')).length,500)
  client.aiBase=async()=>rows.slice(480)
  await call('pull',{channel:'ai'})
  const repeated=await call('pull',{channel:'ai'})
  assert.equal(repeated.ai.added,0)
  const service=new NewsService(store,client)
  const expected=[...rows].reverse()
  assert.deepEqual(await service.handle({action:'index'}),expected)
  const result=[]
  let offset=0, revision
  do {
    const page=await call('index',{paged:true,offset,revision,prepareCovers:true})
    assert.ok(page.next===null || page.next>offset)
    result.push(...page.rows)
    offset=page.next
    revision=page.revision
  } while (offset!==null)
  assert.deepEqual(result,expected)
  await call('unsubscribe',{channel:'ai'})
  assert.deepEqual(await call('index',{paged:true,offset:4,revision}),{restart:true})
  assert.deepEqual(await call('index'),[])
  assert.ok(![...store.keys()].some(key=>/^aiIndex(:|$)/.test(key)))
})

test('公众号跨块阅读与退订只影响对应来源',async()=>{
  const {call,login,client,store}=harness()
  await login()
  store.put('feeds',[...store.get('feeds'),{name:'另一个公众号',key:'MP_WXS_2'}])
  client.latest=async feed=>Array.from({length:301},(_,i)=>({...sample,feed:feed.key,
    canonicalUrl:'https://mp.weixin.qq.com/s/'+feed.key+'_'+i}))
  client.weReadArticle=async row=>row.feed
  await call('pull',{channel:'wx'})
  const all=await call('index')
  assert.equal(all.length,602)
  for (const row of [all.at(-1),all[0]]) assert.equal(await call('reader',{url:row.canonicalUrl}),row.feed)
  await call('unsubscribe',{channel:'wx',key:'MP_WXS_1'})
  assert.deepEqual(await call('index'),all.filter(row=>row.feed==='MP_WXS_2'))
})

test('the next AIBase pull fills missing thumbnails without counting existing news as new',async t=>{
  const {store,call,client}=harness()
  const cover='https://pic.chinaz.com/picmap/thumb/202610141200_7.jpg'
  const now=Date.parse('2026-12-14T00:00:00Z')
  t.mock.method(globalThis,'fetch',async()=>Response.json([
    {Id:1,title:'新闻',thumb:cover,addtime:'2026-12-13 10:00:00'},
    {Id:2,title:'第二条',thumb:'https://pic.chinaz.com.example.com/other.jpg',addtime:'2026-12-13 09:00:00'}
  ]))
  client.aiBase=()=>aiBase(now)
  store.put('aiIndex',[sample])
  await call('pull',{channel:'ai'})
  const rows=await call('index')
  assert.equal(rows.length,2)
  assert.equal(rows.find(row=>row.canonicalUrl===sample.canonicalUrl).cover,cover)
  assert.equal(rows.find(row=>row.canonicalUrl!==sample.canonicalUrl).cover,undefined)
  assert.equal((await call('state')).ai.added,1)
})

test('search finds public accounts by name, not article text, and keeps only distinct WeRead accounts', async t=>{
  const article = (title,id)=>({source:{title},title:'<em>示例刊</em> 的文章',doc_url:'http://mp.weixin.qq.com/s?__biz='+btoa(id)})
  const entries = [article('示例刊公众号','42'), article('示例刊公众号','42'), article('其他','13'),
    article('<em>示例刊</em>','43'), article('示例刊','44'), article('示例刊','abc'),
    {...article('示例刊','123'),doc_url:'https://example.org/s?__biz=MTIz'},null]
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,'https://weread.qq.com/web/wx_search_broker_proxy')
    assert.equal(options.method,'POST')
    assert.deepEqual(JSON.parse(options.body),{query:'示例刊',offset:0,searchcookies:''})
    assert.equal(options.headers.Cookie,'wr_vid=test')
    return Response.json({ret:-1,content:{data:[{items:entries}],cookies:'hidden'}})
  })
  const found=await searchAccounts('示例刊',{wr_vid:'test'})
  assert.deepEqual(found.map(row=>row.key),['MP_WXS_43','MP_WXS_44','MP_WXS_42'])
  assert.deepEqual(found[0],{name:'示例刊',key:'MP_WXS_43',headline:'示例刊 的文章'})
})

test('search, confirm and collect, deduplicating the article URL and selected account',async t=>{
  const {call,client,store}=harness()
  const feed={key:'MP_WXS_42',name:'示例刊公众号'}
  await assert.rejects(call('searchAccounts',{keyword:'示例刊'}),/扫码/)
  const {id}=await call('begin')
  await call('poll',{id})
  Object.assign(client,{searchAccounts,identifyAccount,identify})
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if(url.endsWith('wx_search_broker_proxy')){
      const items=JSON.parse(opts.body).query==='示例刊' ?
        [{source:{title:feed.name},doc_url:'http://mp.weixin.qq.com/s?__biz=NDI=',title:'示例文章'}] : []
      return Response.json({content:{data:[{items}]}})
    }
    assert.equal(url,'https://weread.qq.com/api/mp/cover?bookId=MP_WXS_42')
    return Response.json({reviewId:'MP_WXS_42_demo',title:'示例文章',name:feed.name})
  })
  for (const keyword of [' ','a'.repeat(81),null]) await assert.rejects(call('searchAccounts',{keyword}),NewsError)
  assert.deepEqual(await call('searchAccounts',{keyword:'没有匹配'}),{items:[]})
  const {items}=await call('searchAccounts',{keyword:' 示例刊 '})
  assert.deepEqual(items,[{...feed,headline:'示例文章'}])
  assert.equal(store.has('feeds'),false)
  await assert.rejects(call('subscribe',{key:'MP_WXS_42&other',name:feed.name}),/编号/)
  await assert.rejects(call('subscribe',{...feed,name:'错误名称'}),/不符/)
  assert.equal((await call('subscribe',items[0])).wx.enabled,true)
  await call('subscribe',{article:'https://mp.weixin.qq.com/s?__biz=NDI='})
  assert.deepEqual((await call('state')).feeds,[feed])
  await call('pull',{channel:'wx'})
  assert.equal((await call('index'))[0].feed,feed.key)
})

test('a pending account search cannot return results after logout',async()=>{
  const {call,client,login}=harness()
  await login()
  const pending=Promise.withResolvers()
  client.searchAccounts=()=>pending.promise
  const result=call('searchAccounts',{keyword:'示例刊'})
  await call('logout')
  pending.resolve([])
  await assert.rejects(result,/授权已变更/)
})

test('expired WeRead session and failed search are distinct from no matches',async t=>{
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.json({errcode:-2010}))
  await assert.rejects(searchAccounts('测试',{}),LoginExpired)
  mock.mock.mockImplementation(async()=>Response.json({content:null}))
  await assert.rejects(searchAccounts('测试',{}),/暂未返回/)
})

test('name search uses the renewed session and rejects a stale account switch',async()=>{
  const {call,client,advance,login}=harness()
  await login()
  advance(31)
  client.renew=async()=>({wr_vid:'renewed'})
  client.searchAccounts=async(keyword,auth)=>{
    assert.equal(auth.wr_vid,'renewed')
    return []
  }
  assert.deepEqual(await call('searchAccounts',{keyword:'示例刊'}),{items:[]})
  advance(31)
  const pending=Promise.withResolvers()
  client.renew=()=>pending.promise
  const result=call('searchAccounts',{keyword:'示例刊'})
  await call('logout')
  pending.resolve({wr_vid:'old'})
  await assert.rejects(result,/授权已变更/)
  assert.equal((await call('state')).authorized,false)
})

test('daily notifications run on Worker ticks across restarts and send once to the bound user', async t=>{
  const {store,client}=harness()
  const binding=crypto.randomUUID()
  store.put('feishu',{binding,enabled:true,user:{id:'ou_self',name:'本人'},credentials:{}})
  let now=Date.parse('2026-12-20T08:55:00+08:00')
  const restart=()=>new NewsService(store,client,()=>now)
  const service=restart()
  const schedule=time=>service.handle({action:'feishu',intent:'schedule',binding,owner:crypto.randomUUID(),time})
  await assert.rejects(schedule('09:03'),/5 分钟/)
  const state=await schedule('09:00')
  assert.equal(state.daily.next,now+300000)
  const sent=[]
  const tick={action:'tick'}
  t.mock.method(globalThis,'fetch',async(url,config)=>{
    if(url.includes('tenant_access_token')) return Response.json({tenant_access_token:'mock'})
    sent.push(JSON.parse(config.body))
    return Response.json({data:{message_id:'mock'}})
  })
  client.aiBase=async()=>[sample,...[1,2,3,4].map(i=>({...sample,canonicalUrl:sample.canonicalUrl+i,
    publishTime:'2026-12-20T08:5'+i+':00'}))]
  await service.handle(tick)
  assert.equal(sent.length,0)
  now+=300000
  const worker=restart()
  await Promise.all([worker.handle(tick),worker.handle(tick)])
  await restart().handle(tick)
  assert.equal(sent.length,1)
  assert.equal(sent[0].receive_id,'ou_self')
  assert.deepEqual(cardLinks(sent[0]),[4,3,2,1].map(i=>sample.canonicalUrl+i))
  now+=86400000
  await restart().handle(tick)
  assert.match(store.get('feishu').daily.result,/跳过/)
  assert.equal(sent.length,1)
})

test('the push summary lists each selected subscription, including zero updates, without extra messages',async t=>{
  const {store,client}=harness()
  const binding=crypto.randomUUID()
  let now=Date.parse('2026-12-20T08:55:00+08:00')
  store.put('feishu',{binding,enabled:true,user:{id:'ou_self',name:'本人'},credentials:{}})
  store.put('feeds',[{key:'MP_WXS_1',name:'订阅甲'},{key:'MP_WXS_2',name:'未选择'}])
  store.put('rssFeeds',[{key:'SSPAI',name:'少数派'}])
  const service=new NewsService(store,client,()=>now)
  await service.handle({action:'feishu',intent:'scheduleUpdates',binding,owner:crypto.randomUUID(),mode:'all',
    time:'09:00',interval:5,enabled:true,sources:['ai','wx:MP_WXS_1','rss:SSPAI']})
  const date='2026-12-20T08:59:00'
  store.put('aiIndex',[1,2,2].map(n=>({...sample,canonicalUrl:sample.canonicalUrl+n,publishTime:date})))
  store.put('wxIndex',[1,2].map(n=>({...sample,feed:'MP_WXS_'+n,canonicalUrl:'https://mp.weixin.qq.com/s/'+n,publishTime:date})))
  const messages=[]
  t.mock.method(globalThis,'fetch',async(url,config)=>{
    if (url.includes('tenant_access_token')) return Response.json({tenant_access_token:'mock'})
    messages.push(JSON.parse(JSON.parse(config.body).content))
    return Response.json({data:{message_id:'mock'}})
  })
  now+=300000
  await service.handle({action:'tick'})
  assert.equal(messages[0].header.title.content,'个人资讯')
  assert.deepEqual(messages[0].elements.filter(e=>e.text).map(e=>e.text.content.split('\n')[0]),
    ['**AIBase**　2 条','**订阅甲**　1 条','**少数派**　0 条'])
  now+=300000
  await service.handle({action:'tick'})
  assert.equal(messages.length,1)
})

test('selected updates persist per author, skip history and retry failed receipts',async t=>{
  const {store,client}=harness()
  let now=Date.parse('2026-12-20T08:55:00+08:00')
  const binding=crypto.randomUUID()
  const restart=()=>new NewsService(store,client,()=>now)
  store.put('feishu',{binding,enabled:true,user:{id:'ou_self',name:'本人'},credentials:{}})
  store.put('biliFeeds',['1','2','3'].map(key=>({key,name:'作者'+key})))
  const input={action:'feishu',intent:'scheduleUpdates',binding,owner:crypto.randomUUID(),
    time:'09:00',interval:5,enabled:true,sources:['bili:1','bili:2']}
  const service=restart()
  await assert.rejects(service.handle({...input,sources:[]}),/来源/)
  await assert.rejects(service.handle({...input,sources:['bili:4']}),/来源/)
  const saved=await service.handle(input)
  assert.equal(saved.daily.next,now+300000)
  assert.deepEqual(saved.daily.sources,input.sources)
  const sent=[]
  let fail=false
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if (url.includes('tenant_access_token')) return Response.json({tenant_access_token:'mock'})
    sent.push(JSON.parse(options.body))
    return Response.json(fail ? {code:1} : {data:{message_id:'mock'}})
  })
  const tick=()=>restart().handle({action:'tick'})
  const post=(feed,minute)=>({originTitle:'作者'+feed,canonicalUrl:'https://www.bilibili.com/video/BV'+feed+minute.replace(':',''),
    publishTime:'2026-12-20T'+minute+':00',feed})
  store.put('biliIndex',[post('1','08:54'),post('3','08:58')])
  now+=300000
  await tick()
  assert.equal(sent.length,0)
  store.put('biliIndex',[post('1','09:03'),post('1','09:01'),post('2','09:02'),post('3','09:04')])
  store.put('aiIndex',Array.from({length:120},(_,i)=>({...sample,publishTime:'2026-12-20T09:04:00',canonicalUrl:sample.canonicalUrl+i})))
  now+=300000
  const worker=restart()
  await Promise.all([worker.handle({action:'tick'}),worker.handle({action:'tick'})])
  assert.equal(sent.length,1)
  assert.deepEqual(cardLinks(sent[0]),
    [post('1','09:03').canonicalUrl,post('2','09:02').canonicalUrl])
  now+=300000
  await tick()
  assert.equal(sent.length,1)
  store.put('biliIndex',[post('2','09:11'),post('1','09:03')])
  now+=300000
  fail=true
  await tick()
  now+=300000
  fail=false
  await tick()
  assert.equal(sent.length,3)
  assert.equal(sent[1].uuid,sent[2].uuid)
  assert.match(sent[2].content,/作者1\*\*　0 条/)
  assert.deepEqual(cardLinks(sent[2]),[post('2','09:11').canonicalUrl])
  now+=300000
  await tick()
  assert.equal(sent.length,3)
})
