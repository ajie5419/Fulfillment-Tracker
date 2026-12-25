<script setup lang="ts">
const route = useRoute()
const syncNotice = ref<{ refresh: () => unknown } | null>(null)
const activePanel = ref<{ refresh: () => unknown } | null>(null)
async function refreshAll() { await Promise.all([syncNotice.value?.refresh(), activePanel.value?.refresh()]) }

// 原项目总览周报已统一收口至唯一周月报页面 /reports
watch(
  () => route.query.view,
  (v) => {
    if (v === 'weekly') void navigateTo('/reports', { replace: true })
  },
  { immediate: true },
)
</script>
<template>
  <div class="page">
    <BoardSyncNotice ref="syncNotice" />
    <BoardFollowJournal v-if="route.query.view === 'journal' && (route.query.record || route.query.historyWo)" ref="activePanel" />
    <template v-else-if="route.query.view === 'follow'">
      <BoardFollowUp ref="activePanel" @refresh="refreshAll()" />
      <BoardTimelinessPanel />
    </template>
    <BoardOrderDirectory v-else ref="activePanel" show-refresh @refresh="refreshAll()" />
  </div>
</template>
