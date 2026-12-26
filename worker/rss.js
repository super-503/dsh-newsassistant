import { SaxesParser } from 'saxes'
import { NewsError, read } from './sources.js'
import { coverUrl, sites, siteLink } from './catalog.js'

class FeedPageError extends NewsError {}
export const biliRssHost='rsshub-balancer.virworks.moe'

// 只接受该 UP 主的频道和标准 BV 链接，描述仅用于提取已支持的封面。
function biliItem(entry,title,time) {
  const id=entry.link?.trim().match(/^https:\/\/www\.bilibili\.com\/video\/(BV[a-zA-Z0-9]{10})\/?(?:\?[^#\s]*)?$/)?.[1]
  if (!id || !title || !Number.isFinite(time)) return
  const link='https://www.bilibili.com/video/'+id
  const image=entry.description?.match(/<img\b[^>]*?\ssrc=["']([^"']+)["']/i)?.[1]
  const cover=coverUrl(entry.cover || image,link)
  return {title,link,time,...cover && {cover}}
}

export function parseFeed(site, xml) {
  if (/^\s*(?:<!doctype\s+html\b|<html\b)/i.test(xml) || /<html[\s>]/i.test(xml.slice(0,1024))) {
    console.warn('rss-html-response', {source:site.key,
      root:xml.match(/<(?![!?])([\w:-]+)/)?.[1],length:xml.length,
      title:xml.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.slice(0,120) || ''})
    throw new FeedPageError('订阅源返回网页，可能存在访问限制，请稍后重试')
  }
  const parser = new SaxesParser()
  const rows = []
  let entry, field, depth = 0, level = 0
  const channel={}
  let channelField
  parser.on('doctype',()=>{ throw new NewsError('不支持带文档类型声明的订阅文件') })
  parser.on('opentag',({name,attributes})=>{
    depth++
    if (depth>60) throw new NewsError('订阅文件层级过深')
    if (site.uid && depth===3 && (name==='link' || name==='lastBuildDate')) channelField=name
    if (!entry && (name==='item' || name==='entry')) {
      if (site.uid && (depth!==3 || name!=='item')) throw new NewsError('B 站订阅格式异常')
      level=depth
      entry={}
    } else if (entry && depth===level+1) {
      if (name==='link' && (!attributes.rel || attributes.rel==='alternate')) {
        field='link'
        entry.link=attributes.href || ''
      } else if (name==='media:thumbnail' || (['enclosure','media:content'].includes(name) &&
          (attributes.medium==='image' || attributes.type?.startsWith('image/')))) {
        entry.cover ||= attributes.url
      } else if (['title','pubDate','dc:date','published','updated'].includes(name) ||
          (site.uid && name==='description')) field=name
    }
  })
  const append = value => {
    if (channelField) channel[channelField]=(channel[channelField]||'')+value
    if (field) entry[field]=(entry[field]||'')+value
  }
  parser.on('text',append)
  parser.on('cdata',append)
  parser.on('closetag',()=>{
    if (depth===3) channelField=null
    if (depth===level+1) field=null
    if (entry && depth===level) {
      const time=Date.parse(entry.pubDate || entry.published || entry['dc:date'] || entry.updated)
      const title=entry.title?.trim()
      if (site.uid) {
        const video=biliItem(entry,title,time)
        if (video) rows.push(video)
      } else {
        const link=siteLink(site,entry.link?.trim())
        if (title && link && Number.isFinite(time)) rows.push({title,link,time,...entry.cover && {cover:entry.cover}})
      }
      entry=null
    }
    depth--
  })
  try { parser.write(xml).close() }
  catch (error) {
    if (error instanceof NewsError) throw error
    throw new NewsError('订阅文件 XML 格式异常（第 '+parser.line+' 行，第 '+parser.column+' 列），请稍后重试')
  }
  if (site.uid) {
    const space=channel.link?.trim().replace(/\/$/,'')
    if (space!=='https://space.bilibili.com/'+site.uid) throw new NewsError('RSSHub 返回的 UP 主与订阅不符')
    const built=Date.parse(channel.lastBuildDate)
    if (!Number.isFinite(built) || built<site.now-86400000 || built>site.now+300000) {
      throw new NewsError('RSSHub 订阅更新时间异常或缓存超过 24 小时')
    }
    if (!rows.length || rows.some(row=>row.time>site.now+300000)) throw new NewsError('RSSHub 未返回有效的视频投稿')
  }
  if (!rows.length) throw new NewsError('未取得站内文章标题、链接或发布时间')
  return rows.sort((a,b)=>b.time-a.time)
}

export async function biliRss(uid,now) {
  if (!/^[1-9]\d{0,17}$/.test(uid)) throw new NewsError('请检查 UID')
  return fetchFeed({key:'bili',uid,now,url:'https://'+biliRssHost+'/bilibili/user/video/'+uid})
}

export async function rss(key) {
  const site=sites.find(s=>s.key===key)
  if (!site) throw new NewsError('未知订阅源')
  try { return await fetchFeed(site) }
  catch (error) {
    if (!(error instanceof FeedPageError)) throw error
    return fetchFeed(site)
  }
}

async function fetchFeed(site) {
  const res=await read(site.url,{
    'Accept':'application/rss+xml,application/atom+xml,application/xml,text/xml;q=0.9,*/*;q=0.1',
    'User-Agent':'NewsAssistant/1.0 (RSS reader)'
  },20000)
  const reader=res.body.getReader()
  const decoder=new TextDecoder()
  let size=0, xml=''
  while (true) {
    const {value,done}=await reader.read()
    if (done) break
    size+=value.length
    if (size>5*1024*1024) {
      await reader.cancel()
      throw new NewsError('订阅文件超过 5 MB')
    }
    xml+=decoder.decode(value,{stream:true})
  }
  xml+=decoder.decode()
  return parseFeed(site,xml)
}
