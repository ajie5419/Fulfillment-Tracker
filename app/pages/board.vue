<script setup lang="ts">
const route = useRoute()
const syncNotice = ref<{ refresh: () => unknown } | null>(null)
const activePanel = ref<{ refresh: () => unknown } | null>(null)
async function refreshAll() { await Promise.all([syncNotice.value?.refresh(), activePanel.value?.refresh()]) }
</script>
<template>
  <div class="page">
    <BoardSyncNotice ref="syncNotice" />
    <BoardWeekly v-if="route.query.view === 'weekly'" ref="activePanel" @refresh="refreshAll()" />
    <BoardFollowJournal v-else-if="route.query.view === 'journal' && (route.query.record || route.query.historyWo)" ref="activePanel" />
    <BoardFollowUp v-else-if="route.query.view === 'follow'" ref="activePanel" @refresh="refreshAll()" />
    <BoardOrderDirectory v-else ref="activePanel" show-refresh @refresh="refreshAll()" />
  </div>
</template>
