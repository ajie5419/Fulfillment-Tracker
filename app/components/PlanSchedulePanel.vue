<script setup lang="ts">
import type { ClientResponse } from '../utils/transport'
import { DEFAULT_CAPACITY, MAX_BATCH, TEXT_LIMIT, projectBody, rollingMonths } from '#shared/project-center'
import { todayDay } from '#shared/dates'

type Board = ClientResponse<'/api/projects', 'GET'>
type Row = Board['rows'][number]

const route = useRoute()
const router = useRouter()
const { data, pending, error, refresh } = await useApiFetch<Board>('/api/projects', { key: 'plan-schedule-board' })

const month = ref(todayDay().slice(0, 7))
const search = ref('')
const busy = ref(false)
const capacity = ref(DEFAULT_CAPACITY)
const activeUnitWo = computed<string | null>({
  get: () => (typeof route.query.scheduleWo === 'string' && route.query.scheduleWo ? route.query.scheduleWo : null),
  set: (v) => void router.replace({ query: { ...route.query, scheduleWo: v || undefined } }),
})
const selectedUnitRow = computed(() => rows.value.find((r) => r.wo === activeUnitWo.value) ?? null)
const canOperateUnits = (r: Row) => r.rights.ship || r.rights.production || r.rights.quality || r.rights.manage

const rows = computed(() => data.value?.rows ?? [])
const months = computed(() => (month.value ? rollingMonths(month.value) : []))
const allUnits = computed(() => rows.value.flatMap((r) => r.units))
const loads = computed(() =>
  months.value.map((m) => {
    const plan = allUnits.value.filter((u) => u.assemblyMonth === m).length
    const actual = allUnits.value.filter((u) => u.assembled?.startsWith(m)).length
    const cap = data.value?.capacity.find((c) => c.month === m)?.units ?? DEFAULT_CAPACITY
    return { m, plan, actual, capacity: cap, over: plan > cap }
  }),
)

watch([month, () => loads.value[0]?.capacity], ([, n]) => (capacity.value = n ?? DEFAULT_CAPACITY), { immediate: true })

const filteredRows = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return rows.value
  return rows.value.filter((r) => [r.wo, r.name, r.customer, r.division, r.manager].join(' ').toLowerCase().includes(q))
})

const columns = computed(() => [
  { title: '工单号', key: 'wo', width: 145, fixed: 'left' as const },
  { title: '设备 / 客户', key: 'name', width: 200 },
  { title: '合同交期', key: 'due', width: 108 },
  { title: '合同台数', key: 'qty', width: 84, align: 'right' as const },
  ...months.value.map((m) => ({ title: m, key: `m:${m}`, width: 82, align: 'center' as const })),
  { title: '冲突提醒', key: 'conflicts', width: 170 },
  { title: '操作', key: 'ops', width: 184, align: 'right' as const, fixed: 'right' as const },
])

async function saveCapacity() {
  if (busy.value || !month.value) return
  busy.value = true
  try {
    const previous = data.value?.capacity.find((c) => c.month === month.value)?.units ?? null
    await clientRequest('/api/projects/capacity', { method: 'POST', body: { month: month.value, units: capacity.value, previous } })
    message.success(`${month.value} 月产能已更新为 ${capacity.value} 台`)
    await refresh()
  } catch (e) {
    message.error(apiError(e))
  } finally {
    busy.value = false
  }
}

// 排产调整弹窗
const editing = ref<Row | null>(null)
const form = reactive({
  units: [] as number[],
  assemblyMonth: '',
  shipmentPlan: '',
  acceptancePlan: '',
  reason: '',
  syncPlan: false,
})

function openScheduleByWo(wo: string) {
  const row = rows.value.find((r) => r.wo === wo)
  if (row) openSchedule(row)
}

function openSchedule(row: Row) {
  editing.value = row
  const unitNos = Array.from({ length: Math.min(row.quantity, MAX_BATCH) }, (_, i) => i + 1)
  const first = row.units[0]
  Object.assign(form, {
    units: unitNos,
    assemblyMonth: first?.assemblyMonth || month.value,
    shipmentPlan: first?.shipmentPlan || '',
    acceptancePlan: first?.acceptancePlan || '',
    reason: '',
    syncPlan: false,
  })
}

const unitOptions = computed(() => {
  const row = editing.value
  if (!row) return []
  return Array.from({ length: Math.min(row.quantity, MAX_BATCH) }, (_, i) => {
    const n = i + 1
    const u = row.units.find((x) => x.ordinal === n)
    return { value: n, label: `${n} 号${u?.serial ? ` (${u.serial})` : ''}${u?.assemblyMonth ? ` · ${u.assemblyMonth}` : ''}` }
  })
})

async function submitSchedule() {
  if (!editing.value || busy.value) return
  if (!form.units.length) return message.warning('请至少选择一台设备')
  if (!form.reason.trim()) return message.warning('请填写排产依据或变更原因')
  const body = {
    workOrderNumber: editing.value.wo,
    version: editing.value.version,
    action: {
      type: 'SCHEDULE' as const,
      units: form.units,
      assemblyMonth: form.assemblyMonth || null,
      shipmentPlan: form.shipmentPlan || null,
      acceptancePlan: form.acceptancePlan || null,
      reason: form.reason.trim(),
      syncPlan: form.syncPlan,
    },
  }
  const parsed = projectBody.safeParse(body)
  if (!parsed.success) return message.error(parsed.error.issues.map((i) => i.message).join('，'))
  busy.value = true
  try {
    await clientRequest('/api/projects', { method: 'POST', body })
    message.success('排产已提交，请在「计划审批」页签查看领导审批进度')
    editing.value = null
    await refresh()
  } catch (e) {
    message.error(apiError(e))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="sched-wrap">
    <a-result v-if="error && !pending" status="error" title="综合排产数据加载失败" :sub-title="apiError(error)">
      <template #extra><a-button type="primary" @click="refresh()">重试</a-button></template>
    </a-result>

    <template v-else>
      <UiSectionCard
        title="六个月滚动组装负荷"
        :sub="data?.limited ? '仅统计当前可见工单，非全厂负荷' : `按全部可见工单汇总，默认每月上限 ${DEFAULT_CAPACITY} 台`"
      >
        <template #extra>
          <div class="cap-tools">
            <a-input v-model:value="month" type="month" size="small" style="width: 140px" aria-label="起始月份" />
            <template v-if="data?.canPlan && month">
              <a-input-number v-model:value="capacity" :min="0" :max="99999" size="small" style="width: 96px" addon-after="台" />
              <a-button size="small" type="primary" class="ft-btn-ink" :loading="busy" @click="saveCapacity">存月产能</a-button>
            </template>
            <UiRefreshButton @click="refresh()" />
          </div>
        </template>
        <a-spin :spinning="pending">
          <div class="load-grid">
            <div v-for="l in loads" :key="l.m" class="load-card">
              <div class="load-head">
                <strong>{{ l.m }}</strong>
                <UiStatusTag :tone="l.over ? 'late' : 'done'">{{ l.over ? `超 ${l.plan - l.capacity} 台` : `余 ${l.capacity - l.plan} 台` }}</UiStatusTag>
              </div>
              <div class="load-nums">计划 <b>{{ l.plan }}</b> / {{ l.capacity }} 台 · 实绩 {{ l.actual }}</div>
              <a-progress :percent="Math.min(100, Math.round((l.plan * 100) / Math.max(1, l.capacity)))" :status="l.over ? 'exception' : 'normal'" :show-info="false" size="small" />
            </div>
          </div>
        </a-spin>
      </UiSectionCard>

      <UiSectionCard title="工单月度排产表" padding="none">
        <template #extra>
          <a-input-search v-model:value="search" allow-clear placeholder="搜工单号、设备、客户、事业部" style="width: 240px" size="small" />
        </template>
        <a-table
          :loading="pending"
          :columns="columns"
          :data-source="filteredRows"
          row-key="wo"
          size="middle"
          :scroll="{ x: 1080 }"
          :pagination="{ pageSize: 20, hideOnSinglePage: true }"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'wo'">
              <WoLink :no="record.wo" />
            </template>
            <template v-else-if="column.key === 'name'">
              <div class="cell-main">{{ record.name || '—' }}</div>
              <div class="cell-sub">{{ record.customer }}</div>
            </template>
            <template v-else-if="column.key === 'due'">
              <span class="mono" :class="{ late: record.delayed }">{{ record.due }}</span>
            </template>
            <template v-else-if="column.key === 'qty'">
              <span class="mono">{{ record.quantity }}</span>
            </template>
            <template v-else-if="String(column.key).startsWith('m:')">
              <span class="mono">{{ record.units.filter((u: Row['units'][number]) => u.assemblyMonth === String(column.key).slice(2)).length || '—' }}</span>
            </template>
            <template v-else-if="column.key === 'conflicts'">
              <UiStatusTag v-if="record.planConflicts.length" tone="late">{{ record.planConflicts[0] }}</UiStatusTag>
              <span v-else class="cell-sub">正常</span>
            </template>
            <template v-else-if="column.key === 'ops'">
              <a-space size="small">
                <a-button v-if="canOperateUnits(record as Row)" size="small" type="primary" ghost @click="activeUnitWo = record.wo">交付登记</a-button>
                <a-button v-if="data?.canPlan" size="small" @click="openScheduleByWo(record.wo)">排产调整</a-button>
                <NuxtLink v-else-if="!canOperateUnits(record as Row)" :to="{ path: '/plan', query: { wo: record.wo } }"><a-button size="small">看总计划</a-button></NuxtLink>
              </a-space>
            </template>
          </template>
        </a-table>
      </UiSectionCard>
    </template>

    <a-modal
      :open="!!editing"
      :title="editing ? `${editing.wo} · 排产与交付计划调整` : '排产调整'"
      ok-text="提交排产审批"
      :confirm-loading="busy"
      width="560px"
      @ok="submitSchedule"
      @cancel="editing = null"
    >
      <a-form layout="vertical" class="ft-modal-stack">
        <a-form-item label="选择设备（所选设备将统一应用以下计划）" required>
          <a-select v-model:value="form.units" mode="multiple" :options="unitOptions" placeholder="选择设备序号" />
        </a-form-item>
        <div class="ft-modal-grid">
          <a-form-item label="计划组装月份">
            <a-input v-model:value="form.assemblyMonth" type="month" />
          </a-form-item>
          <a-form-item label="计划离厂日期">
            <UiDatePicker v-model:value="form.shipmentPlan" style="width: 100%" />
          </a-form-item>
          <a-form-item label="计划验收日期">
            <UiDatePicker v-model:value="form.acceptancePlan" style="width: 100%" />
          </a-form-item>
          <a-form-item label="联动总计划">
            <a-checkbox v-model:checked="form.syncPlan">批准后同步调整生产节点</a-checkbox>
          </a-form-item>
        </div>
        <a-form-item label="安排依据或变更原因" required>
          <a-input v-model:value="form.reason" :maxlength="TEXT_LIMIT" placeholder="说明本次排产调整原因，提交后等待领导批准" />
        </a-form-item>
      </a-form>
    </a-modal>

    <DeliveryUnitDrawer
      :open="!!selectedUnitRow"
      :row="selectedUnitRow"
      :can-plan="!!data?.canPlan"
      :today="data?.today ?? todayDay()"
      @close="activeUnitWo = null"
      @changed="refresh()"
    />
  </div>
</template>

<style scoped>
.sched-wrap { display: flex; flex-direction: column; gap: 16px; font-variant-numeric: tabular-nums; }
.cap-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.load-grid { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 10px; }
.load-card { border: 1px solid var(--ft-border); border-radius: 10px; padding: 10px 12px; background: var(--ft-card-bg); display: flex; flex-direction: column; gap: 6px; }
.load-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.load-nums { font-size: 12px; color: var(--ft-text-2); }
.cell-main { font-weight: 500; color: var(--ft-text); }
.cell-sub { font-size: 12px; color: var(--ft-text-3); }
.mono { font-variant-numeric: tabular-nums; white-space: nowrap; }
.late { color: var(--ft-late-text); font-weight: 600; }
@media (max-width: 1100px) { .load-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 640px) { .load-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
