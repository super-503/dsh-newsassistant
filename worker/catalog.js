export const sites = [
  {key:'YOUXITUOLUO',name:'游戏陀螺',url:'https://www.youxituoluo.com/rss'},
  {key:'LANDIAN',name:'蓝点网',url:'https://www.landian.news/feed'},
  {key:'WILLIAMLONG',name:'月光博客',url:'https://www.williamlong.info/rss.xml'},
  {key:'IPLAYSOFT',name:'异次元软件世界',url:'https://feed.iplaysoft.com/'},
  {key:'SSPAI',name:'少数派',url:'https://sspai.com/feed'},
  {key:'V2EX',name:'V2EX',url:'https://www.v2ex.com/index.xml'},
  {key:'IFANR',name:'爱范儿',url:'https://www.ifanr.com/feed'},
  {key:'INFOQ',name:'InfoQ 中文站',url:'https://www.infoq.cn/feed'},
  {key:'QBITAI',name:'量子位',url:'https://www.qbitai.com/feed'},
  {key:'ITHOME',name:'IT之家',url:'https://www.ithome.com/rss/'},
  {key:'APPINN',name:'小众软件',url:'https://www.appinn.com/feed/'},
  {key:'OSCHINA',name:'开源中国',url:'https://www.oschina.net/news/rss'},
  {key:'LEIPHONE',name:'雷峰网',url:'https://www.leiphone.com/feed'},
  {key:'GCORES',name:'机核',url:'https://www.gcores.com/rss'},
  {key:'YYSTV',name:'游研社',url:'https://www.yystv.cn/rss/feed'},
  {key:'CNBLOGS',name:'博客园',url:'https://feed.cnblogs.com/blog/sitehome/rss'},
  {key:'TMTPOST',name:'钛媒体',url:'https://www.tmtpost.com/rss.xml'},
  {key:'KR36',name:'36氪',url:'https://www.36kr.com/feed'},
  {key:'WOSHIPM',name:'人人都是产品经理',url:'https://www.woshipm.com/feed'},
  {key:'RUANYIFENG',name:'阮一峰的网络日志',url:'https://www.ruanyifeng.com/blog/atom.xml'},
  {key:'SOLIDOT',name:'Solidot',url:'https://www.solidot.org/index.rss'},
  {key:'FREEBUF',name:'FreeBuf',url:'https://www.freebuf.com/feed'},
  {key:'CHUAPP',name:'触乐',url:'https://www.chuapp.com/feed'},
  {key:'GEEKPARK',name:'极客公园',url:'https://www.geekpark.net/rss'},
  {key:'JUEJIN',name:'掘金',url:'https://juejin.cn/rss'},
  {key:'CSDN',name:'CSDN 资讯',url:'https://rss.csdn.net/csdnnews/rss/map'}
]

const domainFor = site => ({IPLAYSOFT:'iplaysoft.com',CNBLOGS:'cnblogs.com',CSDN:'csdn.net'})[site.key] ||
  new URL(site.url).hostname.replace(/^www\./,'')

export function siteLink(site, value) {
  if (!value || value.length>768) return
  let url
  try { url=new URL(value) } catch { return }
  const host=domainFor(site)
  if (url.hostname!==host && !url.hostname.endsWith('.'+host)) return
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password || url.port) return
  url.protocol='https:'
  url.hash=''
  return url.href
}

export function allowedLink(value) {
  if (typeof value!=='string' || !value.startsWith('https://')) return false
  return /^https:\/\/(?:news\.aibase\.com\/zh\/news\/\d+|mp\.weixin\.qq\.com\/s\/[\w-]+|www\.bilibili\.com\/video\/BV\w+)$/.test(value) ||
    sites.some(site=>siteLink(site,value)===value)
}

// 订阅头像仅接受对应平台的公开图片地址。
export function accountAvatar(channel, value) {
  if (typeof value !== 'string' || !value || value.length > 1024) return
  if (channel === 'bili') return coverUrl(value, 'https://www.bilibili.com/')
  if (channel !== 'wx') return
  let url
  try { url = new URL(value, 'https://mp.weixin.qq.com/') } catch { return }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) return
  if (!/^(?:wx\.qlogo\.cn|mmbiz(?:2|3)?\.qpic\.cn|thirdwx\.qlogo\.cn)$/.test(url.hostname)) return
  url.protocol = 'https:'
  url.hash = ''
  return url.href
}

// 封面只取自原文对应的公开站点或图片 CDN。
export function coverUrl(value, article) {
  if (typeof value!=='string' || !value.trim() || value.length>1024) return
  let url
  try { url=new URL(value.replaceAll('&amp;','&'),article) } catch { return }
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password || url.port) return
  url.protocol='https:'
  url.hash=''
  const {hostname,pathname}=url
  if (article.startsWith('https://news.aibase.com/')) {
    if (!/^https:\/\/(?:pic\.chinaz\.com\/(?:picmap|thumb)|upload\.chinaz\.com|q\d\.itc\.cn\/q_\d+\/images\d+)\/[\w/-]+\.(jpg|jpeg|png|webp|gif)$/i.test(url.origin+pathname)) return
  } else if (article.startsWith('https://www.bilibili.com/')) {
    if (!/^i\d+\.hdslb\.com$/.test(hostname) || !pathname.startsWith('/bfs/')) return
  } else if (article.startsWith('https://mp.weixin.qq.com/')) {
    if (!/^(mmbiz|mmbiz2|mmbiz3)\.qpic\.cn$/.test(hostname)) return
  } else if (article.startsWith('https://blog.csdn.net/') && hostname==='i-blog.csdnimg.cn') {
    if (!/^\/(?:direct|img_convert)\/[\w-]+\.(?:png|jpe?g|webp|gif)$/i.test(pathname)) return
  } else {
    const site=sites.find(site=>siteLink(site,article)===article)
    if (!site || !siteLink(site,url.href)) return
  }
  return url.href
}
