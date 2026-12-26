import { beginBili, pollBili, biliUsers, videos } from './social.js'
import { NewsError, LoginExpired } from './sources.js'

export function createBili() {
  let qr, auth, authors = []
  let linked = false
  let recovery
  const detail = data => {
    if (data?.bili) {
      data.bili.local = Boolean(auth)
      data.bili.linked = linked && data.bili.authorized
    }
    return data
  }
  async function local(stage, task) {
    try { return await task() }
    catch (error) {
      if (error instanceof LoginExpired) { auth = undefined; linked = false }
      const reason = error instanceof NewsError ? error.message : '网络异常，请稍后重试'
      throw new NewsError('B 站本机' + stage + '失败 · ' + reason)
    }
  }
  // 每次云端受限只补采一次，仅同步已订阅 UP 主的公开投稿信息。
  async function recover(data, cloud, manual = false) {
    const channel = data?.bili
    if (!channel?.localRequest || !channel.authorized || !auth || !channel.feeds?.length ||
        channel.running || (!manual && !channel.enabled)) return detail(data)
    const requestId = channel.localRequest
    if (recovery?.requestId === requestId) {
      if (recovery.pending) return recovery.pending
      if (recovery.error) channel.localError = recovery.error
      return detail(data)
    }
    const current = auth
    const attempt = { requestId }
    recovery = attempt
    async function collect() {
      const batches = []
      for (const { key } of channel.feeds) {
        if (auth !== current || recovery !== attempt) throw new NewsError('本机授权已变化')
        const items = await local('补采', () => videos(key,current))
        batches.push({ key, items: items.slice(0,30) })
      }
      if (auth !== current || recovery !== attempt) throw new NewsError('本机授权已变化')
      return cloud({action:'importBili',channel:'bili',requestId,batches})
    }
    attempt.pending = collect().then(detail).catch(error => {
      attempt.error = error instanceof NewsError ? error.message : '本机采集结果未能同步，请刷新状态'
      channel.localError = attempt.error
      return detail(data)
    })
    try { return await attempt.pending }
    finally { delete attempt.pending }
  }
  async function handle(action, input, cloud, origin) {
    if (action === 'begin') {
      const pending = {id:crypto.randomUUID()}
      qr = pending
      const {uid,url} = await local('获取二维码', beginBili)
      if (qr !== pending) throw new NewsError('授权已取消')
      pending.uid = uid
      pending.expiresAt = Date.now() + 180000
      return {id:pending.id,expiresAt:pending.expiresAt,url}
    }
    if (action === 'cancel') {
      if (qr?.id === input.id) qr = undefined
      return {}
    }
    if (action === 'poll') {
      const pending = qr
      const valid = () => pending?.uid && pending === qr && pending.id === input.id && pending.expiresAt > Date.now()
      if (!valid()) throw new NewsError('二维码已失效，请重新扫码')
      if (pending.busy) return {waiting:true}
      pending.busy = true
      try {
        const result = await local('确认扫码', () => pollBili(pending.uid))
        if (!valid()) throw new NewsError('授权已取消')
        if (!result.auth) return {scanned:result.scanned}
        auth = result.auth
        recovery = undefined
        linked = false
        authors = []
        qr = undefined
        return {confirmed:true}
      } finally { pending.busy = false }
    }
    if (action === 'authorizeBili') {
      if (input.confirmOrigin !== origin || !auth) throw new NewsError('请重新确认个人 Worker 地址')
      const session = auth.match(/(?:^|; )SESSDATA=([^;]+)/)?.[1]
      if (!session) throw new NewsError('请重新扫码')
      const result = await cloud({action,channel:'bili',session})
      linked = true
      return detail(result)
    }
    if (action === 'logout') {
      qr = auth = undefined
      recovery = undefined
      linked = false
      authors = []
    }
    if (action === 'searchAccounts') {
      const keyword = typeof input.keyword === 'string' && input.keyword.trim()
      if (!keyword || keyword.length > 512) throw new NewsError('请检查搜索关键词')
      const current = auth
      authors = []
      const items = await local('搜索 UP 主', () => biliUsers(keyword,current))
      if (current !== auth) throw new NewsError('授权已变更，请重新搜索')
      authors = items
      return {items}
    }
    if (action === 'subscribe') {
      const author = authors.find(item => item.key === input.key && item.name === input.name)
      if (!author) throw new NewsError('请先在本机搜索 UP 主')
      return detail(await cloud({action,channel:'bili',...author,localAuthor:true}))
    }
    const data = await cloud({action,channel:'bili',...input})
    return action==='pull' ? recover(data,cloud,true) : detail(data)
  }
  return {handle,detail,recover}
}
