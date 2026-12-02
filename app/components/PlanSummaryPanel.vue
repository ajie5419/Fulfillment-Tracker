<script setup lang="ts">
import type { PlanData } from '../composables/usePlanData'
import { PLAN_STATUS_TEXT, planDisplayState } from '#shared/plan'

/** 总计划顶部概览（项目 / 状态 / 交期 / 拖期 / 延误节点）与草稿、无后续节点的提示（PlanEditor 拆分，只读展示）。 */
const props = withDefaults(
  defineProps<{ data: PlanData; published: boolean; mode?: 'all' | 'alerts' | 'meta'; embedded?: boolean }>(),
  { mode: 'all', embedded: false },
)
const showAlerts = computed(() => props.mode === 'all' || props.mode === 'alerts')
const showMeta = computed(() => props.mode === 'all' || props.mode === 'meta')
const displayState = computed(() => planDisplayState(props.data.plan?.status, props.data.nodes.length))
const pastDraftDates = computed(() => !props.published && props.data.nodes.some(n => (n.startDate ?? n.planDate) < dayAfter(0)))
const statusTone = computed(() => (displayState.value === 'NONE' ? 'none' : displayState.value === 'PUBLISHED' ? 'done' : 'primary'))
const hasDateConflicts = computed(() => props.data.dateConflicts.length > 0)
const subLineParts = computed(() => {
  const parts: string[] = []
  if (props.data.workOrder.customerName) parts.push(props.data.workOrder.customerName)
  if (props.data.plan?.templateName) parts.push(`${props.data.plan.templateName}模板`)
  if (props.published) {
    const who = props.data.plan?.publishedByName ?? ''
    const when = props.data.plan?.publishedAt ? timeText(props.data.plan.publishedAt).slice(0, 10) : ''
    const pub = [who, when].filter(Boolean).join(' ')
    if (pub) parts.push(`${pub} 发布`)
  }
  return parts
})
</script>

<template>
  <PlanDateConflicts v-if="showAlerts" :conflicts="data.dateConflicts" />

  <div v-if="showMeta" class="plan-meta-strip" :class="{ embedded }">
    <div class="identity">
      <div class="identity-top">
        <span class="proj-title">{{ data.workOrder.projectName ?? data.workOrder.customerName ?? '未命名项目' }}</span>
        <span class="wo-keycap">{{ data.workOrder.workOrderNumber }}</span>
        <UiStatusTag :tone="statusTone">{{ PLAN_STATUS_TEXT[displayState] }}</UiStatusTag>
        <UiStatusTag v-if="data.planAlertLevel" tone="late" title="W9 交期风险：已通知项目经理、项目部负责人、分管领导">W9 交期风险</UiStatusTag>
      </div>
      <div v-if="subLineParts.length" class="identity-sub">
        <template v-for="(part, idx) in subLineParts" :key="idx">
          <span v-if="idx > 0" class="dot" aria-hidden="true">·</span>
          <span>{{ part }}</span>
        </template>
      </div>
    </div>

    <div class="metric-dock">
      <div class="metric-cell" :title="data.workOrder.effectiveTime ? `合同生效 ${data.workOrder.effectiveTime}` : undefined">
        <span class="metric-label">合同交期</span>
        <span class="metric-val strong">{{ data.workOrder.deliveryDate ?? '—' }}</span>
      </div>
      <div class="metric-cell">
        <span class="metric-label">预计交期</span>
        <span v-if="data.expectedDelivery" class="metric-val" :class="{ late: (data.deliveryDelayDays ?? 0) > 0 }">{{ data.expectedDelivery }}</span>
        <span v-else-if="hasDateConflicts" class="metric-val risk">待核实</span>
        <span v-else class="metric-val muted">—</span>
      </div>
      <div class="metric-cell">
        <span class="metric-label">拖期结论</span>
        <span class="metric-val">
          <UiStatusTag v-if="(data.deliveryDelayDays ?? 0) > 0" tone="late">拖期 {{ data.deliveryDelayDays }} 天</UiStatusTag>
          <span v-else-if="data.deliveryDelayDays != null && data.deliveryDelayDays <= 0" class="ok">按期</span>
          <span v-else-if="hasDateConflicts" class="risk">待核实</span>
          <span v-else class="muted">—</span>
        </span>
      </div>
      <div class="metric-cell">
        <span class="metric-label">延误节点</span>
        <span class="metric-val">
          <UiStatusTag v-if="data.sourceNodes" tone="upstream" title="源头延误节点：自身就已延误（W9 只报这些）">源头 {{ data.sourceNodes }}</UiStatusTag>
          <span v-if="data.delayedNodes > data.sourceNodes" class="risk-sub">受上游影响 {{ data.delayedNodes - data.sourceNodes }}</span>
          <span v-if="!data.delayedNodes" class="ok">0</span>
        </span>
      </div>
    </div>
  </div>

  <template v-if="showAlerts">
    <a-alert
      v-if="pastDraftDates"
      type="info"
      show-icon
      class="tip"
      message="部分计划日期早于今天，请在发布前核对。草稿尚未下发，不计执行延期。"
    />
    <a-alert
      v-if="!published && data.nodes.length"
      type="info"
      show-icon
      class="tip"
      message="草稿：调整好后点“发布”。发布前改日期不用写原因，部门记录也可以先挂上来。"
    />
    <a-alert
      v-if="data.dangling.length"
      type="warning"
      show-icon
      class="tip"
      :message="`${data.dangling.map((n) => `${n.code} ${n.name}`).join('、')} 后面没有节点接着：它们晚了不会推迟预计交期。如果交付要等它们，请把它们加进后续节点的“前置节点”。`"
    />
  </template>
</template>

<style scoped>
.plan-meta-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px 20px;
  padding: 12px 16px;
  margin-bottom: 14px;
  background: var(--ft-tray-bg);
  border: 1px solid var(--ft-border);
  border-radius: var(--card-radius-outer);
  font-variant-numeric: tabular-nums;
}
.plan-meta-strip.embedded {
  width: 100%;
  padding: 4px 6px 2px;
  margin-bottom: 0;
  background: transparent;
  border: none;
  border-radius: 0;
}
.identity {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.identity-top {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.proj-title {
  font-size: 16px;
  font-weight: 600;
  color: var(--ft-text);
  letter-spacing: -0.01em;
  line-height: 1.3;
}
.wo-keycap {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--ft-primary-text);
  background: var(--card-surface-bg);
  border: 1px solid var(--card-hairline);
  box-shadow: var(--card-keycap-shadow);
  line-height: 20px;
}
.identity-sub {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 12px;
  color: var(--ft-text-3);
  line-height: 1.4;
}
.dot { color: var(--ft-border-hover); }

.metric-dock {
  display: inline-flex;
  align-items: stretch;
  flex-wrap: wrap;
  background: var(--card-surface-bg);
  border: 1px solid var(--card-hairline);
  border-radius: var(--card-radius-inner);
  box-shadow: var(--card-shadow);
  overflow: hidden;
  margin-left: auto;
}
.metric-cell {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  padding: 7px 14px;
  min-width: 92px;
  position: relative;
}
.metric-cell + .metric-cell::before {
  content: '';
  position: absolute;
  left: 0;
  top: 9px;
  bottom: 9px;
  width: 1px;
  background: var(--ft-border);
}
.metric-label {
  font-size: 11px;
  color: var(--ft-text-3);
  line-height: 1.25;
}
.metric-val {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--ft-text);
  line-height: 1.35;
}
.strong { font-weight: 600; }
.muted { color: var(--ft-text-3); font-weight: 400; }
.late { color: var(--ft-late-text); font-weight: 600; }
.risk { color: var(--ft-risk-text); font-weight: 600; }
.risk-sub { color: var(--ft-risk-text); font-size: 12px; font-weight: 500; }
.ok { color: var(--ft-done-text); font-weight: 600; }
.tip { margin-bottom: 12px; }

@media (max-width: 960px) {
  .metric-dock { margin-left: 0; width: 100%; }
  .metric-cell { flex: 1 1 120px; }
}
</style>
