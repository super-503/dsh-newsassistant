<script setup>
import {computed} from 'vue'

const props=defineProps({name:String,rule:Object,fields:Array})
const emit=defineEmits(['change','remove'])
const rule=computed(()=>props.rule || {})
const defaults=computed(()=>props.fields.filter(f=>f.enabled).map(f=>f.name))
function toggleField(name,checked){
  const names=new Set(rule.value.names || [])
  if (checked) names.add(name)
  else names.delete(name)
  emit('change',{names:[...names]})
}
</script>

<template>
  <details class="source-rule">
    <summary>
      <strong><slot />{{name}}</strong>
      <small>{{rule.override?(rule.names.length?rule.names.length+' 个字段':'不分析'):'全局字段'}}{{rule.auto?' · 自动分析':''}}</small>
      <span>设置</span>
    </summary>
    <div class="controls">
      <label>沿用全局字段
        <el-switch :model-value="!rule.override" aria-label="沿用全局字段"
          @change="v=>emit('change',{override:!v,names:rule.names || defaults})"/>
      </label>
      <div v-if="rule.override" class="choices">
        <el-checkbox v-for="f in fields" :key="f.name" :model-value="rule.names.includes(f.name)"
          @change="v=>toggleField(f.name,v)">{{f.name}}</el-checkbox>
      </div>
      <label>打开时自动分析
        <el-switch :model-value="!!rule.auto" aria-label="打开时自动分析" @change="emit('change',{auto:$event})"/>
      </label>
      <button class="link" @click="emit('remove')">取消订阅</button>
    </div>
  </details>
</template>

<style scoped>
.source-rule{border-bottom:1px solid var(--rule)}
summary,label{display:flex;align-items:center;gap:12px;cursor:pointer;min-height:52px}
summary::-webkit-details-marker{display:none}
summary strong{flex:1;overflow-wrap:anywhere}
summary small{font-size:13px;color:var(--secondary)}
summary span{color:var(--accent)}
summary span:after{content:"";display:inline-block;width:6px;height:6px;border:solid currentColor;border-width:0 1px 1px 0;transform:rotate(45deg);margin:0 4px 3px 9px}
details[open] summary span:after{transform:rotate(225deg);margin-bottom:0}
.controls{background:var(--soft);padding:4px 16px 14px;margin-bottom:12px;border-radius:8px}
label{justify-content:space-between;min-height:42px}
.choices{display:flex;flex-wrap:wrap}
</style>
