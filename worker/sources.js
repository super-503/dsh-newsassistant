import {accountAvatar,allowedLink,coverUrl} from './catalog.js'

export class NewsError extends Error {}
export class LoginExpired extends NewsError {}

// 只读取受支持的公开文章中的封面信息，排除站点默认图和相关推荐。
export function articleCover(html, url) {
  const ai=url.startsWith('https://news.aibase.com/')
  if (!ai) {
    const tag=html.match(/<meta\b[^>]*\bproperty=["']og:image["'][^>]*>/i)?.[0]
    const cover=coverUrl(tag?.match(/\bcontent=["']([^"']+)["']/i)?.[1],url)
    if (cover && cover!=='https://assets.cnblogs.com/images/wechat-share.jpg') return cover
  }
  const body=html.match(/<div\b[^>]*(?:class=["'][^"']*\bv2-article-content\b[^"']*["']|id=["'](?:content_views|cnblogs_post_body)["'])[^>]*>([\s\S]*?)(?:<\/div>|<\/article>|$)/i)?.[1]
  if (!body) return
  for (const img of body.matchAll(/<img\b[^>]*?\s(?:data-src|src)=["']([^"']+)["']/gi)) {
    const cover=coverUrl(img[1],url)
    if (cover) return cover
  }
}

async function readCover(url) {
  const res=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(4500)})
  if (!res.ok || !res.body || !res.headers.get('content-type')?.toLowerCase().startsWith('text/html')) {
    await res.body?.cancel()
    return
  }
  const decoder=new TextDecoder()
  let html='', remaining=256*1024
  for await (const chunk of res.body) {
    html+=decoder.decode(chunk.subarray(0,remaining),{stream:true})
    remaining-=chunk.length
    if (remaining<=0 || html.includes('</article>')) break
  }
  return articleCover(html+decoder.decode(),url)
}

export async function discoverCovers(urls) {
  const candidates=[...new Set(urls)].filter(url=>allowedLink(url) &&
    /^https:\/\/(?:news\.aibase\.com|blog\.csdn\.net|www\.cnblogs\.com|www\.bilibili\.com)\//.test(url)).slice(0,9)
  const result=[]
  for (let i=0;i<candidates.length;i+=3) {
    const batch=candidates.slice(i,i+3)
    const covers=await Promise.allSettled(batch.map(readCover))
    covers.forEach((cover,j)=>{
      if (cover.status==='fulfilled' && cover.value) result.push({url:batch[j],cover:cover.value})
    })
  }
  return result
}

const aibase = 'https://app.chinaz.com/djflkdsoisknfoklsyhownfrlewfknoiaewf/ai/GetAiInfoList.aspx'
const weread = 'https://weread.qq.com'

export async function read(url, headers = {}, timeout = 15000, payload) {
  const request = payload ? {method:'POST',body:JSON.stringify(payload)} : {}
  const response = await fetch(url, { ...request, headers, signal: AbortSignal.timeout(timeout), redirect: 'manual' })
  if (response.status === 401 && headers.Cookie) throw new LoginExpired('渠道登录已失效，请重新授权')
  if (response.status===499 && url.startsWith(weread+'/')) {
    const body=await response.json().catch(()=>null)
    if (body) checkLogin(body)
  }
  if (!response.ok) throw new NewsError('来源返回 HTTP ' + response.status)
  return response
}

export async function aiBase(now) {
  const since = now - 7 * 86400000
  const items = []
  const seen = new Set()
  for (let page = 1; ; page++) {
    const response = await read(aibase + '?flag=zh&type=1&page=' + page + '&pagesize=100')
    const rows = await response.json()
    if (!Array.isArray(rows) || (!rows.length && page === 1)) throw new NewsError('AIBase 未返回资讯列表')
    const previous = items.length
    for (const row of rows) {
      if (!/^\d+$/.test(row.Id) || typeof row.title !== 'string' || !row.title.trim()) continue
      const time = Date.parse(row.addtime?.replace(' ', 'T') + '+08:00')
      if (!(time > since && time <= now)) continue
      const canonicalUrl='https://news.aibase.com/zh/news/' + row.Id
      if (seen.has(canonicalUrl)) continue
      seen.add(canonicalUrl)
      const cover=coverUrl(row.thumb,canonicalUrl)
      items.push({originTitle:row.title.trim().slice(0,512), publishTime:row.addtime.replace(' ', 'T'),
        canonicalUrl, source:'AIBase', ...cover && {cover}})
    }
    if (items.length===previous || rows.length < 100) break
  }
  return items
}

function cookies(response, previous = {}) {
  const values = {...previous}
  const headers = response.headers.getSetCookie?.() ?? response.headers.getAll('Set-Cookie')
  for (const header of headers) {
    const pair = header.split(';')[0]
    const name = pair.split('=')[0]
    if (!['wr_vid','wr_skey','wr_rt'].includes(name)) continue
    const value = pair.slice(name.length + 1)
    if (value && !/;\s*max-age=0(?:;|$)/i.test(header)) values[name] = value
    else delete values[name]
  }
  return values
}

function headers(auth) {
  return { Cookie:Object.entries(auth).map(([name,value])=>name+'='+value).join('; ') }
}

async function json(path, auth, timeout, payload) {
  const options = auth ? headers(auth) : {}
  if (payload) options['Content-Type'] = 'application/json'
  const response = await read(weread + path, options, timeout, payload)
  const body = await response.json()
  checkLogin(body)
  return {body,response}
}

function checkLogin(body) {
  for (const data of [body,body.data]) {
    const code = Number(data?.errCode || data?.errcode || 0)
    if ([-2010,-2012,-2013,-2041].includes(code)) throw new LoginExpired('微信读书登录已失效，请重新扫码')
    if (code) throw new NewsError('微信读书请求失败，错误码 ' + code)
  }
}

export async function begin() {
  const {body} = await json('/api/auth/getLoginUid')
  const uid = body.uid || body.data?.uid
  if (!uid || typeof uid !== 'string') throw new NewsError('微信读书未返回有效登录会话')
  return {uid, url:weread+'/web/confirm?uid='+encodeURIComponent(uid)}
}

export async function poll(uid) {
  const {body,response} = await json('/api/auth/getLoginInfo?uid='+encodeURIComponent(uid)+'&otp=', null, 68000)
  if (body.succeed || body.data?.succeed) {
    const auth = cookies(response)
    if (!auth.wr_vid || !auth.wr_skey) throw new NewsError('登录信息不完整，请重新扫码')
    return {auth}
  }
  const code = String(body.logicCode ?? body.data?.logicCode)
  if (code === '1') return {scanned:true}
  if (['0','LOGIN_TIMEOUT'].includes(code)) return {scanned:false}
  throw new NewsError('微信读书需要额外验证或会话已过期，请重新扫码')
}

function accountKey(biz) {
  if (!biz || !/^[A-Za-z0-9+/]+=*$/.test(biz)) return
  let id
  try { id = atob(biz) } catch { return }
  if (/^\d{1,20}$/.test(id)) return 'MP_WXS_'+id
}

const plainText = value => typeof value === 'string'
  ? value.replace(/<[^>]+>/g,'').replaceAll('&amp;','&').trim() : ''
const normalizeName = name => name.normalize('NFKC').toLowerCase().replace(/\s+/g,'')

export async function searchAccounts(keyword, auth) {
  const query = normalizeName(keyword)
  const {body} = await json('/web/wx_search_broker_proxy',auth,15000,{query:keyword,offset:0,searchcookies:''})
  const groups = body.content?.data
  if (!Array.isArray(groups)) throw new NewsError('微信读书暂未返回搜索结果，请稍后重试或粘贴文章链接')
  const accounts = new Map()
  for (const group of groups) {
    if (!Array.isArray(group?.items)) continue
    for (const item of group.items) {
      const name = plainText(item?.source?.title)
      if (!name || !normalizeName(name).includes(query) || typeof item.doc_url !== 'string') continue
      let url
      try { url = new URL(item.doc_url.replaceAll('&amp;','&')) } catch { continue }
      if (!['https://mp.weixin.qq.com','http://mp.weixin.qq.com'].includes(url.origin) || url.pathname !== '/s') continue
      const key = accountKey(url.searchParams.get('__biz'))
      if (key && !accounts.has(key)) {
        const avatarUrl = accountAvatar('wx',item.source.avatar || item.source.icon)
        accounts.set(key,{key,name,headline:plainText(item.title).slice(0,128),...avatarUrl && {avatarUrl}})
      }
    }
  }
  const exact = account => Number(normalizeName(account.name) === query)
  return [...accounts.values()].sort((a,b)=>exact(b)-exact(a)).slice(0,20)
}

export async function renew(auth, force = false) {
  const verify = async values => {
    const {body,response} = await json('/web/shelf/sync?userVid=&synckey=0&lectureSynckey=0', values)
    if (!Array.isArray(body.books)) throw new NewsError('微信读书会话验证失败')
    const verified=cookies(response,values)
    if (verified.wr_vid!==auth.wr_vid || !verified.wr_skey) throw new LoginExpired('微信读书授权已变更，请重新扫码')
    return verified
  }
  if (!force || !auth.wr_rt) {
    try { return await verify(auth) }
    catch (err) {
      if (!(err instanceof LoginExpired) || !auth.wr_rt) throw err
    }
  }
  const {response} = await json('/web/login/renewal',auth,15000,{rq:encodeURIComponent('/web/shelf/sync'),ql:false})
  const updated = cookies(response,auth)
  if (updated.wr_vid !== auth.wr_vid || !updated.wr_skey) {
    throw new LoginExpired('微信读书授权已失效，请重新扫码')
  }
  return verify(updated)
}

export async function identify(article, auth) {
  let url
  try { url = new URL(article) } catch { throw new NewsError('请粘贴公众号文章链接') }
  if (url.origin !== 'https://mp.weixin.qq.com' || url.username || url.password || !/^\/s(?:\/[\w-]+)?$/.test(url.pathname)) {
    throw new NewsError('仅支持 mp.weixin.qq.com 的 HTTPS 文章链接')
  }
  let biz = url.searchParams.get('__biz')
  if (!biz) {
    const html = await (await read(url)).text()
    biz = html.match(/\b(?:var\s+|window\.)biz\s*=\s*['"]([A-Za-z0-9+/=]+)['"]/)?.[1]
  }
  const key = accountKey(biz)
  if (!key) throw new NewsError('无法识别公众号，请检查文章链接')
  return identifyAccount(key, auth)
}

async function cover(key, auth) {
  if (typeof key !== 'string' || !/^MP_WXS_\d{1,20}$/.test(key)) throw new NewsError('公众号编号无效')
  const {body} = await json('/api/mp/cover?bookId='+key,auth)
  if (!body.reviewId?.startsWith(key+'_') || !body.title?.trim()) throw new NewsError('未取得公众号最新文章')
  return body
}

export async function identifyAccount(key, auth) {
  const body = await cover(key, auth)
  const name = plainText(body.name)
  if (!name) throw new NewsError('微信读书未返回公众号名称')
  const avatarUrl = accountAvatar('wx',body.avatar)
  return {key,name,...avatarUrl && {avatarUrl}}
}

async function mpContent(reviewId,auth) {
  const response=await read(weread+'/web/mp/content?reviewId='+encodeURIComponent(reviewId),headers(auth))
  const html=await response.text()
  if (html.trimStart().startsWith('{')) {
    checkLogin(JSON.parse(html))
    throw new NewsError('微信读书未返回正文')
  }
  return html
}

export async function latest(feed, auth, known, now) {
  const body = await cover(feed.key, auth)
  const token = body.reviewId.slice(feed.key.length+1).replaceAll('~','_')
  if (!/^[\w-]+$/.test(token)) throw new NewsError('公众号文章编号无效')
  const canonicalUrl = 'https://mp.weixin.qq.com/s/'+token
  if (known.has(canonicalUrl)) return []
  const html = await mpContent(body.reviewId,auth)
  const stamp = html.match(/(?:\bvar\s+ct\s*=|["']?create_time["']?\s*:)\s*["']?(\d{10})\b/)?.[1]
  if (!stamp) throw new NewsError('公众号文章缺少发布时间')
  const time = Number(stamp)*1000
  if (time <= now-7*86400000 || time>now) return []
  const image=coverUrl(body.pic,canonicalUrl)
  return [{canonicalUrl,originTitle:body.title.trim().slice(0,512),source:feed.name,feed:feed.key,reviewId:body.reviewId,
    ...image && {cover:image},
    publishTime:new Date(time+8*3600000).toISOString().slice(0,19)}]
}

export async function weReadArticle(row,auth) {
  const token=row.canonicalUrl.split('/').pop()
  const reviewId=row.reviewId || row.feed+'_'+token.replaceAll('_','~')
  const response=new Response(await mpContent(reviewId,auth))
  const blocks=[]
  let line=''
  function flush() {
    const text=line.trim()
    if (text) blocks.push({text})
    line=''
  }
  const roots=['#js_content','.rich_media_content','article']
  const children=selector=>roots.map(root=>root+' '+selector).join(',')
  const parser=new HTMLRewriter()
    .on(roots.join(','),{text(chunk){line+=chunk.text}})
    .on(['p','section','h2','h3','br','li'].map(children).join(','),{element(el){flush()}})
    .on(children('img'),{element(el){
      const image=el.getAttribute('data-src') || el.getAttribute('src')
      if (/^https:\/\/[\w.-]+\.qpic\.cn\//.test(image)) {flush();blocks.push({image})}
    }})
  await parser.transform(response).arrayBuffer()
  flush()
  if (!blocks.length) throw new NewsError('微信读书未返回可读正文，请打开原文查看')
  return {blocks}
}
