<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { ElInputNumber, ElMessage, ElMessageBox, ElOption, ElSelect, ElRadio, ElRadioGroup } from 'element-plus'
import { Bell, Calendar, Refresh, User, ArrowRight, TopRight, Picture } from '@element-plus/icons-vue'
import { formatLogTime } from '@/views/newsAdmin/components/newsFormat'
import { allowedLink } from '../../../worker/catalog.js'
import { digestLayout, maxPerSource, selectArticles } from '../../../worker/digest.js'
import qrcode from 'qrcode-generator'
import FeishuPreview from './FeishuPreview.vue'

const props = defineProps({
  view:String, items:Array, sources:Array, call:Function, origin:String, pushOptions:Boolean, singleDigest:Boolean,
  sourceLimits:Boolean
})
const previewCovers = defineModel('covers', { type: Boolean, default: true })
const binding = ref(''), enabled = ref(false), ready = ref(false)
const appId = ref(''), secret = ref(''), authUrl = ref(''), account = ref('')
const busy = ref(false), feedback = ref(''), refreshing = ref(false)
const daily = ref(null), supported = ref(false), time = ref('09:00')
const mode = ref('all'), covers = ref(true)
const limits = ref({})
const details = ref([]), detailsVisible = ref(false), loadingDetails = ref(false)
const scheduled = computed(() => enabled.value && daily.value && daily.value.enabled !== false)
const local = computed(()=>['localhost','127.0.0.1','[::1]'].includes(new URL(props.origin).hostname))
const stamp = value => formatLogTime(new Date(value+8*3600000).toISOString().replace('T',' '))
const times = Array.from({length:288},(_,i)=>new Date(i*300000).toISOString().slice(11,16))
let poll, generation = 0
const userCode = ref(''), deadline = ref(0), now = ref(Date.now())
const remaining = computed(() => Math.max(0, Math.ceil((deadline.value - now.value) / 1000)))
const qr = computed(() => {
  if (!authUrl.value) return ''
  const code = qrcode(0, 'M')
  code.addData(authUrl.value)
  code.make()
  return code.createDataURL(5)
})
const clock = setInterval(() => { now.value = Date.now() }, 1000)

async function call(action, values = {}) {
  return props.call('feishu',{intent:action,binding:binding.value,...values})
}
function showError(e) {
  feedback.value = e.message
  ElMessage.error(e.message)
}
async function showDetails() {
  loadingDetails.value = true
  const current = binding.value
  try {
    const rows = await call('details')
    if (!Array.isArray(rows) || current !== binding.value) throw Error('请刷新绑定后重试')
    details.value = rows.filter(row => allowedLink(row.canonicalUrl))
    detailsVisible.value = true
  } catch (error) { showError(error) }
  finally { loadingDetails.value = false }
}
function stop() {
  generation++
  clearTimeout(poll)
  authUrl.value = userCode.value = ''
}
function savedLimits(plan) {
  if (plan?.mode === 'latest') return Object.fromEntries((plan.sources || []).map(id => [id, 1]))
  return { ...plan?.limits }
}
function update(state, keepDraft=false) {
  if (state.bound && typeof state.enabled !== 'boolean') throw Error('请更新个人 Worker 以使用飞书推送开关')
  ready.value = true
  if (state.error) throw Error(state.error)
  if (state.bound) {
    stop()
    const sameBinding=binding.value===state.binding
    binding.value = state.binding
    enabled.value = state.enabled
    supported.value = 'daily' in state
    daily.value = state.daily
    if (!keepDraft || !sameBinding) {
      time.value=state.daily?.time || '09:00'
      running.value=!!scheduled.value
      interval.value=state.daily?.interval || 0
      chosen.value=state.daily?.sources || props.sources.slice(0,1).map(item=>item.id)
      mode.value=state.daily?.mode || 'all'
      limits.value=savedLimits(state.daily)
      covers.value=state.daily?.covers ?? true
    }
    account.value = state.name
    feedback.value = ''
  } else if (state.url) {
    authUrl.value = state.url
    userCode.value = state.userCode
    deadline.value = state.expiresAt
    poll = setTimeout(check, 1500)
  } else {
    stop()
    binding.value = account.value = ''
    enabled.value = running.value = false
    daily.value = null
    limits.value = {}
    chosen.value = []
  }
}
async function check(keepDraft=false) {
  const seq = generation
  refreshing.value=true
  try {
    const state = await call('status')
    if (seq === generation) update(state,keepDraft)
  } catch (e) {
    if (seq === generation) { stop(); showError(e) }
  } finally { refreshing.value=false }
}
async function setEnabled(value) {
  if (busy.value || !binding.value) return
  busy.value = true
  try {
    const state = await call('setEnabled', {enabled:value})
    update(state)
    if (!state.bound) throw Error('当前绑定已移除，请重新绑定')
  } catch (error) {
    showError(error)
    await check()
  } finally { busy.value = false }
}
const emit=defineEmits(['navigate','subscribe'])
const chosen=ref([]), interval=ref(0), running=ref(false)
const selected=computed(()=>props.sources.filter(s=>chosen.value.includes(s.id)).map(s=>s.id))
const activeLimits = computed(() => Object.fromEntries(
  selected.value.filter(id => limits.value[id] != null).map(id => [id, limits.value[id]])
))
const totalLimit = computed(() => {
  const counts = Object.values(activeLimits.value)
  if (counts.length && counts.length === selected.value.length) return counts.reduce((sum, n) => sum + n, 0)
})
const previewItems = computed(() => selectArticles(
  props.items.filter(item => selected.value.includes(item.id)), activeLimits.value
))
const modified=computed(()=>{
  const plan=daily.value
  if (!plan?.sources) return running.value
  const saved = savedLimits(plan)
  const rangeChanged = props.sourceLimits
    ? selected.value.some(id => activeLimits.value[id] !== saved[id])
    : mode.value !== plan.mode
  return running.value!==plan.enabled || interval.value!==plan.interval || (!interval.value && time.value!==plan.time)
    || (props.pushOptions && (rangeChanged || covers.value!==plan.covers))
    || selected.value.length!==plan.sources.length || selected.value.some(id=>!plan.sources.includes(id))
})
const canSave=computed(()=>supported.value && enabled.value && account.value &&
  (selected.value.length || (!running.value && daily.value)) && !refreshing.value)
const groups=computed(()=>[...new Set(props.sources.map(s=>s.platform))].map(platform=>{
  const items=props.sources.filter(s=>s.platform===platform)
  const checked=s=>chosen.value.includes(s.id)
  return {name:platform==='站点'?'AIBase':platform,items,all:items.every(checked),count:items.filter(checked).length}
}))
function selectGroup(group,value){
  const ids=new Set(chosen.value)
  for(const item of group.items) value ? ids.add(item.id) : ids.delete(item.id)
  chosen.value=[...ids]
}
async function schedule(){
  if (busy.value || !canSave.value) return
  busy.value=true
  try {
    if (!selected.value.length) {
      update(await call('schedule',{time:null}))
      ElMessage.success('定时任务已关闭')
      return
    }
    const options=props.pushOptions ? {mode:mode.value,covers:covers.value} : {}
    if (props.sourceLimits) {
      options.mode = Object.keys(activeLimits.value).length ? 'custom' : 'all'
      if (options.mode === 'custom') options.limits = activeLimits.value
    }
    update(await call('scheduleUpdates',{time:time.value,interval:interval.value,sources:selected.value,enabled:running.value,...options}))
    ElMessage.success(running.value?'定时任务已开启':'定时任务已暂停')
  } catch (error) { showError(error) }
  finally { busy.value=false }
}
async function begin() {
  if (busy.value) return
  stop()
  const seq = generation
  busy.value = true
  feedback.value = ''
  try {
    const reply = await call('begin', { appId: appId.value.trim(), secret: secret.value.trim() })
    if (seq === generation) update(reply)
  } catch (e) { showError(e) }
  finally { secret.value = ''; busy.value = false }
}
async function clear() {
  if (busy.value) return
  busy.value = true
  try {
    if (account.value) await ElMessageBox.confirm('将从当前个人 Worker 删除发送凭证和本人绑定。','解绑飞书',{confirmButtonText:'解绑',cancelButtonText:'取消'})
    update(await call('clear'))
    feedback.value = ''
  } catch (e) { if (e instanceof Error) showError(e) }
  finally { busy.value = false }
}
onMounted(check)
onUnmounted(() => { stop(); clearInterval(clock) })
</script>

<template>
  <section class="personal-feishu">
    <p v-if="local" class="note">本机预览期间，休眠或关闭预览窗口会暂停推送。</p>
    <template v-if="!ready">
      <el-button v-if="feedback" :loading="refreshing" @click="check()">重新读取绑定</el-button>
      <span v-else role="status">正在读取飞书绑定…</span>
    </template>
    <template v-else-if="view==='account'">
      <div v-if="account" class="summary">
        <el-icon><User/></el-icon>
        <div><strong>{{account}}</strong><small>推送到本人飞书</small></div>
        <el-switch :model-value="enabled" aria-label="飞书推送开关" :disabled="busy" @change="setEnabled"/>
      </div>
      <div class="columns">
        <div v-if="account" class="account-links">
          <button @click="emit('navigate','task')">
            <el-icon><Calendar/></el-icon>
            <span><strong>定时推送</strong>
              <small v-if="scheduled">下次检查 {{stamp(daily.next)}}（北京时间）</small>
              <small v-else>{{daily ? '已暂停' : '未设置'}}</small>
            </span>
            <el-icon><ArrowRight/></el-icon>
          </button>
          <button @click="emit('navigate','preview')">
            <el-icon><Picture/></el-icon>
            <span><strong>试发预览</strong><small>查看汇总卡片</small></span>
            <el-icon><ArrowRight/></el-icon>
          </button>
          <el-button text type="danger" :disabled="busy" @click="clear">解绑飞书</el-button>
        </div>
        <div v-else-if="authUrl">
          <strong>用飞书扫码确认本人身份</strong>
          <img v-if="remaining" class="device-qr" :src="qr" alt="飞书设备授权二维码"/>
          <div>用户码　<code>{{userCode}}</code></div>
          <p>请核对用户码，仅授权本人发起的请求。剩余 {{remaining}} 秒。</p>
          <a :href="authUrl" target="_blank" rel="noopener noreferrer">在浏览器打开授权页 <el-icon><TopRight/></el-icon></a>
          <el-button @click="clear" :disabled="busy">取消授权</el-button>
        </div>
        <form v-else @submit.prevent="begin">
          <label>App ID<el-input v-model="appId" placeholder="cli_…" autocomplete="off"/></label>
          <label>App Secret<el-input v-model="secret" placeholder="输入应用密钥" type="password" autocomplete="off"/></label>
          <el-button type="primary" native-type="submit" :loading="busy" :disabled="!appId.trim()||!secret.trim()">
            获取授权二维码
          </el-button>
        </form>
        <aside class="side">
          <div class="line">
            <strong>应用身份权限</strong>
            <a href="https://open.feishu.cn/app" target="_blank" rel="noopener noreferrer">开发者后台 <el-icon><TopRight/></el-icon></a>
          </div>
          <p>发送消息 <code>im:message:send_as_bot</code><br/>上传封面 <code>im:resource:upload</code> 或 <code>im:resource</code></p>
          <small>开通应用身份权限后，发布新版本。</small>
          <div class="location"><strong>凭证保存在个人 Worker</strong><small>{{origin}}</small></div>
        </aside>
      </div>
    </template>
    <div v-else-if="!account || !enabled" class="summary">
      <el-icon><Bell/></el-icon>
      <strong>{{account ? '飞书推送已关闭' : '尚未绑定飞书'}}</strong>
      <el-button @click="emit('navigate','account')">前往飞书绑定</el-button>
    </div>
    <template v-else-if="view==='task'">
      <div class="summary">
        <el-icon><Bell/></el-icon>
        <div><strong>定时任务</strong><small>收件人　{{account}}</small></div>
        <small v-if="modified" class="unsaved">待保存</small>
        <el-switch v-model="running" :disabled="busy" aria-label="定时任务开关"/>
      </div>
      <div class="columns">
        <div class="editor">
          <div class="line"><strong>推送频率</strong><small>北京时间</small></div>
          <div class="frequency">
            <el-select v-model="interval" aria-label="推送频率" :disabled="busy">
              <el-option :value="0" label="每日定时"/>
              <el-option v-for="n in [5,15,30,60,120,360]" :key="n" :value="n"
                :label="'每 '+(n<60?n+' 分钟':n/60+' 小时')"/>
            </el-select>
            <el-select v-if="!interval" v-model="time" filterable aria-label="每日通知时间（北京时间）" :disabled="busy">
              <el-option v-for="t in times" :key="t" :value="t" :label="t"/>
            </el-select>
          </div>
          <template v-if="pushOptions">
            <template v-if="!sourceLimits">
              <strong>推送范围</strong>
              <el-radio-group v-model="mode" aria-label="推送范围" :disabled="busy">
                <el-radio value="all">全部新增</el-radio>
                <el-radio value="latest">每个来源最新一条</el-radio>
              </el-radio-group>
              <small>升级个人 Worker 后，可以为每个订阅单独设置推送条数。</small>
            </template>
            <div class="line cover-setting">
              <strong>附带封面</strong>
              <el-switch v-model="covers" :disabled="busy" aria-label="定时推送附带封面"/>
            </div>
            <small v-if="covers">每张卡片最多 15 张封面。</small>
          </template>
          <p v-else class="note">当前 Worker 每个来源只发最新一条。升级后可推送全部新增和封面。</p>
          <section class="sources">
            <div class="line">
              <strong>{{sourceLimits ? '订阅与推送条数' : '推送来源'}}</strong>
              <small>已选 {{selected.length}} / {{sources.length}}</small>
            </div>
            <small v-if="sourceLimits">留空推送全部新增，超出上限的旧文不补发。</small>
            <div v-for="group in groups" :key="group.name" class="push-group">
              <div v-if="group.name!=='AIBase'" class="line">
                <el-checkbox :model-value="group.all" :indeterminate="!!group.count && !group.all" :disabled="busy"
                  @change="selectGroup(group,$event)">{{group.name}}</el-checkbox>
                <small>{{group.count}} / {{group.items.length}}</small>
              </div>
              <div v-for="s in group.items" :key="s.id" class="line subscription" :class="{nested:group.name!=='AIBase'}">
                <el-checkbox v-model="chosen" :value="s.id" :disabled="busy">{{s.name}}</el-checkbox>
                <div v-if="sourceLimits && chosen.includes(s.id)" class="count">
                  <el-input-number v-model="limits[s.id]" :min="1" :max="maxPerSource" :precision="0"
                    :value-on-clear="null" :aria-label="s.name + '每轮最多推送条数'" :disabled="busy" placeholder="全部"/>
                  <span>条</span>
                </div>
              </div>
            </div>
            <el-button v-if="!groups.length" @click="emit('subscribe')">添加订阅</el-button>
            <small v-else-if="!selected.length && running">至少选择一个来源才能开启任务。</small>
          </section>
        </div>
        <aside class="side">
          <div class="line">
            <strong>任务记录</strong>
            <el-button :icon="Refresh" text :disabled="busy" :loading="refreshing" aria-label="刷新任务记录" @click="check(true)">刷新</el-button>
          </div>
          <div class="next">
            <small>下次检查（北京时间）</small>
            <b v-if="scheduled">{{stamp(daily.next)}}</b>
            <b v-else>{{daily ? '已暂停' : '未开启'}}</b>
          </div>
          <div v-if="daily?.last" class="last" role="status">
            <small>上次执行　{{stamp(daily.last)}}</small>{{daily.result}}
            <el-button v-if="daily.hasDetails" type="primary" link :loading="loadingDetails" @click="showDetails">
              查看最近一次推送明细
            </el-button>
          </div>
          <el-dialog append-to-body v-model="detailsVisible" title="最近一次推送明细" width="min(640px,92vw)" destroy-on-close>
            <small>仅显示仍在订阅索引中的资讯，共 {{details.length}} 条。</small>
            <div class="delivery-details">
              <a v-for="row in details" :key="row.canonicalUrl" :href="row.canonicalUrl" target="_blank" rel="noopener noreferrer">
                <small>{{row.source || 'AIBase'}} · {{formatLogTime(row.publishTime.replace('T',' '))}}</small>{{row.originTitle}}
              </a>
            </div>
          </el-dialog>
          <p v-if="daily && !daily.sources">当前为旧版每日通知，保存后按所选来源推送。</p>
          <small>仅推送开启后的新增资讯。</small>
        </aside>
      </div>
      <div class="actions">
        <small v-if="sourceLimits && selected.length" class="total" aria-live="polite">
          每轮 1 张卡片<span v-if="totalLimit">最多 {{totalLimit}} 条</span>
        </small>
        <el-button :disabled="busy" @click="emit('navigate','preview')">试发预览</el-button>
        <el-button type="primary" :loading="busy" :disabled="!canSave" @click="schedule">
          {{daily && !running && !selected.length ? '关闭任务' : '保存任务'}}
        </el-button>
      </div>
    </template>
    <p v-else-if="view==='preview' && !singleDigest">请升级个人 Worker 后再试发汇总卡片。</p>
    <FeishuPreview v-else-if="view==='preview'" v-model:covers="previewCovers" :account="account" :call="call" :layout="digestLayout"
      :items="previewItems" :selected="selected" :sources="sources" @task="emit('navigate','task')" @expired="check()"/>
    <p v-if="feedback" role="alert" class="failure">{{feedback}}</p>
  </section>
</template>

<style scoped>
.personal-feishu {overflow-wrap:anywhere}
.personal-feishu small {display:block;color:var(--secondary);font-size:13px;line-height:1.6}
.personal-feishu .note {margin:0 0 16px}
.personal-feishu .failure {color:var(--el-color-danger)}
.personal-feishu :deep(.el-button--primary) {
  --el-button-hover-bg-color:color-mix(in srgb,var(--el-button-bg-color) 90%,var(--ink));
  --el-button-hover-text-color:var(--el-button-text-color);
  --el-button-border-color:transparent;
  --el-button-hover-border-color:transparent
}
.personal-feishu a {color:var(--accent);font-size:13px;gap:3px}
.summary,.line,.actions,.frequency,.account-links>button:not(.el-button) {display:flex;align-items:center;gap:12px}
.line {justify-content:space-between}
.summary {background:var(--news-hover);border-radius:12px;padding:16px 18px}
.summary>div {min-width:0}
.summary strong {font-size:16px}
.summary .unsaved {color:var(--accent);white-space:nowrap}
.summary>:last-child {margin-left:auto}
.summary>.el-icon {font-size:20px;color:var(--accent);background:var(--paper);padding:10px;width:40px;height:40px;border-radius:50%}
.summary>.el-icon svg {width:1em;height:1em}
.columns {display:grid;grid-template-columns:minmax(0,1fr) minmax(245px,36%);gap:6%;align-items:start;margin:24px 0}
.side {border:1px solid var(--rule);padding:16px 18px;border-radius:12px}
.side .line .el-button {color:var(--accent);height:24px;padding:0 4px}
.side p {margin:12px 0;line-height:2}
.side code {color:var(--ink);user-select:all;font-size:13px}
.location,.sources,.last {border-top:1px solid var(--rule);margin-top:20px;padding-top:16px}
.location small,.summary small {margin-top:3px}
.next,.last {margin:16px 0}
.last small {margin-bottom:6px}
.last .el-button {display:block;margin-top:8px}
.delivery-details {max-height:55vh;overflow:auto;margin-top:8px}
.delivery-details a {display:block;padding:10px 0;border-top:1px solid var(--rule);overflow-wrap:anywhere}
.next b {display:block;font-size:22px;font-variant-numeric:tabular-nums;font-weight:600}
.frequency {margin:10px 0 22px}
.frequency .el-select {width:calc(50% - 6px)}
.editor .el-radio-group {display:flex;margin:6px 0;gap:0 22px}
.editor .el-radio {margin:0}
.cover-setting {margin:16px 0 2px}
.push-group {padding:8px 0;border-bottom:1px solid var(--rule)}
.push-group:last-child {border:0}
.sources>.line {margin-bottom:6px}
.subscription {min-height:40px}
.subscription.nested {padding-left:22px}
.subscription .el-checkbox {margin:0;height:auto;min-height:32px;white-space:normal;min-width:0}
.subscription :deep(.el-checkbox__label) {overflow-wrap:anywhere}
.count {display:flex;align-items:center;gap:8px;flex-shrink:0;color:var(--secondary);font-size:13px}
.count .el-input-number {width:122px}
.count :deep(.el-input__inner::placeholder) {color:var(--secondary)}
.actions .total {margin-right:auto}
.actions .total span {display:inline-block;white-space:nowrap}
.actions .total span::before {content:'·';margin:0 5px}
.actions {position:sticky;bottom:0;justify-content:flex-end;background:var(--paper);border-top:1px solid var(--rule);padding:14px 0;z-index:2}
.actions .el-button {margin:0}
.account-links>button:not(.el-button) {width:100%;text-align:left;border-bottom:1px solid var(--rule);padding:16px 8px}
.account-links>button:not(.el-button):hover {background:var(--news-hover)}
.account-links .el-icon:last-child {margin-left:auto}
.account-links .el-button {margin-top:14px}
.device-qr {display:block;width:200px;max-width:100%;height:auto;margin:12px 0;image-rendering:pixelated}
form label {display:block;margin-bottom:18px}
form .el-input {margin-top:6px}
@media(max-width:765px) {
  .actions {gap:8px;flex-wrap:wrap}
  .actions .total {flex:1;min-width:90px}
  .actions .total span {display:block}
  .actions .total span::before {display:none}
  .subscription.nested {padding-left:14px}
  .count .el-input-number {width:112px}
  .columns {grid-template-columns:minmax(0,1fr);gap:18px}
  .summary {padding:12px}
  .side {padding:14px}
}
</style>
