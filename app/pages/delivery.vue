<script setup lang="ts">
import type { ClientResponse } from '../utils/transport'
import { PROJECT_STATUS, PROJECT_STATUS_TONE, type ProjectStatus } from '#shared/project-center'
import { todayDay } from '#shared/dates'
import { projectWorkbook } from '../utils/projectWorkbook'

useHead({ title: '发货与验收' })

type Board = ClientResponse<'/api/projects', 'GET'>
type Row = Board['rows'][number]

const route = useRoute()
const router = useRouter()
const { data, pending, error, refresh } = await useApiFetch<Board>('/api/projects', { key: 'delivery-board' })

const month = ref(todayDay().slice(0, 7))
const search = ref('')
const stageFilter = ref<'all' | 'to_ship' | 'awaiting_accept' | 'accepted' | 'focus'>('all')
const exporting = ref(false)
const importOpen = ref(false)
const activeWo = computed<string | null>({
  get: () => (typeof route.query.wo === 'string' && route.query.wo ? route.query.wo : null),
  set: (v) => void router.replace({ query: { ...route.query, wo: v || undefined } }),
})

const statusTone = PROJECT_STATUS_TONE

const rows = computed(() => data.value?.rows ?? [])
const allUnits = computed(() => rows.value.flatMap((r) => r.units))
const selectedRow = computed(() => rows.value.find((r) => r.wo === activeWo.value) ?? null)

const stats = computed(() => ({
  planShip: allUnits.value.filter((u) => u.shipmentPlan?.startsWith(month.value)).length,
  actualShip: allUnits.value.filter((u) => u.departed?.startsWith(month.value)).length,
  planAccept: allUnits.value.filter((u) => u.acceptancePlan?.startsWith(month.value)).length,
  backlogAccept: allUnits.value.filter((u) => u.departed && !u.accepted).length,
}))
const statDisplay = (n: number) => (pending.value || error.value ? '—' : n)

const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  return rows.value.filter((r) => {
    if (stageFilter.value === 'to_ship' && r.shipped >= r.quantity) return false
    if (stageFilter.value === 'awaiting_accept' && !(r.shipped > r.accepted)) return false
    if (stageFilter.value === 'accepted' && !r.completed) return false
    if (stageFilter.value === 'focus' && !r.focus) return false
    if (!q) return true
    return [r.wo, r.name, r.customer, r.contract, r.manager, r.division].join(' ').toLowerCase().includes(q)
  })
})

const columns = [
  { title: '工单号', key: 'wo', width: 145 },
  { title: '设备 / 客户', key: 'name', width: 210 },
  { title: '合同交期', key: 'due', width: 108 },
  { title: '履约状态', key: 'status', width: 112 },
  { title: '组装', key: 'assembled', width: 84, align: 'right' as const },
  { title: '离厂（本月 / 累计）', key: 'shipped', width: 148 },
  { title: '验收（本月 / 累计）', key: 'accepted', width: 148 },
  { title: '待验收', key: 'backlog', width: 78, align: 'right' as const },
  { title: '操作', key: 'ops', width: 112, align: 'right' as const },
]

async function exportExcel() {
  if (!data.value || exporting.value) return
  exporting.value = true
  try {
    const bytes = await projectWorkbook(data.value, month.value || data.value.today.slice(0, 7))
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]))
    const link = document.createElement('a')
    link.download = `发货验收台账-${data.value.today}.xlsx`
    link.href = url
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (e) {
    message.error(apiError(e))
  } finally {
    exporting.value = false
  }
}
</script>

<template>
  <div class="delivery-page">
    <UiPageHero title="发货与验收" summary="按单台设备管理出厂编号、分批离厂、现场跟进、客户验收单及单台设备档案">
      <template #actions>
        <a-button v-if="data?.canPlan" @click="importOpen = true">导入历史 Excel</a-button>
        <a-button :loading="exporting" :disabled="!data" @click="exportExcel">导出台账 Excel</a-button>
        <UiRefreshButton @click="refresh()" />
      </template>
    </UiPageHero>

    <div class="ft-stats">
      <UiStatCard :label="`${month} 计划离厂`" :value="statDisplay(stats.planShip)" unit="台" clickable :active="stageFilter === 'to_ship'" @click="stageFilter = stageFilter === 'to_ship' ? 'all' : 'to_ship'" />
      <UiStatCard :label="`${month} 实际离厂`" :value="statDisplay(stats.actualShip)" unit="台" tone="done" />
      <UiStatCard :label="`${month} 计划验收`" :value="statDisplay(stats.planAccept)" unit="台" />
      <UiStatCard label="已离厂待验收" :value="statDisplay(stats.backlogAccept)" unit="台" tone="risk" clickable :active="stageFilter === 'awaiting_accept'" @click="stageFilter = stageFilter === 'awaiting_accept' ? 'all' : 'awaiting_accept'" />
    </div>

    <a-result v-if="error && !pending" status="error" title="发货验收数据加载失败" :sub-title="apiError(error)">
      <template #extra><a-button type="primary" @click="refresh()">重试</a-button></template>
    </a-result>

    <UiSectionCard v-else title="工单设备交付台账" padding="none">
      <template #extra>
        <div class="deliv-tools">
          <a-segmented
            v-model:value="stageFilter"
            size="small"
            :options="[
              { value: 'all', label: '全部' },
              { value: 'to_ship', label: '待发完' },
              { value: 'awaiting_accept', label: '待验收' },
              { value: 'accepted', label: '已验收' },
              { value: 'focus', label: '重点项目' },
            ]"
          />
          <a-input v-model:value="month" type="month" size="small" style="width: 136px" aria-label="统计月份" />
          <a-input-search v-model:value="search" allow-clear size="small" placeholder="搜工单、客户、合同号、负责人" style="width: 220px" />
        </div>
      </template>

      <a-table
        :loading="pending"
        :columns="columns"
        :data-source="filtered"
        row-key="wo"
        size="middle"
        :pagination="{ pageSize: 20, hideOnSinglePage: true }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'wo'">
            <WoLink :no="record.wo" />
            <div v-if="record.contract" class="sub mono">{{ record.contract }}</div>
          </template>
          <template v-else-if="column.key === 'name'">
            <div class="main">{{ record.name || '—' }} <UiStatusTag v-if="record.focus" tone="risk">{{ record.focusLevelLabel || '重点' }}</UiStatusTag></div>
            <div class="sub">{{ record.customer }}</div>
          </template>
          <template v-else-if="column.key === 'due'">
            <span class="mono" :class="{ late: record.delayed }">{{ record.due }}</span>
          </template>
          <template v-else-if="column.key === 'status'">
            <UiStatusTag :tone="statusTone[record.status as ProjectStatus]">{{ PROJECT_STATUS[record.status as ProjectStatus] }}</UiStatusTag>
          </template>
          <template v-else-if="column.key === 'assembled'">
            <span class="mono">{{ record.assembled }}/{{ record.quantity }}</span>
          </template>
          <template v-else-if="column.key === 'shipped'">
            <span class="mono">
              本月 {{ record.units.filter((u: Row['units'][number]) => u.departed?.startsWith(month)).length }}/{{ record.units.filter((u: Row['units'][number]) => u.shipmentPlan?.startsWith(month)).length }} · 累计 <b>{{ record.shipped }}/{{ record.quantity }}</b>
            </span>
          </template>
          <template v-else-if="column.key === 'accepted'">
            <span class="mono">
              本月 {{ record.units.filter((u: Row['units'][number]) => u.accepted?.startsWith(month)).length }}/{{ record.units.filter((u: Row['units'][number]) => u.acceptancePlan?.startsWith(month)).length }} · 累计 <b>{{ record.accepted }}/{{ record.quantity }}</b>
            </span>
          </template>
          <template v-else-if="column.key === 'backlog'">
            <span class="mono" :class="{ risk: record.shipped - record.accepted > 0 }">{{ record.shipped - record.accepted }}</span>
          </template>
          <template v-else-if="column.key === 'ops'">
            <a-button size="small" @click="activeWo = record.wo">管理设备</a-button>
          </template>
        </template>
      </a-table>
    </UiSectionCard>

    <DeliveryUnitDrawer
      :open="!!selectedRow"
      :row="selectedRow"
      :can-plan="!!data?.canPlan"
      :today="data?.today ?? todayDay()"
      @close="activeWo = null"
      @changed="refresh()"
    />
    <a-modal :open="importOpen" title="导入历史 Excel 台账（只读佐证）" :footer="null" width="720px" @cancel="importOpen = false">
      <ProjectHistoryImport :work-orders="rows.map((r) => r.wo)" @imported="() => { refresh() }" />
    </a-modal>
  </div>
</template>

<style scoped>
.delivery-page { display: flex; flex-direction: column; gap: 16px; font-variant-numeric: tabular-nums; }
.deliv-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.main { font-weight: 500; color: var(--ft-text); display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.sub { font-size: 12px; color: var(--ft-text-3); }
.mono { font-variant-numeric: tabular-nums; white-space: nowrap; }
.late { color: var(--ft-late-text); font-weight: 600; }
.risk { color: var(--ft-risk-text); font-weight: 600; }
</style>
