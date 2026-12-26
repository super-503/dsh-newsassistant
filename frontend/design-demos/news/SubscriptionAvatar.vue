<script setup lang="ts">
import { computed, ref } from 'vue'
import NewsSourceAvatar from '@/views/newsAdmin/components/NewsSourceAvatar.vue'
import ChannelIcon from './ChannelIcon.vue'
import { accountAvatar } from '../../../worker/catalog.js'

const props = defineProps<{
  source: { key: string; name: string; avatarUrl?: string }
  channel: string
}>()
const failed = ref<string>()
const image = computed(() => accountAvatar(props.channel, props.source.avatarUrl))
const available = computed(() => image.value && image.value !== failed.value)

// 缺图账号按渠道和来源编号生成固定的配色与图案。
const symbol = computed(() => {
  const id = props.channel + ':' + props.source.key
  let seed = 0
  for (const c of id) seed = (seed * 31 + c.charCodeAt(0)) >>> 0
  const count = 3 + seed % 4
  const hue = seed % 360
  const shapes = Array.from({ length: count }, (_, i) => {
    const angle = i * 360 / count
    if (seed % 3 === 0) return `<circle cx="20" cy="20" r="${14 - i * 12 / count}"/>`
    if (seed % 3 === 1) return `<path d="M20 7Q34 7 28 22" transform="rotate(${angle} 20 20)"/>`
    return `<ellipse cx="20" cy="14" rx="${4 + seed % 6}" ry="8" transform="rotate(${angle} 20 20)"/>`
  })
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">
    <rect width="40" height="40" fill="hsl(${hue}, 42%, 43%)"/>
    <g fill="none" stroke="white" stroke-width="1.8" transform="rotate(${seed % 180} 20 20)">${shapes.join('')}</g>
  </svg>`
  return 'data:image/svg+xml,' + encodeURIComponent(svg)
})
</script>

<template>
  <ChannelIcon v-if="channel === 'ai'" :channel="channel" />
  <NewsSourceAvatar
    v-else
    :name="source.name"
    :src="available ? image : symbol"
    @error.capture="failed = image"
  />
</template>
