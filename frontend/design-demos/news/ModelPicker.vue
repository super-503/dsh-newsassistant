<script setup lang="ts">
import { ElSelect, ElOptionGroup, ElOption } from 'element-plus'
import { followDsh, type ModelManager } from './useModels'

defineProps<{ models: ModelManager; disabled: boolean }>()
</script>

<template>
  <el-select
    aria-label="当前模型"
    :title="models.label"
    :model-value="models.label ? models.active : ''"
    :disabled="disabled || models.busy || models.failed || !models.state"
    :placeholder="models.busy ? '正在加载模型' : '选择模型'"
    @change="models.select"
  >
    <el-option v-if="models.dshDefault" :value="followDsh" :label="'跟随 DSH · ' + (models.dshDefault.name || models.dshDefault.id)" />
    <el-option-group v-if="models.dshModels.length" label="DSH 已配置模型">
      <el-option
        v-for="item in models.dshModels"
        :key="models.dshId(item)"
        :value="models.dshId(item)"
        :label="models.dshLabel(item)"
        :title="item.provider + ' / ' + item.id"
      />
    </el-option-group>
    <el-option-group v-if="models.profiles.length" label="自定义 API">
      <el-option v-for="item in models.profiles" :key="item.id" :value="item.id" :label="item.name" />
    </el-option-group>
  </el-select>
</template>
