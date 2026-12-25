<script setup lang="ts">
import { todayDay } from '#shared/dates'

useHead({ title: '周报与月报' })
const today = todayDay()
</script>

<template>
  <div class="reports-page">
    <UiPageHero title="项目周报与月报" summary="自动汇总环比、年度累计、近六月趋势、事业部/部门执行率与卡滞排名，支持历史快照归档、领导批示及多格式导出" />
    <ProjectReports :today="today" />
  </div>
</template>

<style scoped>
.reports-page { display: flex; flex-direction: column; gap: 16px; }
</style>
