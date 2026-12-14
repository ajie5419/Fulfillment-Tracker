<script setup lang="ts">
/**
 * 外协（生产管理重设计第一批，zhao 10-26 确认）：外协专员每天来这里。
 *   待发出：厂外外协、可以开工了的工序，点"发出"（选外协厂、承诺返回日、随件发料）；
 *   在外：已发出没全部返回的，按外协厂分组（一个电话问完一家），超期标红；QMS 报检自动登记返厂；
 *   待确认匹配：原 /unmatched，QMS 报检没自动对上工序的，人工关联或忽略；
 *   近 7 天返回：显示最近完工或已全部返厂且仍有异常的外协工序。
 * 地址栏：?tab=send|out|match|back ?wo= ?supplierId=；旧地址 /unmatched 跳到 ?tab=match。
 * ?step=（外协在外的提醒跳过来，只用一次）：在"在外"里标出这道；已经不在外了（返回了等）转到生产调度去定位。
 */
import { factoryDay } from '#shared/dates'
import { returnWeek, outstanding } from '#shared/return-week'
import { primaryAction, type PrimaryAction } from '#shared/production'

const route = useRoute()
const router = useRouter()
const { data: workOrders } = await useWorkOrders()
const { data: master } = await useMaster()
const { data: me } = await useMe()

type Tab = 'send' | 'out' | 'match' | 'back'
const TABS: Tab[] = ['send', 'out', 'match', 'back']
const q = (k: string) => (typeof route.query[k] === 'string' ? (route.query[k] as string) : '')
const tabOf = (v: string): Tab => ((TABS as string[]).includes(v) ? (v as Tab) : 'out')
const filter = reactive({ tab: tabOf(q('tab')), wo: q('wo'), supplierId: q('supplierId') })
watch(filter, (f) => router.replace({ query: { ...route.query, step: undefined, tab: f.tab, wo: f.wo || undefined, supplierId: f.supplierId || undefined } }))
watch(() => route.query, () => {
  filter.tab = tabOf(q('tab'))
  filter.wo = q('wo')
  filter.supplierId = q('supplierId')
})

const query = computed(() => ({ inspections: 'returned', wo: filter.wo || undefined, supplierId: filter.supplierId || undefined }))
const { data: prod, pending: prodPending, error: prodError, refresh: refreshProd } = await useApiFetch('/api/production', { query, default: () => ({ rows: [], unroutedParts: 0 }) })
const { data: transit, pending: transitPending, error: transitError, refresh: refreshTransit } = await useApiFetch('/api/transit', {
  query: computed(() => ({ workOrderNumber: filter.wo || undefined, supplierId: filter.supplierId || undefined })),
  default: () => [],
})
const { data: unmatched, pending: unmatchedPending, error: unmatchedError, refresh: refreshUnmatched } = await useApiFetch('/api/unmatched', { default: () => [] })
type ProdRow = (typeof prod.value.rows)[number]
type TransitRow = (typeof transit.value)[number]

const toSend = computed(() => prod.value.rows.filter((r) => r.column === 'ready' && r.mode === 'EXTERNAL_OUTSOURCE'))
const back = computed(() => prod.value.rows.filter((r) => r.recentReturnAt))
const today = factoryDay(new Date())
const days = computed(() => returnWeek(transit.value, today))
const selectedDay = ref('')
const dayFilterChips = computed(() =>
  selectedDay.value ? [{ key: 'day', text: `承诺返回：${selectedDay.value}`, clear: () => { selectedDay.value = '' } }] : [],
)
const remaining = computed(() => transit.value.reduce((n,r) => n + outstanding(r),0))
const lateCount = computed(() => transit.value.filter(r => r.overdueDays > 0).length)
const shownTransit = (value: number) => transitPending.value || transitError.value ? '—' : value
function chooseDay(day: string) {
  selectedDay.value = selectedDay.value === day ? '' : day
  filter.tab = 'out'
}
watch(() => [filter.wo,filter.supplierId,filter.tab] as const, ([, ,tab], [wo,sup]) => {
  if (tab !== 'out' || wo !== filter.wo || sup !== filter.supplierId) selectedDay.value = ''
})
/** 在外按外协厂分组：有超期的厂在前，组内超期天数多的在前 */
const outGroups = computed(() => {
  const m = new Map<string, { key: string; name: string; rows: TransitRow[]; late: number }>()
  for (const r of transit.value) {
    if (selectedDay.value && dayText(r.promisedReturnDate) !== selectedDay.value) continue
    const key = r.supplierId ?? '-'
    const g = m.get(key) ?? { key, name: r.supplierName ?? '未填外协厂', rows: [], late: 0 }
    g.rows.push(r)
    if (r.overdueDays > 0) g.late++
    m.set(key, g)
  }
  const groups = [...m.values()]
  for (const g of groups) g.rows.sort((a, b) => b.overdueDays - a.overdueDays || (dayText(a.promisedReturnDate) || '~').localeCompare(dayText(b.promisedReturnDate) || '~'))
  return groups.sort((a, b) => b.late - a.late || b.rows.length - a.rows.length)
})
const tabOptions = computed(() => [
  { value: 'send', label: `待发出 ${prodError.value || prodPending.value ? '—' : toSend.value.length}` },
  { value: 'out', label: `在外 ${transitError.value || transitPending.value ? '—' : transit.value.length}` },
  { value: 'match', label: `待确认匹配 ${unmatchedError.value || unmatchedPending.value ? '—' : unmatched.value.length}` },
  { value: 'back', label: `近 7 天返回 ${prodError.value || prodPending.value ? '—' : back.value.length}` },
])
const woOptions = computed(() => workOrders.value.map((w) => ({ value: w.workOrderNumber, label: `${w.workOrderNumber}　${w.projectName ?? w.customerName}` })))
const supplierOptions = computed(() => master.value.suppliers.filter((s) => s.kind !== 'TEAM').map((s) => ({ value: s.id, label: s.label })))

// ───── ?step=：在外提醒跳过来定位那道工序 ─────
const focusStep = ref('')
// 只处理一次（useOneShotQuery）：处理完删掉 step，之后刷新、切页签都不会再被拉回
useOneShotQuery(['step'], { fetches: [{ pending: transitPending, error: transitError }] }, ({ step: id }) => {
  if (!transit.value.some((r) => r.stepId === id)) {
    // 已经不在外了（返回了、被改了状态）：交给生产调度按它实际所在页签定位（参数带过去，这边不删）
    navigateTo({ path: '/production', query: { wo: filter.wo || undefined, step: id } }, { replace: true })
    return false
  }
  filter.tab = 'out'
  selectedDay.value = ''
  focusStep.value = id ?? ''
  nextTick(() => document.querySelector('.focus-row')?.scrollIntoView({ block: 'center' }))
  return { tab: 'out' }
})
const rowClass = (r: { stepId: string }) => (r.stepId === focusStep.value ? 'focus-row' : '')

function refreshAll() {
  return Promise.all([refreshProd(), refreshTransit(), refreshUnmatched()])
}
const host = ref<{ run: (a: Exclude<PrimaryAction, null>, r: { stepId: string; partName: string; processName: string; quantity: number; doneQty: number; supplierId: string | null; ownerId: string | null }) => void } | null>(null)
const canStep = (r: { workOrderNumber: string; ownerId: string | null }) => canDo(me.value, 'stepAction', { workOrderNumber: r.workOrderNumber, ownerId: r.ownerId })
const canAssign = (r: { workOrderNumber: string }) => canDo(me.value, 'route', { workOrderNumber: r.workOrderNumber })
const sendAction = (r: ProdRow) => primaryAction(r)

const drawerPartId = ref<string | null>(null)
const sendColumns = [
  { title: '工件 · 工序', key: 'name' },
  { title: '工单', key: 'wo', width: 130 },
  { title: '计划外协厂', key: 'sup', width: 170 },
  { title: '负责人', key: 'owner', width: 110 },
  { title: '应开工', key: 'date', width: 150 },
  { title: '', key: 'action', width: 120, fixed: 'right' as const },
]
const outColumns = [
  { title: '工件 · 工序', key: 'name' },
  { title: '工单', key: 'wo', width: 130 },
  { title: '已返厂 / 发出', key: 'qty', width: 110 },
  { title: '检验状态', key: 'inspection', width: 165 },
  { title: '发出', key: 'sent', width: 110 },
  { title: '承诺返回', key: 'date', width: 140 },
]
const backColumns = [
  { title: '工件 · 工序', key: 'name' },
  { title: '工单', key: 'wo', width: 130 },
  { title: '外协厂', key: 'sup', width: 170 },
  { title: '检验状态', key: 'inspection', width: 165 },
  { title: '返回日期', key: 'date', width: 130 },
]
</script>

<template>
  <div class="ft-page">
  <UiPageHero title="外协管理"><template #actions>
    <a-select :value="filter.wo || undefined" allow-clear show-search option-filter-prop="label" placeholder="全部工单" :options="woOptions" class="filter-wo" @change="(v: unknown) => (filter.wo = (v as string) ?? '')" />
    <UiRefreshButton @click="refreshAll()" /></template></UiPageHero>
  <div class="metrics">
    <UiStatCard label="待发出" :value="prodPending || prodError ? '—' : toSend.length" unit="道" tone="primary" clickable @click="filter.tab='send'" />
    <UiStatCard label="在外工序" :value="shownTransit(transit.length)" unit="道" tone="primary" clickable @click="selectedDay='';filter.tab='out'" />
    <UiStatCard label="超期未回" :value="shownTransit(lateCount)" unit="道" tone="late" clickable @click="selectedDay='';filter.tab='out'" />
    <UiStatCard label="待返厂数量" :value="shownTransit(remaining)" unit="件" />
  </div>
  <UiSectionCard tray>
    <template #title>
      <span class="ft-title">外协台账 <UiHelpTip>待发出：厂外外协可以开工了，点"发出"登记外协厂、承诺返回日和随件发料。在外：按外协厂分组，超期的在前；QMS 提交外协报检后，按报检数量分批累计已返厂件数。检验状态随 QMS 更新，合格结案后显示「检验合格」。待确认匹配：QMS 报检没自动对上工序的，选一个关联或忽略。</UiHelpTip></span>
    </template>
    <template #extra>
      <a-segmented v-model:value="filter.tab" class="tabs-seg" :options="tabOptions" />
      <a-select :value="filter.supplierId || undefined" allow-clear show-search option-filter-prop="label" placeholder="全部外协厂" :options="supplierOptions" class="filter-sup" @change="(v: unknown) => (filter.supplierId = (v as string) ?? '')" />
    </template>

    <div v-if="filter.tab === 'out' && !transitError" class="week-strip" aria-label="本周承诺返厂">
      <span class="week-label muted">本周返厂</span>
      <div class="week">
        <button v-for="day in days" :key="day.date" type="button" :class="{ today: day.date === today, chosen: day.date === selectedDay }" :aria-pressed="day.date === selectedDay" @click="chooseDay(day.date)">
          <span class="wk-top">{{ day.date === today ? '今' : day.weekday }} <b>{{ day.date.slice(8) }}</b></span>
          <small :class="{ late: day.quantity && day.date < today }">{{ transitPending ? '…' : day.quantity ? `${day.quantity}件${day.date < today ? '超' : ''}` : '—' }}</small>
        </button>
      </div>
    </div>

    <!-- 加载失败：数据是退回的默认空值，不能显示成"没有" -->
    <a-result v-if="(filter.tab === 'send' || filter.tab === 'back') && prodError && !prodPending" status="error" title="外协工序加载失败" :sub-title="apiError(prodError)">
      <template #extra><a-button type="primary" @click="refreshProd()">重试</a-button></template>
    </a-result>
    <a-result v-else-if="filter.tab === 'out' && transitError && !transitPending" status="error" title="在外清单加载失败" :sub-title="apiError(transitError)">
      <template #extra><a-button type="primary" @click="refreshTransit()">重试</a-button></template>
    </a-result>
    <a-spin v-else-if="filter.tab === 'send'" :spinning="prodPending">
      <a-empty v-if="!toSend.length" description="没有待发出的外协工序" />
      <a-table v-else class="ft-table" :columns="sendColumns" :data-source="toSend" row-key="stepId" size="small" :scroll="{ x: 820 }" :pagination="false">
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'name'"><button type="button" class="name-btn" @click="drawerPartId = record.partId">{{ record.partName }}</button><span class="muted"> · </span>{{ record.processName }}</template>
          <template v-else-if="column.key === 'wo'"><WoLink :no="record.workOrderNumber" /></template>
          <template v-else-if="column.key === 'sup'"><span v-if="record.supplierName">{{ record.supplierName }}</span><UiStatusTag v-else tone="risk">未选</UiStatusTag></template>
          <template v-else-if="column.key === 'owner'"><UiUserChip v-if="record.ownerName" :name="record.ownerName" /><UiStatusTag v-else tone="risk">未指定</UiStatusTag></template>
          <template v-else-if="column.key === 'date'">
            <UiStatusTag v-if="record.startLateDays" tone="late">应开工已过 {{ record.startLateDays }} 天</UiStatusTag>
            <span v-else class="muted">{{ record.planStartDate ? dayText(record.planStartDate) : '未定' }}</span>
          </template>
          <template v-else-if="column.key === 'action'">
            <a-button v-if="sendAction(record as ProdRow) === 'assign' && canAssign(record as ProdRow)" size="small" @click="host?.run('assign', record as ProdRow)">指定负责人</a-button>
            <a-button v-else-if="sendAction(record as ProdRow) === 'send' && canStep(record as ProdRow)" size="small" @click="host?.run('send', record as ProdRow)">发出</a-button>
          </template>
        </template>
      </a-table>
    </a-spin>

    <a-spin v-else-if="filter.tab === 'out'" :spinning="transitPending">
      <UiFilterChips :items="dayFilterChips" @clear-all="selectedDay = ''" />
      <a-empty v-if="!outGroups.length" :description="selectedDay ? '当天没有待返厂的工件' : '没有在外的工件'" />
      <section v-for="g in outGroups" :key="g.key" class="group">
        <header class="group-head">
          <span class="group-name">{{ g.name }}</span>
          <UiStatusTag v-if="g.late" tone="late">{{ g.late }} 项超期</UiStatusTag>
          <span class="muted">{{ g.rows.length }} 道工序 · {{ g.rows.reduce((n,r)=>n+outstanding(r),0) }} 件未回</span>
        </header>
        <a-table class="ft-table" :columns="outColumns" :data-source="g.rows" row-key="stepId" :row-class-name="rowClass" size="small" :scroll="{ x: 820 }" :pagination="false">
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'name'">
              <button type="button" class="name-btn" @click="drawerPartId = record.partId">{{ record.partName }}</button><span class="muted"> · </span>{{ record.processName }}
              <div v-if="record.sendNote" class="muted">随件发料：{{ record.sendNote }}</div>
            </template>
            <template v-else-if="column.key === 'wo'"><WoLink :no="record.workOrderNumber" /></template>
            <template v-else-if="column.key === 'qty'"><span class="num">{{ record.returnedQty }} / {{ record.quantity }} 件</span></template>
            <OutsourceInspectionStatus v-else-if="column.key === 'inspection'" :batches="record.inspectionBatches" />
            <template v-else-if="column.key === 'sent'"><span class="muted">{{ dayText(record.startedAt) || '—' }}</span></template>
            <template v-else-if="column.key === 'date'">
              <span class="muted">{{ dayText(record.promisedReturnDate) || '未填' }}</span>
              <div v-if="record.overdueDays > 0"><UiStatusTag tone="late">超期 {{ record.overdueDays }} 天</UiStatusTag></div>
              <div v-else-if="dayText(record.promisedReturnDate)===today"><UiStatusTag tone="risk">今日应回</UiStatusTag></div>
            </template>
          </template>
        </a-table>
      </section>
    </a-spin>

    <UnmatchedTable v-else-if="filter.tab === 'match'" @changed="refreshAll()" />

    <a-spin v-else :spinning="prodPending">
      <a-empty v-if="!back.length" description="近 7 天没有返回的外协工序" />
      <a-table v-else class="ft-table" :columns="backColumns" :data-source="back" row-key="stepId" size="small" :scroll="{ x: 820 }" :pagination="false">
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'name'"><button type="button" class="name-btn" @click="drawerPartId = record.partId">{{ record.partName }}</button><span class="muted"> · </span>{{ record.processName }}</template>
          <template v-else-if="column.key === 'wo'"><WoLink :no="record.workOrderNumber" /></template>
          <template v-else-if="column.key === 'sup'">{{ record.supplierName ?? '—' }}</template>
          <OutsourceInspectionStatus v-else-if="column.key === 'inspection'" :batches="record.inspectionBatches" />
          <template v-else-if="column.key === 'date'"><span class="muted">{{ dayText(record.recentReturnAt) }}</span></template>
        </template>
      </a-table>
    </a-spin>
  </UiSectionCard>

  <StepActionHost ref="host" @done="refreshAll()" />
  <PartDrawer :part-id="drawerPartId" @close="drawerPartId = null" @changed="refreshAll()" />
  </div>
</template>

<style scoped>
.metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; }
.week-strip { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
.week-label { flex: none; white-space: nowrap; }
.week { flex: 1; min-width: 0; display: grid; grid-template-columns: repeat(7, minmax(72px, 1fr)); overflow-x: auto; gap: 6px; }
.week button { font: inherit; display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 6px 10px; border: 1px solid var(--ft-border); border-radius: 8px; background: var(--ft-card-bg); cursor: pointer; font-variant-numeric: tabular-nums; }
.wk-top { font-size: 12px; color: var(--ft-text-2); white-space: nowrap; }
.wk-top b { font-size: 13px; color: var(--ft-text); margin-left: 2px; }
.week small { font-size: 12px; color: var(--ft-text-2); white-space: nowrap; }
.week .today, .week .chosen { background: var(--ft-primary-bg); }
.week .chosen { border-color: var(--ft-primary); }
.week .late { color: var(--ft-late-text); font-weight: 600; }
.group-head { background: var(--ft-fill); padding: 10px 12px; }
@media (max-width: 900px) {
  .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .week-strip { flex-direction: column; align-items: stretch; gap: 6px; }
}

.tabs-seg { max-width: 100%; overflow-x: auto; }
/* 从提醒跳过来的那道工序 */
:deep(.focus-row) > td { background: var(--ft-primary-bg) !important; }
/* 卡片右上角的切换和筛选：窄屏时换行、不超出卡片 */
:deep(.ant-card-extra) { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px; min-width: 0; max-width: 100%; }
.filter-wo { width: 200px; max-width: calc(100vw - 72px); }
.filter-sup { width: 180px; max-width: calc(100vw - 72px); }
.name-btn { padding: 0; border: none; background: none; color: var(--ft-primary); cursor: pointer; font: inherit; text-align: left; }
.name-btn:hover { text-decoration: underline; }
.name-btn:focus-visible { outline: 2px solid var(--ft-primary); outline-offset: 2px; border-radius: 4px; }
.muted { color: var(--ft-text-2); font-size: 12px; }
.num { font-variant-numeric: tabular-nums; }
.group + .group { margin-top: 16px; }
.group-head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
.group-name { font-weight: 600; font-size: 14px; }
</style>
