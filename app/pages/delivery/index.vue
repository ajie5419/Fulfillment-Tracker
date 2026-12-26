<script setup lang="ts">
import type { ClientResponse } from '../../utils/transport'
import { LONG_UNACCEPTED_DAYS } from '#shared/project-center'
import { dayDiff, todayDay } from '#shared/dates'
import { projectWorkbook } from '../../utils/projectWorkbook'

useHead({ title: '归档与验收' })

type Board = ClientResponse<'/api/projects', 'GET'>
type Row = Board['rows'][number]

const route = useRoute()
const router = useRouter()

// 兼容旧链接 /delivery?wo=XXX -> 自动跳转到独立项目档案页
if (typeof route.query.wo === 'string' && route.query.wo) {
  await navigateTo(`/delivery/${encodeURIComponent(route.query.wo)}`, { replace: true })
}

const { data, pending, error, refresh } = await useApiFetch<Board>('/api/projects', { key: 'delivery-board' })

const tab = computed<'awaiting' | 'archived'>({
  get: () => (route.query.tab === 'archived' ? 'archived' : 'awaiting'),
  set: (v) => void router.replace({ query: { ...route.query, tab: v === 'awaiting' ? undefined : v } }),
})
const search = ref('')
const month = ref('')
const exporting = ref(false)
const importOpen = ref(false)

const rows = computed(() => data.value?.rows ?? [])
const today = computed(() => data.value?.today ?? todayDay())

const awaitingRows = computed(() => rows.value.filter((r) => r.shipped > r.accepted))
const archivedRows = computed(() => rows.value.filter((r) => Boolean(r.completed)))

const stats = computed(() => {
  const backlogUnits = awaitingRows.value.reduce((s, r) => s + (r.shipped - r.accepted), 0)
  const delivered = rows.value.filter((r) => r.fulfillment.shippedAt != null && r.fulfillment.deliveryVarianceDays != null)
  const onTimeDelivered = delivered.filter((r) => (r.fulfillment.deliveryVarianceDays ?? 1) <= 0).length
  const onTimeRate = delivered.length ? Number(((onTimeDelivered * 100) / delivered.length).toFixed(1)) : null
  const withPlan = [...awaitingRows.value, ...archivedRows.value].filter((r) => r.fulfillment.sourceDelayRate != null)
  const avgSourceDelayRate = withPlan.length
    ? Number((withPlan.reduce((s, r) => s + (r.fulfillment.sourceDelayRate ?? 0), 0) / withPlan.length).toFixed(1))
    : null
  return {
    awaitingOrders: awaitingRows.value.length,
    backlogUnits,
    archivedOrders: archivedRows.value.length,
    onTimeRate,
    avgSourceDelayRate,
  }
})
const statDisplay = (n: number | null) => (pending.value || error.value || n == null ? '—' : n)

function matchesSearch(r: Row) {
  const q = search.value.trim().toLowerCase()
  if (!q) return true
  return [r.wo, r.name, r.customer, r.contract, r.manager, r.division].join(' ').toLowerCase().includes(q)
}

const visibleAwaiting = computed(() => awaitingRows.value.filter(matchesSearch))
const visibleArchived = computed(() =>
  archivedRows.value.filter((r) => {
    if (!matchesSearch(r)) return false
    if (month.value) {
      const m = month.value
      if (!r.fulfillment.completedAt?.startsWith(m) && !r.fulfillment.shippedAt?.startsWith(m)) return false
    }
    return true
  }),
)

function maxWaitingDays(r: Row): number {
  const days = r.units
    .filter((u) => u.departed && !u.accepted)
    .map((u) => dayDiff(u.departed as string, today.value))
  return days.length ? Math.max(...days) : 0
}

function latestSiteNote(r: Row): string {
  const notes = r.units.map((u) => u.siteNote).filter((v): v is string => Boolean(v))
  return notes.at(-1) ?? ''
}

function varianceLabel(v: number | null) {
  if (v == null) return '—'
  if (v > 0) return `延期 ${v} 天`
  if (v < 0) return `提前 ${Math.abs(v)} 天`
  return '按期交付'
}

const awaitingColumns = [
  { title: '工单号 / 合同号', key: 'wo', width: 156 },
  { title: '设备 / 客户', key: 'name', width: 220 },
  { title: '离厂 / 待验收', key: 'progress', width: 150 },
  { title: '已离厂等待', key: 'waitDays', width: 112, align: 'right' as const },
  { title: '最新现场跟进', key: 'siteNote' },
  { title: '操作', key: 'ops', width: 136, align: 'right' as const },
]

const archivedColumns = [
  { title: '工单号 / 合同号', key: 'wo', width: 152 },
  { title: '设备 / 客户', key: 'name', width: 200 },
  { title: '启动 → 离厂 / 验收', key: 'period', width: 196 },
  { title: '交期偏差（离厂）', key: 'variance', width: 126 },
  { title: '源头延期率', key: 'delayRate', width: 126, align: 'right' as const },
  { title: '源头延期部门', key: 'delayedDepts', width: 180 },
  { title: '操作', key: 'ops', width: 108, align: 'right' as const },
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
  <div class="archive-page">
    <UiPageHero
      title="归档与验收"
      summary="只管离厂后的现场验收跟进与项目结项电子档案；厂内组装、出厂检验与装车离厂请在「项目计划 → 综合排产与产能」登记"
    >
      <template #actions>
        <a-button v-if="data?.canPlan" @click="importOpen = true">导入历史 Excel</a-button>
        <a-button :loading="exporting" :disabled="!data" @click="exportExcel">导出归档台账</a-button>
        <UiRefreshButton @click="refresh()" />
      </template>
    </UiPageHero>

    <div class="ft-stats">
      <UiStatCard label="已离厂待验收" :value="statDisplay(stats.backlogUnits)" unit="台" :sub="`${stats.awaitingOrders} 个项目`" tone="risk" clickable :active="tab === 'awaiting'" @click="tab = 'awaiting'" />
      <UiStatCard label="已验收归档" :value="statDisplay(stats.archivedOrders)" unit="项" tone="done" clickable :active="tab === 'archived'" @click="tab = 'archived'" />
      <UiStatCard label="按期交付率" :value="statDisplay(stats.onTimeRate)" unit="%" sub="按全量离厂对比合同交期" />
      <UiStatCard label="平均源头延期率" :value="statDisplay(stats.avgSourceDelayRate)" unit="%" sub="仅计责任部门源头延误" />
    </div>

    <a-result v-if="error && !pending" status="error" title="归档与验收数据加载失败" :sub-title="apiError(error)">
      <template #extra><a-button type="primary" @click="refresh()">重试</a-button></template>
    </a-result>

    <UiSectionCard v-else padding="none">
      <template #header>
        <div class="list-head">
          <a-segmented
            v-model:value="tab"
            :options="[
              { value: 'awaiting', label: `待验收 (${stats.awaitingOrders})` },
              { value: 'archived', label: `已归档 (${stats.archivedOrders})` },
            ]"
          />
          <div class="list-tools">
            <a-input v-if="tab === 'archived'" v-model:value="month" type="month" allow-clear size="small" style="width: 140px" aria-label="按年月筛选" />
            <a-input-search v-model:value="search" allow-clear size="small" placeholder="搜工单号、项目、客户、合同号" style="width: 240px" />
          </div>
        </div>
      </template>

      <a-table
        v-if="tab === 'awaiting'"
        :loading="pending"
        :columns="awaitingColumns"
        :data-source="visibleAwaiting"
        row-key="wo"
        size="middle"
        :locale="{ emptyText: '当前没有已离厂待验收的项目' }"
        :pagination="{ pageSize: 20, hideOnSinglePage: true }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'wo'">
            <NuxtLink :to="`/delivery/${encodeURIComponent(record.wo)}?tab=acceptance`" class="wo-link mono">{{ record.wo }}</NuxtLink>
            <div v-if="record.contract" class="sub mono">{{ record.contract }}</div>
          </template>
          <template v-else-if="column.key === 'name'">
            <div class="main">{{ record.name || '—' }} <span class="sub">· {{ record.quantity }} 台</span></div>
            <div class="sub">{{ record.customer }}</div>
          </template>
          <template v-else-if="column.key === 'progress'">
            <div class="mono">已离厂 <b>{{ record.shipped }}/{{ record.quantity }}</b></div>
            <div class="sub mono risk">待验收 {{ record.shipped - record.accepted }} 台</div>
          </template>
          <template v-else-if="column.key === 'waitDays'">
            <span class="mono" :class="{ late: maxWaitingDays(record as Row) >= LONG_UNACCEPTED_DAYS }">
              {{ maxWaitingDays(record as Row) }} 天
            </span>
          </template>
          <template v-else-if="column.key === 'siteNote'">
            <span v-if="latestSiteNote(record as Row)" class="note-text">{{ latestSiteNote(record as Row) }}</span>
            <span v-else class="sub">暂无现场进展</span>
          </template>
          <template v-else-if="column.key === 'ops'">
            <NuxtLink :to="`/delivery/${encodeURIComponent(record.wo)}?tab=acceptance`">
              <a-button size="small" type="primary" class="ft-btn-ink">现场验收</a-button>
            </NuxtLink>
          </template>
        </template>
      </a-table>

      <a-table
        v-else
        :loading="pending"
        :columns="archivedColumns"
        :data-source="visibleArchived"
        row-key="wo"
        size="middle"
        :locale="{ emptyText: '暂无已归档项目' }"
        :pagination="{ pageSize: 20, hideOnSinglePage: true }"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'wo'">
            <NuxtLink :to="`/delivery/${encodeURIComponent(record.wo)}`" class="wo-link mono">{{ record.wo }}</NuxtLink>
            <div v-if="record.contract" class="sub mono">{{ record.contract }}</div>
          </template>
          <template v-else-if="column.key === 'name'">
            <div class="main">{{ record.name || '—' }} <span class="sub">· {{ record.quantity }} 台</span></div>
            <div class="sub">{{ record.customer }}</div>
          </template>
          <template v-else-if="column.key === 'period'">
            <div class="mono">{{ record.fulfillment.startedAt || '—' }} → {{ record.fulfillment.shippedAt || '—' }}</div>
            <div class="sub mono">
              验收 {{ record.fulfillment.completedAt || '—' }}
              <template v-if="record.fulfillment.durationDays != null"> · 历时 {{ record.fulfillment.durationDays }} 天</template>
            </div>
          </template>
          <template v-else-if="column.key === 'variance'">
            <UiStatusTag
              :tone="record.fulfillment.deliveryVarianceDays == null ? 'none' : record.fulfillment.deliveryVarianceDays > 0 ? 'late' : 'done'"
            >
              {{ varianceLabel(record.fulfillment.deliveryVarianceDays) }}
            </UiStatusTag>
          </template>
          <template v-else-if="column.key === 'delayRate'">
            <div class="mono" :class="{ late: (record.fulfillment.sourceDelayRate ?? 0) > 0 }">
              {{ record.fulfillment.sourceDelayRate == null ? '—' : `${record.fulfillment.sourceDelayRate}%` }}
            </div>
            <div v-if="record.fulfillment.totalLeafNodes" class="sub mono">
              源头 {{ record.fulfillment.sourceDelayedNodes }} / 总延 {{ record.fulfillment.delayedLeafNodes }}
            </div>
          </template>
          <template v-else-if="column.key === 'delayedDepts'">
            <span v-if="!record.fulfillment.delayedDepts.length" class="sub">无源头延期</span>
            <div v-else class="dept-list">
              <UiStatusTag v-for="d in record.fulfillment.delayedDepts.slice(0, 3)" :key="d.dept" tone="late">
                {{ d.label }} {{ d.sourceNodes }}
              </UiStatusTag>
            </div>
          </template>
          <template v-else-if="column.key === 'ops'">
            <NuxtLink :to="`/delivery/${encodeURIComponent(record.wo)}`">
              <a-button size="small">查看档案</a-button>
            </NuxtLink>
          </template>
        </template>
      </a-table>
    </UiSectionCard>

    <a-modal :open="importOpen" title="导入历史 Excel 台账（只读佐证）" :footer="null" width="720px" @cancel="importOpen = false">
      <ProjectHistoryImport :work-orders="rows.map((r) => r.wo)" @imported="() => { refresh() }" />
    </a-modal>
  </div>
</template>

<style scoped>
.archive-page { display: flex; flex-direction: column; gap: 16px; font-variant-numeric: tabular-nums; }
.list-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; width: 100%; }
.list-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.wo-link { font-weight: 600; color: var(--ft-primary-text); }
.main { font-weight: 500; color: var(--ft-text); }
.sub { font-size: 12px; color: var(--ft-text-3); }
.note-text { font-size: 12.5px; color: var(--ft-text-2); }
.mono { font-variant-numeric: tabular-nums; white-space: nowrap; }
.late { color: var(--ft-late-text); font-weight: 600; }
.risk { color: var(--ft-risk-text); font-weight: 600; }
.dept-list { display: flex; flex-wrap: wrap; gap: 4px; }
</style>
