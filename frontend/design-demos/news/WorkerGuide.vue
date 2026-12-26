<script setup lang="ts">
import { Download } from '@element-plus/icons-vue'
import GuideDialog from './GuideDialog.vue'
import { windows } from './worker-guide/platform'
import wizard from './worker-guide/windows.md?raw'
import manual from './worker-guide/manual.md?raw'
import faq from './worker-guide/faq.md?raw'

const guides = [
  ...(windows ? [{ title: '一键部署', source: wizard }] : []),
  { title: '手动部署', source: manual },
  { title: '常见问题', source: faq }
]
</script>

<template>
  <GuideDialog button="Worker 部署教程" title="部署并连接个人 Worker" :guides="guides" close-label="返回服务连接">
    <el-button tag="a" href="./personal-worker.zip" download="personal-worker.zip" :icon="Download">
      下载部署包
    </el-button>
  </GuideDialog>
</template>
