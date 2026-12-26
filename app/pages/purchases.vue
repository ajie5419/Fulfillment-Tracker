<script setup lang="ts">
const requestFetch = useApiRequestFetch()
/**
 * 采购到货（R10）：关键物料采购行列表、登记 / 编辑、Excel 导入、12 阶段自由推进、技术协议反挂技术部、合格入库、申请付款。
 */
import { groupByWorkOrder } from '#shared/workbench'
import { MAX_PAYMENT_LINES } from '#shared/purchases'

const route = useRoute()
const router = useRouter()
const { data: workOrders } = await useWorkOrders()
const { data: master } = await useMaster()
const { data: me } = await useMe()
const incoming = ref<{ reload: () => Promise<void> }>()
const canEdit = (r: { workOrderNumber: string }) => canDo(me.value, 'purchase', { workOrderNumber: r.workOrderNumber })
const canSelectForPay = (r: PurchaseRow) => r.status !== 'CANCELLED' && canDo(me.value, 'payment', { workOrderNumber: r.workOrderNumber })
const canTechConfirm = (r: PurchaseRow) =>
  r.status === 'OPEN' && r.stage === 'TECH_ALIGNMENT' && (!!me.value?.isAdmin || me.value?.businessDept === 'TECH' || r.techOwnerId === me.value?.id)
const techUsers = computed(() =>
  [...master.value.users]
    .sort((a, b) => Number(b.businessDept === 'TECH') - Number(a.businessDept === 'TECH'))
    .map((u) => ({ value: u.id, label: `${u.name}（${u.department || '无部门'}）` })),
)

const VIEWS = [
  { value: 'open', label: '未到货' },
  { value: 'shortage', label: '缺料' },
  { value: 'late', label: '延误' },
  { value: 'arrived', label: '已到货' },
  { value: 'cancelled', label: '已取消' },
  { value: 'all', label: '全部' },
] as const
const CARD_VIEWS = ['blocked']
function changeQuery(values: Record<string, string | undefined>, reset = true) {
  return router.replace({ query: { ...route.query, ...(reset ? { page: undefined } : {}), ...values } })
}
const filter = reactive({
  get workOrderNumber() { return typeof route.query.wo === 'string' ? route.query.wo : undefined },
  set workOrderNumber(value: string | undefined) { void changeQuery({ wo: value }) },
  get view() { return VIEWS.some((v) => v.value === route.query.view) || CARD_VIEWS.includes(route.query.view as string) ? route.query.view as string : route.query.id ? 'all' : 'open' },
  set view(value: string) { void changeQuery({ view: value }) },
  get stageGroup() { return (['pre', 'prod', 'inspect'] as const).includes(route.query.stageGroup as PurchaseStageGroupKey) ? (route.query.stageGroup as PurchaseStageGroupKey) : undefined },
  set stageGroup(value: PurchaseStageGroupKey | undefined) { void changeQuery({ stageGroup: value }) },
  get q() { return typeof route.query.q === 'string' ? route.query.q : '' },
})
const keyword = ref(filter.q)
let timer: ReturnType<typeof setTimeout> | undefined
watch(keyword, (v) => {
  clearTimeout(timer)
  timer = setTimeout(() => { if (v.trim() !== filter.q) void changeQuery({ q: v.trim() || undefined }) }, 300)
})
watch(() => filter.q, (q) => { keyword.value = q })
onBeforeUnmount(() => clearTimeout(timer))
const page = computed({
  get: () => Math.max(1, Number(route.query.page) || 1),
  set: (value: number) => { void changeQuery({ page: value === 1 ? undefined : String(value) }, false) },
})
const pageSize = computed({
  get: () => [20, 50, 100].includes(Number(route.query.pageSize)) ? Number(route.query.pageSize) : 50,
  set: (value: number) => { void changeQuery({ pageSize: String(value) }) },
})
const list = usePagedList<PurchaseRow, PurchasePage>('/api/purchases', {
  read: (_url, options) => clientRequest('/api/purchases', options, requestFetch),
  key: 'purchase-desktop', page, pageSize,
  query: computed(() => ({ workOrderNumber: filter.workOrderNumber, view: filter.view, stageGroup: filter.stageGroup, q: filter.q || undefined })),
})
await list.ready
const { rows, pending, error, total, refresh } = list
const stats = computed(() => list.data.value?.stats)
function changePage(p: number, size: number) {
  void changeQuery({ page: size === pageSize.value && p !== 1 ? String(p) : undefined, pageSize: String(size) }, false)
}
const applyView = (view: string) => (filter.view = filter.view === view ? 'open' : view)
const stageGroupOptions = computed(() => PURCHASE_STAGE_GROUPS.map((g) => ({ value: g.key, label: g.label })))
const extraFilterCount = computed(() => Number(!!filter.stageGroup))
const filterChips = computed(() => {
  const items: { key: string; text: string; clear: () => void }[] = []
  if (filter.stageGroup) {
    const label = PURCHASE_STAGE_GROUPS.find((g) => g.key === filter.stageGroup)?.label ?? filter.stageGroup
    items.push({ key: 'stageGroup', text: `阶段：${label}`, clear: () => { filter.stageGroup = undefined } })
  }
  return items
})

// ───── 按项目/工单轻分组汇总 ─────
const workOrderMap = computed(() => new Map(workOrders.value.map((w) => [w.workOrderNumber, w])))
const groups = computed(() => groupByWorkOrder(rows.value))
const arrivedOf = (wo: string) => list.data.value?.groups[wo] ?? { done: 0, total: 0, count: 0 }
const todayStr = dayAfter(0)
function projectTitle(wo: string, listRows: PurchaseRow[]) {
  const first = listRows[0]
  const w = workOrderMap.value.get(wo)
  return first?.projectName || w?.projectName || first?.customerName || w?.customerName || wo
}
function groupHighlights(listRows: PurchaseRow[]) {
  const techWaiting = listRows.filter((r) => r.status === 'OPEN' && r.stage === 'TECH_ALIGNMENT').length
  const inspecting = listRows.filter((r) => r.status === 'OPEN' && r.stage === 'ARRIVED_INSPECTING').length
  const rework = listRows.filter((r) => r.status === 'OPEN' && r.stage === 'UNQUALIFIED_REWORK').length
  const arrivedToday = listRows.filter((r) => r.status === 'ARRIVED' && r.arrivedDate && dayText(r.arrivedDate) === todayStr).length
  const parts: string[] = []
  if (techWaiting) parts.push(`待技术确认 ${techWaiting}`)
  if (inspecting) parts.push(`检验中 ${inspecting}`)
  if (rework) parts.push(`返修 ${rework}`)
  if (arrivedToday) parts.push(`今日入库 ${arrivedToday}`)
  return parts.join(' · ')
}
function groupPercent(wo: string) {
  const g = arrivedOf(wo)
  return g.total ? Math.min(100, Math.round((g.done / g.total) * 100)) : 0
}

// ───── 新建 / 编辑 / 留言 ─────
const editing = ref<PurchaseRow | null>(null)
const editOpen = ref(false)
let openSeq = 0
function openEdit(r: PurchaseRow | null) {
  openSeq++
  editing.value = r
  editOpen.value = true
}
async function saved() {
  openSeq++
  editOpen.value = false
  await refresh()
}
const commenting = ref<{ id: string; name: string } | null>(null)
async function openFromQuery() {
  const my = ++openSeq
  const id = route.query.id as string | undefined
  if (!id) return
  try {
    const line = await fetchPurchase(id)
    if (my !== openSeq) return
    if (filter.workOrderNumber && filter.workOrderNumber !== line.workOrderNumber) filter.workOrderNumber = line.workOrderNumber
    if (route.query.comments === '1') {
      keyword.value = line.materialName
      commenting.value = { id: line.id, name: line.materialName }
      return
    }
    if (!canEdit(line)) keyword.value = line.materialName
    else openEdit(line)
  } catch (e) {
    if (my === openSeq) message.error(apiError(e))
  }
}
onMounted(openFromQuery)
watch([() => route.query.id, () => route.query.comments], openFromQuery, { flush: 'sync' })
onBeforeUnmount(() => { openSeq++ })
function closeComments() {
  openSeq++
  commenting.value = null
  refresh()
  if (route.query.id || route.query.comments) router.replace({ query: { ...route.query, id: undefined, comments: undefined } })
}
function closeEdit() {
  openSeq++
  editOpen.value = false
  if (route.query.id) router.replace({ query: { ...route.query, id: undefined } })
}
const importing = ref(false)

// ───── 阶段自由切换、技术协议确认、合格入库、撤销、删除 ─────
const busy = ref(false)
const arriving = ref<PurchaseRow | null>(null)
const arrival = reactive({ arrivedDate: dayAfter(0), delayReason: undefined as PurchaseRow['delayReason'] | undefined, delayNote: '' })
const arrivalLate = computed(() => {
  const r = arriving.value
  if (!r) return false
  const need = dayText(r.needDate)
  const promised = r.promisedDate ? dayText(r.promisedDate) : null
  return arrival.arrivedDate > need || (!!promised && arrival.arrivedDate > promised)
})
function openArrive(r: PurchaseRow) {
  arriving.value = r
  Object.assign(arrival, { arrivedDate: dayAfter(0), delayReason: r.delayReason ?? (r.blockedByPayment ? 'PAYMENT' : undefined), delayNote: r.delayNote ?? '' })
}
async function confirmArrive() {
  const r = arriving.value
  if (!r) return
  busy.value = true
  try {
    const res = await purchaseSend(`/api/purchases/${r.id}/arrive`, 'POST', {
      arrivedDate: arrival.arrivedDate,
      delayReason: arrivalLate.value ? (arrival.delayReason ?? null) : undefined,
      delayNote: arrivalLate.value ? arrival.delayNote.trim() || null : undefined,
      source: 'PC',
    })
    message.success(res.readySent ? '已合格入库；该工件的关键物料已全部到齐，已通知第一道工序"可以开工"' : '已合格入库')
    arriving.value = null
    await Promise.all([refresh(), refreshNuxtData(['todos', 'reminders'])])
  } catch (e) {
    message.error(apiError(e))
  } finally {
    busy.value = false
  }
}
async function changeStage(r: PurchaseRow, payload: { stage: PurchaseStageKey; techOwnerId?: string | null }) {
  if (payload.stage === 'QUALIFIED_STORED' && r.status === 'OPEN') return openArrive(r)
  busy.value = true
  try {
    await purchaseSend(`/api/purchases/${encodeURIComponent(r.id)}/stage`, 'POST', payload)
    message.success(
      payload.stage === 'TECH_ALIGNMENT'
        ? `${r.materialName} 已切至「技术对接」并推送待办给技术部`
        : `${r.materialName} 已更新为「${PURCHASE_STAGE_TEXT[payload.stage]}」`,
    )
    await Promise.all([refresh(), refreshNuxtData(['todos', 'reminders'])])
  } catch (e) {
    message.error(apiError(e))
  } finally {
    busy.value = false
  }
}
function confirmTech(r: PurchaseRow) {
  Modal.confirm({
    title: `确认技术协议：${r.workOrderNumber} · ${r.materialName}？`,
    content: '确认后将自动通知采购员，并将该物料推进至「合同签订」阶段。',
    okText: '确认技术协议',
    async onOk() {
      try {
        await purchaseSend(`/api/purchases/${encodeURIComponent(r.id)}/tech-confirm`, 'POST')
        message.success('技术协议已确认，已推进至「合同签订」')
        await Promise.all([refresh(), refreshNuxtData(['todos', 'reminders'])])
      } catch (e) {
        message.error(apiError(e))
      }
    },
  })
}
function undo(r: PurchaseRow) {
  Modal.confirm({
    title: `撤销入库：${r.materialName}？`,
    content: r.arrivalSource === 'QMS_INSPECTION' ? '这一项是 QMS 进货检验自动确认的，撤销后只能手工确认入库' : '回到未到货（到货未报检），重新计算缺料和预警',
    okText: '撤销',
    async onOk() {
      try {
        await purchaseSend(`/api/purchases/${r.id}/undo-arrival`, 'POST')
        message.success('已撤销入库')
        await refresh()
      } catch (e) {
        message.error(apiError(e))
      }
    },
  })
}
function remove(r: PurchaseRow) {
  Modal.confirm({
    title: `删除 ${r.materialName}？`,
    content: '只用于录错了的；不再跟踪请在编辑里勾"已取消"',
    okText: '删除',
    okType: 'danger',
    async onOk() {
      try {
        await purchaseSend(`/api/purchases/${r.id}`, 'DELETE')
        message.success('已删除')
        await refresh()
      } catch (e) {
        message.error(apiError(e))
      }
    },
  })
}

// ───── 勾选批量申请付款 ─────
const selectedKeys = ref<string[]>([])
const selection = ref(new Map<string, PurchaseRow>())
const selectedRows = computed(() => selectedKeys.value.map((id) => selection.value.get(id)).filter((r): r is PurchaseRow => !!r))
watch(rows, (value) => { for (const row of value) if (selectedKeys.value.includes(row.id)) selection.value.set(row.id, row) })
watch([() => filter.workOrderNumber, () => filter.view, () => filter.stageGroup, () => filter.q], () => {
  if (selectedKeys.value.length) message.info('筛选已改变，已清空勾选的物料')
  selectedKeys.value = []
  selection.value.clear()
})
function toggleSelect(r: PurchaseRow, checked: boolean) {
  if (checked) {
    if (selectedKeys.value.includes(r.id)) return
    if (selectedKeys.value.length >= MAX_PAYMENT_LINES) return message.warning(`一张付款申请最多关联 ${MAX_PAYMENT_LINES} 项`)
    selectedKeys.value = [...selectedKeys.value, r.id]
    selection.value.set(r.id, r)
  } else {
    selectedKeys.value = selectedKeys.value.filter((k) => k !== r.id)
    selection.value.delete(r.id)
  }
}
function clearSelection() {
  selectedKeys.value = []
  selection.value.clear()
}
const paying = ref(false)
function openPay() {
  const wos = new Set(selectedRows.value.map((r) => r.workOrderNumber))
  if (wos.size > 1) return message.warning('一张付款申请只能关联同一个工单的物料')
  paying.value = true
}
async function paid() {
  paying.value = false
  clearSelection()
  await refresh()
}
</script>

<template>
  <div>
  <div class="ft-page">
  <div class="ft-stats">
    <UiStatCard label="未到货" :value="stats ? stats.open : '—'" unit="项" tone="primary" accent icon="dot" clickable :active="filter.view === 'open'" @click="applyView('open')">
      <template #sub>无承诺日 <span :class="{ warn: stats?.noPromise }">{{ stats ? stats.noPromise : '—' }}</span></template>
    </UiStatCard>
    <UiStatCard label="缺料" :value="stats ? stats.shortage : '—'" unit="项" tone="late" accent icon="alert" clickable :active="filter.view === 'shortage'" sub="已到需求日未到货" @click="applyView('shortage')" />
    <UiStatCard label="延误" :value="stats ? stats.delay.late : '—'" unit="项" tone="risk" accent icon="warn" clickable :active="filter.view === 'late'" @click="applyView('late')">
      <template #sub>付款 {{ stats ? stats.delay.payment : '—' }} · 管理 {{ stats ? stats.delay.management : '—' }}<template v-if="stats?.delay.unfilled"> · <span class="warn">未填 {{ stats.delay.unfilled }}</span></template></template>
    </UiStatCard>
    <UiStatCard label="卡付款" :value="stats ? stats.blockedByPayment : '—'" unit="项" tone="upstream" accent icon="warn" clickable :active="filter.view === 'blocked'" sub="有未付的卡交期付款" @click="applyView('blocked')" />
  </div>

  <UiSectionCard tray>
    <div class="ft-toolbar">
      <a-segmented v-model:value="filter.view" :options="VIEWS.map((v) => ({ value: v.value, label: v.label }))" />
      <div class="ft-toolbar-right">
        <a-select
          v-model:value="filter.workOrderNumber" allow-clear show-search placeholder="全部工单" style="width: 156px"
          :options="workOrders.map((w) => ({ value: w.workOrderNumber, label: w.workOrderNumber }))"
        />
        <a-input-search v-model:value="keyword" allow-clear placeholder="物料 / 规格 / 供应商" style="width: 176px" />
        <UiFilterButton :count="extraFilterCount" @clear="filter.stageGroup = undefined">
          <div class="ft-filter-row">
            <span class="ft-filter-label">采购阶段</span>
            <a-select v-model:value="filter.stageGroup" allow-clear placeholder="全部阶段" style="width: 100%" :options="stageGroupOptions" />
          </div>
        </UiFilterButton>
        <UiRefreshButton @click="refresh(); incoming?.reload()" />
        <IncomingReview v-if="canDoAny(me, 'purchase')" ref="incoming" :work-order-number="filter.workOrderNumber" @changed="refresh(); refreshNuxtData(['todos', 'reminders'])" />
        <a-button v-if="canDoAny(me, 'purchase')" @click="importing = true">导入</a-button>
        <a-button v-if="canDoAny(me, 'purchase')" type="primary" class="ft-btn-ink" @click="openEdit(null)">登记物料</a-button>
      </div>
    </div>

    <UiFilterChips :items="filterChips" @clear-all="filter.stageGroup = undefined" />

    <div v-if="selectedKeys.length && canDoAny(me, 'payment')" class="pur-bulk-bar" role="status" aria-atomic="true">
      <div class="pur-bulk-left">
        <span>已勾选 <strong>{{ selectedKeys.length }}</strong> 项物料</span>
        <PurchaseExecution v-if="me?.can.purchase" :ids="selectedKeys" @saved="clearSelection(); refresh()" />
        <button type="button" class="pur-bulk-btn" @click="openPay">申请付款</button>
      </div>
      <button type="button" class="pur-bulk-clear" @click="clearSelection">清空选择</button>
    </div>

    <a-alert v-if="error" type="error" show-icon :message="`加载失败：${apiError(error)}`"><template #action><a-button @click="refresh()">重试</a-button></template></a-alert>
    <a-spin v-else :spinning="pending">
      <a-empty v-if="!rows.length" :description="filter.view === 'open' ? '没有未到货的关键物料' : '没有记录'" />
      <div v-else class="pur-groups">
        <section v-for="g in groups" :key="g.workOrderNumber" class="pur-group">
          <div class="pur-ghead">
            <div class="pur-ghl">
              <span class="pur-gproj">{{ projectTitle(g.workOrderNumber, g.rows) }}</span>
              <WoLink :no="g.workOrderNumber" />
              <span class="muted">共 {{ g.rows.length }} 项</span>
            </div>
            <div class="pur-ghr">
              <span v-if="groupHighlights(g.rows)" class="muted">{{ groupHighlights(g.rows) }}</span>
              <div class="pur-bar-track" aria-hidden="true"><div class="pur-bar-fill" :style="{ width: `${groupPercent(g.workOrderNumber)}%` }" /></div>
              <span class="pur-gprog">入库 {{ arrivedOf(g.workOrderNumber).done }}/{{ arrivedOf(g.workOrderNumber).total }}</span>
            </div>
          </div>

          <div class="pur-list">
            <PurchaseRowItem
              v-for="r in g.rows" :key="r.id" :row="r"
              :checked="selectedKeys.includes(r.id)" :can-select="canSelectForPay(r)"
              :can-edit="canEdit(r)" :can-tech-confirm="canTechConfirm(r)" :busy="busy"
              :tech-users="techUsers"
              @select="(checked) => toggleSelect(r, checked)" @edit="openEdit(r)" @arrive="openArrive(r)"
              @undo="undo(r)" @remove="remove(r)" @comment="commenting = { id: r.id, name: r.materialName }"
              @stage="(p) => changeStage(r, p)" @tech-confirm="confirmTech(r)"
            />
          </div>
        </section>
      </div>
    </a-spin>
    <UiListPager v-if="!error" :page="page" :page-size="pageSize" :total="total" :loading="pending" @change="changePage" />
  </UiSectionCard>
  </div>

  <a-drawer :open="!!commenting" :title="`留言：${commenting?.name ?? ''}`" :width="520" destroy-on-close @close="closeComments">
    <CommentPanel v-if="commenting" ref-type="purchase" :ref-id="commenting.id" />
  </a-drawer>
  <PurchaseEditModal :open="editOpen" :line="editing" :work-order-number="filter.workOrderNumber" @close="closeEdit" @done="saved" />
  <PurchaseImportModal :open="importing" @close="importing = false" @done="refresh()" />
  <PaymentCreateModal :open="paying" :lines="selectedRows" @close="paying = false" @done="paid" />

  <a-modal :open="!!arriving" :title="`合格入库：${arriving?.materialName ?? ''}`" ok-text="确认合格入库" :confirm-loading="busy" @ok="confirmArrive" @cancel="arriving = null">
    <a-form v-if="arriving" layout="vertical">
      <a-alert v-if="arriving.manualReconciliation" type="warning" show-icon :message="arriving.qmsInspectionId ? '该行曾撤销到货，请核对原报检记录后重新确认。' : 'QMS 仅提供整数报检量，请核实全部小数需求已到货并检验合格后再确认。'" />
      <p class="muted">{{ arriving.workOrderNumber }} · {{ qtyText(arriving) }} · {{ arriving.supplierName ?? '未填供应商' }} · 计划日 {{ dayText(arriving.needDate) }}{{ arriving.promisedDate ? ` · 承诺 ${dayText(arriving.promisedDate)}` : '' }}</p>
      <a-form-item label="入库日期"><UiDatePicker v-model:value="arrival.arrivedDate" :allow-clear="false" /></a-form-item>
      <template v-if="arrivalLate">
        <a-form-item label="延误原因（晚于计划日或承诺日）">
          <a-radio-group v-model:value="arrival.delayReason" :options="DELAY_REASON_OPTIONS" />
          <div class="muted">不清楚可以先不填，采购稍后在编辑里补</div>
        </a-form-item>
        <a-form-item v-if="arrival.delayReason" label="说明"><a-input v-model:value="arrival.delayNote" :maxlength="500" /></a-form-item>
      </template>
    </a-form>
  </a-modal>
  </div>
</template>

<style scoped>
.muted { color: var(--ft-text-2); font-size: 12px; }
.warn { color: var(--ft-late-text); }
.pur-bulk-bar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 14px; margin-bottom: 12px; border-radius: var(--card-radius-inner); background: var(--btn-ink-surface); color: var(--ft-card-bg); font-size: 13px; }
.pur-bulk-left { display: flex; align-items: center; gap: 12px; }
.pur-bulk-btn { height: 26px; padding: 0 12px; border: 0; border-radius: 6px; background: var(--ft-card-bg); color: var(--ft-text); font-size: 12px; font-weight: 600; cursor: pointer; }
.pur-bulk-btn:hover { opacity: 0.92; }
.pur-bulk-clear { border: 0; background: transparent; color: var(--ft-none); font-size: 12px; cursor: pointer; }
.pur-bulk-clear:hover { color: var(--ft-card-bg); }
.pur-groups { display: flex; flex-direction: column; gap: 16px; }
.pur-ghead { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; padding: 2px 4px 8px; }
.pur-ghl { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.pur-gproj { font-size: 14px; font-weight: 700; color: var(--ft-text); }
.pur-ghr { display: flex; align-items: center; gap: 10px; }
.pur-bar-track { width: 64px; height: 5px; border-radius: 999px; background: var(--ft-border); overflow: hidden; }
.pur-bar-fill { height: 100%; background: var(--ft-done); border-radius: 999px; }
.pur-gprog { font-size: 12px; font-weight: 500; color: var(--ft-text-2); font-variant-numeric: tabular-nums; }
.pur-list { background: var(--ft-card-bg); border: 1px solid var(--card-border-subtle); border-radius: var(--card-radius-inner); overflow: hidden; }
</style>
