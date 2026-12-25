<script setup lang="ts">
/**
 * 异常闭环台账与系统预警（/risks）：
 *   默认落地为「异常台账」（?tab=issues），以状态漏斗 KPI + 结构化台账追踪异常从待受理、处理中到待确认关闭的全流程；
 *   「系统预警」（?tab=alerts）作为预警升级池，保留“转异常”与业务详情直达。
 *   旧地址 /alerts、/issues 带原参数重定向到这里（见 pages/alerts.vue、pages/issues.vue）。
 */
import { ALERT_RULES } from '#shared/alert-rules'
import { factoryTimeText } from '#shared/workbench'

const route = useRoute()
const router = useRouter()
const returnTo = computed(() => typeof route.query.returnTo === 'string' && route.query.returnTo.startsWith('/board?') ? route.query.returnTo : undefined)
const { data: workOrders } = await useWorkOrders()

type Tab = 'issues' | 'alerts'
const TABS: Tab[] = ['issues', 'alerts']
const q = (k: string) => (route.query[k] as string) || undefined
const tab = ref<Tab>(TABS.includes(route.query.tab as Tab) ? (route.query.tab as Tab) : 'issues')

const readFilters = () => ({
  workOrderNumber: q('wo'),
  // 预警
  rule: q('rule'),
  level: q('level'),
  // 异常（默认未关闭；地址栏 status=ALL 表示"全部状态"）
  status: (q('status') === 'ALL' ? undefined : (q('status') ?? 'UNCLOSED')) as string | undefined,
  category: q('category'),
  dept: (route.query.dept as string) ?? '0',
  mine: q('mine'),
  overdue: route.query.overdue === '1' ? '1' : undefined,
})
const filter = reactive(readFilters())

// Shared links and history navigation must update an already mounted page.
watch(() => route.query, () => {
  tab.value = TABS.includes(route.query.tab as Tab) ? route.query.tab as Tab : 'issues'
  Object.assign(filter, readFilters())
}, { deep: true })

const { data: alerts, pending: alertsPending, error: alertsError, refresh: refreshAlerts } = await useApiFetch('/api/alerts', {
  query: computed(() => ({ rule: filter.rule, level: filter.level, workOrderNumber: filter.workOrderNumber })),
  default: () => [],
})
const { data: issues, pending: issuesPending, error: issuesError, refresh: refreshIssues } = await useApiFetch('/api/issues', {
  query: computed(() => ({
    status: filter.status || undefined,
    category: filter.category,
    workOrderNumber: filter.workOrderNumber,
    dept: filter.dept,
    mine: filter.mine,
    overdue: filter.overdue,
  })),
  default: () => [],
})
const { data: funnelRows, pending: funnelPending, error: funnelError, refresh: refreshFunnel } = await useApiFetch('/api/issues', {
  key: 'risk-issue-funnel',
  query: computed(() => ({
    status: 'UNCLOSED', category: filter.category, workOrderNumber: filter.workOrderNumber,
    dept: filter.dept, mine: filter.mine,
  })),
  default: () => [],
})
async function refresh() {
  await Promise.all([refreshAlerts(), refreshIssues(), refreshFunnel()])
}

const selected = ref<string | null>(q('id') ?? null)
watch(
  () => route.query.id,
  (id) => {
    const v = (id as string) || null
    if (v !== selected.value) selected.value = v
  },
)

watch(
  () => [tab.value, selected.value, { ...filter }],
  () => {
    if (!import.meta.client) return
    router.replace({
      query: {
        returnTo: returnTo.value,
        tab: tab.value,
        wo: filter.workOrderNumber,
        rule: filter.rule,
        level: filter.level,
        status: filter.status ?? 'ALL',
        category: filter.category,
        dept: filter.dept,
        mine: filter.mine,
        overdue: filter.overdue,
        id: selected.value || undefined,
      },
    })
  },
  { deep: true },
)

const reporting = ref(false)
function onReported(issue: { id: string }) {
  reporting.value = false
  tab.value = 'issues'
  refresh()
  selected.value = issue.id
}

const converting = ref<string | null>(null)
function convert(row: { id: string; subject: string }) {
  Modal.confirm({
    title: '把这条预警转为异常？',
    content: row.subject,
    okText: '转异常',
    async onOk() {
      converting.value = row.id
      try {
        const r = await clientRequest(`/api/alerts/${row.id}/convert`, { method: 'POST' })
        message.success(`已转为异常 ${r.issueNo}`)
        await refresh()
      } catch (e) {
        message.error(apiError(e))
      } finally {
        converting.value = null
      }
    },
  })
}

type AlertRow = (typeof alerts.value)[number]
type IssueRow = (typeof issues.value)[number]

// Counts follow the current responsibility filters, independently of the selected lifecycle state.
const funnel = computed(() => {
  const rows = funnelRows.value
  return {
    open: rows.filter((i) => i.status === 'OPEN').length,
    accepted: rows.filter((i) => i.status === 'ACCEPTED').length,
    overdue: rows.filter((i) => i.status !== 'CLOSED' && i.overdue).length,
    resolved: rows.filter((i) => i.status === 'RESOLVED').length,
  }
})
const funnelValue = (value: number) => funnelPending.value || funnelError.value ? '—' : value
function toggleFunnelStatus(status: 'OPEN' | 'ACCEPTED' | 'RESOLVED') {
  tab.value = 'issues'
  filter.overdue = undefined
  filter.status = filter.status === status ? 'UNCLOSED' : status
}
function toggleFunnelOverdue() {
  tab.value = 'issues'
  filter.status = 'UNCLOSED'
  filter.overdue = filter.overdue ? undefined : '1'
}

const summaryError = computed(() => (tab.value === 'alerts' ? Boolean(alertsError.value) : Boolean(issuesError.value)))
const summaryPending = computed(() => (tab.value === 'alerts' ? alertsPending.value : issuesPending.value))

// ───── 异常台账表格 & 预警列表 ─────
const sortedIssues = computed(() =>
  [...issues.value].sort((a, b) => {
    const rank = (x: IssueRow) => (x.status === 'CLOSED' ? 4 : x.overdue ? 0 : x.status === 'OPEN' ? 1 : x.status === 'ACCEPTED' ? 2 : 3)
    return rank(a) - rank(b)
  }).map(issue => ({ ...issue, primaryAction: primaryIssueAction(issue) })),
)
const sortedAlerts = computed(() =>
  [...alerts.value].sort((a, b) => {
    const rank = (x: AlertRow) => (x.status === 'CONVERTED' ? 3 : x.level === 'RED' ? 0 : x.level === 'YELLOW' ? 1 : 2)
    return rank(a) - rank(b)
  }),
)

const issueColumns = [
  { title: '异常单号', key: 'issueNo', width: 132 },
  { title: '工单', key: 'ref', width: 112 },
  { title: '问题描述', key: 'desc', ellipsis: true },
  { title: '状态', key: 'status', width: 92 },
  { title: '责任部门 / 责任人', key: 'owner', width: 205 },
  { title: '要求解决日', key: 'dueDate', width: 178 },
  { title: '操作', key: 'ops', width: 100, align: 'right' as const },
]

const alertColumns = [
  { title: '级别 / 规则', key: 'level', width: 225 },
  { title: '工单', key: 'wo', width: 112 },
  { title: '预警对象与说明', key: 'subject', ellipsis: true },
  { title: '责任部门 / 责任人', key: 'owner', width: 205 },
  { title: '持续时间', key: 'time', width: 112 },
  { title: '操作', key: 'ops', width: 172, align: 'right' as const },
]

function primaryIssueAction(i: IssueRow): { label: string; primary: boolean } {
  if (i.can.accept) return { label: '受理', primary: true }
  if (i.can.resolve) return { label: '去处理', primary: true }
  if (i.can.close) return { label: '验证关闭', primary: true }
  if (i.can.reassign || i.can.reject) return { label: '处理', primary: false }
  return { label: '查看详情', primary: false }
}

const ruleOptions = ALERT_RULES.map((r) => ({ value: r, label: RULE_TEXT[r] }))
const levelOptions = LEVEL_ORDER.map((l) => ({ value: l, label: LEVEL_TEXT[l] }))
const statusOptions = [{ value: 'UNCLOSED', label: '未关闭' }, ...Object.entries(ISSUE_STATUS_TEXT).map(([value, label]) => ({ value, label }))]
const categoryOptions = Object.entries(ISSUE_CATEGORY_TEXT).map(([value, label]) => ({ value, label }))
const mineOptions = [
  { value: 'todo', label: '等我处理' },
  { value: 'responsible', label: '我负责的' },
  { value: 'reported', label: '我上报的' },
]
const woOptions = computed(() => workOrders.value.map((w) => ({ value: w.workOrderNumber, label: w.workOrderNumber })))
const ownerText = (owners: { name: string }[]) => owners.map((o) => o.name).join('、')
const alertTone = (a: AlertRow) => (a.status === 'CONVERTED' ? 'none' : a.level === 'RED' ? 'late' : a.level === 'YELLOW' ? 'risk' : 'primary')
const alertIcon = (a: AlertRow) => (a.status === 'CONVERTED' ? 'ring' : a.level === 'RED' ? 'alert' : a.level === 'YELLOW' ? 'warn' : 'dot')

const tabOptions = computed(() => [
  { value: 'issues', label: `异常台账 ${issues.value.length}` },
  { value: 'alerts', label: `系统预警 ${alerts.value.length}` },
])
const deptDefault = computed(() => '0')
const labelOf = (opts: { value: string; label: string }[], v?: string) => opts.find((o) => o.value === v)?.label ?? v
const activeChips = computed(() => {
  const out: { key: string; text: string; clear: () => void }[] = []
  if (tab.value === 'alerts') {
    if (filter.rule) out.push({ key: 'rule', text: `规则：${labelOf(ruleOptions, filter.rule)}`, clear: () => (filter.rule = undefined) })
    if (filter.level) out.push({ key: 'level', text: `级别：${labelOf(levelOptions, filter.level)}`, clear: () => (filter.level = undefined) })
  } else {
    if (filter.dept !== deptDefault.value) out.push({ key: 'dept', text: `异常范围：${filter.dept === '1' ? '本部门' : '可见范围'}`, clear: () => (filter.dept = deptDefault.value) })
    if (filter.mine) out.push({ key: 'mine', text: labelOf(mineOptions, filter.mine) ?? filter.mine, clear: () => (filter.mine = undefined) })
    if (filter.status !== 'UNCLOSED') out.push({ key: 'status', text: `状态：${filter.status ? labelOf(statusOptions, filter.status) : '全部'}`, clear: () => (filter.status = 'UNCLOSED') })
    if (filter.category) out.push({ key: 'category', text: `分类：${labelOf(categoryOptions, filter.category)}`, clear: () => (filter.category = undefined) })
    if (filter.overdue) out.push({ key: 'overdue', text: '只看超期', clear: () => (filter.overdue = undefined) })
  }
  return out
})
const overdueOnly = computed({ get: () => !!filter.overdue, set: (v: boolean) => (filter.overdue = v ? '1' : undefined) })
function clearFilters() {
  for (const c of activeChips.value) c.clear()
}
</script>

<template>
  <div>
  <div class="risks">
    <NuxtLink v-if="returnTo" :to="returnTo">返回项目总览</NuxtLink>

    <!-- 异常状态漏斗 KPI：点击联动过滤台账 -->
    <div class="kpi-row">
      <UiStatCard
        label="待受理"
        :value="funnelValue(funnel.open)"
        unit="条"
        tone="risk"
        accent
        icon="warn"
        clickable
        :active="tab === 'issues' && filter.status === 'OPEN'"
        @click="toggleFunnelStatus('OPEN')"
      />
      <UiStatCard
        label="处理中"
        :value="funnelValue(funnel.accepted)"
        unit="条"
        tone="primary"
        accent
        icon="dot"
        clickable
        :active="tab === 'issues' && filter.status === 'ACCEPTED'"
        @click="toggleFunnelStatus('ACCEPTED')"
      />
      <UiStatCard
        label="已超期"
        :value="funnelValue(funnel.overdue)"
        unit="条"
        tone="late"
        accent
        icon="alert"
        clickable
        :active="tab === 'issues' && !!filter.overdue"
        sub="超解决日或受理超时"
        @click="toggleFunnelOverdue"
      />
      <UiStatCard
        label="待关闭验证"
        :value="funnelValue(funnel.resolved)"
        unit="条"
        tone="done"
        accent
        icon="check"
        clickable
        :active="tab === 'issues' && filter.status === 'RESOLVED'"
        sub="待确认关闭"
        @click="toggleFunnelStatus('RESOLVED')"
      />
    </div>

    <UiSectionCard padding="none" title="风险明细" tray>
      <template #title>
        <a-segmented v-model:value="tab" :options="tabOptions" class="tabs" />
      </template>
      <template #extra>
        <UiFilterChips v-if="activeChips.length" class="toolbar-chips" :items="activeChips" @clear-all="clearFilters" />
        <a-select v-model:value="filter.workOrderNumber" allow-clear show-search placeholder="全部工单" style="width: 148px" :options="woOptions" />
        <UiFilterButton :count="activeChips.length" @clear="clearFilters">
          <template v-if="tab === 'alerts'">
            <div class="ft-filter-group">预警</div>
            <label class="ft-filter-row"><span>规则</span><a-select v-model:value="filter.rule" allow-clear placeholder="全部规则" :options="ruleOptions" /></label>
            <label class="ft-filter-row"><span>级别</span><a-select v-model:value="filter.level" allow-clear placeholder="全部级别" :options="levelOptions" /></label>
          </template>
          <template v-else>
            <div class="ft-filter-group">异常</div>
            <div class="ft-filter-row"><span>范围</span>
              <a-segmented v-model:value="filter.dept" :options="[{ value: '1', label: '本部门' }, { value: '0', label: '可见范围' }]" block />
            </div>
            <label class="ft-filter-row"><span>与我</span><a-select v-model:value="filter.mine" allow-clear placeholder="全部人" :options="mineOptions" /></label>
            <label class="ft-filter-row"><span>状态</span><a-select v-model:value="filter.status" allow-clear placeholder="全部状态" :options="statusOptions" /></label>
            <label class="ft-filter-row"><span>分类</span><a-select v-model:value="filter.category" allow-clear placeholder="全部分类" :options="categoryOptions" /></label>
            <a-checkbox v-model:checked="overdueOnly">只看超期</a-checkbox>
          </template>
        </UiFilterButton>
        <UiRefreshButton @click="refresh()" />
        <a-button type="primary" class="ft-btn-ink" @click="reporting = true">上报异常</a-button>
      </template>

      <a-spin :spinning="summaryPending">
        <a-result v-if="summaryError && !summaryPending" status="error" :title="tab === 'alerts' ? '预警数据加载失败' : '异常数据加载失败'">
          <template #extra><a-button @click="refresh()">重试</a-button></template>
        </a-result>

        <!-- 异常闭环台账表格 -->
        <template v-else-if="tab === 'issues'">
          <div v-if="!sortedIssues.length" class="empty-box">
            <a-empty description="没有符合条件的异常记录" />
          </div>
          <a-table
            v-else
            :columns="issueColumns"
            :data-source="sortedIssues"
            row-key="id"
            size="middle"
            :pagination="{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false }"
            :custom-row="(record: IssueRow) => ({
              class: 'issue-table-row',
              tabindex: 0,
              onClick: () => (selected = record.id),
              onKeydown: (e: KeyboardEvent) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  selected = record.id
                }
              },
            })"
          >
            <template #bodyCell="{ column, record }">
              <template v-if="column.key === 'issueNo'">
                <span class="mono strong">{{ record.issueNo }}</span>
              </template>
              <template v-else-if="column.key === 'ref'">
                <span @click.stop><WoLink :no="record.workOrderNumber" /></span>
              </template>
              <template v-else-if="column.key === 'desc'">
                <div class="cell-inline" :title="`${record.categoryText}：${record.description}`">
                  <span class="cat-chip">{{ record.categoryText }}</span>
                  <UiStatusTag v-if="record.directive" tone="late">已督办</UiStatusTag>
                  <span v-if="record.impactOrders?.length" class="cat-chip">跨 {{ record.impactOrders.length + 1 }} 单</span>
                  <span v-if="record.delayDays" class="late">延 {{ record.delayDays }} 天</span>
                  <span class="desc-text">{{ record.description }}</span>
                </div>
              </template>
              <template v-else-if="column.key === 'status'">
                <a-tag :color="ISSUE_STATUS_COLOR[record.status as IssueStatusKey]" class="tag">{{ ISSUE_STATUS_TEXT[record.status as IssueStatusKey] }}</a-tag>
              </template>
              <template v-else-if="column.key === 'owner'">
                <div class="cell-ellipsis" :title="`${record.responsibleDeptName ?? '—'} · ${record.responsibleUserName ?? '未指定'}`">
                  <span>{{ record.responsibleDeptName ?? '—' }}</span>
                  <span class="muted"> · {{ record.responsibleUserName ?? '未指定' }}</span>
                </div>
              </template>
              <template v-else-if="column.key === 'dueDate'">
                <span class="mono" :class="{ late: record.overdue }">
                  {{ dayText(record.dueDate) || '—' }}<template v-if="record.overdue"> · {{ record.overdueDays ? `超期 ${record.overdueDays} 天` : '受理超时' }}</template>
                </span>
              </template>
              <template v-else-if="column.key === 'ops'">
                <a-button
                  size="small"
                  :type="record.primaryAction.primary ? 'primary' : 'default'"
                  :ghost="record.primaryAction.primary"
                  @click.stop="selected = record.id"
                >
                  {{ record.primaryAction.label }}
                </a-button>
              </template>
            </template>
          </a-table>
        </template>

        <!-- 系统预警升级池表格 -->
        <template v-else>
          <div v-if="!sortedAlerts.length" class="empty-box">
            <a-empty description="没有活动中的系统预警" />
          </div>
          <a-table
            v-else
            :columns="alertColumns"
            :data-source="sortedAlerts"
            row-key="id"
            size="middle"
            :pagination="{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false }"
          >
            <template #bodyCell="{ column, record }">
              <template v-if="column.key === 'level'">
                <div class="cell-inline">
                  <span class="sq-badge" :class="`k-${record.level}`">{{ LEVEL_TEXT[record.level as AlertLevelKey] }}预警</span>
                  <span class="muted cell-ellipsis">{{ RULE_TEXT[record.rule as keyof typeof RULE_TEXT] }}</span>
                </div>
              </template>
              <template v-else-if="column.key === 'wo'">
                <WoLink v-if="record.workOrderNumber" :no="record.workOrderNumber" />
                <span v-else class="muted">—</span>
              </template>
              <template v-else-if="column.key === 'subject'">
                <div class="cell-inline" :title="`${record.subject}${record.summary ? ` · ${record.summary}` : ''}`">
                  <NuxtLink v-if="record.link" :to="record.link" class="strong subject-link">{{ record.subject }}</NuxtLink>
                  <span v-else class="strong">{{ record.subject }}</span>
                  <span v-if="record.summary" class="muted desc-text"> · {{ record.summary }}</span>
                </div>
              </template>
              <template v-else-if="column.key === 'owner'">
                <div class="cell-ellipsis">
                  <span>{{ record.deptNames.length ? record.deptNames.join('、') : '—' }}</span>
                  <span class="muted"> · {{ record.owners.length ? ownerText(record.owners) : '未设置' }}</span>
                </div>
              </template>
              <template v-else-if="column.key === 'time'">
                <span class="mono" :title="`首次 ${factoryTimeText(record.firstAt)}`">{{ record.duration ? `持续 ${record.duration}` : `始于 ${factoryTimeText(record.firstAt)}` }}</span>
              </template>
              <template v-else-if="column.key === 'ops'">
                <div class="table-ops">
                  <a-button v-if="record.issue" size="small" class="issue-btn" @click="selected = record.issue.id">已转 {{ record.issue.issueNo }}</a-button>
                  <a-button v-else-if="record.canConvert" size="small" danger :loading="converting === record.id" @click="convert({ id: record.id, subject: record.subject })">转异常</a-button>
                  <NuxtLink v-if="record.link" :to="record.link" class="go"><a-button size="small">{{ record.canHandle ? '去处理' : '查看详情' }}</a-button></NuxtLink>
                </div>
              </template>
            </template>
          </a-table>
        </template>
      </a-spin>
    </UiSectionCard>
  </div>

  <IssueDrawer :id="selected" @close="selected = null" @changed="refresh()" />
  <IssueReportModal :open="reporting" :work-order-number="filter.workOrderNumber" @close="reporting = false" @done="onReported" />
  </div>
</template>

<style scoped>
.risks { display: flex; flex-direction: column; gap: 16px; }
.kpi-row { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.toolbar-chips { margin-bottom: 0; }
.muted { color: var(--ft-text-3); font-size: 12px; }
.tabs { font-weight: normal; }
.empty-box { padding: 36px 20px; }
.mono { font-variant-numeric: tabular-nums; white-space: nowrap; }
.cell-inline { display: flex; align-items: center; gap: 6px; min-width: 0; }
.cell-ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.desc-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; color: var(--ft-text); }
.cat-chip { flex: none; display: inline-flex; align-items: center; padding: 1px 6px; border-radius: 5px; font-size: 11px; font-weight: 500; background: var(--ft-fill); border: 1px solid var(--ft-border); color: var(--ft-text-2); white-space: nowrap; }
.late { color: var(--ft-late-text); font-weight: 500; }
.strong { font-weight: 600; color: var(--ft-text); white-space: nowrap; }
.subject-link { color: var(--ft-text); }
.subject-link:hover { color: var(--ft-primary-text); }
.tag { margin-inline-end: 0; }
:deep(.issue-table-row) { cursor: pointer; }
:deep(.issue-table-row:focus-visible) { outline: 2px solid var(--ft-primary); outline-offset: -2px; }
.sq-badge { display: inline-flex; align-items: center; height: 21px; padding: 0 7px; border-radius: 5px; font-size: 11.5px; font-weight: 600; line-height: 21px; background: var(--ft-fill); color: var(--ft-text-2); white-space: nowrap; }
.k-RED { background: var(--ft-late-bg); color: var(--ft-late-text); }
.k-YELLOW { background: var(--ft-risk-bg); color: var(--ft-risk-text); }
.k-REMIND { background: var(--ft-primary-bg); color: var(--ft-primary-text); }
.table-ops { display: inline-flex; align-items: center; justify-content: flex-end; gap: 8px; white-space: nowrap; }
.issue-btn { color: var(--ft-primary-text); border-color: var(--ft-primary-bg); }
.go { font-size: 13px; white-space: nowrap; }

@media (max-width: 991px) { .kpi-row { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 575px) { .kpi-row { grid-template-columns: minmax(0, 1fr); } }
</style>
