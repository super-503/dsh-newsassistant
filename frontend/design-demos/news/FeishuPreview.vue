<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ElMessage, ElMessageBox, ElOption, ElSelect } from 'element-plus'
import { Promotion, VideoPlay } from '@element-plus/icons-vue'
import { formatLogTime } from '@/views/newsAdmin/components/newsFormat'
import { post } from '@/axios/request'
import { biliPlayerUrl } from './channels.js'
import { testCardLimit } from '../../../worker/digest.js'

interface Source {
  id: string
  name: string
}
interface Article {
  id: string
  source: string
  title: string
  url: string
  time: string
  cover?: string
  detail?: string
}
interface PreviewItem extends Article {
  thumbnail?: string
  fields: { name: string; text: string }[]
}
interface Story extends Article {
  compact: boolean
  illustrated: boolean
  video: boolean
}
interface Digest {
  total: number
  images: number
  omitted: number
  groups: (Source & { shown: Story[]; items: Article[] })[]
}
interface Receipt {
  sent: boolean
  images: number
  skipped: number
  total: number
  omitted: number
  issue?: string
}
const props = defineProps<{
  account: string
  items: PreviewItem[]
  selected: string[]
  sources: Source[]
  layout: (items: Article[], sources: Source[]) => Digest
  call: {
    (action: 'send', input: object): Promise<Receipt>
    (action: 'checkCovers', input: object): Promise<{ checked: number; recovered?: number; issues: { url: string; reason: string }[] }>
  }
}>()
const emit = defineEmits<{ task: []; expired: [] }>()
const covers = defineModel<boolean>('covers', { required: true })
const source = ref('all')
const includeAnalysis = ref(false)
const failedImages = ref(new Set<string>())
const localImages = ref(new Map<string, string>())
const readingImages = ref(new Set<string>())
const discovered = ref(new Map<string, string>())
const loadingCovers = ref(false)
const checking = ref(false)
const issues = ref(new Map<string, string>())
const media = ref<Story>()
const previewOpen = ref(false)
const busy = ref(false)
const feedback = ref('')
const warning = ref(false)
const options = computed(() => props.sources.filter(s => props.selected.includes(s.id)))
const selectedSources = computed(() => options.value
  .filter(s => source.value === 'all' || s.id === source.value)
  .map(({ id, name }) => ({ id, name })))
const matching = computed(() => props.items.filter(item => selectedSources.value.some(s => s.id === item.id)))
const articles = computed(() => matching.value.slice(0, testCardLimit))
const hasAnalysis = computed(() => articles.value.some(item => item.fields.length))
const thumbnails = computed(() => new Map(articles.value.map(item => {
  const cover = item.thumbnail || item.cover || discovered.value.get(item.url)
  return [item.url, cover && (localImages.value.get(cover) || cover)]
})))
const showThumbnail = (item: Story) => item.illustrated && !!thumbnails.value.get(item.url) && !failedImages.value.has(item.url)
const content = computed(() => ({
  sources: selectedSources.value,
  items: articles.value.map(({ id, source, title, time, url, cover, fields }) => ({
    id, source, title, time, url,
    cover: covers.value ? cover || discovered.value.get(url) : undefined,
    detail: includeAnalysis.value && fields.length ? fields.map(f => f.name + '　' + f.text).join('\n') : undefined
  }))
}))
const digest = computed(() => props.layout(content.value.items, content.value.sources))
const visibleCovers = computed(() => digest.value.groups.reduce((count, group) => count + group.shown.filter(showThumbnail).length, 0))

function preview(item: Story) {
  media.value = item
  previewOpen.value = true
}

// 本机预览的图片数据只用于显示，发卡时仍使用公开封面链接。
async function retryImage({ url, cover }: Story) {
  if (!cover || thumbnails.value.get(url) !== cover) {
    failedImages.value.add(url)
    return
  }
  const pending = readingImages.value
  if (pending.has(url)) return
  pending.add(url)
  try {
    const result = await post<string>('./image', { url: cover })
    if (pending !== readingImages.value || thumbnails.value.get(url) !== cover) return
    const data = 'data' in result && result.data.data
    if (typeof data === 'string' && data.startsWith('data:image/')) localImages.value.set(cover, data)
    else failedImages.value.add(url)
  } finally {
    pending.delete(url)
  }
}

watch([articles, covers], async ([items, enabled], _, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  failedImages.value.clear()
  readingImages.value = new Set()
  localImages.value.clear()
  const urls = items.filter(item => !item.cover && !discovered.value.has(item.url)).map(item => item.url)
  loadingCovers.value = enabled && urls.length > 0
  if (!loadingCovers.value) return
  try {
    const result = await post<{ url: string; cover: string }[]>('./covers', { urls })
    if (!current) return
    if ('data' in result) {
      for (const { url, cover } of result.data.data) discovered.value.set(url, cover)
    } else {
      ElMessage.warning('未能补充原文封面，仍可发送已有图片和标题')
    }
  } finally {
    if (current) loadingCovers.value = false
  }
}, { immediate: true })
let requestId: string
let lastBody = ''

watch(options, values => {
  if (!values.some(s => s.id === source.value)) source.value = 'all'
})
watch(content, () => {
  feedback.value = ''
  issues.value.clear()
})

async function checkCovers() {
  const current = digest.value
  const items = current.groups.flatMap(group => group.shown
    .filter(item => item.illustrated)
    .map(({ url, cover }) => ({ url, cover })))
  checking.value = true
  try {
    const result = await props.call('checkCovers', { items })
    if (current !== digest.value) return
    if (!Array.isArray(result.issues)) throw Error('请重新检查飞书绑定')
    issues.value = new Map(result.issues.map(item => [item.url, item.reason]))
    warning.value = issues.value.size > 0
    const recovered = result.recovered ? `，其中 ${result.recovered} 张由本机补齐` : ''
    feedback.value = `云端可读取 ${result.checked - issues.value.size} / ${result.checked} 张封面${recovered}。未发送消息。`
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '检查云端封面失败')
  } finally {
    checking.value = false
  }
}

async function send() {
  if (busy.value || !digest.value.total) return
  const payload = content.value
  const body = JSON.stringify(payload)
  const analysis = payload.items.some(item => item.detail) ? '，包含个人分析' : ''
  const account = props.account
  busy.value = true
  feedback.value = ''
  try {
    await ElMessageBox.confirm(
      '将 ' + digest.value.total + ' 条资讯汇总成一张卡片发给「' + account + '」' + analysis + '？',
      '试发到本人飞书', { confirmButtonText: '确认发送', cancelButtonText: '取消' }
    )
    if (account !== props.account || body !== JSON.stringify(content.value)) throw Error('预览内容已变化，请重新确认')
    if (body !== lastBody) {
      requestId = crypto.randomUUID()
      lastBody = body
    }
    const receipt = await props.call('send', { ...payload, uuid: requestId, confirm: true })
    if (!receipt.sent) {
      emit('expired')
      throw Error('授权已失效，请重新绑定')
    }
    lastBody = ''
    warning.value = !!receipt.skipped
    feedback.value = '飞书已接收 1 张汇总卡片，共 ' + receipt.total + ' 条资讯'
    if (receipt.images) feedback.value += '，含 ' + receipt.images + ' 张封面'
    if (receipt.omitted) feedback.value += '，' + receipt.omitted + ' 条仅计入统计'
    if (receipt.skipped) {
      feedback.value += '。' + receipt.skipped + ' 张封面未发送。' + (receipt.issue || '请检查图片权限和来源')
      ElMessage.warning(feedback.value)
    } else ElMessage.success(feedback.value)
  } catch (error) {
    if (error instanceof Error) {
      warning.value = true
      feedback.value = error.message
      ElMessage.error(error.message)
    }
  } finally { busy.value = false }
}
</script>

<template>
  <section class="test-layout">
    <div class="options">
      <small>收件人</small>
      <strong>{{ account }}</strong>
      <div class="row">
        <label for="test-source">试发来源</label>
        <button :disabled="busy" @click="emit('task')">调整来源和条数</button>
      </div>
      <el-select id="test-source" v-model="source" aria-label="试发来源" :disabled="busy">
        <el-option label="全部已选来源" value="all" />
        <el-option v-for="s in options" :key="s.id" :value="s.id" :label="s.name" />
      </el-select>
      <small v-if="matching.length > testCardLimit">本次试发取最新 {{ testCardLimit }} 条</small>
      <div class="row">
        <label for="test-cover">试发附带封面</label>
        <el-switch id="test-cover" v-model="covers" :disabled="busy" />
      </div>
      <div v-if="hasAnalysis" class="row">
        <label for="test-analysis">附带个人分析</label>
        <el-switch id="test-analysis" v-model="includeAnalysis" :disabled="busy" />
      </div>
      <small>试发不影响定时推送。</small>
      <el-button v-if="covers && digest.images" :loading="checking" :disabled="busy || loadingCovers" @click="checkCovers">
        检查云端封面
      </el-button>
      <small v-if="covers && digest.images">云端读取失败时，公开封面会在个人 Worker 暂存最多 36 小时。</small>
      <el-button type="primary" :icon="Promotion" :loading="busy" :disabled="!digest.total || loadingCovers || checking" @click="send">
        试发汇总卡片
      </el-button>
      <p v-if="feedback" role="status" :class="{ warning }">{{ feedback }}</p>
    </div>
    <div class="sample">
      <div class="preview">
        <h3>
          个人资讯
          <small v-if="digest.total">
            <span>共 {{ digest.total }} 条资讯</span> · {{ digest.groups.length }} 个订阅
            <template v-if="loadingCovers"> · 正在补充封面…</template>
            <template v-else-if="covers"> · {{ visibleCovers }} 张封面</template>
          </small>
        </h3>
        <div v-if="!digest.total" class="blank">
          <p>{{ selected.length ? '已选来源暂无同步的资讯' : '尚未选择推送来源' }}</p>
          <el-button @click="emit('task')">选择推送来源</el-button>
        </div>
        <template v-else>
          <article v-for="group in digest.groups" :key="group.id">
            <div class="source-heading">
              <strong>{{ group.name }}</strong>
              <small>{{ group.items.length }} 条</small>
            </div>
            <div v-for="item in group.shown" :key="item.url" class="story-link" :class="{ compact: item.compact }">
              <button v-if="showThumbnail(item) || (item.video && !item.compact)" class="artwork"
                :aria-label="(item.video ? '预览视频 ' : '放大封面 ') + item.title" @click="preview(item)">
                <img v-if="showThumbnail(item)" :src="thumbnails.get(item.url)" referrerpolicy="no-referrer" alt=""
                  :class="{ loading: readingImages.has(item.url) }" @error="retryImage(item)" />
                <el-icon v-if="item.video"><VideoPlay /></el-icon>
              </button>
              <a class="story-copy" :href="item.url" target="_blank" rel="noopener noreferrer">
                <span class="story-title">{{ item.title }}</span>
                <span v-if="item.detail" class="analysis">{{ item.detail }}</span>
                <span class="metadata">
                  <time>{{ formatLogTime(item.time) }}</time>
                  <span v-if="item.video" class="open-story"><el-icon><VideoPlay /></el-icon>在 B 站播放</span>
                  <span v-else-if="!item.compact" class="open-story">阅读原文 ↗</span>
                </span>
                <small v-if="failedImages.has(item.url)">本机未能加载封面</small>
                <small v-else-if="covers && !loadingCovers && !item.compact && !item.cover">未找到可用封面</small>
                <small v-if="issues.has(item.url)" class="warning">云端未能读取封面 · {{ issues.get(item.url) }}</small>
              </a>
            </div>
          </article>
          <p v-if="digest.omitted">单卡空间有限，另有 {{ digest.omitted }} 条仅计入统计。</p>
        </template>
      </div>
      <details v-if="digest.omitted" class="omitted">
        <summary>查看未列入卡片的 {{ digest.omitted }} 条资讯</summary>
        <template v-for="group in digest.groups" :key="group.id">
          <a v-for="item in group.items.slice(group.shown.length)" :key="item.url" :href="item.url"
            target="_blank" rel="noopener noreferrer">{{ group.name }} · {{ item.title }}</a>
        </template>
      </details>
    </div>
    <el-dialog v-model="previewOpen" :title="media?.title" width="min(800px, 94vw)" append-to-body destroy-on-close>
      <template v-if="media">
        <iframe v-if="media.video" class="media-player" :src="biliPlayerUrl(media.url)" title="哔哩哔哩视频播放器"
          allow="fullscreen; picture-in-picture" allowfullscreen referrerpolicy="no-referrer"></iframe>
        <img v-else class="media-image" :src="thumbnails.get(media.url)" :alt="media.title" referrerpolicy="no-referrer" />
      </template>
      <template #footer>
        <el-button tag="a" :href="media?.url" target="_blank" rel="noopener noreferrer">
          {{ media?.video ? '在 B 站播放' : '阅读原文' }}
        </el-button>
      </template>
    </el-dialog>
  </section>
</template>

<style scoped>
.test-layout {display:grid;grid-template-columns:minmax(220px,32%) minmax(0,1fr);gap:6%;align-items:start;overflow-wrap:anywhere}
.options {position:sticky;top:0}
.options strong {display:block;font-size:18px;margin:4px 0 24px}
.options small,.preview article small {display:block;color:var(--secondary);font-size:13px}
.options .row {margin:14px 0 8px}
.options .row button {font-size:13px;color:var(--accent)}
.options .el-button {width:100%;margin-top:24px;height:36px}
.options p {font-size:13px;color:var(--ink)}
.options .el-button+.el-button {margin:10px 0 0}
.options p.warning,.preview article small.warning {color:var(--el-color-danger)}
.row,.source-heading {display:flex;align-items:center;gap:10px}
.row {justify-content:space-between}
.sample .preview h3 {font-size:16px;background:color-mix(in srgb,var(--accent) 11%,var(--paper));color:var(--ink);gap:6px;flex-wrap:wrap}
.source-heading strong {font-size:16px;line-height:1.5}
.source-heading small {white-space:nowrap}
.preview article .story-link {display:flex;gap:15px;align-items:center;color:var(--ink);padding:12px 0;text-decoration:none}
.story-link:last-child {padding-bottom:0}
.story-link+.story-link {border-top:1px solid color-mix(in srgb,var(--rule) 68%,transparent)}
.story-link .artwork {position:relative;flex:0 0 28%;overflow:hidden;aspect-ratio:3/2;border-radius:7px;background:var(--news-hover)}
.artwork .el-icon {position:absolute;inset:0;margin:auto;color:white;background:#0009;border-radius:50%;font-size:32px}
.media-player {display:block;width:100%;aspect-ratio:16/9;border:0}
.media-image {display:block;margin:auto;max-width:100%;max-height:65dvh;object-fit:contain}
.artwork img {width:100%;height:100%;object-fit:cover;display:block}
.artwork img.loading {visibility:hidden}
.story-link .story-copy {flex:1;min-width:0;display:grid;gap:7px}
.story-title {font-size:15px;font-weight:600;line-height:1.5;text-wrap:pretty}
.story-link:hover .story-title,.omitted a:hover {color:var(--accent);text-decoration:underline;text-underline-offset:3px}
.metadata,.open-story {display:flex;align-items:center;flex-wrap:wrap;gap:4px}
.metadata {gap:6px 14px;font-size:12px;color:var(--secondary);font-variant-numeric:tabular-nums}
.open-story {color:var(--accent);font-size:13px}
.open-story .el-icon {font-size:16px}
.analysis {white-space:pre-line;font-size:13px;color:var(--secondary);line-height:1.6}
.preview article .story-link.compact {border:0;padding:4px 0}
.compact .story-copy {display:block}
.compact .story-title {font-size:14px;font-weight:400;color:var(--accent)}
.compact .metadata {display:inline-flex;margin-left:8px}
.compact .analysis {display:block}
.omitted {margin-top:16px;font-size:14px}
.omitted summary {cursor:pointer}
.omitted a {display:block;margin-top:8px}
.blank {padding:32px 16px;text-align:center}
.blank p {margin:0 0 14px}
@media(max-width:765px) {
  .test-layout {grid-template-columns:minmax(0,1fr);gap:20px}
  .options {position:static}
  .options strong {margin-bottom:12px}
  .options .el-button {margin-top:12px}
  .preview article .story-link {gap:10px}
  .story-title {font-size:14px}
  .story-copy {gap:4px}
  .metadata {gap:4px 8px}
}
</style>
