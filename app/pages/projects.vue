<script setup lang="ts">
/**
 * 兼容旧版 /projects?view=... 入口：统一分发至收敛后的唯一业务页面，避免重复入口与旧提醒断链。
 */
const route = useRoute()

function resolveTarget() {
  const view = typeof route.query.view === 'string' ? route.query.view : ''
  const wo = typeof route.query.wo === 'string' && route.query.wo ? route.query.wo : undefined
  if (view === 'schedule') return { path: '/plan', query: { tab: 'schedule' } }
  if (view === 'review') return { path: '/plan', query: { tab: 'review' } }
  if (view === 'delivery' || view === 'focus') return { path: '/delivery', query: wo ? { wo } : undefined }
  if (view === 'coordination' || view === 'blocks') return { path: '/risks', query: { tab: 'issues' } }
  if (view === 'reports') return { path: '/reports' }
  if (view === 'missing') return { path: '/board', query: { view: 'follow' } }
  if (wo) return { path: `/wo/${encodeURIComponent(wo)}` }
  return { path: '/board' }
}

await navigateTo(resolveTarget(), { replace: true })
</script>

<template>
  <div />
</template>
