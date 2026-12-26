import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createWorker} from './worker.js'
import {NewsService} from '../worker/service.js'
import {NewsError} from '../worker/sources.js'

const owner=crypto.randomUUID()
const address='https://personal-news.test.workers.dev'
const worker=()=>createWorker({NEWS_WORKER_URL:address,NEWS_WORKER_TOKEN:'x'.repeat(40)})
const begin={owner,action:'begin',channel:'bili'}
const qr=()=>Response.json({code:0,data:{url:'https://account.bilibili.com/h5/account-h5/auth/scan-web?x=qr',qrcode_key:'key'}})

test('DSH 开启公开订阅后无需登录即可搜索和订阅，后续采集只由 Worker 执行',async t=>{
  const run=worker(),store=new Map(),calls=[]
  store.put=(key,value)=>store.set(key,structuredClone(value))
  const service=new NewsService(store,{biliRss:async key=>{
    assert.equal(key,'42')
    return [{title:'投稿',link:'https://www.bilibili.com/video/BV12345678AB',time:Date.now()-1000}]
  }})
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if (url===address+'/v1/news') {
      const input=JSON.parse(opts.body)
      calls.push(input.action)
      return Response.json({data:await service.handle(input)})
    }
    assert.equal(url,'https://api.bilibili.com/x/web-interface/card?mid=42')
    assert.equal(opts.headers.Cookie,undefined)
    return Response.json({code:0,data:{card:{mid:42,name:'公开投稿作者'}}})
  })
  const host=service.state().biliRssHost
  const request=(action,params={})=>run({owner,channel:'bili',action,...params})
  assert.equal((await request('setBiliRss',{host})).bili.rssHost,host)
  const {items}=await request('searchAccounts',{keyword:'42'})
  assert.equal(items.length,1)
  await request('subscribe',items[0])
  const {bili}=await request('pull')
  assert.equal(bili.local,false)
  assert.equal(bili.authorized,false)
  assert.equal(bili.added,1)
  assert.deepEqual(calls,['setBiliRss','subscribe','pull'])
})

test('本机扫码、搜索、本人确认后授权、订阅和云端定时采集',async t=>{
  const run=worker(),store=new Map(),requests=[]
  store.put=store.set
  let blocked=false,localBlocked=false,localPulls=0
  const service=new NewsService(store,{aiBase:async()=>[],videos:async(key,auth)=>{
    assert.equal(auth,'SESSDATA=demo%2Ctest')
    if(blocked) throw new NewsError('来源返回 HTTP 412')
    return [{video:true,title:'测试视频',link:'https://www.bilibili.com/video/BV12345678AB',time:Date.now()-5000}]
  }})
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    if(url.startsWith(address+'/')){
      const input=JSON.parse(opts.body)
      if (input.action==='importBili') {
        assert.ok(!opts.body.includes('SESSDATA'))
        assert.ok(!opts.body.includes('demo%2Ctest'))
      }
      requests.push(input.action)
      const data=await service.handle(input)
      assert.ok(!JSON.stringify(data).includes('demo%2Ctest'))
      return Response.json({data})
    }
    if(url.includes('qrcode/generate'))return qr()
    if(url.includes('qrcode/poll'))return Response.json({code:0,data:{code:0}},{headers:[['Set-Cookie','SESSDATA=demo%2Ctest; HttpOnly'],['Set-Cookie','bili_jct=test']]})
    if(url.endsWith('/nav'))return Response.json({code:0,data:{isLogin:true}})
    if(url.includes('/feed/space?host_mid=2')) {
      localPulls++
      assert.match(opts.headers.Cookie,/SESSDATA=demo/)
      if(localBlocked) return new Response('',{status:412})
      const item={type:'DYNAMIC_TYPE_AV',modules:{module_author:{mid:2,pub_ts:Math.floor(Date.now()/1000)-1},
        module_dynamic:{major:{archive:{bvid:'BV12345678AC',title:'本机投稿',cover:'//i2.hdslb.com/bfs/archive/a.jpg'}}}}}
      return Response.json({code:0,data:{items:[item]}})
    }
    assert.ok(url.includes('search/type'))
    return Response.json({code:0,data:{result:[{mid:2,uname:'test'}]}})
  })
  const {id}=await run(begin)
  assert.deepEqual(await run({...begin,action:'poll',id}),{confirmed:true})
  const {items}=await run({...begin,action:'searchAccounts',keyword:'test'})
  assert.deepEqual(requests,[])
  await assert.rejects(run({...begin,action:'authorizeBili',confirmOrigin:'https://wrong'}))
  assert.deepEqual(requests,[])
  const state=await run({...begin,action:'authorizeBili',confirmOrigin:address})
  assert.ok(state.bili.linked)
  assert.deepEqual(requests,['authorizeBili'])
  await assert.rejects(run({...begin,action:'subscribe',key:'99',name:'test'}))
  await run({...begin,action:'subscribe',...items[0]})
  store.get('bili').next=0
  await service.handle({action:'tick'})
  assert.equal(service.indexRows()[0].originTitle,'测试视频')
  blocked=true
  const local=await run({...begin,action:'pull'})
  assert.equal(local.bili.error,'')
  assert.equal(local.bili.localSuccess,true)
  assert.equal(local.bili.added,1)
  assert.equal(service.indexRows()[0].cover,'https://i2.hdslb.com/bfs/archive/a.jpg')
  assert.equal(localPulls,1)
  store.get('bili').next=0
  await service.handle({action:'tick'})
  assert.match(service.state().bili.error,/云端.*412/)
  const recovered=await run({owner,action:'state'})
  assert.equal(recovered.bili.localSuccess,true)
  assert.equal(recovered.bili.added,0)
  assert.equal(localPulls,2)
  localBlocked=true
  const failed=await run({...begin,action:'pull'})
  assert.match(failed.bili.error,/云端.*412/)
  assert.match(failed.bili.localError,/本机补采.*412/)
  assert.equal((await run({owner,action:'state'})).bili.localError,failed.bili.localError)
  assert.equal(localPulls,3)
  assert.equal(service.indexRows().length,2)
  await run({...begin,action:'logout'})
  assert.ok(!service.session('bili'))
  await assert.rejects(run({...begin,action:'authorizeBili',confirmOrigin:address}))
})

test('取消后拒绝轮询，扫码异常标明本机环节',async t=>{
  const run=worker()
  let blocked=false
  t.mock.method(globalThis,'fetch',async()=>blocked?new Response('',{status:412}):qr())
  const {id}=await run(begin)
  await run({...begin,action:'cancel',id})
  await assert.rejects(run({...begin,action:'poll',id}),/失效/)
  blocked=true
  await assert.rejects(run(begin),/本机获取二维码.*412/)
})
