<script setup lang="ts">
/**
 * 项目计划（总计划一览 + 单工单计划编排）：
 *   不带 ?wo：全部在做工单的计划卡片流（按状态分段筛选 + 进度条 + 待办/风险胶囊），点卡片进入该工单总计划。
 *   带 ?wo（&node= 定位节点）：该工单的总计划编制 / 发布 / 调整（PlanEditor）。
 */
import { PLAN_STATUS_TEXT as STATUS_TEXT, planProgressPercent, type PlanListStatus } from '#shared/plan'
import { NODE_STATE_TEXT } from '#shared/status'

const route = useRoute()
const router = useRouter()
const { data: me } = await useMe()
const wo = computed(() => (typeof route.query.wo === 'string' ? route.query.wo : ''))
type PlanTab = 'plan' | 'schedule' | 'review'
const PLAN_TABS: PlanTab[] = ['plan', 'schedule', 'review']
const activeTab = computed<PlanTab>({
  get: () => (PLAN_TABS.includes(route.query.tab as PlanTab) ? (route.query.tab as PlanTab) : 'plan'),
  set: (v) => void router.replace({ query: { ...route.query, tab: v === 'plan' ? undefined : v } }),
})
const tabOptions = [
  { value: 'plan', label: '项目总计划' },
  { value: 'schedule', label: '综合排产与产能' },
  { value: 'review', label: '计划审批' },
]
useHead({ title: computed(() => (wo.value ? `${wo.value} · 项目计划` : '项目计划')) })
const createOpen = ref(false)
async function onCreated(no: string) {
  createOpen.value = false
  await Promise.all([refresh(), refreshNuxtData('work-orders')])
  await navigateTo({ path: '/plan', query: { wo: no } })
}

// ───── 一览 ─────
const showClosed = computed({
  get: () => route.query.closed === '1',
  set: (v: boolean) => void router.replace({ query: { ...route.query, closed: v ? '1' : undefined } }),
})
const { data, pending, error, refresh } = await useApiFetch('/api/plan/list', {
  query: computed(() => (showClosed.value ? { closed: '1' } : {})),
  default: () => ({ rows: [], summary: { total: 0, published: 0, draft: 0, none: 0, late: 0, risk: 0, unsplit: 0 } }),
  immediate: !wo.value,
  watch: [showClosed],
})
watch(wo, (v, old) => {
  if (!v && old) refresh()
})
type Row = (typeof data.value.rows)[number]

type Filter = 'all' | PlanListStatus | 'late' | 'risk'
const FILTERS: Filter[] = ['all', 'PUBLISHED', 'DRAFT', 'NONE', 'risk', 'late']
const filter = computed<Filter>({
  get: () => (FILTERS.includes(route.query.status as Filter) ? (route.query.status as Filter) : 'all'),
  set: (v) => void router.replace({ query: { ...route.query, status: v === 'all' ? undefined : v } }),
})
const rows = computed(() => {
  const f = filter.value
  const list = data.value.rows.filter(r => f === 'all' || (f === 'late' || f === 'risk' ? r[f] : r.status === f))
  return [...list.filter((r) => !r.closed), ...list.filter((r) => r.closed)]
})

const count = (key: keyof typeof data.value.summary) => pending.value || error.value ? '—' : data.value.summary[key]
const riskOptions = computed(() => [
  { value: 'all', label: `全部 ${count('total')}` },
  { value: 'risk', label: `计划风险 ${count('risk')}` },
  { value: 'late', label: `预计拖期 ${count('late')}` },
])
const statusOptions = computed(() => [
  { value: 'PUBLISHED', label: `${STATUS_TEXT.PUBLISHED} ${count('published')}` },
  { value: 'DRAFT', label: `${STATUS_TEXT.DRAFT} ${count('draft')}` },
  { value: 'NONE', label: `${STATUS_TEXT.NONE} ${count('none')}` },
])

const STATUS_TONE: Record<PlanListStatus, 'done' | 'primary' | 'none'> = { PUBLISHED: 'done', DRAFT: 'primary', NONE: 'none' }
const woOptions = computed(() => data.value.rows.map((r) => ({ value: r.workOrderNumber, label: `${r.workOrderNumber}　${r.projectName ?? r.customerName ?? ''}` })))
function openPlan(no: unknown) {
  if (typeof no === 'string' && no) navigateTo({ path: '/plan', query: { wo: no } })
}
const donePct = (r: Row) => planProgressPercent(r.doneNodes, r.nodeCount)
const opText = (r: Row) => (r.canEdit && r.status === 'NONE' ? '去编制' : r.canEdit && !r.closed ? '查看 / 调整' : '查看')
function removeDraft(workOrderNumber: string) {
  Modal.confirm({
    title: `删除 ${workOrderNumber} 的草稿总计划？`,
    content: '将清空本工单所有草稿节点，并取消尚未审批的发布申请；已关联的部门记录会变为未挂节点，工单恢复为“未建计划”状态。',
    okText: '确认删除',
    okType: 'danger',
    onOk: async () => {
      try {
        await clientRequest('/api/plan', { method: 'DELETE', body: { workOrderNumber } })
        message.success('已删除草稿计划')
        await refresh()
      } catch (e) {
        message.error(apiError(e))
      }
    },
  })
}
</script>

<template>
  <div class="page">
    <!-- 某个工单的计划 -->
    <template v-if="wo">
      <PlanEditor :key="wo" :wo="wo" />
    </template>

    <!-- 一览：顶部统一页签 [项目总计划 | 综合排产与产能 | 计划审批] -->
    <template v-else>
      <div class="plan-top-tabs">
        <a-segmented v-model:value="activeTab" :options="tabOptions" />
      </div>

      <PlanSchedulePanel v-if="activeTab === 'schedule'" />
      <PlanReviewPanel v-else-if="activeTab === 'review'" />
      <template v-else>
      <a-result v-if="error" status="error" title="项目计划加载失败" :sub-title="apiError(error)">
        <template #extra><a-button type="primary" @click="refresh()">重试</a-button></template>
      </a-result>

      <div v-else class="plan-tray">
        <div class="tray-head">
          <div class="tray-left">
            <a-radio-group v-model:value="filter" aria-label="筛选项目计划" class="plan-filters">
              <span v-for="options in [riskOptions, statusOptions]" :key="options[0]?.value" class="filter-group">
                <a-radio-button v-for="option in options" :key="option.value" :value="option.value">{{ option.label }}</a-radio-button>
              </span>
            </a-radio-group>
            <UiHelpTip label="项目计划说明">数字按在做工单统计。已发布计划有节点延误、日期冲突或预计拖期，均列入计划风险，每单只计一次。预计拖期只看预计交期晚于合同交期的工单。点卡片查看节点明细。</UiHelpTip>
          </div>
          <div class="tools">
            <a-select
              :value="undefined"
              show-search
              option-filter-prop="label"
              placeholder="搜工单号 / 项目"
              :options="woOptions"
              class="wo-search"
              aria-label="搜工单进计划"
              :not-found-content="'没有可见的工单'"
              @change="openPlan"
            />
            <label class="closed-switch"><a-switch v-model:checked="showClosed" size="small" />显示已完工</label>
            <UiRefreshButton @click="refresh()" />
            <a-button v-if="me?.can.workOrder" type="primary" class="ft-btn-ink" @click="createOpen = true">新建工单</a-button>
          </div>
        </div>

        <a-spin :spinning="pending">
          <div v-if="!pending && !rows.length" class="empty-inset">
            <a-empty :description="filter === 'all' ? '没有在做的工单' : '没有符合条件的工单'" />
          </div>
          <div v-else class="card-list">
            <article
              v-for="r in rows"
              :key="r.workOrderNumber"
              class="plan-card"
              role="button"
              tabindex="0"
              @click="openPlan(r.workOrderNumber)"
              @keydown.enter="openPlan(r.workOrderNumber)"
              @keydown.space.prevent="openPlan(r.workOrderNumber)"
            >
              <div class="col-main">
                <div class="title-row">
                  <NuxtLink class="wo-code" :to="{ path: '/plan', query: { wo: r.workOrderNumber } }" @click.stop>{{ r.workOrderNumber }}</NuxtLink>
                  <span class="proj-name">{{ r.projectName ?? r.customerName }}</span>
                  <UiStatusTag v-if="r.closed" tone="none">已完工</UiStatusTag>
                  <UiStatusTag v-else :tone="STATUS_TONE[r.status as PlanListStatus]">{{ STATUS_TEXT[r.status as PlanListStatus] }}</UiStatusTag>
                </div>
                <div class="sub-row">
                  <span v-if="r.publishedDay">{{ r.publishedDay }} 发布</span>
                  <span v-if="r.deliveryDate">合同交期 {{ r.deliveryDate }}</span>
                  <span v-if="r.expectedDelivery" :class="{ late: r.late }">
                    预计交期 {{ r.expectedDelivery }}<template v-if="r.late">（预计拖期 {{ r.delayDays }} 天）</template>
                  </span>
                </div>
              </div>

              <div class="col-prog">
                <div class="prog-head">
                  <span>节点进度 <b>{{ r.nodeCount ? `${r.doneNodes} / ${r.nodeCount}` : '—' }}</b></span>
                  <span v-if="r.nodeCount" class="pct">{{ donePct(r) }}%</span>
                </div>
                <div class="prog-track">
                  <i class="prog-fill" :class="{ late: r.late, done: r.nodeCount > 0 && r.doneNodes === r.nodeCount }" :style="{ width: `${donePct(r)}%` }" />
                </div>
              </div>

              <div class="col-badges">
                <span v-if="r.pendingConfirm" class="chip chip-risk">待接收 {{ r.pendingConfirm }}</span>
                <span v-if="r.unsplit" class="chip chip-risk">未分解 {{ r.unsplit }}</span>
                <UiStatusTag v-if="r.sourceNodes" tone="late">{{ NODE_STATE_TEXT.SOURCE }} {{ r.sourceNodes }}</UiStatusTag>
                <UiStatusTag v-if="r.upstreamNodes" tone="upstream">{{ NODE_STATE_TEXT.UPSTREAM }} {{ r.upstreamNodes }}</UiStatusTag>
                <UiStatusTag v-if="r.dateConflicts.length" tone="risk">{{ NODE_STATE_TEXT.REVIEW }}<template v-if="r.reviewNodes"> {{ r.reviewNodes }}</template></UiStatusTag>
                <span v-if="!r.closed && !r.pendingConfirm && !r.unsplit && !r.risk && r.status === 'PUBLISHED'" class="chip chip-ok">推进正常</span>
              </div>

              <div class="col-op" @click.stop>
                <a-space size="small">
                  <a-button v-if="r.status === 'DRAFT' && r.canEdit && !r.closed" size="small" danger ghost @click="removeDraft(r.workOrderNumber)">删除草稿</a-button>
                  <NuxtLink :to="{ path: '/plan', query: { wo: r.workOrderNumber } }">
                    <a-button size="small" type="primary" ghost>{{ opText(r) }}</a-button>
                  </NuxtLink>
                </a-space>
              </div>
            </article>
          </div>
        </a-spin>
      </div>
      </template>
    </template>
    <WorkOrderEditModal v-if="me?.can.workOrder" :open="createOpen" :work-order="null" @close="createOpen = false" @done="onCreated" />
  </div>
</template>

<style scoped>
.plan-top-tabs { margin-bottom: 14px; }
.plan-tray { background: var(--card-tray-bg); border: 1px solid var(--card-border); border-radius: var(--card-radius-outer); padding: 8px 6px 6px; }
.tray-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; padding: 2px 6px 8px; }
.plan-filters { display: flex; flex-wrap: wrap; gap: 8px 16px; }
.filter-group { display: flex; flex-wrap: wrap; }
.tray-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.tools { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-left: auto; }
.wo-search { width: 220px; }
.closed-switch { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; color: var(--ft-text-2); cursor: pointer; white-space: nowrap; }

.empty-inset { background: var(--card-surface-bg); border: 1px solid var(--card-border); border-radius: var(--card-radius-inner); padding: 40px 20px; }
.card-list { display: flex; flex-direction: column; gap: 6px; }
.plan-card {
  background: var(--card-surface-bg);
  border: 1px solid var(--card-hairline);
  border-radius: var(--card-radius-inner);
  box-shadow: var(--card-shadow);
  padding: 14px 18px;
  display: grid;
  grid-template-columns: minmax(220px, 1.5fr) minmax(170px, 1fr) minmax(180px, 1.2fr) auto;
  align-items: center;
  gap: 16px;
  cursor: pointer;
  transition: border-color 0.14s, box-shadow 0.14s;
}
.plan-card:hover { border-color: var(--ft-border-hover); box-shadow: var(--card-shadow-hover); }
.plan-card:focus-visible { outline: 2px solid var(--ft-primary); outline-offset: -2px; }

.col-main { min-width: 0; }
.title-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.wo-code { font-size: 14px; font-weight: 600; color: var(--ft-primary-text); font-variant-numeric: tabular-nums; }
.proj-name { font-size: 14px; font-weight: 600; color: var(--ft-text); }
.sub-row { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-top: 5px; font-size: 12px; color: var(--ft-text-3); font-variant-numeric: tabular-nums; }
.late { color: var(--ft-late-text); font-weight: 500; }

.col-prog { min-width: 0; }
.prog-head { display: flex; justify-content: space-between; align-items: baseline; font-size: 12px; color: var(--ft-text-2); font-variant-numeric: tabular-nums; }
.prog-head b { color: var(--ft-text); font-weight: 600; }
.pct { color: var(--ft-text-3); }
.prog-track { height: 6px; margin-top: 6px; border-radius: 999px; background: var(--ft-fill); overflow: hidden; }
.prog-fill { display: block; height: 100%; border-radius: 999px; background: var(--ft-primary); transition: width 0.2s; }
.prog-fill.done { background: var(--ft-done); }
.prog-fill.late { background: var(--ft-risk); }

.col-badges { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 500; white-space: nowrap; font-variant-numeric: tabular-nums; }
.chip-risk { background: var(--ft-risk-bg); color: var(--ft-risk-text); }
.chip-ok { background: var(--ft-done-bg); color: var(--ft-done-text); }

.col-op { white-space: nowrap; }

@media (max-width: 1020px) {
  .plan-card { grid-template-columns: minmax(0, 1fr) auto; }
  .col-prog, .col-badges { grid-column: 1 / -1; }
}
@media (max-width: 600px) {
  .wo-search, .tools { width: 100%; }
}
</style>
