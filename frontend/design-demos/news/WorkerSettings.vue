<script setup>
import { computed, ref, onUnmounted, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { confirmAction } from '@/views/newsAdmin/newsNotify'
import { formatLogTime } from '@/views/newsAdmin/components/newsFormat'
import {channels} from './channels.js'
import SubscriptionAvatar from './SubscriptionAvatar.vue'
import ChannelIcon from './ChannelIcon.vue'
import SourceRule from './SourceRule.vue'
import WorkerSetup from './WorkerSetup.vue'
import { windows } from './worker-guide/platform'
import qrcode from 'qrcode-generator'

const props = defineProps({ channelKey:String, state: Object, call: Function, fields:Array, rules:Object })
const emit = defineEmits(['change','rule','navigate'])
const origin = ref(''), token = ref(''), query = ref(''), search = ref('')
const matches = ref(null), selected = computed(()=>props.channelKey)

const active = computed(()=>channels.find(item=>item.key===selected.value))
const channel = computed(()=>props.state?.[selected.value])
const authorized = computed(()=>channel.value?.authorized ?? (selected.value==='wx' && props.state?.authorized))
const localBili = computed(()=>selected.value==='bili' && channel.value?.local)
const publicBili = computed(()=>selected.value==='bili' && !!channel.value?.rssHost)
const canSearch = computed(()=>authorized.value || localBili.value || publicBili.value)
const subscriptions = computed(()=>channel.value?.feeds || (selected.value==='wx'?props.state?.feeds:null) || [])
const health = computed(()=>props.state?.wx?.health)
const siteList = computed(()=>channel.value?.sites?.filter(s=>!subscribed.value.has(s.key) && s.name.toLowerCase().includes(query.value.trim().toLowerCase())))
function availability(key){
  const job=props.state[key]
  if (key==='ai') return job.subscribed===false?'未订阅':''
  if (!job.feeds?.length) return '未订阅'
  if (['wx','bili'].includes(key) && !job.authorized && !job.rssHost) return '请登录'
  return ''
}
const isLink = computed(()=>selected.value==='wx' && /^https?:\/\//i.test(query.value.trim()))
const subscribed = computed(()=>new Set(subscriptions.value.map(feed=>feed.key)))
const busy = ref(''), feedback = ref(''), login = ref(), scanned = ref(false)
const deploying = ref(false)
const intervals = [15,30,60,120,360,720,1440]
const statuses = computed(()=>new Map(channel.value?.statuses?.map(item=>[item.key,item])))
const channelError = computed(()=>{
  const errors=(channel.value?.statuses || []).filter(item=>item.error).map(item=>{
    const feed=subscriptions.value.find(feed=>feed.key===item.key)
    return feed ? feed.name+' · '+item.error : ''
  }).filter(Boolean).join('；')
  return channel.value?.error===errors ? '' : channel.value?.error
})

const now = ref(Date.now())
const clock = setInterval(()=>{ now.value=Date.now() },1000)
const visibleFeeds=computed(()=>selected.value==='ai' ? (props.state.ai.subscribed===false?[]:[active.value]) : subscriptions.value)
const ruleId=feed=>selected.value==='ai'?'ai':selected.value+':'+feed.key
const time = stamp=>stamp ? new Date(stamp).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}) : '暂无'
const late = computed(()=>props.state.heartbeat && now.value-props.state.heartbeat > 15*60000)
const remaining = computed(()=>Math.max(0,Math.ceil((login.value?.expiresAt-now.value)/1000)))
const qr = computed(()=>{
  if (!login.value) return ''
  const code = qrcode(0,'M')
  code.addData(login.value.url)
  code.make()
  return code.createDataURL(5)
})
let timer, disposed = false

watch([selected,()=>props.state?.origin,authorized],()=>{
  feedback.value=''
  query.value=''
  matches.value=null
  search.value=''
})

function findAccount() {
  const keyword=query.value.trim()
  if (!keyword || busy.value) return
  matches.value=null
  if (isLink.value) return perform('subscribe',{article:keyword})
  return perform('searchAccounts',{keyword})
}

function fail(error) {
  feedback.value = error.message
  ElMessage.error(error.message)
}
async function setupConnected(address) {
  try {
    const state = await props.call('state')
    if (!disposed && state.origin === address) {
      ElMessage.success('个人 Worker 已自动连接')
      emit('change',state,'connect')
    }
  } catch (error) { fail(error) }
}
async function perform(action, values={}) {
  if (busy.value) return
  busy.value=action
  feedback.value=''
  try {
    const result=await props.call(action,{channel:selected.value,...values})
    if (action==='searchAccounts') {
      if (!disposed && canSearch.value && values.keyword===query.value.trim()) matches.value=result.items
      return
    }
    if (action==='begin') {
      if (disposed) return props.call('cancel',{channel:selected.value,id:result.id})
      matches.value=null
      login.value=result
      scanned.value=false
      timer=setTimeout(poll,1500)
      return
    }
    if (action==='subscribe') {
      query.value=''
      search.value=''
      matches.value=null
      ElMessage.success('已添加订阅')
    }
    if (action==='setBiliRss') ElMessage.success(result.bili.rssHost?'所有 UP 主已切换到公开订阅源':'已切回 B 站直连')
    emit('change',result,action)
    if (action==='pull' && values.channel==='bili' && result.bili.localSuccess) {
      ElMessage.success('B 站已由本机补采并同步到个人 Worker')
    } else if (action==='pull' && values.channel==='bili' && result.bili.localRequest) {
      ElMessage.warning(result.bili.localError || '云端请求受限，请在下方扫码登录本机后补采')
    } else if (action==='pull' && result[values.channel].error) {
      ElMessage.warning('部分来源采集失败，请查看来源下方的提示')
    } else if (action==='pull' && values.channel==='bili' && result.bili.rssHost) {
      ElMessage.success('云端采集完成，新增 '+result.bili.added+' 条视频')
    }
  } catch (error) {
    fail(error)
    if (['checkSession','searchAccounts','subscribe'].includes(action)) {
      try { emit('change',await props.call('state'),'state') }
      catch (stateError) { fail(stateError) }
    }
  } finally { busy.value=''; token.value='' }
}
async function poll() {
  const id=login.value?.id
  if (!id || !remaining.value) return
  try {
    const result=await props.call('poll',{channel:selected.value,id})
    if (login.value?.id!==id) return
    if (result.confirmed) {
      const state=await props.call('state')
      if (login.value?.id!==id) return
      login.value=null
      const collected=selected.value==='bili' && state.bili?.localSuccess
      emit('change',state,collected?'pull':'state')
      if (collected) ElMessage.success('B 站本机已登录并完成补采')
      else ElMessage.success(selected.value==='bili'?'B 站本机已登录':'公众号采集已授权')
    } else {
      scanned.value=!!result.scanned
      timer=setTimeout(poll,2000)
    }
  } catch (error) {
    if (login.value?.id===id) { login.value=null; fail(error) }
  }
}
function cancel() {
  clearTimeout(timer)
  const id=login.value?.id
  login.value=null
  if (id) props.call('cancel',{channel:selected.value,id}).catch(error=>{ if (!disposed) fail(error) })
}
async function switchBiliRss(enabled) {
  const host=enabled?props.state.biliRssHost:''
  const origin=props.state.origin
  const confirmed=await confirmAction({
    title:enabled?'启用 B 站云端公开订阅？':'切回 B 站直连？',
    message:enabled
      ? '个人 Worker 将向 '+host+' 和它使用的 RSSHub 公共实例查询当前及以后订阅的 UP 主 UID。查询不携带登录凭据。公开源可能延迟或暂时不可用，飞书推送范围保持不变。'
      : '所有 UP 主将停止使用 RSSHub。'+(authorized.value?'直连请求可能受 B 站限制。':'尚未授权云端直连，B 站定时采集将暂停。'),
    confirmText:enabled?'对全部 UP 主启用':'切回直连'
  })
  if (confirmed && !disposed && origin===props.state.origin) await perform('setBiliRss',{host})
}
async function authorizeCollection() {
  const confirmOrigin=props.state.origin
  try {
    await ElMessageBox.confirm('将 B 站登录会话发送并保存到 '+confirmOrigin+'，供定时采集使用。请确认这是你自己的 Worker。已有云端会话将被替换。','授权云端采集',
      {confirmButtonText:'确认授权',cancelButtonText:'仅本机使用'})
  } catch { return }
  if (!disposed) await perform('authorizeBili',{confirmOrigin})
}
async function confirmClear(feed) {
  try {
    await ElMessageBox.confirm(selected.value==='ai'?'从订阅动态移除 AIBase，并停止采集？已保存的本机素材会保留。':feed ? '取消订阅并清除该账号在 Worker 中的索引？本地素材会保留。' :
      (selected.value==='bili'?'清除本机与个人 Worker 的 B 站会话，并暂停采集？':'删除个人 Worker 上的登录会话并暂停该渠道采集？'),feed ? feed.name : '退出登录',
      {confirmButtonText:'确认',cancelButtonText:'取消'})
  } catch { return }
  if (feed) await perform('unsubscribe',{key:feed.key})
  else await perform('logout')
}
function update(key,change) {
  const {enabled,interval}=props.state[key]
  perform('update',{channel:key,enabled,interval,...change})
}
onUnmounted(()=>{disposed=true;cancel();clearInterval(clock)})
</script>

<template>
  <section class="cloud">
    <el-button v-if="!state?.origin && selected!=='connection'" @click="emit('navigate',4,'connection')">连接个人 Worker</el-button>
    <form v-else-if="!state?.origin" class="connection" @submit.prevent="perform('connect',{address:origin.trim(),token:token.trim()})">
      <WorkerSetup :call="call" @busy="deploying = $event" @address="origin = $event" @connected="setupConnected" />
      <h3>手动连接</h3>
      <label>Worker 地址<el-input v-model="origin" :disabled="deploying" placeholder="https://personal-news.你的子域.workers.dev" autocomplete="off" /></label>
      <label>访问密钥<el-input v-model="token" :disabled="deploying" type="password" :placeholder="deploying ? '由部署向导自动传入' : 'Worker 的 NEWS_TOKEN'" autocomplete="off" /></label>
      <p v-if="!deploying">
        <template v-if="windows">Windows 将加密保存连接信息。</template>
        <template v-else>请妥善保存地址和密钥。重启 DSH 后需重新填写，云端任务照常运行。</template>
      </p>
      <el-button type="primary" native-type="submit" :disabled="deploying || !!busy || !origin.trim() || !token.trim()">连接并检查</el-button>
    </form>
    <template v-else-if="selected==='connection'">
      <div class="setting connection-info">
        <div><strong>{{state.origin}}</strong>
          <p v-if="!state.localBili" class="warning">请按「Worker 部署教程 → 常见问题」升级个人 Worker。</p>
          <p :class="{warning:late}">{{late?'定时触发可能延迟 · ':''}}{{state.heartbeat?'上次定时触发 '+time(state.heartbeat):'尚未收到定时触发，可先手动采集'}}</p>
        </div>
        <el-button :disabled="!!busy" @click="perform('state')">刷新状态</el-button>
        <button v-if="!state.environment" :disabled="!!busy || !!login" @click="perform('disconnect')">断开并忘记连接</button>
      </div>
      <WorkerSetup connected />
    </template>
    <section v-else-if="selected==='jobs'" class="jobs">
      <div class="setting"><strong>采集渠道</strong>
        <el-button :disabled="!!busy" @click="perform('state')">刷新状态</el-button>
      </div>
      <template v-for="item in channels" :key="item.key">
        <div v-if="state[item.key]" class="job">
          <div class="job-row">
            <div>
              <button class="job-name" @click="emit('navigate',1,item.key)">
                <ChannelIcon :channel="item.key"/>{{item.name}}
              </button>
              <small>{{availability(item.key) || (state[item.key].enabled?'下次采集 '+time(state[item.key].next):'已暂停')}}</small>
            </div>
            <select :value="state[item.key].interval" :aria-label="item.name+'采集频率'" :disabled="!!busy"
              @change="update(item.key,{interval:Number($event.target.value)})">
              <option v-for="n in intervals" :key="n" :value="n">每 {{n<60?n+' 分钟':n/60+' 小时'}}</option>
            </select>
            <el-switch :model-value="state[item.key].enabled" :aria-label="item.name+'定时采集'"
              :disabled="!!busy || !!availability(item.key)" @change="update(item.key,{enabled:$event})"/>
            <el-button :disabled="!!busy || state[item.key].running || !!availability(item.key)"
              @click="perform('pull',{channel:item.key})">{{state[item.key].running?'采集中':'立即采集'}}</el-button>
          </div>
          <small v-if="state[item.key].success">上次成功 {{time(state[item.key].success)}}　新增 {{state[item.key].added}} 条</small>
          <div v-if="state[item.key].error" class="warning">{{state[item.key].error}}</div>
        </div>
      </template>
    </section>
    <template v-else>
      <p v-if="!state.rss" class="warning">请更新个人 Worker，启用更多渠道和登录状态检查。</p>
      <div v-if="selected==='bili' && state.biliRssHost" class="rss-mode">
        <div class="setting">
          <strong>云端公开订阅</strong>
          <el-switch :model-value="publicBili" aria-label="云端公开订阅" :disabled="!!busy || channel.running || !!login"
            @change="switchBiliRss"/>
        </div>
        <small v-if="publicBili">全部 UP 主通过 RSSHub 采集，关机后仍可更新。</small>
        <small v-else>通过 RSSHub 采集所有 UP 主的公开视频。</small>
      </div>
      <p v-else-if="selected==='bili'">升级个人 Worker 后即可使用云端公开订阅。</p>
      <section v-if="visibleFeeds.length" class="followed">
        <div class="between"><strong>已订阅 ({{visibleFeeds.length}})</strong>
          <el-input v-if="visibleFeeds.length>5" v-model="search" clearable placeholder="筛选已订阅的来源" />
        </div>
        <template v-for="feed in visibleFeeds.filter(f=>visibleFeeds.length<=5 || f.name.includes(search))" :key="feed.key">
          <SourceRule :name="feed.name" :rule="rules[ruleId(feed)]" :fields="fields"
            @change="emit('rule',ruleId(feed),$event)" @remove="!busy && confirmClear(feed)">
            <SubscriptionAvatar :source="feed" :channel="selected"/>
          </SourceRule>
          <small v-if="statuses.get(feed.key)?.error" class="warning">{{statuses.get(feed.key).error}}</small>
          <small v-else-if="publicBili" class="rss-status">
            <template v-if="statuses.has(feed.key)">
              近 7 天采集到 {{statuses.get(feed.key).count}} 条视频
              <template v-if="statuses.get(feed.key).latest"> · 最新发布 {{formatLogTime(statuses.get(feed.key).latest.replace('T',' '))}}</template>
            </template>
            <template v-else>等待云端采集</template>
          </small>
        </template>
      </section>
      <div class="job">
        <div class="job-row">
          <div>
            <button class="link" @click="emit('navigate',4,'jobs')">{{channel.enabled?'下次采集 '+time(channel.next):'配置采集计划'}}</button>
            <small v-if="channel.success">上次成功 {{time(channel.success)}}　最近新增 {{channel.added}} 条</small>
          </div>
          <el-button :disabled="!!busy || channel.running || !!availability(selected)"
            @click="perform('pull',{channel:selected})">{{channel.running?'采集中':'立即采集'}}</el-button>
        </div>
        <p v-if="selected==='wx' && !subscriptions.length">{{authorized?'搜索公众号，添加后自动采集':'请先扫码授权，再添加公众号'}}</p>
        <div v-if="channelError" class="warning">{{channelError}}</div>
        <template v-if="selected==='bili'">
          <small v-if="channel.localSuccess">本轮由本机补采，视频已同步到个人 Worker。</small>
          <template v-if="channel.localRequest && !localBili">
            <p>云端采集受限，登录本机后可补采并同步。</p>
            <el-button v-if="!login" type="primary" :disabled="!!busy" @click="perform('begin')">扫码登录本机并补采</el-button>
          </template>
          <div v-if="channel.localError" class="warning">{{channel.localError}}</div>
        </template>
      </div>
      <div v-if="selected==='ai'">
        <el-button v-if="state.ai.subscribed===false" :disabled="!!busy" @click="perform('subscribe')">订阅 AIBase</el-button>
      </div>
      <template v-else-if="selected==='rss'">
        <el-input v-model="query" clearable placeholder="筛选公开订阅源" />
        <div class="sites">
          <div v-for="site in siteList" :key="site.key" class="match">
            <div>{{site.name}}</div>
            <el-button size="small" :disabled="!!busy"
              @click="perform('subscribe',{key:site.key})">订阅</el-button>
          </div>
          <p v-if="!siteList?.length">没有匹配的站点</p>
        </div>
      </template>
      <div v-else-if="!publicBili || localBili || authorized || login" class="setting auth-row">
        <strong v-if="selected!=='wx'">{{active.login}}</strong>
        <span v-if="localBili">{{channel.linked?'本机已登录 · 云端已授权':'本机已登录'}}</span>
        <span v-else-if="selected==='bili' && authorized">{{publicBili?'已保留直连授权':'云端已授权'}}</span>
        <span v-else>{{selected==='wx' && health?.error?'等待复查':authorized?'已授权':channel.resume?'授权失效 · 重新登录后恢复计划':'未登录'}}</span>
        <details v-if="canSearch && !login"><summary>{{selected==='wx'?'管理授权':'管理登录'}}</summary><div class="session-actions">
          <el-button v-if="selected==='wx' && authorized && state.rss" text :disabled="!!busy || !!login" @click="perform('checkSession')">检查登录</el-button>
          <el-button v-if="!login" :disabled="!!busy" @click="perform('begin')">{{authorized?'重新扫码':'扫码登录'}}</el-button>
          <el-button :disabled="!!busy || !!login" @click="confirmClear()">退出登录</el-button>
        </div></details>
        <el-button v-else-if="!login" :disabled="!!busy" @click="perform('begin')">扫码登录</el-button>
      </div>
      <template v-if="selected==='bili' && !login">
        <p v-if="!state.localBili" class="warning">本机可扫码和搜索。请在「采集管理 → 服务连接」查看升级步骤，启用云端订阅。</p>
        <div v-else-if="localBili && !channel.linked && !publicBili" class="setting">
          <span>{{authorized?'云端仍使用原登录会话':'定时采集需要授权'}}</span>
          <el-button :disabled="!!busy" @click="authorizeCollection">{{authorized?'更新云端授权':'授权云端采集'}}</el-button>
        </div>
      </template>
      <template v-if="selected==='wx' && health">
        <p v-if="health.error" class="warning">{{health.error}}，将自动重试。也可重新扫码。</p>
      </template>
      <div v-if="login" class="qr">
        <p v-if="selected==='wx'">通过微信读书授权读取公众号文章</p>
        <img v-if="remaining" :src="qr" :alt="active.login+'授权二维码'"/>
        <p>{{!remaining?'二维码已过期':scanned?'已扫码，请在应用中确认':'请用'+active.platform+'扫码 · 剩余 '+remaining+' 秒'}}</p>
        <el-button @click="cancel">{{remaining?'取消授权':'关闭'}}</el-button>
      </div>
      <template v-if="!login && canSearch && selected!=='ai' && selected!=='rss'">
        <form class="subscribe" @submit.prevent="findAccount">
          <el-input v-model="query" clearable :disabled="!!busy" :placeholder="active.placeholder"
            :aria-label="selected==='wx'?'公众号名称或文章链接':active.placeholder" @input="matches=null;feedback=''" />
          <el-button native-type="submit" :disabled="!!busy || !query.trim()" :loading="busy==='searchAccounts'">
            {{selected==='wx'?(isLink?'添加公众号':'搜索公众号'):'搜索作者'}}
          </el-button>
        </form>
        <section v-if="matches" class="matches" aria-live="polite">
          <p v-if="!matches.length">{{selected==='wx'?'没有找到匹配的公众号。试试更完整的名称，或粘贴该号的文章链接。':'未找到匹配作者，请尝试主页链接。'}}</p>
          <template v-else>
            <small>找到 {{matches.length}} 个相关账号</small>
            <div v-for="item in matches" :key="item.key" class="match">
              <div>
                <strong><SubscriptionAvatar :source="item" :channel="selected"/>{{item.name}}</strong>
                <small>{{item.headline || item.key}}</small>
              </div>
              <el-button :disabled="!!busy || subscribed.has(item.key) || (selected==='bili' && !publicBili && (!authorized || !state.localBili))"
                @click="perform('subscribe',{key:item.key,name:item.name})">
                {{subscribed.has(item.key)?'已订阅':'订阅'}}
              </el-button>
            </div>
          </template>
        </section>
      </template>
    </template>
    <p v-if="feedback" class="warning" role="alert">{{feedback}}</p>
    <p v-else-if="busy==='searchAccounts'" role="status">正在搜索…</p>
    <p v-else-if="busy" role="status">{{busy==='pull'?'正在采集…':'正在连接…'}}</p>
  </section>
</template>

<style scoped>
summary{cursor:pointer;color:var(--secondary);font-size:13px}
.connection{max-width:580px}
.sites{display:grid;grid-template-columns:repeat(auto-fit,minmax(205px,1fr));gap:0 28px;max-height:295px;overflow:auto;margin-bottom:18px}
.auth-row{flex-wrap:wrap}
.job+.el-input{margin-top:16px}
.connection label{display:block;font-weight:600;margin:16px 0}
.connection :deep(.el-input){margin-top:6px}
.cloud :deep(.el-input__wrapper){background:var(--paper);min-height:38px}
.cloud .connection-info,.job-row{display:flex;flex-wrap:wrap;align-items:center;gap:16px}
.connection-info>div,.job-row>div{flex:1;min-width:160px}
.job{padding:15px 0;border-bottom:1px solid var(--rule)}
.job-row{margin-bottom:5px}
.job small{display:block;color:var(--secondary);font-size:13px}
.job select{border-bottom:1px solid var(--rule);padding:5px}
.cloud .warning{color:var(--el-color-danger)}
.session-actions{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end}
.qr{text-align:center;margin:18px auto}
.qr img{max-width:220px}
.subscribe,.match{display:flex;align-items:center;gap:12px}
.subscribe{margin:18px 0}
.matches{margin-bottom:20px}
.matches small{display:block;color:var(--secondary);font-size:13px}
.match{padding:12px 0;border-bottom:1px solid var(--rule)}
.match>div{flex:1;min-width:0;overflow-wrap:anywhere}
.match small{margin-top:4px}
.followed .between{margin:0;border:0;padding-top:16px}
.followed .el-input{max-width:200px}
.rss-mode{padding-bottom:14px;border-bottom:1px solid var(--rule)}
.rss-mode .setting{border:0;margin:0;padding:0 0 6px}
.rss-mode small,.rss-status{display:block;color:var(--secondary);font-size:13px;line-height:1.6}
.rss-status{margin:8px 0}
.auth-row details summary{cursor:pointer;color:var(--secondary)}
.session-actions{margin-top:8px}
.auth-row details[open]{flex-basis:100%}
.job-name{font-weight:600;margin-bottom:5px}
.jobs .job-row .el-button{margin-left:0}
.jobs .job-row>div:first-child{flex:1}
.jobs select{min-width:106px}
</style>
