<script setup lang="ts">
import GuideDialog from './GuideDialog.vue'
import app from './feishu-guide/app.md?raw'
import bind from './feishu-guide/bind.md?raw'
import push from './feishu-guide/push.md?raw'
import faq from './feishu-guide/faq.md?raw'

defineProps<{ section: string }>()
const guides = [
  { title: '创建机器人', source: app },
  { title: '扫码绑定', source: bind },
  { title: '试发与定时', source: push },
  { title: '常见问题', source: faq }
]
</script>

<template>
  <GuideDialog
    button="飞书机器人接入教程"
    title="用飞书机器人接收个人资讯"
    :guides="guides"
    :initial-tab="section === 'account' ? 0 : 2"
    :step-count="3"
  />
</template>
