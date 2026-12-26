<script setup>
import {computed, nextTick, ref, watch, onMounted, onUnmounted} from 'vue'
import {Search, FolderOpened, Reading, Connection, Operation, Promotion, Timer, ArrowRight} from '@element-plus/icons-vue'
import { ElMessage, ElSelect, ElOption } from 'element-plus'
import { ArrowLeft, ArrowUp, Fold, Expand, Refresh, Star, StarFilled, TopRight, MagicStick, VideoPlay } from '@element-plus/icons-vue'
import NewsTabs from '@/views/newsAdmin/components/NewsTabs.vue'
import { formatItemTime, getOffsetDate } from '@/views/newsAdmin/components/newsFormat'
import { scenery, pattern } from './ink/scenery'
import { usePanelLayout } from './usePanelLayout'
import PersonalFeishu from './PersonalFeishu.vue'
import FeishuGuide from './FeishuGuide.vue'
import {readArticle, savedArticles, removeArticle, writeArticle, archive} from './reader.js'
import {channels,biliPlayerUrl} from './channels.js'
import ChannelIcon from './ChannelIcon.vue'
import {coverUrl} from '../../../worker/catalog.js'
import WorkerSettings from './WorkerSettings.vue'
import WorkerGuide from './WorkerGuide.vue'
import ModelSettings from './ModelSettings.vue'
import ModelPicker from './ModelPicker.vue'
import { useModels } from './useModels'
import {get, post} from '@/axios/request'

const nav = [
  { key: 'library', name: '知识库', icon: Reading },
  { key: 'subscriptions', name: '我的订阅', icon: Connection },
  { key: 'analysis', name: 'AI 字段', icon: Operation },
  { key: 'delivery', name: '推送配置', icon: Promotion },
  { key: 'collection', name: '采集管理', icon: Timer }
]
const page = ref(0)
const sections=[
  [{key:'feed',name:'订阅动态'},{key:'analyzed',name:'已分析'},{key:'saved',name:'本地素材'}],
  channels,
  [{key:'model',name:'模型配置'},{key:'fields',name:'全局字段'}],
  [{key:'account',name:'飞书绑定'},{key:'task',name:'定时推送'},{key:'preview',name:'试发预览'}],
  [{key:'jobs',name:'采集计划'},{key:'connection',name:'服务连接'}]
]
const subsection=ref(['feed','wx','model','account','jobs'])
const collapsed = ref(nav.map((_, index) => index !== page.value))
const section=computed(()=>subsection.value[page.value])
const local=computed(()=>subsection.value[0]==='saved')
const manage=ref()
const {
  showSidebar, sidebarToggle, menuOpen, shortSearch, keyboard, toggleSidebar, closeOnSelect, onKey
} = usePanelLayout(section)
function openSection(i,id){
  subsection.value[i]=id
  go(i)
}
watch([page,section],()=>{if(manage.value) manage.value.scrollTop=0},{flush:'post'})
const rows = ref([]), keyword = ref(''), chosen = ref(''), status = ref('正在同步…')
const saving = ref(false), loading = ref(false), question = ref('')
const reply = ref(''), custom = ref(''), prompt = ref(''), error = ref('')
const key = 'news-aibase-v1'
const prefs = ref(JSON.parse(localStorage.getItem(key) || 'null') || {
  model:'', saved:{}, covers:true,
  fields:[
    {name:'摘要',prompt:'用两句话概括主要事实',enabled:true},
    {name:'划重点',prompt:'指出最值得关注的变化和依据',enabled:true},
    {name:'应用建议',prompt:'给出一个具体的应用建议，注明推断',enabled:true}
  ]
})
const globalFields=computed(()=>prefs.value.fields.filter(f=>f.enabled))
const rules=computed(()=>prefs.value.sourceRules || {})
const preferencesReady=ref(false)
let preferenceWrites=Promise.resolve()
watch(()=>[prefs.value.fields,prefs.value.sourceRules],()=>{
  if (!preferencesReady.value) return
  const data=JSON.parse(JSON.stringify({fields:prefs.value.fields,sourceRules:rules.value}))
  preferenceWrites=preferenceWrites.then(()=>request('./preferences',data))
    .catch(e=>ElMessage.error(e.message))
},{deep:true,flush:'sync'})

function sourceKey(row){
  if (!row) return ''
  if (row.channel && row.feed) return row.channel+':'+row.feed
  if (row.canonicalUrl.startsWith('https://news.aibase.com/')) return 'ai'
  const candidates=sources.value.filter(s=>s.name===row.source)
  return candidates.length===1 ? candidates[0].id : ''
}
const sources=computed(()=>{
  const state=cloud.value
  if (!state?.origin) return []
  const items=state.ai?.subscribed===false ? [] : [{id:'ai',name:'AIBase',platform:'站点'}]
  for(const [channel,platform] of [['bili','B 站'],['wx','公众号'],['rss','订阅源']]){
    for(const feed of state[channel]?.feeds || []) items.push({id:channel+':'+feed.key,name:feed.name,platform})
  }
  return items
})
function updateRule(id,change){
  prefs.value.sourceRules={...rules.value,[id]:{...rules.value[id],...change}}
}
function fieldsFor(row){
  const rule=rules.value[sourceKey(row)]
  return rule?.override ? prefs.value.fields.filter(f=>rule.names.includes(f.name)) : globalFields.value
}
const fields=computed(()=>fieldsFor(current.value))

const articles = ref({})
const library = ref({})
const archiving = ref(false)
const saved = computed(()=>({...prefs.value.saved,...library.value}))
const content = link => library.value[link]?.article || articles.value[link]
const photo = (link,image) => library.value[link]?.images?.[image] || image
const fullText = data => data?.blocks?.map(block=>block.text).filter(Boolean).join('\n\n') || ''
const kind = ref('全部'), sourceName = ref('')
const analyzed=computed(()=>{
  const all=new Map([...rows.value,...Object.values(saved.value)].map(r=>[r.canonicalUrl,r]))
  return [...all.values()].filter(r=>content(r.canonicalUrl)?.results?.some(f=>f.text))
})
const entries = computed(()=>{
  if (local.value) return Object.values(saved.value)
  return subsection.value[0]==='analyzed' ? analyzed.value : rows.value
})
const sourceNames = computed(()=>[...new Set(entries.value.map(row=>row.source||'AIBase'))])
const list = computed(()=>{
  const term = keyword.value.trim().toLowerCase()
  const data = entries.value.filter(r=>(kind.value==='全部' || kind.value===(r.kind||'图文'))
    && (!sourceName.value || sourceName.value===(r.source||'AIBase'))
    && (!term || (r.originTitle+' '+(r.source||'AIBase')).toLowerCase().includes(term)))
  return data.sort((a,b)=>b.publishTime.localeCompare(a.publishTime))
})
const groups = computed(()=>{
  const days = new Map()
  for (const row of list.value) {
    const day = row.publishTime.slice(0,10)
    if (!days.has(day)) days.set(day,[])
    days.get(day).push(row)
  }
  return days
})
const current = computed(()=>list.value.find(r=>r.canonicalUrl===chosen.value) || list.value[0])
const url = computed(()=>current.value?.canonicalUrl)
const player = computed(()=>biliPlayerUrl(url.value))
const article = computed(()=>content(url.value))
const cardItems = computed(()=>rows.value.map(row=>{
  const url=row.canonicalUrl
  const data=content(url)
  const cover=row.cover || coverUrl(data?.cover,url)
  return {
    id:sourceKey(row), source:row.source || 'AIBase', time:row.publishTime.replace('T',' '),
    url, title:row.originTitle, cover, thumbnail:cover && photo(url,cover),
    fields:fieldsFor(row).map(f=>({name:f.name,text:result(data,f)})).filter(f=>f.text)
  }
}))
const label = row=>row.publishTime.slice(11,16)
function savePrefs(){
  try { localStorage.setItem(key, JSON.stringify(prefs.value)) }
  catch { ElMessage.error('本机存储不足，设置或素材未保存') }
}
watch(prefs,savePrefs,{deep:true})
function go(i){
  collapsed.value[i]=false
  page.value=i
}
const filters=new Map()
watch(()=>subsection.value[0],(next,previous)=>{
  filters.set(previous,{keyword:keyword.value,kind:kind.value,source:sourceName.value,chosen:chosen.value})
  const filter=filters.get(next)
  keyword.value=filter?.keyword || ''
  kind.value=filter?.kind || '全部'
  sourceName.value=filter?.source || ''
  chosen.value=filter?.chosen || ''
})
async function request(path, data){
  const res = data ? await post(path,data) : await get(path)
  if(res.status!==200 || !res.data || res.data.data===undefined) throw Error(res.response?.data?.error || '请求失败，请检查连接')
  return res.data.data
}
const cloud=ref(null)
const owner=localStorage.getItem('news-worker-owner') || crypto.randomUUID()
localStorage.setItem('news-worker-owner',owner)
const models = useModels(prefs, owner, request)
const providerReady = computed(() => !!models.config)
const worker=(action,values={})=>request(action==='setup'?'./setup':'./worker',{action,owner,...values})
let generation=0

async function sync(initial=false) {
  if(loading.value)return
  const seq=++generation
  loading.value=true
  try {
    const state=await worker('state')
    if(seq!==generation)return
    cloud.value=state
    if(!state.origin){
      status.value='未连接 Worker'
      rows.value=[]
      if(initial && !Object.keys(saved.value).length)openSection(4,'connection')
      return
    }
    const entries=await worker('index')
    if(seq!==generation)return
    rows.value=entries
    status.value='同步于 '+new Date().toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})
  }catch(e){
    if(seq!==generation)return
    status.value='同步失败'
    ElMessage.error(e.message)
    if(initial)openSection(4,'connection')
  }finally{if(seq===generation)loading.value=false}
}

function cloudChanged(result,action){
  generation++
  loading.value=false
  if(action==='disconnect'||action==='connect'){
    rows.value=[]
    filters.clear()
    keyword.value=sourceName.value=''
    kind.value='全部'
    articles.value={}
    chosen.value=''
    reply.value=''
    cloud.value=result
    if(action==='connect') go(1)
  }else cloud.value={...cloud.value,...result}
  if(['disconnect','connect','pull','subscribe','unsubscribe'].includes(action))sync()
}
async function storeArticle(link,data){
  if(library.value[link]){
    const updated={...library.value[link],article:data}
    await writeArticle(updated)
    library.value[link]=updated
  } else articles.value[link]=data
}
async function loadSource(link){
  if(!link || library.value[link] || articles.value[link]?.loading || articles.value[link]?.blocks)return
  const legacy=prefs.value.saved[link]
  const previous=articles.value[link] || legacy
  const pending={loading:true,results:previous?.results,model:previous?.model,
    modelLabel:previous?.modelLabel,modelSignature:previous?.modelSignature}
  articles.value[link]=pending
  const target=articles.value
  try{
    const data=await readArticle(link,request,worker)
    if(target[link]?.loading)target[link]={...pending,...data,loading:false}
  }catch(e){
    if(target[link]?.loading)target[link]={...pending,loading:false,error:e.message,alternate:e.alternate}
  }
}
watch([url,page],([link,view],[previous])=>{
  reply.value=''
  question.value=''
  error.value=''
  if(previous && previous!==link && !library.value[previous] && articles.value[previous]){
    const {cover,results,model,modelLabel,modelSignature}=articles.value[previous]
    articles.value[previous]={cover,results,model,modelLabel,modelSignature}
  }
  if(view===0)loadSource(link)
})
function select(r){
  chosen.value=r.canonicalUrl
  loadSource(r.canonicalUrl)
}
function step(n){
  select(list.value[(list.value.indexOf(current.value)+n+list.value.length)%list.value.length])
  nextTick(()=>listBox.value?.querySelector('.story.on')?.scrollIntoView({block:'nearest'}))
}
async function bookmark(){
  const link=url.value
  if(archiving.value || !link)return
  archiving.value=true
  try {
    if(saved.value[link]){
      await removeArticle(link)
      delete library.value[link]
      delete prefs.value.saved[link]
      delete articles.value[link]
      if(!local.value)loadSource(link)
      return
    }
    if(!article.value?.blocks) return ElMessage.warning('未读取到正文，暂时无法离线保存')
    const result=await archive(current.value,article.value,request)
    library.value[link]=result.saved
    if(result.missing)ElMessage.warning('已保存正文，'+result.missing+' 张图片仍需联网查看')
    else ElMessage.success('已保存到本机')
  } catch {
    ElMessage.error('本机素材操作失败，请检查浏览器存储空间')
  } finally {archiving.value=false}
}
function add(){
  const name=custom.value.trim()
  if(!name || !prompt.value.trim())return
  if(prefs.value.fields.some(f=>f.name===name))return ElMessage.warning('字段名已存在')
  prefs.value.fields.push({name,prompt:prompt.value.trim(),enabled:true})
  custom.value=prompt.value=''
}
async function analyze(q=''){
  if(saving.value || !url.value)return
  if(!models.config)return ElMessage.warning('请在「AI 字段 → 模型配置」选择可用的模型')
  const config=models.config, model=models.profile?.model || config.model
  const modelLabel=models.label, modelSignature=models.signature
  const link=url.value, title=current.value.originTitle
  const selected=fields.value.map(f=>({...f}))
  error.value=''
  reply.value=''
  saving.value=true
  try{
    const result=await request('./analyze',{...config,title,source:fullText(article.value).slice(0,80000),
      question:q || '按以下顺序逐项分析，只返回 JSON 字符串数组，每项一个简短回答。'+JSON.stringify(selected)})
    if(q){
      if(link===url.value){reply.value=result;question.value=''}
    }else{
      const output=JSON.parse(result.replace(/^```(?:json)?\s*|\s*```$/gi,''))
      if(!Array.isArray(output)||output.length!==selected.length||output.some(v=>typeof v!=='string'))throw Error('模型返回格式异常，请重新分析')
      await storeArticle(link,{...content(link),results:selected.map((f,i)=>({...f,text:output[i]})),model,modelLabel,modelSignature})
    }
  }catch(e){if(link===url.value)error.value=e instanceof SyntaxError?'模型未返回结构化内容，请重试':e.message}
  finally{saving.value=false}
}
function result(data,f){return data?.results?.find(r=>r.name===f.name&&r.prompt===f.prompt)?.text}
const attempted=new Set()
watch(()=>models.signature,()=>{reply.value=error.value=''})
watch([url,article,page,providerReady,saving,fields],([link,data,view,ready,busy,chosenFields])=>{
  if (!preferencesReady.value || !link || view!==0 || !ready || busy || local.value) return
  if (!data?.blocks || !chosenFields.length || !rules.value[sourceKey(current.value)]?.auto) return
  if (chosenFields.every(f=>result(data,f))) return
  const signature=JSON.stringify([link,chosenFields.map(f=>[f.name,f.prompt]),models.signature])
  if (attempted.has(signature)) return
  attempted.add(signature)
  analyze()
},{flush:'post'})
let timer
onMounted(async()=>{
  try {
    const settings=await request('./preferences')
    if (settings) {
      prefs.value.fields=settings.fields
      prefs.value.sourceRules=settings.sourceRules
    } else {
      await request('./preferences',{fields:prefs.value.fields,sourceRules:rules.value})
    }
    preferencesReady.value=true
  } catch (e) { ElMessage.error(e.message) }
  try {
    const entries=await savedArticles()
    library.value=Object.fromEntries(entries.map(row=>[row.canonicalUrl,row]))
  } catch { ElMessage.error('无法读取本机素材库') }
  sync(true)
  models.refresh()
  timer=setInterval(sync, 300000)
})
onUnmounted(()=>clearInterval(timer))

const title = computed(() => sections[page.value].find(s => s.key === section.value).name)
const cover = computed(() => {
  if (page.value === 2) return pattern(6)
  if (page.value === 3) return pattern(8)
  return scenery(page.value)
})
const tabs = ['全部','图文','视频'].map(label => ({ label, key: label }))
const paper = ref()
const listBox = ref()
const recentDay = day => {
  if (day === getOffsetDate(0)) return '今天'
  if (day === getOffsetDate(-1)) return '昨天'
  return ''
}
const emptyMessage = computed(() => {
  if (loading.value) return '正在同步…'
  if (local.value) return '没有匹配的本地素材'
  if (section.value === 'analyzed') return '暂无匹配的分析结果'
  if (!cloud.value?.origin) return '尚未连接 Worker'
  return '暂无匹配的资讯'
})
const analysisScope = computed(() => {
  if (article.value?.loading) return ''
  const length = fullText(article.value).length
  if (!length) return '仅标题'
  return length > 80000 ? '前 8 万字' : ''
})
watch([keyword,kind,sourceName,section], () => { if (listBox.value) listBox.value.scrollTop = 0 })
watch([url,section], () => { if (paper.value) paper.value.scrollTop = 0 }, { flush:'post' })
watch([reply,error], async ([answer,problem]) => {
  await nextTick()
  if ((answer || problem) && paper.value) paper.value.scrollTop = paper.value.scrollHeight
})
</script>

<template>
  <div class="studio personal ink" :data-page="section" :data-group="nav[page].key" :class="{ 'nav-hidden': !showSidebar, keyboard }"
    @keydown="onKey" @pointerdown.capture="keyboard=false">
    <button ref="sidebarToggle" class="sidebar-toggle" :aria-expanded="showSidebar" aria-controls="sidebar"
      :aria-label="showSidebar ? '隐藏侧栏' : '显示侧栏'" :title="showSidebar ? '隐藏侧栏' : '显示侧栏'" @click="toggleSidebar">
      <el-icon><component :is="showSidebar ? Fold : Expand"/></el-icon>
    </button>
    <button v-if="menuOpen" class="scrim" aria-label="关闭侧栏" tabindex="-1" @click="toggleSidebar"></button>
    <header id="sidebar" v-show="showSidebar" @click="closeOnSelect">
      <div class="brand">
        <svg viewBox="0 0 36 36" aria-hidden="true">
          <rect width="36" height="36" rx="11" fill="currentColor"/>
          <path d="M6 22C14 19 15 8 29 8C25 9 20 21 6 22ZM7 26C18 24 21 15 30 15C25 18 22 27 7 26ZM12 29C20 28 24 23 29 22C27 26 21 30 12 29Z" fill="var(--paper)"/>
        </svg>
        <span>资讯助手</span>
      </div>
      <nav>
        <template v-for="({ key, name, icon },i) in nav" :key="key">
          <div class="group-title" :data-group="key" :class="{current:page===i}">
            <button @click="go(i)"><el-icon><component :is="icon"/></el-icon>{{name}}</button>
            <button class="fold" :aria-label="(collapsed[i]?'展开':'收起')+name" :aria-expanded="!collapsed[i]" @click="collapsed[i]=!collapsed[i]">
              <el-icon><ArrowRight/></el-icon>
            </button>
          </div>
          <div class="subnav" :class="{current:page===i,collapsed:collapsed[i]}">
            <button v-for="entry in sections[i]" :key="entry.key" :aria-current="page===i && section===entry.key?'page':undefined"
              @click="openSection(i,entry.key)">
              <ChannelIcon v-if="i===1" :channel="entry.key"/>{{entry.name}}
              <small v-if="entry.key==='saved'">{{Object.keys(saved).length}}</small>
              <small v-if="entry.key==='analyzed'">{{analyzed.length}}</small>
              <small v-if="i===1 && entry.key!=='ai'">{{cloud?.[entry.key]?.feeds?.length || 0}}</small>
              <span v-if="i===1 && (cloud?.[entry.key]?.error || cloud?.[entry.key]?.health?.error)" aria-label="渠道异常">!</span>
            </button>
          </div>
        </template>
      </nav>
      <div class="sync">
        <span class="badge">{{ status }}</span>
        <button :disabled="loading" title="同步" aria-label="同步" @click="sync()"><el-icon><Refresh/></el-icon></button>
      </div>
    </header>
    <main :inert="menuOpen">
      <div v-if="page===0" class="workspace">
        <section class="inbox">
          <div class="heading">
            <h1>{{ title }}<small>{{ list.length }}</small></h1>
            <el-input v-model="keyword" :prefix-icon="Search" clearable aria-label="搜索标题或来源" :placeholder="shortSearch ? '搜索资讯' : '搜索标题或来源'" />
          </div>
          <div class="filter-row">
            <NewsTabs v-model="kind" :tabs="tabs" label="资讯类型"/>
            <ElSelect v-model="sourceName" aria-label="筛选来源" placeholder="全部来源">
              <ElOption value="" label="全部来源"/>
              <ElOption v-for="name in sourceNames" :key="name" :value="name" :label="name"/>
            </ElSelect>
          </div>
          <div ref="listBox" class="items">
            <div v-if="!list.length" class="empty">
              <el-icon size="34"><FolderOpened/></el-icon>{{ emptyMessage }}
              <el-button v-if="keyword || sourceName || kind!=='全部'" @click="keyword=sourceName='';kind='全部'">清空筛选</el-button>
              <el-button v-else-if="!loading && !cloud?.origin" @click="openSection(4,'connection')">连接个人 Worker</el-button>
              <el-button v-else-if="!loading && section==='feed'" @click="go(1)">我的订阅</el-button>
              <el-button v-else-if="!loading" @click="openSection(0,'feed')">查看订阅动态</el-button>
            </div>
            <template v-for="[day, stories] in groups" :key="day">
              <div class="day">{{ recentDay(day) || day }}<span v-if="recentDay(day)">{{ day.slice(5).replace('-', ' 月 ') }} 日</span></div>
              <button v-for="r in stories" :key="r.canonicalUrl" class="story"
                :class="{on:url===r.canonicalUrl}" :aria-current="url===r.canonicalUrl" @click="select(r)">
                <strong>{{ r.originTitle }}</strong>
                <span class="origin">{{ r.source || 'AIBase' }}</span><time>{{ label(r) }}</time>
                <span class="kind">
                  <el-icon v-if="r.kind==='视频'" aria-label="视频"><VideoPlay/></el-icon>
                  <el-icon v-if="saved[r.canonicalUrl]" aria-label="已保存"><StarFilled/></el-icon>
                </span>
              </button>
            </template>
          </div>
        </section>
        <section v-if="current" class="reader">
          <div class="tools">
            <button aria-label="上一条" @click="step(-1)"><el-icon><ArrowLeft/></el-icon></button>
            <span>{{ list.indexOf(current)+1 }} / {{ list.length }}</span>
            <button aria-label="下一条" @click="step(1)"><el-icon><ArrowRight/></el-icon></button>
            <button class="bookmark" :aria-label="saved[url] ? '移除本机收藏' : '保存到本机'"
              :title="saved[url] ? '移除本机收藏' : '保存到本机'" :aria-pressed="!!saved[url]" :disabled="archiving || (!saved[url] && !article?.blocks)" @click="bookmark">
              <el-icon><component :is="saved[url]?StarFilled:Star"/></el-icon><span>{{ archiving ? '正在保存…' : saved[url] ? '已保存到本机' : '保存到本机' }}</span>
            </button>
          </div>
          <div ref="paper" class="paper" :key="url">
            <div class="meta">
              <b><ChannelIcon v-if="current.channel" :channel="current.channel"/>{{ current.source || 'AIBase' }}</b>
              <time :title="current.publishTime.replace('T',' ')">{{ current.imported ? '本机读取于 ' : '' }}{{ formatItemTime(current.publishTime) }}</time>
              <a :href="url" target="_blank" rel="noopener noreferrer">{{ player ? '视频详情' : '阅读原文' }}<el-icon><TopRight/></el-icon></a>
            </div>
            <h2>{{ current.originTitle }}</h2>
            <div class="original">
              <iframe v-if="player" class="bili-player" :src="player" title="哔哩哔哩视频播放器"
                allow="fullscreen; picture-in-picture" allowfullscreen referrerpolicy="no-referrer"></iframe>
              <p v-if="article?.alternate" class="meta">{{article.error?'还可尝试打开':'原链接返回 521，正文来自'}}
                <a :href="article.alternate" target="_blank" rel="noopener noreferrer">CSDN 同一账号的同名文章 ↗</a>
              </p>
              <p v-if="article?.loading" role="status">正在读取原文…</p>
              <p v-else-if="article?.error">{{article.error}} <button class="link" @click="loadSource(url)">重试</button></p>
              <template v-else>
                <img class="article-cover" v-if="!player && article?.cover && !article.blocks?.some(b=>b.image===article.cover)" :src="photo(url,article.cover)"
                  referrerpolicy="no-referrer" alt="" @error="$event.target.hidden=true"/>
                <template v-for="(block,i) in article?.blocks" :key="i">
                  <p v-if="block.text">{{block.text}}</p>
                  <img class="inline-image" v-else-if="block.image && !(player && block.image===article.cover)" :src="photo(url,block.image)" referrerpolicy="no-referrer" loading="lazy" alt="原文配图"/>
                </template>
                <p v-if="article?.video && !player"><a class="link" :href="url" target="_blank" rel="noopener noreferrer">在原站播放视频 ↗</a></p>
              </template>
            </div>
            <div class="analysis">
              <div class="analysis-head">
                <div class="analysis-info">
                  <strong><el-icon><MagicStick/></el-icon>AI 分析</strong>
                  <small v-if="analysisScope">{{ analysisScope }}</small>
                  <ModelPicker v-if="models.dshModels.length || models.profiles.length" class="article-picker"
                    :models="models" :disabled="saving" />
                  <button v-else class="link" @click="openSection(2,'model')">配置模型</button>
                </div>
                <div class="analysis-actions">
                  <button class="link" @click="openSection(2,'fields')"><el-icon><Operation/></el-icon>字段设置</button>
                  <el-button :disabled="saving || models.busy || !fields.length || article?.loading" @click="analyze()">
                    {{ saving ? '处理中…' : fields.some(f=>result(article,f)) ? '重新分析' : '生成分析' }}
                  </el-button>
                </div>
              </div>
              <p v-if="article?.results?.length && article.modelSignature && article.modelSignature!==models.signature"
                class="previous-model" role="status">上次分析使用了「{{ article.modelLabel }}」</p>
              <template v-for="f in fields" :key="f.name">
                <div v-if="result(article,f)" class="field"><strong>{{ f.name }}</strong><p>{{ result(article,f) }}</p></div>
              </template>
            </div>
            <div v-if="reply || error" class="reply" role="status">{{ reply || error }}</div>
          </div>
          <form class="ask" @submit.prevent="question.trim() && analyze(question)">
            <div class="flex">
              <button v-for="q in ['提取核心观点','给出落地建议']" :key="q" type="button" :disabled="saving || models.busy" @click="analyze(q)">{{ q }}</button>
            </div>
            <div class="composer">
              <input v-model="question" maxlength="1000" aria-label="资讯问答"/>
              <button :disabled="!question.trim() || saving || models.busy" aria-label="发送"><el-icon><ArrowUp/></el-icon></button>
            </div>
          </form>
        </section>
        <div v-else class="no-paper"><el-icon><Reading/></el-icon>选择一篇资讯开始阅读</div>
      </div>
      <section v-else ref="manage" class="manage" :class="{'task-page':section==='task'}">
        <div class="manage-title">
          <div class="wash"><img alt="" :src="cover"/></div>
          <h1>{{ title }}</h1>
          <WorkerGuide v-if="section==='connection'"/>
          <FeishuGuide v-else-if="page===3" :section="section"/>
        </div>
        <div class="content">
          <WorkerSettings v-if="preferencesReady && (page===1 || page===4)" :key="section" @navigate="openSection" :channel-key="section" :state="cloud" :fields="prefs.fields" :rules="rules" @rule="updateRule" :call="worker" @change="cloudChanged"/>
          <ModelSettings v-if="page===2 && section==='model'" :models="models" :analyzing="saving"/>
          <template v-if="preferencesReady && page===2 && section==='fields'">
            <div class="setting" v-for="(f,i) in prefs.fields" :key="f.name">
              <div><strong>{{f.name}}</strong><p>{{f.prompt}}</p></div>
              <el-switch v-model="f.enabled" :aria-label="f.name"/>
              <button v-if="i>=3" @click="prefs.fields.splice(i,1)">删除</button>
            </div>
            <form class="custom" @submit.prevent="add">
              <el-input v-model="custom" placeholder="字段名称" maxlength="15"/>
              <el-input v-model="prompt" placeholder="希望模型分析什么？" type="textarea" maxlength="200"/>
              <el-button native-type="submit" :disabled="!custom.trim()||!prompt.trim()">添加并启用</el-button>
            </form>
          </template>
          <template v-if="page===3">
            <PersonalFeishu v-if="cloud?.origin" :key="cloud.origin" :view="section" :origin="cloud.origin"
              :call="worker" :items="cardItems" :sources="sources" :push-options="cloud.pushOptions"
              :single-digest="cloud.singleDigest" :source-limits="cloud.sourceLimits"
              v-model:covers="prefs.covers" @navigate="openSection(3,$event)" @subscribe="go(1)"/>
            <el-button v-else @click="openSection(4,'connection')">连接个人 Worker</el-button>
          </template>
        </div>
      </section>
    </main>
  </div>
</template>
