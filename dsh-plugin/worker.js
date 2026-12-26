import {createBili} from './bili.js'
import {connectionStore} from './connection-store.js'
import {discoverCovers,NewsError} from './sources.js'
import {allowedLink,coverUrl} from './catalog.js'

export class WorkerError extends Error {}

export async function archiveImage(value,limit=5000000) {
  const url=new URL(value)
  if (url.protocol!=='https:' || url.username || url.password || url.port ||
      !/(^|\.)(chinaz\.com|qpic\.cn|csdnimg\.cn|hdslb\.com|sspai\.com|sspai\.com\.cn|ifanr\.com|geekpark\.net|qbitai\.com|ithome\.com|cnblogs\.com|cnblogs\.com\.cn|juejin\.cn)$/.test(url.hostname)
      && !allowedLink(url.href)) throw new WorkerError('此图片来源不支持离线保存')
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(7000),cache:'no-store'})
  const mime=res.headers.get('content-type')?.split(';')[0]
  if (!res.ok || !/^image\/(png|jpeg|gif|webp|avif)$/.test(mime)) throw new WorkerError('图片不可用')
  const chunks=[]
  let size=0
  for await (const chunk of res.body) {
    size+=chunk.length
    if (size>limit) throw new WorkerError('单张图片超过大小限制')
    chunks.push(chunk)
  }
  return 'data:'+mime+';base64,'+Buffer.concat(chunks).toString('base64')
}

const actions = new Set(['index','state','begin','poll','cancel','logout','feishu','reader','checkSession','searchAccounts','subscribe','unsubscribe','update','pull'])
function connection(address, token, local = false) {
  let url
  try { url = new URL(address) } catch { throw new WorkerError('请填写个人 Worker 地址') }
  const dev = local && url.protocol === 'http:' && url.hostname === '127.0.0.1'
  if ((!dev && (url.protocol !== 'https:' || !/^[\w-]+\.[\w-]+\.workers\.dev$/.test(url.hostname) || url.port))
    || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new WorkerError('请填写完整的 https://名称.子域.workers.dev 地址')
  }
  if (!/^[!-~]{32,256}$/.test(token || '')) throw new WorkerError('请填写至少 32 位的个人 Worker 访问密钥')
  return {origin:url.origin,token}
}

async function call(config, input, timeout = input.action==='poll' ? 75000 : 90000) {
  const res = await fetch(config.origin+'/v1/news',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(timeout),
    headers:{Authorization:'Bearer '+config.token, 'Content-Type':'application/json'},
    body:JSON.stringify(input)
  })
  const reply = await res.json()
  if (!res.ok || reply.error) throw new WorkerError(reply.error || 'Worker 请求失败')
  const data = reply.data
  if (input.action === 'state' && data?.version !== 1) throw new WorkerError('请检查 Worker 版本')
  if (input.action==='feishu' && data.url) {
    const url=new URL(data.url)
    if (url.protocol!=='https:' || !/(^|\.)feishu\.cn$/.test(url.hostname) || url.username || url.password) throw new WorkerError('飞书授权地址异常')
  }
  if (input.action === 'begin') {
    const qr=input.channel==='bili' ? /^https:\/\/account\.bilibili\.com\/h5\/account-h5\/auth\/scan-web\?[^#\s]+$/ :
      /^https:\/\/weread\.qq\.com\/web\/confirm\?uid=[\w%.-]+$/
    if (!qr.test(data.url)) throw new WorkerError('扫码授权地址异常')
  }
  return data
}

async function readIndex(config) {
  const rows=[]
  let offset=0, revision, restarted=false
  for (;;) {
    const page=await call(config,{action:'index',prepareCovers:true,paged:true,offset,revision})
    if (page?.restart && !restarted) {
      restarted=true
      rows.length=0
      offset=0
      revision=undefined
      continue
    }
    // 单次返回数组的 Worker 也使用相同的链接校验与字段白名单。
    const batch=Array.isArray(page) ? page : page?.rows
    if (!Array.isArray(batch)) throw new WorkerError('资讯索引已变化，请重新同步')
    for (const row of batch) {
      if (!allowedLink(row.canonicalUrl) || typeof row.originTitle!=='string' || typeof row.publishTime!=='string') continue
      const {originTitle,canonicalUrl,publishTime,source,kind,feed,channel,cover,prepareCover}=row
      rows.push({originTitle,canonicalUrl,publishTime,source,kind,feed,channel,prepareCover,cover:coverUrl(cover,canonicalUrl)})
    }
    if (Array.isArray(page) || page.next===null) break
    if (!Number.isSafeInteger(page.next) || page.next<=offset) throw new WorkerError('无效的同步位置')
    offset=page.next
    revision=page.revision
  }
  return rows.sort((a,b)=>b.publishTime.localeCompare(a.publishTime))
}

export function createWorker(env = process.env) {
  const configured = env.NEWS_WORKER_URL && env.NEWS_WORKER_TOKEN
  const store = connectionStore(env)
  let pending = Promise.resolve()
  let active, localOwner, bili = createBili()
  const preparing=new Map()
  // 只同步原文对应的公开图片，不附带渠道或 Worker 凭据访问图片站点。
  async function prepare(config,owner,items) {
    let saved=0
    for (let i=0;i<Math.min(items.length,15);i+=3) {
      const results=await Promise.allSettled(items.slice(i,i+3).map(({url,cover,binding})=>{
        if (!allowedLink(url) || !binding) return false
        const key=JSON.stringify([config.origin,binding,url,cover])
        if (preparing.has(key)) return preparing.get(key)
        async function save() {
          cover ||= (await discoverCovers([url]))[0]?.cover
          if (!cover || coverUrl(cover,url)!==cover) return false
          const image=await archiveImage(cover,1048576)
          if (!configured && config!==active) return false
          const result=await call(config,{action:'feishu',intent:'cacheCover',owner,binding,url,cover,
            data:image.split(',')[1]},10000)
          return result.saved
        }
        const task=save().finally(()=>preparing.delete(key))
        preparing.set(key,task)
        return task
      }))
      saved+=results.filter(result=>result.status==='fulfilled' && result.value).length
    }
    return saved
  }
  async function configure({action,owner,address,token,automatic}) {
    if (active && active.owner !== owner) throw new WorkerError('当前插件进程已绑定其他本机配置，请重新启动 DSH')
    if (action === 'connect') {
      const config = connection(address,token)
      if (automatic && (active || configured)) throw new WorkerError('已有连接，请先确认当前服务')
      const state = await call(config,{action:'state'},automatic ? 8000 : undefined)
      try { await store?.save(owner,config) }
      catch { throw new WorkerError('无法加密保存连接，请检查 Windows 用户权限后重试') }
      active = {...config,owner}
      bili = createBili()
      localOwner = owner
      return {...state,origin:config.origin}
    }
    if (action === 'disconnect') {
      try { await store?.clear(owner) }
      catch { throw new WorkerError('未能清除本机连接，请稍后重试') }
      active = localOwner = undefined
      bili = createBili()
      return {connected:false}
    }
    if (!active && !configured && store) {
      try {
        const saved = await store.load(owner)
        if (saved) {
          active = {...connection(saved.origin,saved.token),owner}
          localOwner = owner
        }
      } catch { throw new WorkerError('无法读取本机保存的连接，请重新填写地址和密钥') }
    }
  }
  return async ({action,owner,address,token,...params}) => {
    if (!/^[a-f0-9-]{36}$/.test(owner)) throw new WorkerError('请重新打开资讯助手')
    if (action === 'connect' || action === 'disconnect' || (action === 'state' && !active)) {
      const task = pending.then(()=>configure({action,owner,address,token,automatic:params.automatic}))
      pending = task.catch(()=>undefined)
      if (action !== 'state') return task
      await task
    }
    if (active && active.owner !== owner) throw new WorkerError('当前插件进程已绑定其他本机配置，请重新启动 DSH')
    const current = active || (configured && connection(env.NEWS_WORKER_URL,env.NEWS_WORKER_TOKEN,true))
    if (!current) {
      if (action === 'state') return {connected:false}
      throw new WorkerError('请先连接个人 Worker')
    }
    if (localOwner && localOwner !== owner && params.channel === 'bili') throw new WorkerError('请重新打开插件')
    if (params.channel === 'bili' && (actions.has(action) || action === 'authorizeBili' || action === 'setBiliRss')) {
      localOwner = owner
      try {
        return await bili.handle(action,params,input=>call(current,input),current.origin)
      } catch (error) {
        if (error instanceof NewsError) throw new WorkerError(error.message)
        throw error
      }
    }
    if (!actions.has(action)) throw new WorkerError('不支持的操作')
    if (action==='index') {
      const rows=await readIndex(current)
      const items=rows.filter(row=>row.prepareCover && row.canonicalUrl.startsWith('https://news.aibase.com/'))
        .map(row=>({url:row.canonicalUrl,cover:row.cover,binding:row.prepareCover}))
      if (items.length) void prepare(current,owner,items)
      return rows.map(({prepareCover,...row})=>row)
    }
    if (action==='feishu' && params.intent==='send' && params.confirm && Array.isArray(params.items)) {
      const items=params.items.filter(item=>item?.cover?.startsWith('https://upload.chinaz.com/'))
        .map(({url,cover})=>({url,cover,binding:params.binding}))
      await prepare(current,owner,items)
    }
    let data = await call(current,action==='feishu'?{action,owner,...params}:{action,...params})
    if (action==='feishu' && params.intent==='checkCovers' && data.issues?.length) {
      const missing=new Set(data.issues.map(item=>item.url))
      const items=params.items.filter(item=>missing.has(item.url))
      const saved=await prepare(current,owner,items.map(item=>({...item,binding:params.binding})))
      if (saved) {
        const retry=await call(current,{action,owner,...params,items})
        data.issues=retry.issues
        data.recovered=items.length-retry.issues.length
      }
    }
    if (localOwner === owner) {
      if (action==='state') data=await bili.recover(data,input=>call(current,input))
      else bili.detail(data)
    }
    return action === 'state' ? {...data,origin:current.origin,environment:!active} : data
  }
}
