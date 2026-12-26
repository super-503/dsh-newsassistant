import {NewsError, LoginExpired, read} from './sources.js'
import {accountAvatar} from './catalog.js'

const passport = 'https://passport.bilibili.com/x/passport-login/web/qrcode/'
const bili = 'https://api.bilibili.com'
const mid = /^[1-9]\d{0,17}$/
const plain = text => typeof text==='string' ? text.replace(/<[^>]+>/g,'').trim().slice(0,128) : ''

async function bilibili(url, cookie) {
  const opts={Referer:'https://www.bilibili.com/'}
  if (cookie) opts.Cookie=cookie
  const response=await read(url,opts)
  const body=await response.json()
  if (body.code===-101) throw new LoginExpired('B 站登录失效，请重新扫码')
  if (body.code!==0 || !body.data) throw new NewsError('B 站请求失败，错误码 '+Number(body.code))
  return {data:body.data,response}
}

export async function beginBili() {
  const {data}=await bilibili(passport+'generate?source=main-fe-header')
  if (!data.qrcode_key || !data.url?.startsWith('https://account.bilibili.com/h5/account-h5/auth/scan-web?')) {
    throw new NewsError('B 站未返回有效二维码')
  }
  return {uid:data.qrcode_key,url:data.url}
}

export async function pollBili(uid) {
  const {data,response}=await bilibili(passport+'poll?qrcode_key='+encodeURIComponent(uid))
  if (data.code===86101 || data.code===86090) return {scanned:data.code===86090}
  if (data.code!==0) throw new NewsError('二维码失效，请重新扫码')
  const entries=response.headers.getSetCookie?.() ?? response.headers.getAll('Set-Cookie')
  const auth=entries.map(value=>value.split(';')[0]).filter(s=>/^(SESSDATA|bili_jct|DedeUserID|DedeUserID__ckMd5)=.+/.test(s)).join('; ')
  if (!auth.includes('SESSDATA=')) throw new NewsError('B 站未返回登录信息')
  const {data:nav}=await bilibili(bili+'/x/web-interface/nav',auth)
  if (!nav.isLogin) throw new LoginExpired('B 站登录验证失败')
  return {auth}
}

export async function biliUsers(input,auth) {
  const id=input.match(/^https:\/\/space\.bilibili\.com\/(\d+)(?:[/?#].*)?$/)?.[1] || input
  if (mid.test(id)) {
    const {data}=await bilibili(bili+'/x/web-interface/card?mid='+id,auth)
    const name=plain(data.card?.name)
    if (!name || String(data.card.mid)!==id) throw new NewsError('未找到该 UP 主')
    return [{key:id,name,avatarUrl:accountAvatar('bili',data.card.face)}]
  }
  const {data}=await bilibili(bili+'/x/web-interface/search/type?search_type=bili_user&page=1&keyword='+encodeURIComponent(input),auth)
  return (data.result || []).filter(row=>mid.test(row.mid) && plain(row.uname))
    .map(row=>({key:String(row.mid),name:plain(row.uname),avatarUrl:accountAvatar('bili',row.upic)})).slice(0,20)
}

export async function videos(key,auth) {
  if (!mid.test(key)) throw new NewsError('请检查 UID')
  const {data}=await bilibili(bili+'/x/polymer/web-dynamic/v1/feed/space?host_mid='+key,auth)
  if (!Array.isArray(data.items)) throw new NewsError('B 站未返回动态列表')
  const rows=[]
  for (const item of data.items) {
    const author=item.modules?.module_author
    const video=item.modules?.module_dynamic?.major?.archive
    if (String(author?.mid)!==key || item.type!=='DYNAMIC_TYPE_AV' || !/^BV\w+$/.test(video?.bvid)) continue
    rows.push({title:video.title,link:'https://www.bilibili.com/video/'+video.bvid,time:author.pub_ts*1000,
      video:true,cover:video.cover})
  }
  return rows
}

export async function videoArticle(row,auth) {
  const id=row.canonicalUrl.split('/').pop()
  const {data}=await bilibili(bili+'/x/web-interface/view?bvid='+encodeURIComponent(id),auth)
  if (data.bvid!==id) throw new NewsError('未能读取该视频')
  return {blocks:data.desc?[{text:data.desc}]:[],cover:data.pic,video:true}
}
