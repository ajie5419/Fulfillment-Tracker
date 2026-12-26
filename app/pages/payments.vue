<script setup lang="ts">
/**
 * 付款申请（R10）：项目和财务看。按影响排序：卡交期的在前，再按离需求日最近。
 * 财务（设置页"人员与角色"里的 财务）或管理员标记 已付 / 暂缓 / 待付，可写一句处理意见；不做审批。
 * 金额只给财务、采购部、领导、项目部负责人、管理员、该工单项目经理看（接口里其他人的金额是 null，显示"—"）。
 * 申请付款：采购部、该工单项目经理、管理员。
 * 前端改版第二轮：顶部统计卡（待付 / 暂缓 / 卡交期未付 / 已付，点了套用状态筛选；数字来自 GET /api/payments/stats，与列表同一范围、
 * 同一口径，不受状态筛选影响）；列表默认按工单分组（?layout=group|table），组标题带本组已付完成度。
 */
import { shanghaiDay } from '#shared/dates'
import type { ClientResponse } from '../utils/transport'
import { factoryDateTimeText, groupByWorkOrder, groupProgress } from '#shared/workbench'

const route = useRoute()
const router = useRouter()
const { data: workOrders } = await useWorkOrders()
const { data: me } = await useMe()

const filter = reactive({
  status: (route.query.status as string) || 'UNPAID',
  workOrderNumber: (route.query.wo as string) || undefined,
  /** 只看卡交期的（统计卡"卡交期未付"） */
  blocking: route.query.blocking === '1' ? '1' : undefined,
})
watch(
  () => [filter.status, filter.workOrderNumber, filter.blocking],
  () => router.replace({ query: { ...route.query, status: filter.status, wo: filter.workOrderNumber || undefined, blocking: filter.blocking } }),
)
type PaymentRow = ClientResponse<'/api/payments', 'GET'>[number]

watch(() => route.query, (q) => {
  filter.workOrderNumber = typeof q.wo === 'string' ? q.wo : undefined
  filter.status = typeof q.status === 'string' ? q.status : 'UNPAID'
  filter.blocking = q.blocking === '1' ? '1' : undefined
})

const { data, pending, error, refresh } = await useApiFetch('/api/payments', {
  query: computed(() => ({ status: filter.status, workOrderNumber: filter.workOrderNumber, blocking: filter.blocking })),
  default: () => [],
})
const rows = computed(() => pending.value ? [] : data.value)
const { data: stats, pending: statsPending, error: statsError, refresh: refreshStats } = await useApiFetch('/api/payments/stats', {
  query: computed(() => ({ workOrderNumber: filter.workOrderNumber })),
  default: () => null,
})
async function refreshAll() {
  await Promise.all([refresh(), refreshStats()])
}

// ───── 统计卡、按工单分组 ─────
/** 点统计卡：套用状态筛选（卡交期未付 = 未付 + 只看卡交期）；再点一次回到"未付" */
function applyStatus(status: string, blocking?: '1') {
  const same = filter.status === status && filter.blocking === blocking
  filter.status = same ? 'UNPAID' : status
  filter.blocking = same ? undefined : blocking
}
const layout = useListLayout()
const tables = computed(() =>
  layout.value === 'group' ? groupByWorkOrder(rows.value).map((g) => ({ key: g.workOrderNumber, ...g })) : [{ key: '__all', workOrderNumber: '', rows: rows.value }],
)
const paidOf = (g: { rows: PaymentRow[] }) => groupProgress(g.rows, (r) => r.status === 'PAID')
const canSetStatus = computed(() => !!me.value?.isAdmin || !!me.value?.roles.includes('FINANCE'))
const totals = computed(() => {
  const unpaid = rows.value.filter((r) => r.status !== 'PAID')
  return {
    count: unpaid.length,
    blocking: unpaid.filter((r) => r.blocksDelivery).length,
    amount: unpaid.reduce((n, r) => n + (r.amount ?? 0) - (r.paidAmount ?? 0), 0),
    // 有看不到金额的行时不显示合计，免得合计少算
    amountHidden: unpaid.some((r) => r.amount == null),
  }
})

const creating = ref(false)
type FundingNeed = ClientResponse<'/api/payments/stats', 'GET'>['needs'][number]
const selectedNeed = ref<FundingNeed>()
function applyPayment(need?: FundingNeed) {
  selectedNeed.value = need
  creating.value = true
}
watch(() => filter.workOrderNumber, () => { pickupBatch.value = undefined })

// ───── 财务改状态 ─────
const acting = ref<{ row: PaymentRow; status: PaymentStatusKey } | null>(null)
const pickupBatch = ref<number>()
const priority = ref(1)
async function pickup(clear = false) {
  if (!filter.workOrderNumber) return message.warning('请先筛选工单')
  try {
    const result = await clientRequest('/api/payments/pickup', { method: 'POST', body: { workOrderNumber: filter.workOrderNumber, planBatch: pickupBatch.value, priority: clear ? null : priority.value } })
    message.success('已更新 ' + result.count + ' 项待到货物料')
    await refreshAll()
  } catch (e) { message.error(apiError(e)) }
}
const paidDate = ref('')
const installment = ref(0)
const financeNote = ref('')
function openStatus(row: PaymentRow, status: PaymentStatusKey) {
  paidDate.value = shanghaiDay(new Date())
  installment.value = Number(((row.amount ?? 0) - (row.paidAmount ?? 0)).toFixed(2))
  acting.value = { row, status }
  financeNote.value = row.financeNote ?? ''
}
const busy = ref(false)
async function submitStatus() {
  const a = acting.value
  if (!a) return
  busy.value = true
  try {
    await purchaseSend(`/api/payments/${a.row.id}/status`, 'POST', { status: a.status, receipt: a.status === 'PAID' ? { amount: installment.value, previous: a.row.paidAmount ?? 0, date: paidDate.value } : undefined, note: financeNote.value.trim() || null })
    message.success(a.status === 'PAID' ? '已登记本次实付' : PAYMENT_STATUS_TEXT[a.status])
    acting.value = null
    await refreshAll()
  } catch (e) {
    message.error(apiError(e))
  } finally {
    busy.value = false
  }
}

function remove(row: PaymentRow) {
  Modal.confirm({
    title: '删除这张付款申请？',
    okText: '删除',
    okType: 'danger',
    async onOk() {
      try {
        await purchaseSend(`/api/payments/${row.id}`, 'DELETE')
        message.success('已删除')
        await refreshAll()
      } catch (e) {
        message.error(apiError(e))
      }
    },
  })
}

const filterChips = computed(() =>
  filter.blocking
    ? [{ key: 'blocking', text: '仅看卡交期', clear: () => { filter.blocking = undefined } }]
    : [],
)
const statusOptions = [
  { value: 'UNPAID', label: '未付' },
  { value: 'PENDING', label: '待付' },
  { value: 'ON_HOLD', label: '暂缓' },
  { value: 'PAID', label: '已付' },
  { value: 'ALL', label: '全部' },
]
const columns = [
  { title: '工单', key: 'wo', width: 120 },
  { title: '付款事项', key: 'lines' },
  { title: '最近需求日', key: 'need', width: 108 },
  { title: '金额（元）', key: 'amount', width: 120, align: 'right' as const },
  { title: '状态', key: 'status', width: 164 },
  { title: '操作', key: 'actions', width: 126, align: 'right' as const },
]
const groupColumns = columns.filter((c) => c.key !== 'wo')
function lineDetailTitle(r: PaymentRow) {
  const parts = [
    r.suppliers.length ? `供应商：${r.suppliers.join('、')}` : null,
    r.lines.length ? `物料：${r.lines.map((l) => `${l.materialName}${l.spec ? `（${l.spec}）` : ''} [${l.progressText}]`).join('；')}` : null,
    r.note ? `备注：${r.note}` : null,
    `付款编号：${r.paymentNo}`,
  ]
  return parts.filter(Boolean).join('\n')
}
function hasMoreActions(r: PaymentRow) {
  return (r.permissions.setStatus && (r.status === 'PENDING' || r.status === 'ON_HOLD')) || r.permissions.delete
}
</script>

<template>
  <div>
  <div class="ft-page">
  <a-result v-if="error" status="error" title="列表加载失败" :sub-title="apiError(error)"><template #extra><a-button @click="refresh()">重试</a-button></template></a-result>
  <a-alert v-if="statsError" type="error" message="资金统计及重点需求加载失败" :description="apiError(statsError)">
    <template #action><a-button size="small" @click="refreshStats()">重试</a-button></template>
  </a-alert>
  <div v-if="!statsError && !error" class="ft-stats">
    <UiStatCard label="待付" :value="stats ? stats.pending : '—'" unit="笔" tone="primary" accent icon="dot" clickable :active="filter.status === 'PENDING' && !filter.blocking" @click="applyStatus('PENDING')" />
    <UiStatCard label="卡交期未付" :value="stats ? stats.blockingUnpaid : '—'" unit="笔" tone="late" accent icon="alert" clickable :active="filter.status === 'UNPAID' && filter.blocking === '1'" sub="待付及暂缓中卡交期" @click="applyStatus('UNPAID', '1')" />
    <UiStatCard label="暂缓" :value="stats ? stats.onHold : '—'" unit="笔" tone="risk" accent icon="warn" clickable :active="filter.status === 'ON_HOLD' && !filter.blocking" @click="applyStatus('ON_HOLD')" />
    <UiStatCard label="已付" :value="stats ? stats.paid : '—'" unit="笔" tone="done" accent icon="check" clickable :active="filter.status === 'PAID' && !filter.blocking" @click="applyStatus('PAID')" />
  </div>
  <UiSectionCard tray v-if="!error">
    <div class="ft-toolbar">
      <a-segmented v-model:value="filter.status" :options="statusOptions" />
      <div class="ft-toolbar-right">
        <a-select
          v-model:value="filter.workOrderNumber"
          allow-clear
          show-search
          placeholder="全部工单"
          style="width: 168px"
          :options="workOrders.map((w) => ({ value: w.workOrderNumber, label: w.workOrderNumber }))"
        />
        <a-segmented v-model:value="layout" :options="LAYOUT_OPTIONS" />
        <UiRefreshButton @click="refreshAll()" />
        <DailyPayments v-if="me?.can.seeAmount" />
        <a-button v-if="canDoAny(me, 'payment')" type="primary" class="ft-btn-ink" @click="applyPayment()">申请付款</a-button>
      </div>
    </div>
    <a-space v-if="filter.workOrderNumber && (me?.isAdmin || me?.deptHeadOf.includes('PROJECT') || me?.roles.includes('PROJECT_DEPT_HEAD'))" wrap>
      指定提货 {{ filter.workOrderNumber }} <a-input-number v-model:value="pickupBatch" :min="1" placeholder="全部批次" /> 优先级 <a-input-number v-model:value="priority" :min="1" />
      <a-button @click="pickup()">指定提货</a-button><a-button @click="pickup(true)">取消指定</a-button>
    </a-space>
    <details v-if="!statsError && !statsPending && stats?.needs?.length">
      <summary>重点资金需求 · {{ stats.needs.length }} 项具备提货条件，待核实提货款申请</summary>
      <UiListItem v-for="item in stats.needs" :key="item.id" tone="risk" compact>
        <template #title>
          <UiStatusTag tone="risk">顺序 {{ item.priority }}</UiStatusTag>
          <NuxtLink :to="item.link">{{ item.workOrderNumber }} · {{ item.batch }} · {{ item.name }}</NuxtLink>
        </template>
        <template #desc>要求到货 {{ item.due }}</template>
        <template #extra>
          <a-button v-if="canDoAny(me, 'payment')" size="small" @click="applyPayment(item)">申请提货款</a-button>
        </template>
      </UiListItem>
    </details>
    <UiFilterChips :items="filterChips" @clear-all="filter.blocking = undefined" />
    <div v-if="totals.count && !totals.amountHidden" class="totals muted">
      当前列表未付合计 <strong>{{ moneyText(totals.amount) }}</strong> 元
    </div>
    <a-spin v-if="layout === 'group' && !rows.length" :spinning="pending"><a-empty description="没有付款申请" /></a-spin>
    <div v-for="t in tables" :key="t.key" :class="{ 'ft-wo-group': layout === 'group' }">
    <UiWoGroupHead v-if="layout === 'group'" :no="t.workOrderNumber" v-bind="paidOf(t)" label="已付" :count="t.rows.length" unit="笔" />
    <a-table
      class="ft-table"
      :columns="layout === 'group' ? groupColumns : columns"
      :data-source="t.rows"
      :loading="pending"
      row-key="id"
      size="small"
      :scroll="{ x: 760 }"
      :pagination="layout === 'group' ? false : { pageSize: DEFAULT_TABLE_PAGE_SIZE, hideOnSinglePage: true }"
    >
      <template #emptyText><a-empty description="没有付款申请" /></template>
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'wo'"><WoLink :no="record.workOrderNumber" /></template>
        <template v-else-if="column.key === 'lines'">
          <div class="pay-cell" :title="lineDetailTitle(record as PaymentRow)">
            <div class="pay-title-row">
              <UiStatusTag v-if="record.priority" tone="risk">提货顺序 {{ record.priority }}</UiStatusTag>
              <template v-if="record.lines.length">
                <template v-for="(l, idx) in record.lines" :key="l.id">
                  <span v-if="idx" class="muted">、</span>
                  <NuxtLink :to="`/purchases?id=${encodeURIComponent(l.id)}`" class="pay-mat-link">{{ l.planBatch ? '第' + l.planBatch + '批 · ' : '' }}{{ l.materialName }}</NuxtLink>
                </template>
              </template>
              <span v-else class="muted">未关联物料</span>
              <span v-if="record.kind !== 'OTHER'" class="pay-kind-chip">{{ record.kindText }}</span>
              <UiStatusTag v-if="record.blocksDelivery" tone="late">卡交期</UiStatusTag>
              <UiStatusTag v-if="record.workOrderDeleted" tone="risk">工单已删除</UiStatusTag>
            </div>
            <div class="pay-sub-row muted">
              <span v-if="record.suppliers.length">{{ record.suppliers.join('、') }}</span>
              <template v-for="l in record.lines.filter((x: PaymentRow['lines'][number]) => x.progressText !== '已到货')" :key="`p-${l.id}`">
                <span class="pay-dot">·</span>
                <span :class="l.progressText.includes('缺') || l.progressText.includes('延') ? 'pay-risk' : ''">{{ l.progressText }}</span>
              </template>
              <template v-if="record.note">
                <span class="pay-dot">·</span>
                <span>{{ record.note }}</span>
              </template>
            </div>
          </div>
        </template>
        <template v-else-if="column.key === 'need'">
          <span v-if="record.nearestNeedDate" class="mono">{{ dayText(record.nearestNeedDate) }}</span>
          <span v-else class="muted">—</span>
        </template>
        <template v-else-if="column.key === 'amount'"><span class="mono pay-amount">{{ moneyText(record.amount) }}</span><div v-if="record.paidAmount">实付 {{ moneyText(record.paidAmount) }}</div><div v-for="(x,i) in record.receipts" :key="i" class="muted">{{ dayText(x.date) }} · {{ moneyText(x.amount) }}</div></template>
        <template v-else-if="column.key === 'status'">
          <div class="pay-status-cell">
            <a-tag :color="PAYMENT_STATUS_COLOR[record.status as PaymentStatusKey]" class="pay-status-tag">{{ record.statusText }}</a-tag>
            <div v-if="record.financeNote" class="pay-sub-row muted" :title="record.financeNote">{{ record.financeNote }}</div>
            <div v-else-if="record.statusByName" class="pay-sub-row muted" :title="`${record.statusByName} ${factoryDateTimeText(record.statusAt)}`">{{ record.statusByName }} · {{ dayText(record.statusAt) }}</div>
            <div v-else class="pay-sub-row muted" :title="`申请人 ${record.requesterName} · ${dayText(record.requestDate)}`">{{ record.requesterName }} · {{ dayText(record.requestDate) }}</div>
          </div>
        </template>
        <template v-else-if="column.key === 'actions'">
          <div class="row-actions">
            <template v-if="record.permissions.setStatus">
              <a-button v-if="record.status !== 'PAID'" size="small" @click="openStatus(record as PaymentRow, 'PAID')">标记已付</a-button>
              <a-button v-else size="small" @click="openStatus(record as PaymentRow, 'PENDING')">改回待付</a-button>
            </template>
            <a-dropdown v-if="hasMoreActions(record as PaymentRow)" trigger="click" placement="bottomRight">
              <a-button size="small" class="more-btn" aria-label="更多操作">···</a-button>
              <template #overlay>
                <a-menu>
                  <a-menu-item v-if="record.permissions.setStatus && record.status === 'PENDING'" key="hold" @click="openStatus(record as PaymentRow, 'ON_HOLD')">暂缓</a-menu-item>
                  <a-menu-item v-if="record.permissions.setStatus && record.status === 'ON_HOLD'" key="pending" @click="openStatus(record as PaymentRow, 'PENDING')">改回待付</a-menu-item>
                  <a-menu-item v-if="record.permissions.delete" key="delete" danger @click="remove(record as PaymentRow)">删除</a-menu-item>
                </a-menu>
              </template>
            </a-dropdown>
          </div>
        </template>
      </template>
    </a-table>
    </div>
  </UiSectionCard>
  </div>

  <PaymentCreateModal :open="creating" :lines="selectedNeed ? [selectedNeed] : []" :pickup="!!selectedNeed" @close="creating = false" @done="creating = false; refreshAll()" />

  <a-modal :open="!!acting" :title="acting ? `标记为${PAYMENT_STATUS_TEXT[acting.status]}` : ''" ok-text="确定" :confirm-loading="busy" @ok="submitStatus" @cancel="acting = null">
    <p v-if="acting">{{ acting.row.workOrderNumber }} · {{ acting.row.lines.map((l) => l.materialName).join('、') }} · {{ moneyWithUnit(acting.row.amount) }}</p>
    <a-space v-if="acting?.status === 'PAID'" wrap>本次实付（元）<a-input-number v-model:value="installment" :precision="2" :min="0" /><UiDatePicker v-model:value="paidDate" /></a-space>
    <a-input v-model:value="financeNote" :maxlength="500" placeholder="处理意见，可空（如：月底统一付）" />
  </a-modal>
  </div>
</template>

<style scoped>
.totals { margin-bottom: 10px; font-variant-numeric: tabular-nums; }
.totals strong { color: var(--ft-text); }
.muted { color: var(--ft-text-2); font-size: 12px; }
.mono { font-variant-numeric: tabular-nums; white-space: nowrap; }
.pay-amount { font-weight: 600; color: var(--ft-text); }
.pay-cell { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.pay-title-row { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; line-height: 20px; }
.pay-mat-link { font-weight: 500; }
.pay-kind-chip { display: inline-flex; align-items: center; padding: 0 6px; height: 18px; border-radius: 4px; background: var(--ft-fill); border: 1px solid var(--ft-border); color: var(--ft-text-2); font-size: 11px; line-height: 16px; }
.pay-sub-row { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; line-height: 18px; }
.pay-dot { margin: 0 4px; color: var(--ft-text-3); }
.pay-risk { color: var(--ft-risk-text); font-weight: 500; }
.pay-status-cell { display: flex; flex-direction: column; align-items: flex-start; gap: 3px; min-width: 0; }
.pay-status-tag { margin-inline-end: 0; }
.row-actions { display: inline-flex; align-items: center; justify-content: flex-end; gap: 6px; white-space: nowrap; }
.more-btn { padding-inline: 6px; letter-spacing: 1px; }
</style>
