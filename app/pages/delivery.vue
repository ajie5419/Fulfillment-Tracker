<script setup lang="ts">
import type { ClientResponse } from '../utils/transport'
import { PROJECT_STATUS, PROJECT_STATUS_TONE, type ProjectStatus } from '#shared/project-center'
import { todayDay } from '#shared/dates'
import { projectWorkbook } from '../utils/projectWorkbook'

useHead({ title: '归档与验收' })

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

const stats = computed(() => {
  const withPlan = rows.value.filter((r) => r.fulfillment.delayRate != null)
  const avgDelayRate = withPlan.length
    ? Number((withPlan.reduce((sum, r) => sum + (r.fulfillment.delayRate ?? 0), 0) / withPlan.length).toFixed(1))
    : null
  return {
    actualShip: allUnits.value.filter((u) => u.departed?.startsWith(month.value)).length,
    actualAccept: allUnits.value.filter((u) => u.accepted?.startsWith(month.value)).length,
    backlogAccept: allUnits.value.filter((u) => u.departed && !u.accepted).length,
    archivedOrders: rows.value.filter((r) => Boolean(r.completed)).length,
    avgDelayRate,
  }
})
const statDisplay = (n: number | string | null) => (pending.value || error.value || n == null ? '—' : n)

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
  { title: '工单号', key: 'wo', width: 140 },
  { title: '设备 / 客户', key: 'name', width: 190 },
  { title: '启动 / 完成', key: 'period', width: 150 },
  { title: '履约状态', key: 'status', width: 102 },
  { title: '离厂 / 验收', key: 'progress', width: 146 },
  { title: '节点延期率', key: 'delayRate', width: 100, align: 'right' as const },
  { title: '延期部门', key: 'delayedDepts', width: 170 },
  { title: '操作', key: 'ops', width: 112, align: 'right' as const },
]

async function exportExcel() {
  if (!data.value || exporting.value) return
  exporting.value = true
  try {
    const bytes = await projectWorkbook(data.value, month.value || data.value.today.slice(0, 7))
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]))
    const link = document.createElement('a')
    link.download = `项目归档验收台账-${data.value.today}.xlsx`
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
    <UiPageHero title="归档与验收" summary="负责现场验收及项目履约过程全貌归档：启动/完成时间、延期率、延期部门与原因、单台档案及过程资料">
      <template #actions>
        <a-button v-if="data?.canPlan" @click="importOpen = true">导入历史 Excel</a-button>
        <a-button :loading="exporting" :disabled="!data" @click="exportExcel">导出归档台账</a-button>
        <UiRefreshButton @click="refresh()" />
      </template>
    </UiPageHero>

    <div class="ft-stats">
      <UiStatCard label="已离厂待验收" :value="statDisplay(stats.backlogAccept)" unit="台" tone="risk" clickable :active="stageFilter === 'awaiting_accept'" @click="stageFilter = stageFilter === 'awaiting_accept' ? 'all' : 'awaiting_accept'" />
      <UiStatCard label="已验收归档" :value="statDisplay(stats.archivedOrders)" unit="项" tone="done" clickable :active="stageFilter === 'accepted'" @click="stageFilter = stageFilter === 'accepted' ? 'all' : 'accepted'" />
      <UiStatCard label="平均节点延期率" :value="statDisplay(stats.avgDelayRate)" unit="%" />
      <UiStatCard :label="`${month} 离厂 / 验收`" :value="pending || error ? '—' : `${stats.actualShip} / ${stats.actualAccept}`" unit="台" />
    </div>

    <a-result v-if="error && !pending" status="error" title="归档与验收数据加载失败" :sub-title="apiError(error)">
      <template #extra><a-button type="primary" @click="refresh()">重试</a-button></template>
    </a-result>

    <UiSectionCard v-else title="项目归档与验收台账" padding="none">
      <template #extra>
        <div class="deliv-tools">
          <a-segmented
            v-model:value="stageFilter"
            size="small"
            :options="[
              { value: 'all', label: '全部' },
              { value: 'awaiting_accept', label: '待验收' },
              { value: 'to_ship', label: '待发完' },
              { value: 'accepted', label: '已归档' },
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
          <template v-else-if="column.key === 'period'">
            <div class="mono">起 {{ record.fulfillment.startedAt || '—' }}</div>
            <div class="sub mono" :class="{ late: record.delayed }">
              {{ record.fulfillment.completedAt ? `完 ${record.fulfillment.completedAt}` : `交期 ${record.due}` }}
            </div>
          </template>
          <template v-else-if="column.key === 'status'">
            <UiStatusTag :tone="statusTone[record.status as ProjectStatus]">{{ PROJECT_STATUS[record.status as ProjectStatus] }}</UiStatusTag>
          </template>
          <template v-else-if="column.key === 'progress'">
            <div class="mono">离厂 <b>{{ record.shipped }}/{{ record.quantity }}</b></div>
            <div class="sub mono" :class="{ risk: record.shipped - record.accepted > 0 }">验收 {{ record.accepted }}/{{ record.quantity }}<template v-if="record.shipped - record.accepted > 0">（待 {{ record.shipped - record.accepted }}）</template></div>
          </template>
          <template v-else-if="column.key === 'delayRate'">
            <span class="mono" :class="{ late: (record.fulfillment.delayRate ?? 0) > 0 }">
              {{ record.fulfillment.delayRate == null ? '—' : `${record.fulfillment.delayRate}%` }}
            </span>
          </template>
          <template v-else-if="column.key === 'delayedDepts'">
            <span v-if="!record.fulfillment.delayedDepts.length" class="sub">—</span>
            <div v-else class="dept-list">
              <UiStatusTag v-for="d in record.fulfillment.delayedDepts.slice(0, 3)" :key="d.dept" tone="late">{{ d.label }} {{ d.delayedNodes }}</UiStatusTag>
            </div>
          </template>
          <template v-else-if="column.key === 'ops'">
            <a-button size="small" @click="activeWo = record.wo">归档与验收</a-button>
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
.dept-list { display: flex; flex-wrap: wrap; gap: 4px; }
</style>
