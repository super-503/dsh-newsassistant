import * as upstream from './sources.js'
import {NewsError, LoginExpired} from './sources.js'
import * as social from './social.js'
import {createFeishu} from './feishu.js'
import {biliRss,biliRssHost,rss} from './rss.js'
import {accountAvatar,coverUrl,sites} from './catalog.js'
export {NewsError}

const intervals = [15,30,60,120,360,720,1440]
const minute = 60000
const message = error => error instanceof NewsError ? error.message : '来源连接失败，请稍后重试'
const tickSize = 5 * minute
const nextTick = time => Math.ceil(time / tickSize) * tickSize
const job = (interval,enabled) => ({interval,enabled,next:0,last:0,success:0,added:0,error:''})
const channels = ['ai','wx','rss','bili']
const partSize = 128
const partsPerRequest = 4
const partKey = (channel, part) => channel+'Index'+(part ? ':'+part : '')
const newestFirst = (a,b) => b.publishTime.localeCompare(a.publishTime)
const requiredLogin=['wx','bili']
const personal = ['wx','bili']
const sessionKey = key => key==='wx' ? 'session' : key+'Session'
const feedsKey = key => key==='wx' ? 'feeds' : key+'Feeds'
const qrKey = key => key==='wx' ? 'qr' : key+'Qr'
const needsCheck = (session,now) => session && now >= (session.retryAt || session.verified + 30*minute)
const directory = sites.map(({key,name})=>({key,name}))
const clients = {...upstream,...social,rss,biliRss}

export class NewsService {
  constructor(store, client = clients, clock = Date.now) {
    this.store = store
    this.client = client
    this.now = clock
    this.feishu=createFeishu(store,clock)
    this.busy = new Set()
    this.polling = new Set()
    for (const key of channels) {
      if (!store.get(key)) store.put(key,job(key==='ai'?15:30,key==='ai'))
    }
  }

  feeds(key) { return this.store.get(feedsKey(key)) || [] }
  session(key) { return this.store.get(sessionKey(key)) }

  state() {
    const result = {version:1,localBili:true,pushOptions:true,singleDigest:true,sourceLimits:true,heartbeat:this.store.get('heartbeat') || 0}
    for (const key of channels) {
      const session=this.session(key)
      result[key]={...this.store.get(key),running:this.busy.has(key)}
      if (key!=='ai') result[key].feeds=this.feeds(key)
      if (personal.includes(key)) result[key].authorized=Boolean(session)
    }
    const session=this.session('wx')
    result.wx.health=session && {
      renewable:Boolean(session.auth.wr_rt), verified:session.verified, refreshed:session.refreshed || 0,
      next:session.retryAt || session.verified+30*minute, error:session.error || ''
    }
    result.ai.subscribed=result.ai.subscribed!==false
    result.rss.sites=directory
    result.biliRssHost=biliRssHost
    return {...result,authorized:result.wx.authorized,feeds:result.wx.feeds}
  }

  invalidate(key,session,error) {
    if (!session || this.session(key)?.id!==session.id) return
    this.store.delete(sessionKey(key))
    const current=this.store.get(key)
    if (key==='bili' && current.rssHost) return
    this.store.put(key,{...current,enabled:false,resume:current.enabled,next:0,error:message(error)})
  }

  async verifySession(session,force=false) {
    const current=this.session('wx')
    if (!current || current.id!==session.id) throw new NewsError('授权已变更，请重新搜索')
    if (this.renewal?.id===current.id) return this.renewal.promise
    if (force && current.auth.wr_skey!==session.auth.wr_skey) return current
    const promise=this.checkWeRead(current,force)
    this.renewal={id:current.id,promise}
    try { return await promise }
    finally { if (this.renewal?.promise===promise) this.renewal=null }
  }

  async checkWeRead(session,force) {
    try {
      const auth=await this.client.renew(session.auth,force)
      if (this.session('wx')?.id!==session.id) throw new NewsError('授权已变更，请重新搜索')
      const verified=this.now()
      const refreshed=auth.wr_skey!==session.auth.wr_skey ? verified : session.refreshed || 0
      const updated={id:session.id,auth,verified,refreshed}
      this.store.put('session',updated)
      return updated
    } catch (err) {
      if (this.session('wx')?.id!==session.id) throw new NewsError('授权已变更，请重新搜索')
      if (err instanceof LoginExpired) this.invalidate('wx',session,err)
      else {
        const failures=(session.failures || 0)+1
        const retryAt=nextTick(this.now()+Math.min(30,5*2**(failures-1))*minute)
        this.store.put('session',{...session,failures,retryAt,error:message(err)})
      }
      throw err
    }
  }

  async authorized(key,session,request) {
    if (!session) throw new NewsError('请先登录渠道')
    try {
      let result
      try { result=await request(session.auth) }
      catch (err) {
        if (!(err instanceof LoginExpired) || key!=='wx') throw err
        session=await this.verifySession(session,true)
        try { result=await request(session.auth) }
        catch (retryError) {
          if (retryError instanceof LoginExpired) throw new NewsError('微信读书会话有效，但上游拒绝了本次请求，请检查访问权限')
          throw retryError
        }
      }
      if (this.session(key)?.id!==session.id) throw new NewsError('授权已变更，请重新搜索')
      return result
    } catch (err) {
      if (err instanceof LoginExpired) this.invalidate(key,session,err)
      throw err
    }
  }

  activate(key,id,auth) {
    this.store.put(sessionKey(key),{id,auth,verified:this.now()})
    const current=this.store.get(key)
    const enabled=Boolean((current.enabled || current.resume) && this.feeds(key).length)
    this.store.put(key,{...current,enabled,resume:false,error:'',localRequest:undefined,localSuccess:false,next:enabled?nextTick(this.now()):0})
  }

  async login(key,input) {
    const {action}=input
    const store=this.store
    if (action==='logout') {
      store.delete(qrKey(key))
      store.delete(sessionKey(key))
      store.put(key,{...store.get(key),enabled:false,resume:false,next:0,error:'',localRequest:undefined,localSuccess:false})
      return this.state()
    }
    const slot=qrKey(key)
    if (action==='begin') {
      const {uid,url}=await (key==='wx'?this.client.begin():this.client.beginBili())
      const qr={uid,id:crypto.randomUUID(),expiresAt:this.now()+(key==='wx'?5:3)*minute}
      store.put(slot,qr)
      return {id:qr.id,url,expiresAt:qr.expiresAt}
    }
    const qr=store.get(slot)
    if (action==='cancel') {
      if (qr && qr.id===input.id) store.delete(slot)
      return {}
    }
    const active=()=>qr && input.id===qr.id && store.get(slot)?.id===qr.id && this.now()<qr.expiresAt
    if (!active()) throw new NewsError('二维码已失效，请重新扫码')
    if (this.polling.has(key)) return {waiting:true}
    this.polling.add(key)
    try {
      const result=await (key==='wx'?this.client.poll(qr.uid):this.client.pollBili(qr.uid))
      if (!active()) throw new NewsError('授权已取消或过期')
      if (!result.auth) return {scanned:result.scanned}
      this.activate(key,qr.id,result.auth)
      store.delete(slot)
      return {confirmed:true}
    } finally { this.polling.delete(key) }
  }

  async find(key,input) {
    const search=input.action==='searchAccounts'
    const keyword=typeof input.keyword==='string' ? input.keyword.trim() : ''
    if (search && (!keyword || keyword.length>(key==='wx'?80:512))) throw new NewsError('请检查搜索关键词的长度')
    if (key==='rss') {
      const site=directory.find(site=>site.key===input.key)
      if (!site || search) throw new NewsError('请选择订阅源')
      return site
    }
    let session=this.session(key)
    if (key==='bili' && !search && input.localAuthor===true && (session || this.store.get(key).rssHost)) {
      if (typeof input.key!=='string' || !/^[1-9]\d{0,17}$/.test(input.key) ||
        typeof input.name!=='string' || !input.name.trim() || input.name.length>128 || /[<>\x00-\x1f]/.test(input.name)) {
        throw new NewsError('请重新搜索 UP 主')
      }
      const avatarUrl=accountAvatar(key,input.avatarUrl)
      return {key:input.key,name:input.name.trim(),...avatarUrl && {avatarUrl}}
    }
    if (!session && requiredLogin.includes(key)) throw new NewsError('请先扫码或登录渠道')
    if (key==='wx' && needsCheck(session,this.now())) session=await this.verifySession(session)
    return this.authorized(key,session,async auth=>{
      if (key==='wx') {
        if (search) return {items:await this.client.searchAccounts(keyword,auth)}
        if (input.key!==undefined) {
          const feed=await this.client.identifyAccount(input.key,auth)
          if (feed.name!==input.name) throw new NewsError('公众号名称与搜索结果不符，请重新搜索或粘贴文章链接')
          return feed
        }
        if (typeof input.article!=='string' || input.article.length>4096) throw new NewsError('请检查文章链接')
        return this.client.identify(input.article,auth)
      }
      const find=this.client.biliUsers
      if (search) return {items:await find(keyword,auth)}
      if (typeof input.key!=='string' || !/^[a-f0-9]{1,24}$/.test(input.key)) throw new NewsError('请检查作者编号')
      const authors=await find(input.key,auth)
      const author=authors.find(f=>f.key===input.key && f.name===input.name)
      if (!author) throw new NewsError('作者已变更，请重新搜索')
      return author
    })
  }

  // 第 0 块沿用单块索引的键。块号从旧到新，块内按发布时间倒序。
  partCount(channel) {
    return this.store.get(channel+'IndexParts') ?? 1
  }

  channelRows(channel) {
    const rows=[]
    for (let part=this.partCount(channel)-1;part>=0;part--) {
      rows.push(...(this.store.get(partKey(channel,part)) || []))
    }
    return rows
  }

  saveRows(channel,rows) {
    const previous=this.partCount(channel)
    const count=Math.ceil(rows.length/partSize)
    for (let part=0;part<count;part++) {
      const end=rows.length-part*partSize
      const chunk=rows.slice(Math.max(0,end-partSize),end)
      const key=partKey(channel,part)
      if (part<previous && JSON.stringify(this.store.get(key))===JSON.stringify(chunk)) continue
      this.store.put(key,chunk)
    }
    for (let part=count;part<previous;part++) this.store.delete(partKey(channel,part))
    this.store.put(channel+'IndexParts',count)
    this.store.put('indexRevision',(this.store.get('indexRevision') || 0)+1)
  }

  // 分批同步按渠道读取，客户端合并后统一排序。版本变化时重新读取，避免跨批漏项。
  indexBatch(offset=0,limit=Infinity) {
    const rows=[]
    let position=0
    for (const key of channels) {
      if (key==='ai' && this.store.get(key).subscribed===false) continue
      const feeds=new Set(this.feeds(key).map(f=>f.key))
      const count=this.partCount(key)
      for (let part=count-1;part>=0;part--) {
        if (position>=offset+limit) return {rows,next:position}
        if (position++<offset) continue
        const chunk=this.store.get(partKey(key,part)) || []
        for (const row of chunk) {
          if (key==='ai') rows.push(row)
          else if (feeds.has(row.feed)) rows.push({...row,channel:key})
        }
      }
    }
    return {rows,next:null}
  }

  indexRows() {
    return this.indexBatch().rows.sort(newestFirst)
  }

  pushSources() {
    const sources=new Map()
    for (const key of channels) {
      if (key==='ai') {
        if (this.store.get('ai').subscribed!==false) sources.set(key,'AIBase')
      } else {
        for (const feed of this.feeds(key)) sources.set(key+':'+feed.key,feed.name)
      }
    }
    return sources
  }

  async handle(input) {
    const {action,channel='wx'}=input
    const store=this.store
    const now=this.now()
    if (action==='feishu') {
      return this.feishu.handle({...input,action:input.intent},[...this.pushSources().keys()],
        ['details','cacheCover'].includes(input.intent) ? this.indexRows() : [])
    }
    if (action==='state') return this.state()
    if (action==='reader') {
      const url=input.url
      for (const key of ['wx','bili']) {
        const row=this.channelRows(key).find(r=>r.canonicalUrl===url)
        if (!row || !this.feeds(key).some(f=>f.key===row.feed)) continue
        if (key==='bili' && store.get(key).rssHost) return {blocks:[],cover:row.cover,video:true}
        return this.authorized(key,this.session(key),auth=>{
          if (key==='wx') return this.client.weReadArticle(row,auth)
          return this.client.videoArticle(row,auth)
        })
      }
      throw new NewsError('此内容已不在订阅索引中，请在原站查看')
    }
    if (action==='index') {
      if (input.paged) {
        const revision=store.get('indexRevision') || 0
        const offset=input.offset ?? 0
        if (!Number.isSafeInteger(offset) || offset<0) throw new NewsError('无效的同步位置')
        if (offset && input.revision!==revision) return {restart:true}
        const batch=this.indexBatch(offset,partsPerRequest)
        if (input.prepareCovers && !offset) batch.rows=this.feishu.coverHints(batch.rows)
        return {...batch,revision}
      }
      const rows=this.indexRows()
      return input.prepareCovers ? this.feishu.coverHints(rows) : rows
    }
    if (action==='tick') {
      store.put('heartbeat',now)
      for (const slot of ['qr','biliQr']) if (store.get(slot)?.expiresAt<=now) store.delete(slot)
      const outcomes=await Promise.allSettled(channels.map(name=>this.pull(name,false)))
      const notification=await this.feishu.notify(this.indexRows(),this.pushSources())
      return {failed:notification==='failed' || outcomes.some(outcome=>outcome.status==='rejected' || outcome.value==='failed')}
    }
    if (!channels.includes(channel)) throw new NewsError('未知渠道')
    if (action==='authorizeBili' && channel==='bili') {
      if (typeof input.session!=='string' || !/^[A-Za-z0-9%._~+=,-]{1,4096}$/.test(input.session)) {
        throw new NewsError('B 站授权信息无效，请重新扫码')
      }
      store.delete(qrKey(channel))
      this.activate(channel,crypto.randomUUID(),'SESSDATA='+input.session)
      return this.state()
    }
    if (action==='checkSession' && channel==='wx') {
      const session=this.session('wx')
      if (!session) throw new NewsError('请先扫码登录微信读书')
      await this.verifySession(session)
      return this.state()
    }
    if (channel==='ai') {
      const current=store.get('ai')
      if (action==='subscribe' || action==='unsubscribe') {
        const subscribed=action==='subscribe'
        store.put('ai',{...current,subscribed,enabled:subscribed,next:subscribed?nextTick(now):0,error:''})
        if (!subscribed) this.saveRows('ai',[])
        return this.state()
      }
      if (current.subscribed===false) throw new NewsError('请先订阅 AIBase')
    }
    if (action==='importBili' && channel==='bili') {
      const current=store.get(channel)
      if (this.busy.has(channel) || !this.session(channel) || !current.localRequest ||
          input.requestId!==current.localRequest) throw new NewsError('B 站采集状态已变化，请刷新')
      const feeds=this.feeds(channel)
      const batches=input.batches
      if (!feeds.length || !Array.isArray(batches) || feeds.length!==batches.length ||
          batches.some((batch,i)=>batch?.key!==feeds[i].key || !Array.isArray(batch.items) || batch.items.length>30 ||
            batch.items.some(item=>typeof item?.title!=='string' || !item.title.trim() || item.title.length>512 ||
              !Number.isSafeInteger(item.time) || typeof item.link!=='string' ||
              !/^https:\/\/www\.bilibili\.com\/video\/BV[a-zA-Z0-9]{10}$/.test(item.link)))) {
        throw new NewsError('请核对 B 站订阅和本机采集结果')
      }
      await this.pull(channel,true,new Map(batches.map(batch=>[batch.key,batch.items])))
      return this.state()
    }
    if (action==='pull') {
      if (this.busy.has(channel)) throw new NewsError('正在采集，请稍后查看')
      await this.pull(channel,true)
      return this.state()
    }
    const feeds=this.feeds(channel)
    const current=store.get(channel)
    if (action==='setBiliRss' && channel==='bili') {
      if (this.busy.has(channel)) throw new NewsError('正在采集，请稍后切换来源')
      if (!['',biliRssHost].includes(input.host)) throw new NewsError('请核对 RSSHub 服务地址')
      if ((current.rssHost || '')===input.host) return this.state()
      const enabled=current.enabled && Boolean(input.host || this.session(channel))
      store.put(channel,{...current,rssHost:input.host,enabled,statuses:[],error:'',localRequest:undefined,
        localSuccess:false,next:enabled?nextTick(now):0})
      return this.state()
    }
    if (action==='update') {
      if (input.enabled && channel!=='ai' && (!feeds.length || (requiredLogin.includes(channel) && !current.rssHost && !this.session(channel)))) {
        throw new NewsError('请先完成授权并添加订阅')
      }
      if (!intervals.includes(input.interval) || typeof input.enabled!=='boolean') throw new NewsError('采集计划无效')
      const start=current.enabled && current.last ? Math.max(now,current.last+input.interval*minute) : now
      store.put(channel,{...current,interval:input.interval,enabled:input.enabled,resume:false,
        next:input.enabled ? nextTick(start) : 0})
      return this.state()
    }
    if (personal.includes(channel) && ['begin','poll','cancel','logout'].includes(action)) return this.login(channel,input)
    if (channel!=='ai' && ['searchAccounts','subscribe'].includes(action)) {
      const feed=await this.find(channel,input)
      if (action==='searchAccounts') return feed
      const existing=this.feeds(channel)
      if (!existing.some(f=>f.key===feed.key)) {
        if (channel!=='rss' && existing.length>=10) throw new NewsError('每个渠道最多订阅 10 个账号')
        const latest=store.get(channel)
        const enabled=!existing.length || latest.enabled
        store.put(feedsKey(channel),[...existing,feed])
        store.put(channel,{...latest,enabled,next:enabled?nextTick(this.now()):0})
      }
      return this.state()
    }
    if (channel!=='ai' && action==='unsubscribe') {
      const keep=feeds.filter(f=>f.key!==input.key)
      store.put(feedsKey(channel),keep)
      this.saveRows(channel,this.channelRows(channel).filter(row=>row.feed!==input.key))
      if (!keep.length) store.put(channel,{...current,enabled:false,resume:false,next:0,error:''})
      return this.state()
    }
    throw new NewsError('不支持的操作')
  }

  async batch(channel,feed,session,known,now,localBatches,rssHost) {
    if (channel==='wx') return this.authorized(channel,session,auth=>this.client.latest(feed,auth,known,now))
    let items
    if (channel==='rss') items=await this.client.rss(feed.key)
    else if (rssHost) {
      if (rssHost!==biliRssHost) throw new NewsError('请重新确认 RSSHub 服务地址')
      items=await this.client.biliRss(feed.key,now)
    } else if (localBatches) items=localBatches.get(feed.key)
    else {
      const load=this.client.videos
      items=await this.authorized(channel,session,auth=>load(feed.key,auth,known))
    }
    return items.filter(i=>i.time>now-7*86400000 && i.time<=now && i.title?.trim()).map(i=>{
      const cover=coverUrl(i.cover,i.link)
      return {originTitle:i.title.trim().slice(0,512),canonicalUrl:i.link,source:feed.name,feed:feed.key,
        kind:channel==='bili'?'视频':'图文',publishTime:new Date(i.time+8*3600000).toISOString().slice(0,19),
        ...cover && {cover}}
    })
  }

  async pull(channel,manual,localBatches) {
    const store=this.store
    const now=this.now()
    const current=store.get(channel)
    let session=this.session(channel)
    const due=manual || current.enabled && current.next<=now
    const verify=channel==='wx' && needsCheck(session,now)
    if ((!due && !verify) || this.busy.has(channel)) return
    if (!manual && session?.retryAt>now) return
    this.busy.add(channel)
    const rows=this.channelRows(channel)
    const found=new Map(rows.map(row=>[row.canonicalUrl,row]))
    let refreshed=false
    const added=[]
    const errors=[]
    const statuses=[]
    const rssHost=channel==='bili' && current.rssHost
    const append=batch=>{
      for (const row of batch) {
        const previous=found.get(row.canonicalUrl)
        if (previous) {
          if (row.cover && !previous.cover) {
            previous.cover=row.cover
            refreshed=true
          }
          continue
        }
        added.push(row)
        found.set(row.canonicalUrl,row)
      }
    }
    try {
      if (verify) session=await this.verifySession(session)
      if (!due) return
      if (channel==='ai') append(await this.client.aiBase(now))
      else {
        if (requiredLogin.includes(channel) && !rssHost && !session) throw new NewsError('请先登录渠道')
        const feeds=this.feeds(channel)
        if (!feeds.length) throw new NewsError('请先添加订阅')
        const collect=async feed=>{
          if (session && this.session(channel)?.id!==session.id) return
          try {
            const items=await this.batch(channel,feed,this.session(channel),found,now,localBatches,rssHost)
            append(items)
            statuses.push({key:feed.key,count:items.length,...rssHost && {latest:items[0]?.publishTime}})
          } catch (err) {
            if (channel!=='rss' && !rssHost && (err instanceof LoginExpired || this.session(channel)?.retryAt ||
              !(err instanceof NewsError) || /HTTP (403|412|429)|错误码 -352/.test(err.message))) throw err
            const reason=(rssHost?'RSSHub · ':'')+(err.name==='TimeoutError'?'本次读取超时':message(err))
            statuses.push({key:feed.key,error:reason})
            errors.push(feed.name+' · '+reason)
          }
        }
        if (channel==='rss' || rssHost) {
          for (let i=0;i<feeds.length;i+=3) await Promise.all(feeds.slice(i,i+3).map(collect))
        } else {
          for (const feed of feeds) await collect(feed)
        }
      }
    } catch (err) {
      errors.push(message(err))
    } finally {
      this.busy.delete(channel)
    }
    if (session && this.session(channel)?.id!==session.id) return errors.length?'failed':undefined
    if (!due) return 'failed'
    const active=store.get(channel)
    if (channel==='ai' && active.subscribed===false) return
    const feeds=new Set(this.feeds(channel).map(f=>f.key))
    const retained=[...added,...rows].filter(row=>channel==='ai'||feeds.has(row.feed))
      .sort(newestFirst)
    if (added.length || refreshed) this.saveRows(channel,retained)
    const end=this.now()
    const slot=manual ? nextTick(now) : Math.floor(now/tickSize)*tickSize
    const blocked=channel==='bili' && !rssHost && errors.find(text=>/HTTP 412|错误码 -352/.test(text))
    const error=blocked ? 'B 站拒绝了云端动态请求（'+blocked+'）' : errors.join('；')
    const recovery=channel==='bili' ? {
      localRequest:blocked ? crypto.randomUUID() : undefined,
      localSuccess:!!localBatches && !error
    } : {}
    const next=this.session(channel)?.retryAt || slot+active.interval*minute
    store.put(channel,{...active,...recovery,statuses:statuses.filter(s=>feeds.has(s.key)),last:end,success:error?active.success:end,added:added.length,error,
      next:active.enabled?next:0})
    return error?'failed':'success'
  }
}
