<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { Plus, Refresh, Check } from '@element-plus/icons-vue'
import { confirmAction } from '@/views/newsAdmin/newsNotify'
import ModelPicker from './ModelPicker.vue'
import type { ModelManager, ModelProfile } from './useModels'

const props = defineProps<{ models: ModelManager; analyzing: boolean }>()
const disabled = computed(() => props.analyzing || props.models.busy)
const visible = ref(false)
const original = ref<ModelProfile>()
const form = reactive({ name: '', model: '', endpoint: '', apiKey: '' })
const pending = ref<'test' | 'save'>()
const keepKey = computed(() => !!original.value && original.value.endpoint === form.endpoint.trim())
const valid = computed(() => form.endpoint.trim() && form.model.trim() && (keepKey.value || form.apiKey.trim()))

function edit(item?: ModelProfile) {
  original.value = item
  const source = item ?? props.models.legacy
  form.name = item?.name || ''
  form.model = source?.model || ''
  form.endpoint = source?.endpoint || ''
  form.apiKey = ''
  visible.value = true
}

async function submit(intent: 'test' | 'save') {
  if (!valid.value || disabled.value) return
  pending.value = intent
  const success = await props.models.change(intent, {
    ...form, id: original.value?.id, revision: original.value?.revision
  })
  pending.value = undefined
  if (success && intent === 'save') {
    form.apiKey = ''
    visible.value = false
  }
}

async function remove(item: ModelProfile) {
  const selected = item.id === props.models.active
  const confirmed = await confirmAction({
    title: '删除模型配置？',
    message: '将从本机删除「' + item.name + '」及其密钥。' + (selected ? '请重新选择模型后再进行分析。' : ''),
    confirmText: '删除',
    danger: true
  })
  if (confirmed) await props.models.change('remove', { id: item.id, revision: item.revision })
}
</script>

<template>
  <section class="model-settings">
    <div class="row">
      <strong>默认模型</strong>
      <ModelPicker class="picker" :models="models" :disabled="analyzing" />
      <el-button :icon="Refresh" :disabled="disabled" @click="models.refresh">刷新模型</el-button>
    </div>
    <p v-if="models.failed" role="alert">未能读取本机配置。请检查系统权限后点击「刷新模型」。</p>
    <template v-else-if="models.state">
      <p v-if="models.active && !models.label" role="alert">{{ models.following ? 'DSH 默认模型' : '上次选择的模型' }}不可用，请刷新或重新选择。</p>
      <div class="row heading-row">
        <strong>自定义 API</strong>
        <el-button :icon="Plus" :disabled="disabled" @click="edit()">添加模型</el-button>
      </div>
      <p v-if="models.legacy">已保留上次填写的地址和模型 ID。点击「添加模型」，补填一次 API Key 即可使用。</p>
      <p v-else-if="!models.profiles.length">支持兼容 Chat Completions 的 API。</p>
      <div v-for="item in models.profiles" :key="item.id" class="row saved-model">
        <div class="details">
          <strong>{{ item.name }}</strong>
          <small>{{ item.model }} · {{ item.endpoint }}</small>
        </div>
        <div class="actions">
          <span v-if="item.id === models.active" class="current"><el-icon><Check /></el-icon>使用中</span>
          <el-button v-else link class="choose" :disabled="disabled" @click="models.select(item.id)">使用</el-button>
          <el-button link :disabled="disabled" @click="edit(item)">编辑</el-button>
          <el-button link type="danger" :disabled="disabled" @click="remove(item)">删除</el-button>
        </div>
      </div>
      <p v-if="models.state.persistent">密钥仅在本机加密保存。</p>
      <p v-else role="status">当前系统未启用安全存储，自定义配置仅在本次 DSH 运行期间有效。</p>
    </template>
    <el-dialog
      v-model="visible"
      :title="original ? '编辑自定义模型' : '添加自定义模型'"
      width="min(500px, 94vw)"
      top="6vh"
      append-to-body
      destroy-on-close
      :close-on-click-modal="false"
      :close-on-press-escape="!pending"
      :show-close="!pending"
      @closed="form.apiKey = ''"
    >
      <form class="model-form" @submit.prevent="submit('save')">
        <label>配置名称
          <el-input v-model="form.name" :disabled="disabled" :maxlength="80" placeholder="可选，默认使用模型 ID" />
        </label>
        <label>API 地址
          <el-input v-model="form.endpoint" :disabled="disabled" :maxlength="2048" placeholder="https://api.example.com/v1"
            autocomplete="off" @input="form.apiKey = ''" />
        </label>
        <label>模型 ID
          <el-input v-model="form.model" :disabled="disabled" :maxlength="255" placeholder="服务商提供的模型 ID" />
        </label>
        <label>API Key
          <el-input v-model="form.apiKey" type="password" :disabled="disabled" autocomplete="new-password"
            :placeholder="keepKey ? '已保存，留空沿用原密钥' : '填写此地址对应的 API Key'" />
        </label>
        <small v-if="original && !keepKey">API 地址已更改，需要重新填写密钥。</small>
        <small>支持 Chat Completions。正文和问题会发往该 API，测试可能产生费用。</small>
        <div class="actions">
          <el-button :loading="pending === 'test'" :disabled="disabled || !valid" @click="submit('test')">测试连接</el-button>
          <el-button :disabled="disabled" @click="visible = false">取消</el-button>
          <el-button type="primary" native-type="submit" :disabled="disabled || !valid" :loading="pending === 'save'">
            {{ original ? '保存修改' : '保存并使用' }}
          </el-button>
        </div>
      </form>
    </el-dialog>
  </section>
</template>

<style scoped>
.row, .actions, .current {
  display: flex;
  align-items: center;
  gap: 12px;
}
.row, .actions {
  flex-wrap: wrap;
}
.row {
  justify-content: space-between;
}
.picker {
  flex: 1;
  min-width: 180px;
}
.heading-row {
  margin-top: 32px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--rule);
}
.saved-model {
  padding: 16px 0;
  border-bottom: 1px solid var(--rule);
}
.details {
  min-width: 0;
  overflow-wrap: anywhere;
  flex: 1 1 240px;
}
.actions :deep(.el-button + .el-button) {
  margin-left: 0;
}
.current {
  gap: 4px;
  font-size: 14px;
}
.current, .actions .choose {
  color: var(--accent);
}
.model-settings p, .details small, .model-form small {
  display: block;
  font-size: 13px;
  line-height: 1.6;
  color: var(--news-secondary);
}
.details small {
  margin-top: 4px;
}
.model-form, .model-form label {
  display: grid;
  gap: 6px;
  margin: 0;
}
.model-form {
  gap: 16px;
}
.model-form .actions {
  justify-content: flex-end;
}
.model-form .actions > :first-child {
  margin-right: auto;
}
@media (max-width: 480px) {
  .picker {
    flex-basis: 100%;
    order: 1;
  }
  .model-form .actions {
    gap: 6px;
  }
  .model-form .el-button {
    padding-inline: 9px;
  }
}
</style>
