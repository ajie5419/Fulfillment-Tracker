<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'
import type { BoardDirectoryCharts, BoardDetailKind } from '#shared/board-charts'

const props = defineProps<{
  charts?: BoardDirectoryCharts | null
  ready: boolean
  error?: unknown
  mobile?: boolean
  taskLink?: (kind: BoardDetailKind, project?: string) => RouteLocationRaw
}>()
const emit = defineEmits<{ retry: [] }>()

const chartHeight = computed(() => (props.mobile ? 196 : 216))

const barItems = computed(() => {
  const list = props.charts?.unfinishedProjects ?? []
  const nameCounts = new Map<string, number>()
  for (const item of list) nameCounts.set(item.projectName, (nameCounts.get(item.projectName) ?? 0) + 1)
  return list.map((item) => {
    const duplicate = (nameCounts.get(item.projectName) ?? 0) > 1
    const label = duplicate && item.projectName !== item.workOrderNumber
      ? `${item.projectName} (${item.workOrderNumber})`
      : item.projectName
    return {
      key: item.workOrderNumber,
      label,
      value: item.unfinished,
      title: `${item.projectName}（${item.workOrderNumber}）· 未完成 ${item.unfinished} / 共 ${item.total} 项`,
      to: props.taskLink?.('UNFINISHED', item.workOrderNumber),
    }
  })
})

const statusSegments = computed(() =>
  (props.charts?.statusBreakdown ?? []).map((item) => ({
    key: item.status,
    label: item.label,
    value: item.count,
    tone: item.tone,
    to: item.count ? props.taskLink?.(item.status) : undefined,
  })),
)

const barSub = computed(() => {
  if (!props.ready || props.error || !props.charts?.unfinishedProjectCount) return ''
  const shown = props.charts.unfinishedProjects.length
  const total = props.charts.unfinishedProjectCount
  return total > shown ? `前 ${shown} / 共 ${total} 个有待办项目` : `${total} 个有待办项目`
})

const donutSub = computed(() => {
  if (!props.ready || props.error || !props.charts?.totalTasks) return ''
  return `已完成 ${props.charts.doneTasks} / ${props.charts.totalTasks} 项`
})
</script>

<template>
  <section class="board-charts" :class="{ mobile }" aria-label="项目总览统计图表">
    <UiSectionCard padding="tight" class="chart-card">
      <template #title>
        <span class="chart-title">
          项目待办排行
          <UiHelpTip label="项目待办排行口径说明">点击柱子查看该项目的未完成节点。按未完成任务数从高到低排列，统计口径与下方项目详情「节点完成」及阶段卡片一致（计入末级计划节点与直接挂靠任务的节点），随页面筛选条件实时更新。</UiHelpTip>
        </span>
      </template>
      <template v-if="barSub" #extra>
        <span class="chart-meta">{{ barSub }}</span>
      </template>
      <div class="chart-body" :style="{ minHeight: `${chartHeight}px` }">
        <div v-if="error" class="chart-state" role="alert">
          <span>图表加载失败</span>
          <button type="button" class="retry-btn" @click="emit('retry')">重试</button>
        </div>
        <div v-else-if="!ready" class="chart-state muted">正在读取统计…</div>
        <div v-else-if="!barItems.length" class="chart-state muted">暂无数据</div>
        <UiColumnChart v-else :items="barItems" highlight="primary" :height="chartHeight" />
      </div>
    </UiSectionCard>

    <UiSectionCard padding="tight" class="chart-card">
      <template #title>
        <span class="chart-title">
          任务状态分布
          <UiHelpTip label="任务状态分布口径说明">点击环形图或图例查看对应节点。汇总当前筛选下全部项目的进度节点状态，展示各项数量与占比，与下方项目详情卡片使用同一统计口径。</UiHelpTip>
        </span>
      </template>
      <template v-if="donutSub" #extra>
        <span class="chart-meta">{{ donutSub }}</span>
      </template>
      <div class="chart-body" :style="{ minHeight: `${chartHeight}px` }">
        <div v-if="error" class="chart-state" role="alert">
          <span>图表加载失败</span>
          <button type="button" class="retry-btn" @click="emit('retry')">重试</button>
        </div>
        <div v-else-if="!ready" class="chart-state muted">正在读取统计…</div>
        <div v-else-if="!statusSegments.length" class="chart-state muted">暂无数据</div>
        <UiDonut v-else :segments="statusSegments" caption="全部任务" unit="项" :height="chartHeight" />
      </div>
    </UiSectionCard>
  </section>
</template>

<style scoped>
.board-charts {
  display: grid;
  grid-template-columns: minmax(0, 7fr) minmax(0, 5fr);
  gap: 16px;
}
.board-charts.mobile {
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}
.chart-card {
  min-width: 0;
}
.chart-title {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.chart-meta {
  font-size: 12px;
  color: var(--ft-text-2);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.chart-body {
  display: flex;
  flex-direction: column;
  justify-content: center;
}
.chart-state {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 160px;
  border-radius: 12px;
  background: var(--ft-fill);
  color: var(--ft-late-text);
  font-size: 13px;
}
.chart-state.muted {
  color: var(--ft-text-2);
}
.retry-btn {
  font: inherit;
  font-size: 12px;
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--ft-border);
  background: var(--ft-card-bg);
  color: var(--ft-text);
  cursor: pointer;
}
.retry-btn:hover {
  border-color: var(--ft-border-hover);
}
.retry-btn:focus-visible {
  outline: 2px solid var(--ft-primary);
  outline-offset: 1px;
}
@media (max-width: 1024px) {
  .board-charts {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
