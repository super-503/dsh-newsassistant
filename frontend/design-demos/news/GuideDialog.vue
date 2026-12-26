<script setup lang="ts">
import { ref } from 'vue'
import { ElTabs, ElTabPane } from 'element-plus'
import { Reading } from '@element-plus/icons-vue'
import { marked } from 'marked'

const props = defineProps<{
  button: string
  title: string
  guides: { title: string; source: string }[]
  initialTab?: number
  stepCount?: number
  closeLabel?: string
}>()
const visible = ref(false)
const active = ref(0)

function open() {
  active.value = props.initialTab ?? 0
  visible.value = true
}
</script>

<template>
  <el-button text bg :icon="Reading" aria-haspopup="dialog" @click="open">
    {{ button }}
  </el-button>
  <el-dialog
    v-model="visible"
    :title="title"
    width="min(720px, 94vw)"
    top="5vh"
    append-to-body
    destroy-on-close
  >
    <el-tabs v-model="active">
      <el-tab-pane v-for="(guide, index) in guides" :key="guide.title" :name="index" :label="guide.title" lazy>
        <article class="guide" tabindex="0" :aria-label="guide.title" v-html="marked.parse(guide.source)" />
      </el-tab-pane>
    </el-tabs>
    <template #footer>
      <slot />
      <el-button @click="visible = false">{{ closeLabel || '关闭教程' }}</el-button>
      <el-button v-if="stepCount && active + 1 < stepCount" type="primary" @click="active++">
        下一步 · {{ guides[active + 1].title }}
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.guide {
  max-height: clamp(180px, 90dvh - 180px, 560px);
  overflow: auto;
  overscroll-behavior: contain;
  overflow-wrap: anywhere;
  padding-inline: 4px 12px;
  font: 14px/1.75 'Segoe UI', 'Microsoft YaHei UI', sans-serif;
  color: var(--news-secondary);
  scrollbar-width: thin;
}

.guide :deep(h3) {
  margin: 16px 0 4px;
  font-size: 16px;
  color: var(--news-ink);
}

.guide :deep(p) {
  margin: 4px 0;
}

.guide :deep(ol) {
  padding-left: 1.5em;
  margin: 8px 0;
}

.guide :deep(li) {
  margin-bottom: 6px;
}

.guide > :deep(:first-child) {
  margin-top: 0;
}

.guide :deep(strong) {
  color: var(--news-ink);
}

.guide :deep(a) {
  color: var(--news-link);
}

.guide :deep(code) {
  padding: 2px 5px;
  border-radius: 4px;
  color: var(--news-ink);
  background: var(--news-hover);
}

.guide :deep(pre) {
  margin: 8px 0;
  white-space: pre-wrap;
}

.guide :deep(pre code) {
  display: block;
  padding: 8px 12px;
}

.guide :deep(blockquote) {
  margin: 12px 0;
  padding-left: 12px;
  border-left: 3px solid var(--news-link);
}
</style>
