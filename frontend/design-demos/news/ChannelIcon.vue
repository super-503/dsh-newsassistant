<script setup lang="ts">
defineProps<{ channel: string }>()
</script>

<template>
  <span class="channel-icon" :data-channel="channel" aria-hidden="true">
    <svg v-if="channel === 'ai'" viewBox="0 0 24 24">
      <path d="M10 3c1.4 6.7 2.7 8.1 9 9.5-6.3 1.4-7.6 2.8-9 9.5-1.4-6.7-2.7-8.1-9-9.5C7.3 11.1 8.6 9.7 10 3Z"/>
      <path d="M18.5 1c.7 3.2 1.3 3.8 4.5 4.5-3.2.7-3.8 1.3-4.5 4.5-.7-3.2-1.3-3.8-4.5-4.5 3.2-.7 3.8-1.3 4.5-4.5Z"/>
    </svg>
    <svg v-else-if="channel === 'wx'" viewBox="0 0 24 24" fill-rule="evenodd">
      <path d="M8.4 16.7 6 16.2 2.8 18l.8-3A6.7 6.7 0 0 1 1 9.8C1 6 4.7 3 9.2 3c4 0 7.3 2.3 8 5.5-5.5-.5-10 3.4-8.8 8.2ZM5.4 8a1 1 0 1 0 2 0 1 1 0 1 0-2 0Zm5.6 0a1 1 0 1 0 2 0 1 1 0 1 0-2 0Z"/>
      <path d="M16.2 9.7c3.8 0 6.8 2.5 6.8 5.6 0 1.7-.8 3.1-2.1 4.1l.6 2.4-2.7-1.4q-1.3.5-2.6.5c-3.8 0-6.8-2.5-6.8-5.6s3-5.6 6.8-5.6ZM13 14a.9.9 0 1 0 1.8 0 .9.9 0 1 0-1.8 0Zm4.6 0a.9.9 0 1 0 1.8 0 .9.9 0 1 0-1.8 0Z"/>
    </svg>
    <svg v-else-if="channel === 'bili'" viewBox="0 0 24 24">
      <g fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
        <rect x="2" y="7" width="20" height="14" rx="4"/>
        <path d="m6 2.5 4 4m8-4-4 4M8 12.5v3m8-3v3"/>
      </g>
    </svg>
  </span>
</template>

<style scoped>
.channel-icon {
  display: inline-grid;
  place-items: center;
  flex: none;
  width: 1em;
  height: 1em;
  font-size: 16px;
}
.channel-icon[data-channel="ai"] { color: var(--news-ai) }
.channel-icon[data-channel="wx"] { color: var(--news-wechat) }
.channel-icon[data-channel="bili"] { color: var(--news-bili) }
.channel-icon[data-channel="rss"] { color: var(--news-rss) }
.channel-icon[data-channel="rss"]::before {
  content: '';
  width: 100%;
  height: 100%;
  background: currentColor;
  mask: url('@/icons/svg/newsAdmin/rss.svg') center / 1.25em no-repeat;
}
.channel-icon[data-channel] svg {
  width: 1em;
  height: 1em;
  fill: currentColor;
  stroke: none;
}
</style>
