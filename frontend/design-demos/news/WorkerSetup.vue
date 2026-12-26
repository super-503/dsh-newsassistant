<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { Download, Monitor, TopRight } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import { mac, windows } from './worker-guide/platform'
const prompts = {
  idle: '',
  confirm: '请在 Windows 桌面确认启动。',
  deploying: '请在部署窗口完成 Cloudflare 授权。部署成功后，资讯助手会自动连接。',
  connecting: '正在验证并加密保存连接信息…',
  connected: '已连接个人 Worker。',
  existing: '已找到原服务，请填写原访问密钥。',
  failed: '自动连接未成功，地址已填好。请保留部署窗口，使用其中的密钥重试。',
  stopped: '未收到部署结果，请查看部署窗口的提示。'
}
type Stage = keyof typeof prompts
const props = defineProps<{
  connected?: boolean
  call?: (action: 'setup', options: { intent: 'deploy' | 'status' }) => Promise<{ stage: Stage; address?: string }>
}>()
const emit = defineEmits<{ busy: [boolean]; address: [string]; connected: [string] }>()
const stage = ref<Stage>('idle')
const checking = ref(false)
const busy = computed(() => ['confirm', 'deploying', 'connecting'].includes(stage.value))
let timer: number | undefined
let disposed = false

async function check(intent: 'deploy' | 'status') {
  if (!props.call || checking.value) return
  checking.value = true
  if (intent === 'deploy') {
    stage.value = 'confirm'
    emit('busy', true)
  }
  try {
    const result = await props.call('setup', { intent })
    if (disposed) return
    stage.value = result.stage
    if (result.address) emit('address', result.address)
    if (busy.value) timer = window.setTimeout(() => check('status'), 1500)
    if (result.stage === 'connected' && result.address) emit('connected', result.address)
  } catch (error) {
    stage.value = 'idle'
    ElMessage.error(error instanceof Error ? error.message : '请查看部署窗口的提示')
  } finally {
    checking.value = false
    if (!disposed) emit('busy', busy.value)
  }
}

onMounted(() => {
  if (windows && !props.connected) check('status')
})
onUnmounted(() => {
  disposed = true
  window.clearTimeout(timer)
})
</script>

<template>
  <section class="setup">
    <template v-if="!connected">
      <h3>首次使用</h3>
      <p>
        <template v-if="windows">部署后自动连接。</template>
        <a href="https://dash.cloudflare.com/sign-up" target="_blank" rel="noopener noreferrer">
          注册 Cloudflare 账号<el-icon><TopRight /></el-icon>
        </a>
      </p>
    </template>
    <div class="actions">
      <el-button v-if="windows && !connected" :icon="Monitor" :disabled="checking" :loading="busy" @click="check('deploy')">
        {{ busy ? '部署并连接中' : '一键部署 Worker' }}
      </el-button>
      <a href="./personal-worker.zip" download="personal-worker.zip">
        <el-icon><Download /></el-icon>下载 Worker 压缩包
      </a>
      <small v-if="connected">{{ windows ? '升级时请解压后运行「升级服务.cmd」' : '升级步骤见「Worker 部署教程 → 常见问题」' }}</small>
    </div>
    <p v-if="prompts[stage]" role="status">{{ prompts[stage] }}</p>
    <p v-else-if="!connected && !windows">{{ mac ? 'macOS' : '当前系统' }} 用户请下载并解压，按「Worker 部署教程 → 手动部署」操作。</p>
  </section>
</template>

<style scoped>
.setup {
  padding: 16px 0;
  border-bottom: 1px solid var(--rule);
}

.setup h3 {
  margin: 0;
}

.setup p {
  margin: 8px 0;
}

.setup a {
  color: var(--accent);
  gap: 4px;
}

.setup a:hover {
  text-decoration: underline;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 16px;
}

.actions small {
  color: var(--secondary);
}
</style>
