<script setup lang="ts">
import { ref, nextTick } from 'vue'
import type { PlanData } from '../../composables/usePlanData'
import { PLAN_STATUS_TEXT, planDisplayState } from '#shared/plan'
import { isDeliveryLate } from '#shared/status'
definePageMeta({ layout: 'mobile' })
const route = useRoute()
const wo = computed(() => typeof route.query.wo === 'string' ? route.query.wo : '')
const { data, pending, error, refresh } = await useApiFetch<PlanData>('/api/plan', { query: computed(() => ({ workOrderNumber: wo.value })) })
const displayState = computed(() => planDisplayState(data.value?.plan?.status, data.value?.nodes.length ?? 0))
const focusedNode = ref('')
useOneShotQuery(['node'], { fetches: [{ pending, error }], when: () => data.value?.workOrder.workOrderNumber === wo.value }, ({ node }) => {
  focusedNode.value = node ?? ''
  nextTick(() => document.getElementById('plan-node-' + node)?.scrollIntoView({ block: 'center' }))
})
function backToBoard() {
  if (window.history.state?.back?.startsWith('/m/board?')) return window.history.back()
  return navigateTo('/m/board')
}
</script>

<template>
  <div>
    <van-nav-bar title="项目计划 · 日期核查" left-arrow @click-left="backToBoard" />
    <van-loading v-if="pending" class="m-center" />
    <van-empty v-else-if="error" image="error" description="计划加载失败"><van-button size="small" @click="refresh()">重试</van-button></van-empty>
    <div v-else-if="data" class="m-list">
      <div class="m-section">{{ data.workOrder.workOrderNumber }} {{ data.workOrder.projectName }}</div>
      <PlanDateConflicts :conflicts="data.dateConflicts" />
      <MCard>
        <div class="m-title">{{ PLAN_STATUS_TEXT[displayState] }}</div>
        <div class="m-meta">合同生效日期 {{ data.workOrder.effectiveTime ?? '—' }}</div>
        <div class="m-meta">合同交期 {{ data.workOrder.deliveryDate ?? '—' }}</div>
        <div class="m-meta">预计交期 {{ data.dateConflicts.length ? '待核实' : displayState === 'DRAFT' ? '发布后计算' : data.expectedDelivery ?? '—' }}</div>
        <template v-if="displayState === 'PUBLISHED'">
          <div v-if="isDeliveryLate(data.deliveryDelayDays)" class="m-meta m-text-late">预计拖期 {{ data.deliveryDelayDays }} 天</div>
          <div class="m-meta">延误节点 {{ data.delayedNodes }} 个</div>
          <PlanDelayDetails :key="wo" :nodes="data.nodes" mobile />
        </template>
      </MCard>
      <MCard v-for="node in data.nodes" :id="`plan-node-${node.id}`" :key="node.id" :class="{ focused: focusedNode === node.id }" :tone="node.dateConflict ? 'risk' : 'none'">
        <div class="m-title">{{ node.code }} {{ node.name }}</div>
        <div class="m-meta">计划开始 {{ node.startDate ?? '未填写' }} · 完成 {{ node.planDate }}</div>
        <div v-if="displayState === 'PUBLISHED'" class="m-meta">预计开始 {{ node.expectedStartDate ?? '待核实 / 不适用' }} · 完成 {{ node.expectedDate }}（参考）</div>
        <div v-if="node.actualDate" class="m-meta">实际完成 {{ node.actualDate }}</div>
        <div v-if="node.slackDays != null" class="m-meta">余量 {{ node.slackDays }} 天</div>
        <template v-if="focusedNode === node.id">
          <div v-for="task in node.tasks.filter(t => !t.excluded)" :key="task.kind + task.id" class="m-desc">
            {{ task.kindText }} · {{ task.name }} · {{ task.statusText }}
          </div>
        </template>
      </MCard>
      <p class="m-hint">只读核查；编制、调整和发布请到电脑端项目计划。不会自动修改计划日期。</p>
    </div>
  </div>
</template>

<style scoped>
.focused { border-color: var(--ft-primary); overflow-wrap: anywhere; }
</style>
