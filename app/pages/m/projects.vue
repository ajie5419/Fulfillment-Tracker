<script setup lang="ts">
/**
 * 手机端旧版 /m/projects 兼容跳转至收敛后的唯一页面。
 */
definePageMeta({ layout: 'mobile' })
const route = useRoute()

function resolveMobileTarget() {
  const view = typeof route.query.view === 'string' ? route.query.view : ''
  if (view === 'coordination' || view === 'blocks') return { path: '/m/issues' }
  if (view === 'missing') return { path: '/m/board', query: { view: 'follow' } }
  if (view === 'reports') return { path: '/reports' }
  return { path: '/m/delivery' }
}

await navigateTo(resolveMobileTarget(), { replace: true })
</script>

<template>
  <div />
</template>
