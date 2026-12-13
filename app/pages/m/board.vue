<script setup lang="ts">
const route = useRoute()
definePageMeta({ layout: 'mobile' })
</script>

<template>
  <div>
    <van-nav-bar title="项目总览" left-text="工作台" left-arrow @click-left="navigateTo('/m')" />
    <div class="m-list">
      <BoardWeekly v-if="route.query.view === 'weekly'" mobile />
      <BoardFollowJournal v-else-if="route.query.view === 'journal' && (route.query.record || route.query.historyWo)" mobile />
      <BoardFollowUp v-else-if="route.query.view === 'follow'" mobile />
      <BoardOrderDirectory v-else mobile />
    </div>
    <div class="m-foot" />
  </div>
</template>
