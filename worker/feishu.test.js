import {test} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createFeishu} from './feishu.js'

const grant = {
  device_code:'internal-only',user_code:'ABCD-1234',expires_in:240,interval:5,
  verification_uri:'https://accounts.feishu.cn/device',
  verification_uri_complete:'https://accounts.feishu.cn/device?user_code=ABCD-1234'
}

function harness(t, replies, device = grant) {
  const client=createFeishu()
  t.after(client.dispose)
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1000})
  const owner=randomUUID()
  const requests=[]
  const queue=[{tenant_access_token:'test-app'},device,...replies]
  t.mock.method(globalThis,'fetch',async(url,config)=>{
    requests.push({url,...config})
    const reply=queue.shift()
    assert.ok(reply,'unexpected network call')
    return Response.json(reply,{status:reply.error ? 400 : 200})
  })
  const call=(action,data={})=>client.handle({action,owner,...data})
  const begin=()=>call('begin',{appId:'cli_demo',secret:'test-value'})
  return {requests,call,begin,tick:ms=>t.mock.timers.tick(ms)}
}

test('device flow honors polling limits, keeps secrets private and sends only to the verified user',async t=>{
  const {call,requests,begin,tick}=harness(t,[
    {error:'authorization_pending'},{error:'slow_down'},{access_token:'test-user'},
    {data:{name:'Tester',open_id:'ou_self'}},{tenant_access_token:'test-app'},
    {data:{message_id:'test-message'}}
  ])
  const result=await begin()
  assert.equal(result.url,grant.verification_uri_complete)
  assert.equal(result.userCode,grant.user_code)
  assert.doesNotMatch(JSON.stringify(result),/internal-only|test-value/)
  assert.equal(requests[1].url,'https://accounts.feishu.cn/oauth/v1/device_authorization')
  assert.equal(requests[1].headers.Authorization,'Basic '+Buffer.from('cli_demo:test-value').toString('base64'))
  assert.equal(requests[1].body.has('redirect_uri'),false)
  assert.equal((await call('status',{owner:randomUUID()})).url,undefined)
  assert.deepEqual(await call('status'),result)
  assert.equal(requests.length,2)
  tick(5000)
  await call('status')
  assert.equal(requests[2].url,'https://accounts.feishu.cn/oauth/v3/token')
  assert.equal(requests[2].body.get('device_code'),grant.device_code)
  assert.equal(requests[2].body.get('grant_type'),'urn:ietf:params:oauth:grant-type:device_code')
  tick(5000)
  await call('status')
  tick(9999)
  await call('status')
  assert.equal(requests.length,4)
  tick(1)
  const {binding,name,bound}=await call('status')
  assert.ok(binding && bound && name==='Tester')
  await assert.rejects(call('send'))
  assert.equal(requests.length,6)
  const sent=await call('send',{binding,items:[{title:'标题',url:'https://news.aibase.com/zh/news/100'}],
    uuid:randomUUID(),confirm:true,receive_id:'ou_other'})
  assert.equal(sent.sent,true)
  const message=JSON.parse(requests.at(-1).body)
  assert.equal(message.receive_id,'ou_self')
  assert.equal(message.msg_type,'interactive')
  assert.equal(requests.at(-1).headers.Authorization,'Bearer test-app')
  await call('clear',{binding})
  assert.equal((await call('status')).bound,false)
})

test('expired codes cannot trigger a new poll',async t=>{
  const {begin,tick,call,requests}=harness(t,[])
  await begin()
  tick(240000)
  assert.match((await call('status')).error,/过期/)
  assert.equal(requests.length,2)
})

test('denial stops polling, fallback link uses user code',async t=>{
  const {begin,tick,call,requests}=harness(t,[{error:'access_denied'}],{...grant,verification_uri_complete:''})
  assert.equal((await begin()).url,grant.verification_uri)
  tick(5000)
  assert.match((await call('status')).error,/拒绝/)
  tick(15000)
  await call('status')
  assert.equal(requests.length,3)
})

test('cancel erases pending authorization',async t=>{
  const {begin,tick,call,requests}=harness(t,[])
  await begin()
  await call('clear')
  tick(10000)
  assert.deepEqual(await call('status'),{bound:false})
  assert.equal(requests.length,2)
})

test('never render an untrusted verification URL',async t=>{
  const {begin}=harness(t,[],{...grant,verification_uri_complete:'https://feishu.cn.example.org/'})
  await assert.rejects(begin(),/无效/)
})

test('confirmed credentials survive worker restart, pending codes stay private, unbinding removes the stored identity',async t=>{
  const store=new Map()
  store.put=(key,item)=>store.set(key,structuredClone(item))
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1000})
  const replies=[{tenant_access_token:'app'},grant,{access_token:'temporary'},{data:{name:'本人',open_id:'ou_verified'}}]
  t.mock.method(globalThis,'fetch',async()=>Response.json(replies.shift()))
  const first=createFeishu(store)
  const owner=randomUUID()
  await first.handle({owner,action:'begin',appId:'cli_demo',secret:'app-secret'})
  assert.equal(store.size,0)
  t.mock.timers.tick(5000)
  const status=await first.handle({owner,action:'status'})
  assert.equal(status.bound,true)
  first.dispose()
  assert.doesNotMatch(JSON.stringify(store.get('feishu')),/temporary|internal-only|deviceCode/)
  const second=createFeishu(store)
  const current=randomUUID()
  const restored=await second.handle({owner:current,action:'status'})
  assert.deepEqual(restored,status)
  assert.doesNotMatch(JSON.stringify(restored),/app-secret|ou_verified/)
  await assert.rejects(second.handle({owner:current,action:'clear',binding:'stale'}),/变化/)
  await second.handle({owner:current,action:'clear',binding:status.binding})
  assert.equal(store.size,0)
  assert.equal((await createFeishu(store).handle({owner,action:'status'})).bound,false)
})

test('existing bindings default to enabled and retain the switch across restarts without reauthorizing',async t=>{
  const binding=randomUUID()
  const stored={binding,user:{id:'ou_self',name:'本人'},credentials:{app_id:'cli_test',app_secret:'secret'}}
  const store=new Map([['feishu',stored]])
  store.put=(key,item)=>store.set(key,structuredClone(item))
  const network=t.mock.method(globalThis,'fetch',async()=>{throw Error('unexpected external request')})
  const owner=randomUUID()
  const first=createFeishu(store)
  assert.equal((await first.handle({owner,action:'status'})).enabled,true)
  const toggle={owner,action:'setEnabled',binding,enabled:false}
  await assert.rejects(first.handle({...toggle,binding:'stale'}),/变化/)
  await assert.rejects(first.handle({...toggle,enabled:'false'}),/开关/)
  assert.equal((await first.handle(toggle)).enabled,false)
  first.dispose()
  const next=createFeishu(store)
  const other=randomUUID()
  const restored=await next.handle({owner:other,action:'status'})
  assert.deepEqual(restored,{binding,enabled:false,bound:true,name:'本人',daily:null})
  await assert.rejects(next.handle({owner:other,binding,action:'send',confirm:true,items:[{title:'测试',url:'https://news.aibase.com/zh/news/100'}],uuid:randomUUID()}),/推送已关闭/)
  assert.equal((await next.handle({...toggle,owner:other,enabled:true})).enabled,true)
  assert.deepEqual(store.get('feishu'),{...stored,enabled:true})
  assert.equal(network.mock.callCount(),0)
})

test('Worker transport rejects redirects without forwarding application credentials',async t=>{
  const client=createFeishu()
  const mock=t.mock.method(globalThis,'fetch',async(url,config)=>{
    assert.equal(config.redirect,'manual')
    return new Response(null,{status:302,headers:{Location:'https://example.com'}})
  })
  await assert.rejects(client.handle({action:'begin',owner:randomUUID(),appId:'cli_test',secret:'test'}),/重定向/)
  assert.equal(mock.mock.callCount(),1)
})

const image='https://pic.chinaz.com/picmap/thumb/202612201651_7.jpg'
const row=id=>({originTitle:'标题'+id,canonicalUrl:'https://news.aibase.com/zh/news/'+id,
  publishTime:'2026-12-20T08:59:00'})

function pushFixture(t) {
  const binding=randomUUID(),owner=randomUUID()
  const store=new Map([['feishu',{binding,enabled:true,user:{id:'ou_self',name:'本人'},credentials:{}}]])
  store.put=(key,item)=>store.set(key,structuredClone(item))
  let now=Date.parse('2026-12-20T08:55:00+08:00')
  const client=()=>createFeishu(store,()=>now)
  const names=new Map([['ai','AIBase'],['bili:2','视频作者']])
  const call=(action,values={},rows=[])=>client().handle({action,owner,binding,...values},[...names.keys()],rows)
  const messages=[],uploads=[],downloads=[]
  let failAt,imageError
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if (url.includes('tenant_access_token')) return Response.json({tenant_access_token:'test'})
    if (!url.startsWith('https://open.feishu.cn/')) {
      downloads.push({url,options})
      return new Response(new Uint8Array([1,2,3]),{headers:{'Content-Type':'image/jpeg'}})
    }
    if (url.endsWith('/images')) {
      uploads.push(options.body)
      return Response.json(imageError || {data:{image_key:'img_test_'+uploads.length}})
    }
    messages.push(JSON.parse(options.body))
    return Response.json(messages.length===failAt ? {code:1} : {data:{message_id:'ok'}})
  })
  return {messages,uploads,downloads,call,client,store,
    failCard:n=>{failAt=n},failUpload:error=>{imageError=error},
    save:(options={})=>call('scheduleUpdates',{enabled:true,sources:['ai'],interval:0,time:'09:00',mode:'all',covers:true,...options}),
    tick:(rows,minutes=5)=>{now+=minutes*60000;return client().notify(rows,names)},
    daily:async()=>(await call('status')).daily}
}

const links=message=>JSON.parse(message.content).elements
  .flatMap(el=>el.action ? [el.action.multi_url.url] :
    [...(el.text?.content || '').matchAll(/\]\((https:\/\/[^)\s]+)\)/g)].map(m=>m[1]))

test('per-subscription limits persist and select the newest unique items without a backlog',async t=>{
  const f=pushFixture(t)
  const sources=['ai','bili:2']
  const limits={ai:2,'bili:2':1}
  const saved=await f.save({mode:'custom',sources,limits,interval:5})
  assert.deepEqual(saved.daily.limits,limits)
  assert.deepEqual((await f.daily()).limits,limits)
  const article=(n,minute)=>({...row(n),publishTime:'2026-12-20T08:'+minute+':00'})
  const video=(n,minute)=>({...article(n,minute),channel:'bili',feed:'2',canonicalUrl:'https://www.bilibili.com/video/BV12345678A'+n})
  const rows=[article(1,56),video(1,57),article(3,59),article(3,59),video(2,58),article(2,58)]
  await f.tick(rows)
  assert.equal(f.messages.length,1)
  assert.deepEqual(links(f.messages[0]),[row(3).canonicalUrl,row(2).canonicalUrl,video(2,58).canonicalUrl])
  assert.equal(JSON.parse(f.messages[0].content).header.title.content,'个人资讯')
  assert.match(f.messages[0].content,/AIBase\*\*　2 条/)
  assert.match(f.messages[0].content,/视频作者\*\*　1 条/)
  await f.tick(rows)
  assert.equal(f.messages.length,1)
  await f.save({mode:'custom',sources,limits:{ai:4},interval:5})
  await f.tick([...rows,article(4,59),video(3,59),video(4,59)])
  assert.deepEqual(links(f.messages[1]),[row(4).canonicalUrl,video(3,59).canonicalUrl,video(4,59).canonicalUrl])
  await f.save({mode:'all',sources,interval:5})
  await f.tick(rows)
  assert.equal(f.messages.length,2)
})

test('a failed limited digest retries the same items, then includes only later arrivals',async t=>{
  const f=pushFixture(t)
  await f.save({mode:'custom',limits:{ai:2},interval:5})
  f.failCard(1)
  const rows=[1,2,3,4].map(row)
  assert.equal(await f.tick(rows),'failed')
  const later=[{...row(5),publishTime:'2026-12-20T09:01:00'},...rows.slice(0,3)]
  await f.tick(later)
  assert.deepEqual(f.messages[1],f.messages[0])
  assert.equal(links(f.messages[1]).length,2)
  await f.tick(later)
  assert.deepEqual(links(f.messages[2]),[row(5).canonicalUrl])
  await f.tick(later)
  assert.equal(f.messages.length,3)
})

test('invalid subscription counts cannot replace the saved plan',async t=>{
  const f=pushFixture(t)
  const saved=await f.save({mode:'custom',limits:{ai:500}})
  for (const limits of [null,{},[],{ai:0},{ai:-1},{ai:1.2},{ai:501},{ai:'3'},{'bili:2':2}]) {
    await assert.rejects(f.save({mode:'custom',limits}),/条数/)
  }
  await assert.rejects(f.save({mode:'all',limits:{ai:2}}),/条数/)
  assert.deepEqual(await f.daily(),saved.daily)
})

test('给正在运行的每日任务增加 UP 主，保留原订阅进度，只推送加入后发布的视频',async t=>{
  const f=pushFixture(t)
  const base={mode:'custom',limits:{ai:5},time:'10:00',covers:false}
  await f.save(base)
  await f.tick([],5)
  const plan=await f.save({...base,sources:['ai','bili:2']})
  const video=(id,time)=>({...row(id),canonicalUrl:'https://www.bilibili.com/video/BV12345678A'+id,
    publishTime:'2026-12-20T'+time+':00',feed:'2',channel:'bili'})
  const old=video(1,'08:59'), start=video(2,'09:00'), fresh=video(3,'09:01')
  const entries=[row(1),old,start,fresh]
  await f.tick(entries,60)
  assert.equal(f.messages.length,1)
  assert.deepEqual(links(f.messages[0]),[row(1).canonicalUrl,fresh.canonicalUrl])
  assert.equal((await f.daily()).next,plan.daily.next+86400000)
  await f.tick(entries,1440)
  assert.equal(f.messages.length,1)
})

test('all mode delivers all new AIBase articles in one card and preserves the daily schedule',async t=>{
  const f=pushFixture(t)
  await assert.rejects(f.save({mode:'invalid'}),/范围/)
  await assert.rejects(f.save({covers:'true'}),/封面/)
  await f.save()
  const rows=Array.from({length:13},(_,i)=>row(i+1))
  const history={...row(30),publishTime:'2026-12-20T08:54:00'}
  const future={...row(31),publishTime:'2026-12-20T09:01:00'}
  const input=[history,...rows,row(1),future,{...row(32),channel:'bili',feed:'2'}]
  await f.tick(input)
  assert.deepEqual(f.messages.map(m=>links(m).length),[13])
  await f.tick(input)
  assert.equal(f.messages.length,1)
  assert.deepEqual(f.messages.flatMap(links),rows.map(r=>r.canonicalUrl))
  assert.equal(JSON.parse(f.messages[0].content).header.title.content,'个人资讯')
  assert.equal(JSON.parse(f.messages[0].content).elements[0].text.content,'**AIBase**　13 条')
  const status=await f.daily()
  assert.equal(status.next,Date.parse('2026-12-21T09:00:00+08:00'))
  assert.match(status.result,/13 条/)
  assert(!JSON.stringify(status).includes('canonicalUrl'))
  await f.tick(input)
  assert.equal(f.messages.length,1)
  await f.tick(input,1430)
  assert.deepEqual(links(f.messages.at(-1)),[future.canonicalUrl])
})

test('one bounded card counts all updates and keeps links from small sources and the full local list',async t=>{
  const f=pushFixture(t)
  await f.save({interval:5,sources:['ai','bili:2']})
  const video={...row(501),canonicalUrl:'https://www.bilibili.com/video/BV12345678AB',channel:'bili',feed:'2'}
  const rows=[...Array.from({length:500},(_,i)=>({...row(i),originTitle:'亮点'.repeat(90)})),video]
  await f.tick(rows)
  const msg=f.messages[0]
  assert(Buffer.byteLength(JSON.stringify(msg))<30000)
  assert.equal(JSON.parse(msg.content).header.title.content,'个人资讯')
  assert.match((await f.daily()).result,/501 条/)
  assert.match(msg.content,/500 条/)
  assert(links(msg).includes(video.canonicalUrl))
  assert(links(msg).length<501)
  assert.equal((await f.daily()).hasDetails,true)
  await assert.rejects(f.call('details',{binding:randomUUID()},rows),/绑定已变化/)
  assert.equal((await f.call('details',{},[...rows,row(555)])).length,501)
  await f.tick(rows)
  assert.equal(f.messages.length,1)
})

test('the card keeps the same subscription totals on retry and does not count late additions twice',async t=>{
  const f=pushFixture(t)
  await f.save({interval:5})
  f.failCard(1)
  assert.equal(await f.tick([row(1),row(2)]),'failed')
  const rows=[row(1),row(2),row(3)]
  await f.tick(rows)
  assert.deepEqual(f.messages[0],f.messages[1])
  assert.match(f.messages[1].content,/AIBase\*\*　2 条/)
  await f.tick(rows)
  assert.deepEqual(links(f.messages[2]),[row(3).canonicalUrl])
  assert.match(f.messages[2].content,/AIBase\*\*　1 条/)
  await f.tick(rows)
  assert.equal(f.messages.length,3)
})

test('scheduled AIBase and Bilibili cards upload valid covers without Content-Length and link to the player',async t=>{
  const f=pushFixture(t)
  await f.save({sources:['ai','bili:2']})
  const video={...row(2),canonicalUrl:'https://www.bilibili.com/video/BV12345678AB',channel:'bili',feed:'2',
    cover:'https://i0.hdslb.com/bfs/archive/poster.jpg'}
  await f.tick([{...row(1),cover:image},video])
  assert.deepEqual(f.downloads.map(req=>req.url),[image,video.cover])
  assert(f.downloads.every(req=>req.options.redirect==='manual' && !req.options.headers))
  assert.equal(f.uploads.length,2)
  assert.equal(f.uploads[0].get('image_type'),'message')
  assert.equal(f.uploads[0].get('image').size,3)
  const card=JSON.parse(f.messages[0].content)
  assert.equal(f.messages.length,1)
  const panels=card.elements.filter(el=>el.tag==='column_set')
  assert.deepEqual(panels.map(el=>el.columns[0].elements[0].img_key),['img_test_1','img_test_2'])
  assert.equal(panels[0].columns[0].elements[0].preview,true)
  assert.equal(panels[1].columns[0].elements[0].preview,false)
  assert.match(panels[1].columns[1].elements[0].text.content,/▶ 在 B 站播放/)
  assert.equal(panels[1].action.multi_url.url,video.canonicalUrl)
  assert.equal(links(f.messages[0]).at(-1),video.canonicalUrl)
  assert.match((await f.daily()).result,/2 张封面/)
})

test('ten AIBase stories each keep their own cover, headline, time and link in a single digest',async t=>{
  const f=pushFixture(t)
  await f.save({mode:'custom',limits:{ai:10}})
  const rows=Array.from({length:12},(_,i)=>({...row(i),cover:image.replace('_7.jpg','_'+i+'.jpg')}))
  await f.tick(rows)
  assert.equal(f.messages.length,1)
  const elements=JSON.parse(f.messages[0].content).elements
  assert.equal(elements[0].text.content,'**AIBase**　10 条')
  assert.equal(elements.length,11)
  for (const [index,panel] of elements.slice(1).entries()) {
    assert.equal(panel.tag,'column_set')
    assert.equal(panel.action.multi_url.url,rows[index].canonicalUrl)
    assert.equal(panel.columns[0].elements[0].img_key,'img_test_'+(index+1))
    const caption=panel.columns[1].elements[0].text.content
    assert(caption.includes(rows[index].originTitle))
    assert(caption.includes('08:59'))
    assert(caption.includes(rows[index].canonicalUrl))
  }
  assert.equal(f.downloads.length,10)
})

test('failed covers keep a full-width title and never move another image to the wrong story',async t=>{
  const f=pushFixture(t)
  await f.save()
  await f.tick([{...row(1),cover:'https://example.com/fake.jpg'},{...row(2),cover:image},row(3)])
  const panels=JSON.parse(f.messages[0].content).elements.filter(el=>el.tag==='column_set')
  assert.deepEqual(panels.map(el=>el.columns.length),[1,2,1])
  assert.equal(panels[1].columns[0].elements[0].img_key,'img_test_1')
  assert.deepEqual(links(f.messages[0]),[1,2,3].map(i=>row(i).canonicalUrl))
  assert.match((await f.daily()).result,/1 张封面未发送/)
})

test('a long digest keeps links, caps uploads and prioritizes video previews',async t=>{
  const f=pushFixture(t)
  await f.save({sources:['ai','bili:2']})
  const rows=Array.from({length:99},(_,i)=>({...row(i),cover:image.replace('_7.jpg','_'+i+'.jpg')}))
  const video={...row(100),canonicalUrl:'https://www.bilibili.com/video/BV12345678AB',channel:'bili',feed:'2',
    cover:'https://i0.hdslb.com/bfs/archive/poster.jpg'}
  await f.tick([...rows,video])
  const card=JSON.parse(f.messages[0].content)
  assert.equal(f.messages.length,1)
  assert.equal(links(f.messages[0]).length,100)
  assert.equal(f.uploads.length,15)
  assert(f.downloads.some(r=>r.url===video.cover))
  assert.equal(card.elements.at(-1).columns[0].elements[0].alt.content,'视频封面')
  assert(Buffer.byteLength(JSON.stringify(f.messages[0]))<30000)
})

test('a manual digest merges subscriptions without advancing scheduled delivery',async t=>{
  const f=pushFixture(t)
  await f.save()
  const before=await f.daily()
  const sources=[{id:'ai',name:'AIBase'},{id:'bili:2',name:'作者'}]
  const items=[1,2,3,4,5,5].map(i=>({id:'ai',title:'[标题](外链)'+i,url:row(i).canonicalUrl,cover:image}))
  const input={items,confirm:true,uuid:randomUUID()}
  await assert.rejects(f.call('send',{...input,sources:[{id:'missing',name:'测试'}]}),/试发来源/)
  const receipt=await f.call('send',{...input,sources})
  assert.equal(receipt.total,5)
  assert.equal(receipt.images,1)
  assert.equal(f.messages.length,1)
  assert.equal(JSON.parse(f.messages[0].content).header.title.content,'个人资讯')
  assert.match(f.messages[0].content,/作者\*\*　0 条/)
  assert.match(f.messages[0].content,/［标题］/)
  assert.equal(links(f.messages[0]).length,5)
  assert.deepEqual(await f.daily(),before)
})

test('封面预检区分来源错误、文件格式和体积，允许可信跳转，不触发发送',async t=>{
  const f=pushFixture(t)
  const items=Array.from({length:7},(_,i)=>({url:row(i).canonicalUrl,cover:image.replace('_7.jpg','_'+i+'.jpg')}))
  const requests=[]
  globalThis.fetch.mock.mockImplementation(async (url,opts)=>{
    requests.push(url)
    assert.equal(opts.redirect,'manual')
    assert.equal(opts.headers,undefined)
    if (url.endsWith('_0.jpg')) return new Response('',{status:403})
    if (url.endsWith('_1.jpg')) return new Response('html',{headers:{'Content-Type':'text/html'}})
    if (url.endsWith('_2.jpg')) return new Response('large',{headers:{'Content-Length':'10000001'}})
    if (url.endsWith('_3.jpg')) return Response.redirect('https://example.net/blocked.jpg')
    if (url.endsWith('_4.jpg')) return Response.redirect(image)
    if (url.endsWith('_5.jpg')) return new Response(new Uint8Array([255,216,255]),{headers:{'Content-Type':'application/octet-stream'}})
    return new Response(new Uint8Array(5000010),{headers:{'Content-Type':'image/jpg'}})
  })
  const {checked,issues}=await f.call('checkCovers',{items})
  assert.equal(checked,7)
  assert.equal(issues.length,4)
  const reasons=new Map(issues.map(item=>[item.url,item.reason]))
  for (const [index,pattern] of [/HTTP 403/,/text\/html/,/10 MB/,/跳转/].entries()) {
    assert.match(reasons.get(items[index].url),pattern)
  }
  assert.equal(requests.length,8)
  assert(requests.every(url=>url.startsWith('https://pic.chinaz.com/')))
  await assert.rejects(f.call('checkCovers',{items:[{...items[0],cover:'https://evil.test/fake.jpg'}]}),/封面来源/)
  assert.equal(f.messages.length,0)
})

test('定时卡片用 AIBase 正文配图补充空封面，不取默认图或相关推荐',async t=>{
  const f=pushFixture(t)
  await f.save()
  const requests=[]
  const originalFetch=globalThis.fetch
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    if (!url.startsWith('https://news.aibase.com/')) return originalFetch(url,opts)
    requests.push(url)
    const source=url.endsWith('/1')?image:'https://not-supported.example/test.jpg'
    return new Response('<meta property="og:image" content="https://news.aibase.com/default.png">'+
      '<div class="v2-article-content text"><img src="'+source+'"></div><img src="'+image+'">',
      {headers:{'Content-Type':'text/html; charset=utf-8'}})
  })
  await f.tick([row(1),row(2)])
  assert.equal(requests.length,2)
  assert.equal(f.downloads.length,1)
  assert.equal(f.downloads[0].url,image)
  assert.equal(f.uploads.length,1)
  assert.equal(f.messages.length,1)
})

test('本机补图只匹配订阅中的原文和封面，预检与定时推送复用，到期清除',async t=>{
  const f=pushFixture(t)
  const cover='https://upload.chinaz.com/2026/1225/123.png'
  const rows=[{...row(1),cover},row(2),row(3)]
  const data=Buffer.from([137,80,78,71,13,10,26,10,0,1,2,3]).toString('base64')
  const item={url:rows[0].canonicalUrl,cover}
  assert(!f.client().coverHints(rows).some(r=>r.prepareCover))
  await f.save({mode:'custom',limits:{ai:2}})
  assert.deepEqual(f.client().coverHints(rows).map(r=>!!r.prepareCover),[true,true,false])
  await assert.rejects(f.call('cacheCover',{...item,data},[]),/来源/)
  await assert.rejects(f.call('cacheCover',{...item,cover:image,data},rows),/来源/)
  await assert.rejects(f.call('cacheCover',{...item,data:'PGh0bWw+'},rows),/格式/)
  await assert.rejects(f.call('cacheCover',{...item,data,binding:'other'},rows),/变化/)
  await f.call('cacheCover',{...item,data},rows)
  const second={url:rows[1].canonicalUrl,cover:image}
  await f.call('cacheCover',{...second,data},rows)
  assert.equal(f.client().coverHints(rows)[1].cover,image)
  assert.equal((await f.call('checkCovers',{items:[item,second]})).issues.length,0)
  assert.equal(f.messages.length,0)
  await f.tick(rows.slice(0,2))
  assert.equal(f.downloads.length,0)
  assert.equal(f.uploads.length,2)
  assert.equal(f.uploads[0].get('image').type,'image/png')
  await f.tick([],36*60)
  assert(!f.store.has('coverIndex'))
  assert(!f.store.has('cover:'+item.url))
  await f.call('cacheCover',{...item,data},rows)
  await f.call('clear')
  assert.equal(f.store.size,0)
})

test('missing upload permission keeps the title and link and gives the user a specific diagnostic',async t=>{
  const f=pushFixture(t)
  f.failUpload({code:99991672,msg:'Access denied. One of the following scopes is required: [im:resource:upload]'})
  await f.save()
  await f.tick([{...row(1),cover:image}])
  assert.deepEqual(links(f.messages[0]),[row(1).canonicalUrl])
  assert.match((await f.daily()).result,/99991672.*im:resource:upload.*应用身份/)
  const items=[{title:'资讯',url:row(2).canonicalUrl,cover:'https://i0.hdslb.com/bfs/archive/test.jpg'}]
  const receipt=await f.call('send',{items,confirm:true,uuid:randomUUID()})
  assert.equal(receipt.skipped,1)
  assert.equal(f.downloads.length,1)
  await f.save({covers:false,interval:5})
  await f.tick([{...row(2),cover:image}])
  assert.equal(f.downloads.length,1)
  assert.equal(f.messages.length,3)
})
