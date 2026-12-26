import {allowedLink,coverUrl} from './catalog.js'
import {digestElements,digestLayout,imageLimit,maxPerSource,selectArticles,testCardLimit} from './digest.js'
import {discoverCovers} from './sources.js'

const api = 'https://open.feishu.cn/open-apis/'
const accounts = 'https://accounts.feishu.cn/oauth/'

export class FeishuError extends Error {}

async function feishuJson(url, options, label) {
  let response
  try {
    response = await fetch(url,{...options,signal:AbortSignal.timeout(15000),redirect:'manual'})
  } catch (error) {
    throw new FeishuError(label + (error.name==='TimeoutError'?'超时，请稍后重试':'连接失败，请检查 Worker 网络'))
  }
  if (response.status>=300 && response.status<400) throw new FeishuError(label+'返回重定向，已停止请求')
  const data=await response.json().catch(()=>null)
  if (!data || typeof data!=='object') throw new FeishuError(label+'返回异常，HTTP '+response.status)
  return {response,data}
}

async function call(path, label, body, token) {
  const headers = {}
  if (token) headers.Authorization = 'Bearer ' + token
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(body)
  }
  const {response,data:result}=await feishuJson(api+path,{method:body?'POST':'GET',headers,body},label)
  if (!response.ok || result.error || (result.code != null && result.code !== 0)) {
    const code = Number(result.code || response.status)
    if (path==='im/v1/images' && (code===99991672 || response.status===403 || result.msg?.includes('im:resource'))) {
      const scope=result.msg?.includes('im:resource:upload') ? 'im:resource:upload' : 'im:resource'
      throw new FeishuError('上传封面被拒绝（'+code+'），请核对 '+scope+' 的应用身份权限和发布状态')
    }
    throw new FeishuError(label + '失败（' + code + '），请检查应用凭证、发布状态和权限')
  }
  return result
}

async function tenant(credentials) {
  const result = await call('auth/v3/tenant_access_token/internal', '应用鉴权', credentials)
  if (!result.tenant_access_token) throw new FeishuError('未取得应用访问令牌')
  return result.tenant_access_token
}

async function oauth(path, form, authorization) {
  const headers = {'Content-Type':'application/x-www-form-urlencoded'}
  if (authorization) headers.Authorization = authorization
  const {response,data}=await feishuJson(accounts+path,{method:'POST',headers,body:new URLSearchParams(form)},'飞书设备授权')
  if (!response.ok && !data.error) throw new FeishuError('飞书授权请求失败，HTTP ' + response.status)
  return data
}

function oauthError(data) {
  const errors = {
    access_denied:'你已拒绝本次授权，可重新扫码',
    expired_token:'设备码已过期，请重新获取',
    invalid_grant:'设备码已失效，请重新获取',
    invalid_client:'飞书应用鉴权失败，请核对 App ID 和 App Secret',
    invalid_scope:'请检查应用的授权范围',
    unauthorized_client:'当前飞书应用未获准使用设备码授权'
  }
  return new FeishuError(errors[data.error] || '飞书未完成设备授权，请核对应用权限后重试')
}

async function identity(reply) {
  if (!reply.access_token) throw oauthError(reply)
  const user = await call('authen/v1/user_info', '获取本人身份', null, reply.access_token)
  if (!user.data?.open_id) throw new FeishuError('飞书未返回本人身份')
  return {id:user.data.open_id, name:user.data.name || '已授权用户'}
}

const imageLimitBytes=10000000

function imageFormat(type,bytes) {
  if (type==='image/jpg' || type==='image/pjpeg') return 'image/jpeg'
  if (/^image\/(jpeg|png|gif|webp|bmp)$/.test(type)) return type
  if (type && type!=='application/octet-stream' && type!=='binary/octet-stream') return
  const signature=String.fromCharCode(...bytes.subarray(0,12))
  if (signature.startsWith('\xff\xd8\xff')) return 'image/jpeg'
  if (signature.startsWith('\x89PNG\r\n\x1a\n')) return 'image/png'
  if (/^GIF8[79]a/.test(signature)) return 'image/gif'
  if (signature.startsWith('RIFF') && signature.slice(8)==='WEBP') return 'image/webp'
}

// 暂存本机读取的公开配图。索引仅保存链接和有效期，按需读取单张图片。
function coverCache(store,clock) {
  const key=url=>'cover:'+url
  function entries(clear=false) {
    const list=store?.get('coverIndex') || []
    const valid=list.filter(item=>!clear && item.expires>clock())
    if (valid.length!==list.length) {
      for (const item of list) if (!valid.includes(item)) store.delete(key(item.url))
      if (valid.length) store.put('coverIndex',valid)
      else store.delete('coverIndex')
    }
    return valid
  }
  function save({url,cover,data},rows) {
    const row=rows.find(row=>row.canonicalUrl===url)
    if (!row || !allowedLink(url) || !cover || coverUrl(cover,url)!==cover || (row.cover && row.cover!==cover) ||
        typeof data!=='string' || data.length>1400000) throw new FeishuError('请检查本机封面来源和大小')
    let bytes
    try { bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0)) }
    catch { throw new FeishuError('本机封面编码无效') }
    const type=imageFormat('',bytes)
    if (!type || bytes.length>1048576) throw new FeishuError('本机封面格式不支持或超过 1 MB')
    const list=entries().filter(entry=>entry.url!==url)
    if (list.length>=imageLimit) store.delete(key(list.shift().url))
    list.push({url,cover,type,expires:clock()+36*3600000})
    store.put(key(url),bytes)
    store.put('coverIndex',list)
    return {saved:true}
  }
  function read({url,cover}) {
    const entry=entries().find(item=>item.url===url && item.cover===cover)
    const bytes=entry && store.get(key(url))
    if (bytes) return new Blob([bytes],{type:entry.type})
  }
  return {entries,save,read}
}

async function downloadCover(item,cache) {
  let url=coverUrl(item.cover,item.url)
  if (!url) throw new FeishuError('不支持此封面来源')
  const cached=cache.read(item)
  if (cached) return cached
  const options={redirect:'manual',signal:AbortSignal.timeout(8000)}
  let res=await fetch(url,options)
  if ([301,302,303,307,308].includes(res.status)) {
    await res.body?.cancel()
    const location=res.headers.get('location')
    const target=location && coverUrl(new URL(location,url).href,item.url)
    if (!target) throw new FeishuError('封面跳转到未支持的站点')
    url=target
    res=await fetch(url,options)
  }
  const type=res.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (!res.ok || !res.body || Number(res.headers.get('content-length'))>imageLimitBytes) {
    await res.body?.cancel()
    if (!res.ok) throw new FeishuError(new URL(url).hostname+' 返回 HTTP '+res.status)
    throw new FeishuError(res.body?'封面超过 10 MB':'封面内容为空')
  }
  let size=0
  const chunks=[]
  for await (const chunk of res.body) {
    size+=chunk.byteLength
    if (size>imageLimitBytes) throw new FeishuError('封面超过 10 MB')
    chunks.push(chunk)
  }
  if (!size) throw new FeishuError('封面内容为空')
  const blob=new Blob(chunks)
  const format=imageFormat(type,new Uint8Array(await blob.slice(0,12).arrayBuffer()))
  if (!format) throw new FeishuError(new URL(url).hostname+' 返回不支持的格式（'+(type || '未知')+'）')
  return blob.slice(0,size,format)
}

async function imageKey(item,token,cache) {
  const image=await downloadCover(item,cache)
  const form = new FormData()
  form.set('image_type','message')
  form.set('image',image,'cover.'+image.type.split('/')[1])
  const result=await call('im/v1/images','上传封面',form,token)
  if (!result.data?.image_key) throw new FeishuError('飞书未返回图片标识')
  return result.data.image_key
}

function coverIssue(error) {
  if (error instanceof FeishuError) return error.message
  return error.name==='TimeoutError' ? '封面下载超时' : '封面下载失败'
}

// 只检查本轮预览中的公开封面，不上传图片或发送消息。
async function checkCovers(items,cache) {
  if (!Array.isArray(items) || items.length>imageLimit ||
      items.some(item=>!allowedLink(item?.url) || !coverUrl(item.cover,item.url))) {
    throw new FeishuError('请检查待预览的封面来源和数量')
  }
  const issues=[]
  for (let i=0;i<items.length;i+=2) {
    await Promise.all(items.slice(i,i+2).map(async item=>{
      try { await downloadCover(item,cache) }
      catch (error) { issues.push({url:item.url,reason:coverIssue(error)}) }
    }))
  }
  return {checked:items.length,issues}
}

const plain = content => ({tag:'plain_text',content})

// 将图片标识绑定到原文链接，任一封面失败时仍保留该条的标题和跳转。
async function uploadCovers(groups,token,deadline,cache) {
  const queue=groups.flatMap(group=>group.shown.filter(item=>item.illustrated))
  const keys=new Map()
  const issues=new Map()
  let denied=false
  async function upload(item) {
    try {
      keys.set(item.url,await imageKey(item,token,cache))
    } catch (error) {
      const reason=coverIssue(error)
      if (reason.includes('im:resource')) denied=true
      issues.set(reason,(issues.get(reason) || 0)+1)
    }
  }
  if (queue.length) await upload(queue[0])
  for (let i=1;i<queue.length && !denied;i+=2) {
    if (Date.now()>deadline) {
      issues.set('封面处理超时',queue.length-i)
      break
    }
    await Promise.all(queue.slice(i,i+2).map(upload))
  }
  const issue=[...issues].map(([reason,n])=>n>1?reason+'（'+n+' 张）':reason).join('；')
  return {keys,issue}
}

async function deliver(session,{items,uuid},cache,sources=[],scheduled=false) {
  if (!Array.isArray(items) || !items.length || items.length>(scheduled?2000:testCardLimit) || !/^[a-f0-9-]{36}$/.test(uuid)) {
    throw new FeishuError('请检查待发送的资讯数量')
  }
  for (const item of items) {
    if (!allowedLink(item?.url) || typeof item.title!=='string' || !item.title.trim() ||
        [item.source,item.time,item.detail,item.id].some(v=>v!=null && typeof v!=='string')) {
      throw new FeishuError('请检查文章来源和链接')
    }
  }
  const {groups,omitted,total,images:planned}=digestLayout(items,sources)
  if (groups.length>50) throw new FeishuError('单张卡片最多支持 50 个来源')
  const deadline=Date.now()+45000
  const token=await tenant(session.credentials)
  const {keys,issue}=await uploadCovers(groups,token,deadline,cache)
  const elements=digestElements(groups,keys)
  if (omitted) {
    const hint=scheduled?'在资讯助手「定时推送」查看本轮明细':'在资讯助手「试发预览」查看全部'
    elements.push({tag:'div',text:plain('另有 '+omitted+' 条仅计入统计。'+hint)})
  }
  const header={template:'blue',title:plain('个人资讯')}
  const content=JSON.stringify({header,elements})
  if (new TextEncoder().encode(content).length>30000) throw new FeishuError('本轮卡片超出飞书大小限制')
  const receipt=await call('im/v1/messages?receive_id_type=open_id','发送卡片',{
    receive_id:session.user.id,msg_type:'interactive',content,uuid
  },token)
  if (!receipt.data?.message_id) throw new FeishuError('未收到发送回执，请先在飞书核对')
  return {sent:true,total,skipped:planned-keys.size,images:keys.size,issue,omitted}
}

// 每个个人 Worker 绑定一名经飞书验证的收件人。设备码仅用于当前授权。
const day = 86400000
const offset = 8 * 3600000
function nextDaily(now,time) {
  const [hour,minute]=time.split(':').map(Number)
  const due=Math.floor((now+offset)/day)*day-offset+(hour*60+minute)*60000
  return due>now ? due : due+day
}

function scheduledItem(row,covers,id) {
  return {id,title:row.originTitle,url:row.canonicalUrl,cover:covers ? row.cover : undefined,
    source:row.source || 'AIBase',time:row.publishTime}
}

function updatesFor(plan,rows,until) {
  const entries=new Map()
  const delivered=new Set(plan.delivered)
  for (const row of rows) {
    const key=row.channel ? row.channel+':'+row.feed : 'ai'
    if (!plan.sources.includes(key) || !row.publishTime || row.publishTime>until ||
        row.publishTime<=plan.cursors[key] || !row.originTitle?.trim() || !allowedLink(row.canonicalUrl)) continue
    const id=plan.mode==='custom' || plan.mode==='all' ? row.canonicalUrl : key
    if (!entries.has(id) || entries.get(id).row.publishTime<row.publishTime) entries.set(id,{key,row})
  }
  const results=[...entries.values()].filter(({row})=>!delivered.has(row.canonicalUrl))
  if (plan.mode!=='custom') results.sort((a,b)=>b.row.publishTime.localeCompare(a.row.publishTime))
  return results
}

function deliveryResult(receipt) {
  let text='飞书已接收 1 张汇总卡片，共 '+receipt.total+' 条资讯'
  if (receipt.images) text+='，含 '+receipt.images+' 张封面'
  if (receipt.omitted) text+='，'+receipt.omitted+' 条仅计入统计'
  if (receipt.skipped) text+='，'+receipt.skipped+' 张封面未发送。'+receipt.issue
  return text
}

export function createFeishu(store,clock=Date.now) {
  let session=store?.get('feishu'), timeout
  const cache=coverCache(store,clock)
  function coverHints(rows) {
    const plan=session?.daily
    const prepare=session?.enabled!==false && plan?.enabled && plan.covers && plan.sources?.includes('ai')
    const known=new Map(cache.entries().map(item=>[item.url,item.cover]))
    let remaining=Math.min(imageLimit,plan?.limits?.ai ?? (plan?.mode==='latest'?1:imageLimit))
    return rows.map(row=>{
      const cached=known.get(row.canonicalUrl)
      const wanted=prepare && !row.channel && remaining>0
      if (wanted) remaining--
      if (cached && (!row.cover || row.cover===cached)) return {...row,cover:cached}
      if (wanted && (!row.cover || row.cover.startsWith('https://upload.chinaz.com/'))) {
        return {...row,prepareCover:session.binding}
      }
      return row
    })
  }
  function dispose() {
    clearTimeout(timeout)
    session = undefined
  }
  function fail(active, message) {
    if (session !== active) return
    dispose()
    session = {owner:active.owner, error:message}
  }
  function status(active) {
    if (session !== active) return {bound:false}
    if (active.user) return {bound:true,name:active.user.name,binding:active.binding,enabled:active.enabled!==false,
      daily:active.daily ? {sources:active.daily.sources,interval:active.daily.interval,enabled:active.daily.enabled,
        mode:active.daily.mode || 'latest',limits:active.daily.limits,covers:active.daily.covers===true,
        hasDetails:!!active.daily.detailUrls?.length,time:active.daily.time,next:active.daily.resume || active.daily.next,
        last:active.daily.last,result:active.daily.result}
        : null}
    if (active.error) return {bound:false,error:active.error}
    return {bound:false, url:active.url, userCode:active.userCode, expiresAt:active.expiresAt}
  }
  async function begin({owner,appId,secret}) {
    if (!/^cli_[a-zA-Z0-9]+$/.test(appId) || !secret?.trim()) throw new FeishuError('请填写 App ID 和 App Secret')
    if (session && !session.user && !session.error && session.owner !== owner) throw new FeishuError('请先在原窗口解绑个人飞书')
    if (session?.sending || session?.user) throw new FeishuError('请先解绑当前账号')
    dispose()
    const active = session = {owner,credentials:{app_id:appId,app_secret:secret}}
    try {
      await tenant(active.credentials)
      const basic = btoa(appId+':'+secret)
      const reply = await oauth('v1/device_authorization',{client_id:appId},'Basic '+basic)
      if (session !== active) throw new FeishuError('本次授权已取消')
      if (reply.error || !reply.device_code || !reply.user_code) throw oauthError(reply)
      const url = new URL(reply.verification_uri_complete || reply.verification_uri)
      if (url.protocol !== 'https:' || !/(^|\.)feishu\.cn$/.test(url.hostname) || url.username || url.password
          || url.href.includes(reply.device_code) || url.href.includes(secret)) {
        throw new FeishuError('飞书返回的授权地址无效')
      }
      const ttl = Math.min(1800, Number(reply.expires_in ?? 240))
      const interval = Math.max(1, Number(reply.interval ?? 5)) * 1000
      if (!(ttl > 0) || !Number.isFinite(interval)) throw new FeishuError('飞书设备码有效期异常')
      Object.assign(active,{url:url.href, userCode:reply.user_code, deviceCode:reply.device_code,
        expiresAt:Date.now()+ttl*1000, interval, nextPoll:Date.now()+interval})
      timeout = setTimeout(()=>fail(active,'设备码已过期，请重新获取'),ttl*1000)
      return status(active)
    } catch (e) {
      if (session === active) dispose()
      throw e
    }
  }
  async function poll(active) {
    if (active.deviceCode && Date.now()>=active.expiresAt) { fail(active,'设备码已过期，请重新获取');return status(session) }
    if (!active.deviceCode || active.polling || Date.now()<active.nextPoll) return status(active)
    active.polling=true
    try {
      const reply = await oauth('v3/token',{
        grant_type:'urn:ietf:params:oauth:grant-type:device_code',device_code:active.deviceCode,
        client_id:active.credentials.app_id,client_secret:active.credentials.app_secret
      })
      if (session !== active) return {bound:false}
      if (reply.error==='slow_down') active.interval+=5000
      if (reply.error==='authorization_pending' || reply.error==='slow_down') {
        active.nextPoll=Date.now()+active.interval
        return status(active)
      }
      const user=await identity(reply)
      if (session !== active) return {bound:false}
      clearTimeout(timeout)
      const binding={binding:crypto.randomUUID(),credentials:active.credentials,user,enabled:true}
      store?.put('feishu',binding)
      session=binding
      return status(session)
    } catch(e) {
      fail(active,e instanceof FeishuError ? e.message : '飞书授权连接失败，请重新获取设备码')
      return session?.owner===active.owner ? status(session) : {bound:false}
    } finally { active.polling=false }
  }
  async function handle(input,available=[],rows=[]) {
    if (!/^[a-f0-9-]{36}$/.test(input.owner)) throw new FeishuError('请重新打开面板')
    if (input.action==='begin') return begin(input)
    if (!session || (!session.user && session.owner!==input.owner)) return {bound:false}
    if (session.user && input.action!=='status' && input.binding!==session.binding) throw new FeishuError('绑定已变化，请刷新并重新确认收件人')
    if (input.action==='clear') {
      if (session.sending) throw new FeishuError('正在发送，请稍后解绑')
      store?.delete('feishu')
      cache.entries(true)
      dispose()
      return {bound:false}
    }
    if (input.action==='status') return poll(session)
    if (input.action==='checkCovers' && session.user) return checkCovers(input.items,cache)
    if (input.action==='cacheCover' && session.user && session.enabled!==false) return cache.save(input,rows)
    if (input.action==='details' && session.user) {
      const urls=new Set(session.daily?.detailUrls)
      return rows.filter(row=>urls.delete(row.canonicalUrl) && allowedLink(row.canonicalUrl))
        .map(({canonicalUrl,originTitle,source,publishTime})=>({canonicalUrl,originTitle,source,publishTime}))
    }
    if (input.action==='scheduleUpdates') {
      if (!session.user || session.enabled===false || session.sending) throw new FeishuError('请先启用飞书，等待当前推送完成')
      const {sources,interval,time,enabled,mode='latest',limits,covers=false}=input
      if (!['all','latest','custom'].includes(mode) || typeof covers!=='boolean') throw new FeishuError('请检查推送范围和封面设置')
      if (!Array.isArray(sources) || !sources.length || sources.some(id=>!available.includes(id))) {
        throw new FeishuError('请至少选择一个已订阅来源')
      }
      if (mode==='custom') {
        if (!limits || typeof limits!=='object' || Array.isArray(limits) || !Object.keys(limits).length ||
            Object.entries(limits).some(([id,n])=>!sources.includes(id) || !Number.isInteger(n) || n<1 || n>maxPerSource)) {
          throw new FeishuError('请为已选订阅设置 1 到 '+maxPerSource+' 之间的整数条数')
        }
      } else if (limits!==undefined) throw new FeishuError('按订阅设置条数时请选择自定义范围')
      if (typeof enabled!=='boolean' || ![0,5,15,30,60,120,360].includes(interval) ||
          typeof time!=='string' || !/^([01]\d|2[0-3]):[0-5][05]$/.test(time)) throw new FeishuError('请检查任务时间')
      const now=clock()
      const start=new Date(now+offset).toISOString().slice(0,19)
      const ids=[...new Set(sources)]
      const cursors=Object.fromEntries(ids.map(id=>[id,session.daily?.enabled ? session.daily.cursors?.[id] || start : start]))
      const next=interval ? (Math.floor(now/300000)+interval/5)*300000 : nextDaily(now,time)
      const daily={time,interval,sources:ids,cursors,enabled,next,mode,covers}
      if (mode==='custom') daily.limits={...limits}
      if (session.daily?.enabled && enabled) {
        daily.delivered=session.daily.delivered
        daily.pending=session.daily.pending
        daily.last=session.daily.last
        daily.result=session.daily.result
        daily.detailUrls=session.daily.detailUrls
      }
      const updated={...session,daily}
      store.put('feishu',updated)
      session=updated
      return status(session)
    }
    if (input.action==='schedule') {
      if (!session.user || session.sending || session.enabled===false) throw new FeishuError('请确认飞书已开启且没有正在发送的卡片')
      if (input.time!==null && (typeof input.time!=='string' || !/^([01]\d|2[0-3]):[0-5][05]$/.test(input.time))) {
        throw new FeishuError('请按 5 分钟间隔选择北京时间')
      }
      const daily=input.time ? {time:input.time,next:nextDaily(clock(),input.time)} : null
      const updated={...session,daily}
      store.put('feishu',updated)
      session=updated
      return status(session)
    }
    if (input.action==='setEnabled') {
      if (!session.user || typeof input.enabled!=='boolean') throw new FeishuError('请检查飞书绑定及开关状态')
      if (session.sending) throw new FeishuError('正在发送，完成后再切换')
      const updated={...session,enabled:input.enabled}
      if (!input.enabled && updated.daily) updated.daily=updated.daily.sources ? {...updated.daily,enabled:false} : null
      store?.put('feishu',updated)
      session=updated
      return status(session)
    }
    if (input.action!=='send' || !session.user || input.confirm!==true) throw new FeishuError('请先授权并确认收件人')
    if (session.enabled===false) throw new FeishuError('飞书推送已关闭')
    if (session.sending) throw new FeishuError('正在发送，请勿重复点击')
    const sources=input.sources ?? []
    if (!Array.isArray(sources) || sources.length>50 || sources.some(s=>typeof s?.name!=='string' || !available.includes(s.id))) {
      throw new FeishuError('请核对试发来源')
    }
    const userSession=session
    userSession.sending=true
    try {return await deliver(userSession,input,cache,sources)}
    finally {userSession.sending=false}
  }
  async function notifyUpdates(active,plan,rows,now,sources) {
    const step=plan.interval ? plan.interval*60000 : day
    const next=plan.next>now ? plan.next : plan.next+(Math.floor((now-plan.next)/step)+1)*step
    const until=new Date(now+offset).toISOString().slice(0,19)
    const candidates=updatesFor(plan,rows,until)
    const byUrl=new Map(candidates.map(entry=>[entry.row.canonicalUrl,entry]))
    // 重试固定本轮文章和请求编号，后续新增留给下一轮。
    const pending=plan.pending?.urls.map(url=>byUrl.get(url))
    const retry=pending?.length && pending.every(Boolean)
    const entries=retry ? pending : candidates
    const daily={...plan,next,last:now,cursors:{...plan.cursors}}
    delete daily.run
    delete daily.resume
    delete daily.pending
    const indexed=new Set(rows.map(row=>row.canonicalUrl))
    daily.delivered=(plan.delivered || []).filter(url=>indexed.has(url))
    const updated={...active,daily}
    const persist=()=>store.put('feishu',{...updated,sending:false})
    session=updated
    if (!entries.length) {
      daily.result='无更新，已跳过'
      persist()
      return
    }
    const eligible=entries.map(({key,row})=>scheduledItem(row,plan.covers,key))
    const items=plan.mode==='custom' && !retry ? selectArticles(eligible,plan.limits) : eligible
    const groups=plan.sources.filter(id=>sources.has(id)).map(id=>({id,name:sources.get(id)}))
    const urls=items.map(item=>item.url)
    daily.pending=retry ? plan.pending : {urls,uuid:crypto.randomUUID()}
    if (!retry && eligible.length>items.length) {
      const picked=new Set(urls)
      daily.pending.excluded=eligible.filter(item=>!picked.has(item.url)).map(item=>item.url)
    }
    daily.resume=(Math.floor(now/300000)+1)*300000
    daily.result='等待飞书回执'
    updated.sending=true
    try {
      persist()
      if (plan.covers && items.filter(item=>item.cover).length<imageLimit) {
        const cached=new Map(cache.entries().map(item=>[item.url,item.cover]))
        for (const item of items) item.cover ||= cached.get(item.url)
        const covers=await discoverCovers(items.filter(item=>!item.cover).map(item=>item.url))
        const byLink=new Map(covers.map(item=>[item.url,item.cover]))
        for (const item of items) item.cover ||= byLink.get(item.url)
      }
      const receipt=await deliver(updated,{items,uuid:daily.pending.uuid},cache,groups,true)
      if (plan.mode==='all' || plan.mode==='custom') {
        // 回执成功后整轮结算，超过各订阅上限的旧文不再补发。
        daily.delivered.push(...urls,...(daily.pending.excluded || []))
      } else for (const {key,row} of entries) daily.cursors[key]=row.publishTime
      delete daily.pending
      delete daily.resume
      daily.detailUrls=receipt.omitted ? urls : []
      daily.result=deliveryResult(receipt)
    } catch(error) {
      daily.result=error instanceof FeishuError ? error.message : '发送未确认，下次检查时重试'
      return 'failed'
    } finally {
      updated.sending=false
      persist()
    }
  }
  async function notify(rows,sources=new Map([['ai','AIBase']])) {
    cache.entries()
    const active=session
    const plan=active?.daily
    const now=clock()
    if (!active?.user || active.enabled===false || active.sending || !plan || (plan.resume || plan.next)>now) return
    if (plan.enabled===false) return
    if (plan.sources) return notifyUpdates(active,plan,rows,now,sources)
    const due=plan.next+Math.floor((now-plan.next)/day)*day
    const since=new Date(due-day+offset).toISOString().slice(0,19)
    const until=new Date(due+offset).toISOString().slice(0,19)
    const seen=new Set()
    const items=[]
    for (const row of rows) {
      if (row.publishTime<=since || row.publishTime>until || !allowedLink(row.canonicalUrl)
          || !row.originTitle?.trim() || seen.has(row.canonicalUrl)) continue
      seen.add(row.canonicalUrl)
      items.push(scheduledItem(row,plan.covers,row.channel ? row.channel+':'+row.feed : 'ai'))
    }
    // 先登记本期，避免定时任务重入或回执丢失时重复发卡。
    const daily={time:plan.time,next:due+day,last:now,result:items.length?'等待飞书回执':'近 24 小时没有新资讯，已跳过'}
    const updated={...active,daily}
    store.put('feishu',updated)
    session=updated
    if (!items.length) return
    updated.sending=true
    try {
      const receipt=await deliver(updated,{items,uuid:crypto.randomUUID()},cache,[],true)
      daily.detailUrls=receipt.omitted ? [...seen] : []
      daily.result=deliveryResult(receipt)
    } catch (error) {
      daily.result=error instanceof FeishuError ? error.message : '未确认送达，请在飞书核对'
      return 'failed'
    } finally {
      updated.sending=false
      store.put('feishu',updated)
    }
  }
  return {handle,dispose,notify,coverHints}
}
