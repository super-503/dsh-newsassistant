export const channels = [
  {key:'ai',name:'AIBase',scope:'图文 · 无需登录 · 近 7 天'},
  {key:'wx',name:'微信公众号',scope:'图文 · 每个账号最新一篇',login:'微信读书',platform:'微信',placeholder:'输入公众号名称，或粘贴公众号文章链接'},
  {key:'rss',name:'公开订阅源',scope:'图文 · RSS / Atom · 近 7 天'},
  {key:'bili',name:'B 站',scope:'视频 · UP 主近 7 天投稿',login:'哔哩哔哩',platform:'哔哩哔哩',placeholder:'输入 UP 主昵称、UID 或空间链接'},
]

export function biliPlayerUrl(url) {
  const id = url?.match(/^https:\/\/www\.bilibili\.com\/video\/(BV[a-zA-Z0-9]{10})$/)?.[1]
  return id ? 'https://player.bilibili.com/player.html?bvid=' + id + '&page=1&autoplay=0' : ''
}
