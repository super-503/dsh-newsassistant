import { Readability } from '@mozilla/readability'

import {sites} from '../../../worker/catalog.js'

const csdnStory=/^https:\/\/blog\.csdn\.net\/csdnnews\/article\/details\/\d+$/

async function publicSource(link,request) {
  try {
    return publicArticle((await request('./source',{url:link})).html,link)
  } catch (error) {
    if (!csdnStory.test(link) || !error.message.includes('HTTP 521')) throw error
    const feed=sites.find(site=>site.key==='CSDN')
    const xml=await request('./source',{url:feed.url}).catch(()=>null)
    if (!xml) throw error
    const doc=new DOMParser().parseFromString(xml.html,'application/xml')
    const rows=Array.from(doc.querySelectorAll('item'),item=>({
      url:item.querySelector('link')?.textContent.trim(),
      title:item.querySelector('title')?.textContent.trim()
    }))
    const title=rows.find(item=>item.url===link)?.title
    const match=rows.find(item=>title && item.title===title && item.url!==link && csdnStory.test(item.url))
    if (!match) throw error
    const alternate=await request('./source',{url:match.url}).catch(()=>null)
    if (!alternate) throw Object.assign(error,{alternate:match.url})
    try {
      return {...publicArticle(alternate.html,match.url),alternate:match.url}
    } catch (parseError) {
      throw Object.assign(parseError,{alternate:match.url})
    }
  }
}

function imageUrl(value,base) {
  if (!value || typeof value!=='string') return ''
  let url
  try { url=new URL(value,base) } catch { return '' }
  if (!['https:','http:'].includes(url.protocol) || url.username || url.password || url.port) return ''
  if (!/(^|\.)(chinaz\.com|qpic\.cn|csdnimg\.cn|xhscdn\.com|hdslb\.com|sspai\.com|ifanr\.com|geekpark\.net|qbitai\.com|ithome\.com|cnblogs\.com|juejin\.cn)$/.test(url.hostname)
      && url.hostname!==new URL(base).hostname) return ''
  url.protocol='https:'
  return url.href
}

function publicArticle(html,link) {
  const doc=document.implementation.createHTMLDocument('')
  const base=doc.createElement('base')
  base.href=link
  doc.head.append(base)
  doc.body.innerHTML=html
  const cover=doc.querySelector('meta[property="og:image"]')?.content
  doc.querySelectorAll('script,style,noscript,iframe,object,embed,form,svg,nav,template,footer,aside').forEach(n=>n.remove())
  let root=csdnStory.test(link) ? doc.querySelector('#content_views') : doc.querySelector('.v2-article-content,#js_content,.rich_media_content,.article-content,.post-content,.entry-content,#cnblogs_post_body')
  if (!root && !csdnStory.test(link) && !link.startsWith('https://news.aibase.com/')) {
    const article=new Readability(doc,{charThreshold:100,maxElemsToParse:60000}).parse()
    if (article?.content) {
      root=doc.createElement('article')
      root.innerHTML=article.content
    }
  }
  if (!root) throw Error('原站未提供可读正文，文章可能已删除或需要登录')
  const blocks=[]
  let line=''
  function flush(){
    const text=line.trim()
    if (text) blocks.push({text})
    line=''
  }
  function visit(node){
    if (node.nodeType===3) { line+=node.nodeValue; return }
    if (node.nodeType!==1) return
    if (node.tagName==='IMG') {
      const image=node.getAttribute('data-src') || node.getAttribute('data-original') || node.getAttribute('src')
      if (image) {flush();blocks.push({image})}
      return
    }
    const block=/^(P|H[1-6]|LI|PRE|TR|BLOCKQUOTE|SECTION|DIV|BR|FIGCAPTION)$/.test(node.tagName)
    if (block) flush()
    for (const child of node.childNodes) visit(child)
    if (block) flush()
  }
  visit(root)
  return {blocks,cover}
}

export async function readArticle(link,request,worker) {
  const personal=/^https:\/\/(mp\.weixin\.qq\.com|www\.bilibili\.com)\//.test(link)
  let raw
  if (personal) raw=await worker('reader',{url:link})
  else raw=await publicSource(link,request)
  const blocks=[]
  for (const block of raw.blocks) {
    if (typeof block.text==='string' && block.text.trim()) blocks.push({text:block.text})
    else {
      const image=imageUrl(block.image,link)
      if (image) blocks.push({image})
    }
  }
  if (!blocks.length && !raw.video) throw Error('未读取到正文，请在原站查看')
  const cover=imageUrl(raw.cover,link) || blocks.find(block=>block.image)?.image || ''
  return {cover,blocks,video:!!raw.video,alternate:raw.alternate}
}

let database
function openLibrary() {
  if (!database) database=new Promise((resolve,reject)=>{
    const req=indexedDB.open('news-personal-library',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('articles')
    req.onsuccess=()=>resolve(req.result)
    req.onerror=()=>reject(req.error)
  })
  return database
}

async function transaction(mode,action) {
  const db=await openLibrary()
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('articles',mode)
    const result=action(tx.objectStore('articles'))
    tx.oncomplete=()=>resolve(result.result)
    tx.onabort=()=>reject(tx.error)
  })
}

export const savedArticles=()=>transaction('readonly',store=>store.getAll())
export const removeArticle=link=>transaction('readwrite',store=>store.delete(link))
export const writeArticle=row=>transaction('readwrite',store=>store.put(JSON.parse(JSON.stringify(row)),row.canonicalUrl))

export async function archive(row,article,request) {
  const saved={...row,article:JSON.parse(JSON.stringify(article)),images:{}}
  const urls=new Set([article.cover,...article.blocks.map(b=>b.image)].filter(Boolean))
  let bytes=0
  for (const url of urls) {
    if (bytes>=24000000) break
    try {
      const data=await request('./image',{url})
      if (typeof data==='string' && data.startsWith('data:image/')) {
        saved.images[url]=data
        bytes+=data.length
      }
    } catch { continue }
  }
  await writeArticle(saved)
  return {saved,missing:urls.size-Object.keys(saved.images).length}
}
