const encoder=new TextEncoder()
const wireSize=value=>encoder.encode(JSON.stringify(JSON.stringify(value))).length
const substitutions={'[':'［',']':'］','<':'＜','>':'＞','\\':'＼','*':'＊','~':'～','_':'＿','\x60':'｀','!':'！'}
const text=value=>value.replace(/\s+/g,' ').trim().replace(/[[\]<>\\*~_\x60!]/g,c=>substitutions[c])
const clip=(value,length)=>value.length>length ? [...value].slice(0,length-1).join('')+'…' : value

export const maxPerSource = 500
export const testCardLimit = 100

// 每个订阅独立取最新的若干条，相同链接只占一个名额。
export function selectArticles(items,limits) {
  const counts=new Map()
  const seen=new Set()
  return [...items].sort((a,b)=>b.time.localeCompare(a.time)).filter(item=>{
    const count=counts.get(item.id) || 0
    if (seen.has(item.url) || count>=(limits[item.id] ?? Infinity)) return false
    counts.set(item.id,count+1)
    seen.add(item.url)
    return true
  })
}

export const imageLimit=15
const div=content=>({tag:'div',text:{tag:'lark_md',content}})
const column=(weight,element)=>({tag:'column',width:'weighted',weight,vertical_align:'center',elements:[element]})

function articleText(item) {
  const video=item.url.startsWith('https://www.bilibili.com/video/')
  const title=clip(text(item.title),120)
  const link=item.url.replaceAll('(','%28').replaceAll(')','%29')
  const time=item.time && text(item.time.slice(5,16).replace('T',' '))
  const detail=item.detail ? '\n'+clip(text(item.detail),600) : ''
  const label=video ? '▶ 在 B 站播放' : '阅读原文 ↗'
  const meta=(time ? "<font color='grey'>"+time+'</font>　' : '')+'['+label+']('+link+')'
  const line=(time ? time+'  ' : '')+'['+(video ? label+' · ' : '')+title+']('+link+')'+detail
  return {...item,video,line,caption:'**'+title+'**'+detail+'\n'+meta,compact:true,illustrated:false}
}

// 图文封面支持放大，视频封面和播放入口指向同一条投稿。
function articleRow(item,key) {
  const columns=[]
  if (key) columns.push(column(2,{
    tag:'img',img_key:key,mode:'fit_horizontal',preview:!item.video,
    alt:{tag:'plain_text',content:item.video?'视频封面':'文章封面'}
  }))
  columns.push(column(5,div(item.caption)))
  return {tag:'column_set',flex_mode:'none',columns,action:{multi_url:{url:item.url}}}
}

export function digestElements(groups,keys) {
  const elements=[]
  for (const group of groups) {
    if (elements.length) elements.push({tag:'hr'})
    elements.push(div(group.heading))
    const lines=[]
    function flush() {
      if (lines.length) elements.push(div(lines.join('\n')))
      lines.length=0
    }
    for (const item of group.shown) {
      if (item.compact) lines.push(item.line)
      else {
        flush()
        elements.push(articleRow(item,keys.get(item.url)))
      }
    }
    flush()
  }
  return elements
}

// 优先给所有订阅分配标题空间，再按各来源轮流配图。视频优先保留播放入口。
export function digestLayout(items,sources) {
  const bySource=new Map(sources.map(({id,name})=>[id,{id,name,items:[],shown:[]}]))
  const seen=new Set()
  for (const item of items) {
    if (seen.has(item.url)) continue
    seen.add(item.url)
    const id=item.id || item.source || 'news'
    if (!bySource.has(id)) bySource.set(id,{id,name:item.source || '资讯',items:[],shown:[]})
    bySource.get(id).items.push(item)
  }
  const groups=[...bySource.values()]
  let budget=28000
  let components=180-groups.length*3
  for (const group of groups) {
    group.heading='**'+clip(text(group.name),48)+'**　'+group.items.length+' 条'
    budget-=wireSize(group.heading)+160
  }
  const shown=[]
  for (let i=0;i<seen.size;i++) {
    const before=shown.length
    for (const group of groups) {
      const item=group.items[i]
      if (!item || group.shown.length!==i) continue
      const story=articleText(item)
      const cost=wireSize('\n'+story.line)
      if (cost>budget) continue
      group.shown.push(story)
      shown.push(story)
      budget-=cost
    }
    if (shown.length===before) break
  }
  const covers=new Set()
  const priority=item=>item.video ? 0 : (item.cover ? 1 : 2)
  for (const item of shown.sort((a,b)=>priority(a)-priority(b))) {
    const image=!!item.cover && !covers.has(item.cover) && covers.size<imageLimit
    const parts=image ? 6 : 4
    const cost=wireSize(articleRow(item,image ? 'x'.repeat(80) : ''))-wireSize(item.line)+80
    if (budget<cost || components<parts) continue
    item.compact=false
    item.illustrated=image
    if (image) covers.add(item.cover)
    components-=parts
    budget-=cost
  }
  return {groups,images:covers.size,total:seen.size,omitted:seen.size-shown.length}
}
