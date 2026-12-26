import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createWorker,WorkerError} from './worker.js'

const owner=crypto.randomUUID()
const token='a'.repeat(40)
const address='https://personal-news.example.workers.dev'
test('索引更新时重新分批同步，合并排序并校验每一批的来源',async t=>{
  const run=createWorker({NEWS_WORKER_URL:address,NEWS_WORKER_TOKEN:token})
  const row=n=>({canonicalUrl:'https://news.aibase.com/zh/news/'+n,originTitle:String(n),publishTime:'2026-12-0'+n})
  const pages=[
    {rows:[row(1)],revision:1,next:4},
    {restart:true},
    {rows:[row(2)],revision:2,next:4},
    {rows:[row(3),{...row(1),canonicalUrl:'javascript:bad'}],revision:2,next:null}
  ]
  const requests=[]
  t.mock.method(globalThis,'fetch',async(_,options)=>{
    const {paged,offset,revision}=JSON.parse(options.body)
    assert.ok(paged)
    requests.push([offset,revision])
    return Response.json({data:pages.shift()})
  })
  const items=await run({owner,action:'index'})
  assert.deepEqual(items.map(item=>item.originTitle),['3','2'])
  assert.deepEqual(requests,[[0,undefined],[4,1],[0,undefined],[4,2]])
})
test('rejects invalid hosts and keeps access keys out of the response',async t=>{
  const run=createWorker({})
  const input={action:'connect',owner,address,token}
  assert.deepEqual(await run({action:'state',owner}),{connected:false})
  for(const bad of ['http://127.0.0.1','https://a.b.workers.dev.example.org',address+'/extra']) {
    await assert.rejects(run({...input,address:bad}),WorkerError)
  }
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,address+'/v1/news')
    assert.equal(options.headers.Authorization,'Bearer '+token)
    assert.equal(options.redirect,'error')
    assert.deepEqual(JSON.parse(options.body),{action:'state'})
    return Response.json({data:{version:1}})
  })
  assert.deepEqual(await run(input),{version:1,origin:address})
  await assert.rejects(run({action:'state',owner:crypto.randomUUID()}),WorkerError)
  await run({action:'disconnect',owner})
  await assert.rejects(run({action:'index',owner}),WorkerError)
})

test('refuses untrusted QR destinations and arbitrary links',async t=>{
  const run=createWorker({NEWS_WORKER_URL:address,NEWS_WORKER_TOKEN:token})
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const action=JSON.parse(options.body).action
    return Response.json({data:action==='begin'?{url:'https://untrusted.example/'}:
      [{originTitle:'test',publishTime:'2026-12-01',canonicalUrl:'javascript:bad'}]})
  })
  await assert.rejects(run({owner,action:'begin'}),WorkerError)
  assert.deepEqual(await run({owner,action:'index'}),[])
})

test('keeps public covers for preview without exposing private index fields',async t=>{
  const run=createWorker({NEWS_WORKER_URL:address,NEWS_WORKER_TOKEN:token})
  const link='https://www.bilibili.com/video/BV12345678AB'
  const cover='https://i0.hdslb.com/bfs/archive/123.jpg'
  const sample={originTitle:'投稿',publishTime:'2026-12-01',canonicalUrl:link,cover,reviewId:'private'}
  t.mock.method(globalThis,'fetch',async()=>Response.json({data:[sample,{...sample,cover:'https://bad.invalid/cover.jpg'}]}))
  const rows=await run({owner,action:'index'})
  assert.equal(rows[0].cover,cover)
  assert.equal(rows[1].cover,undefined)
  assert(!JSON.stringify(rows).includes('private'))
})

test('forwards name search and account confirmation to the connected Worker only',async t=>{
  const run=createWorker({NEWS_WORKER_URL:address,NEWS_WORKER_TOKEN:token})
  const feed={key:'MP_WXS_42',name:'示例刊公众号'}
  const calls=[]
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url,address+'/v1/news')
    const request=JSON.parse(options.body)
    calls.push(request)
    return Response.json({data:request.action==='searchAccounts'?{items:[feed]}:{feeds:[feed]}})
  })
  const {items}=await run({action:'searchAccounts',owner,keyword:'示例刊'})
  assert.deepEqual((await run({action:'subscribe',owner,...items[0]})).feeds,[feed])
  assert.deepEqual(calls,[{action:'searchAccounts',keyword:'示例刊'},{action:'subscribe',...feed}])
})

test('预检仅为失败的公开封面补图，图片请求不携带凭据，不触发飞书发送',async t=>{
  const run=createWorker({NEWS_WORKER_URL:address,NEWS_WORKER_TOKEN:token})
  const item={url:'https://news.aibase.com/zh/news/33120',cover:'https://upload.chinaz.com/2026/1225/123.png'}
  const good={url:'https://news.aibase.com/zh/news/33123',cover:'https://pic.chinaz.com/picmap/thumb/123.jpg'}
  const binding=crypto.randomUUID()
  const requests=[]
  let saved=false
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if (String(url)===item.cover) {
      assert.equal(options.headers,undefined)
      assert.equal(options.redirect,'error')
      return new Response(new Uint8Array([137,80,78,71]),{headers:{'Content-Type':'image/png'}})
    }
    assert.equal(url,address+'/v1/news')
    const req=JSON.parse(options.body)
    requests.push(req.intent)
    if (req.intent==='cacheCover') {
      assert.equal(req.data,'iVBORw==')
      assert.equal(req.binding,binding)
      assert.equal(req.cover,item.cover)
      saved=true
      return Response.json({data:{saved}})
    }
    if (saved) assert.deepEqual(req.items,[item])
    return Response.json({data:{checked:req.items.length,issues:saved?[]:[{url:item.url,reason:'HTTP 403'}]}})
  })
  const result=await run({action:'feishu',intent:'checkCovers',items:[item,good],owner,binding})
  assert.deepEqual(result,{checked:2,issues:[],recovered:1})
  assert.deepEqual(requests,['checkCovers','cacheCover','checkCovers'])
})

test('同步期间为云端指定的定时订阅准备封面，不阻塞资讯列表或暴露绑定',async t=>{
  const run=createWorker({NEWS_WORKER_URL:address,NEWS_WORKER_TOKEN:token})
  const binding=crypto.randomUUID()
  const row={originTitle:'测试',canonicalUrl:'https://news.aibase.com/zh/news/33120',
    publishTime:'2026-12-25T12:12:12',cover:'https://upload.chinaz.com/2026/1225/123.png'}
  const requests=[]
  let resolve
  const image=new Promise(done=>{resolve=done})
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if (String(url)===row.cover) return image
    assert.equal(url,address+'/v1/news')
    const req=JSON.parse(options.body)
    if (req.action==='index' && req.prepareCovers) return Response.json({data:[{...row,prepareCover:binding}]})
    requests.push(req)
    return Response.json({data:{saved:true}})
  })
  const rows=await run({action:'index',owner})
  assert.equal(rows[0].cover,row.cover)
  assert(!('prepareCover' in rows[0]))
  assert.equal(requests.length,0)
  resolve(new Response(new Uint8Array([137,80,78,71]),{headers:{'Content-Type':'image/png'}}))
  await new Promise(done=>setImmediate(done))
  assert.deepEqual(requests,[{action:'feishu',intent:'cacheCover',owner,binding,url:row.canonicalUrl,
    cover:row.cover,data:'iVBORw=='}])
})

test('custom API sends only the configured model and messages to the chosen HTTPS endpoint', async t=>{
  const {customCompletion}=await import('./index.js')
  const config={endpoint:'https://mock.example/v1/',apiKey:'test-key',model:'test-model'}
  const mock=t.mock.method(globalThis,'fetch',async(url,options)=>{
    assert.equal(url.href,'https://mock.example/v1/chat/completions')
    assert.equal(options.redirect,'error')
    assert.equal(options.headers.Authorization,'Bearer test-key')
    assert.deepEqual(JSON.parse(options.body),{model:'test-model',messages:[{role:'system',content:'system'},{role:'user',content:'test'}],stream:false})
    return Response.json({choices:[{message:{content:'ok'}}]})
  })
  assert.equal(await customCompletion(config,'system','test'),'ok')
  await assert.rejects(customCompletion({...config,endpoint:'http://mock.example'},'system','test'),/HTTPS/)
  assert.equal(mock.mock.callCount(),1)
})
