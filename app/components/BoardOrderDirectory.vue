<script setup lang="ts">
import type { RouteLocationRaw } from 'vue-router'
import { BOARD_DETAIL_KINDS, BOARD_TASK_STATUS_TEXT, type BoardDetailKind } from '#shared/board-charts'
import { DELIVERY_FILTERS, DELIVERY_HORIZON_DAYS, DIRECTORY_PAGE_SIZE, DIRECTORY_SEARCH_LIMIT, type DeliveryFilter } from '#shared/board-directory'
import { LIFE_FILTERS, LIFE_LABEL, LIFE_DIFFERENCE, type LifeFilter } from '#shared/lifecycle'
import { PLAN_STATUS_TEXT } from '#shared/plan'

const props = defineProps<{ mobile?: boolean; showRefresh?: boolean }>()
const emit = defineEmits<{ refresh: [] }>()
const route = useRoute()
const router = useRouter()
const params = computed((previous?: { life: LifeFilter; page: number; pageSize: number; q: string; delivery: DeliveryFilter; mine: '1' | '0' }) => {
  const query = route.query
  const page = Number(query.p)
  const delivery = DELIVERY_FILTERS.find(value => value === query.delivery) ?? 'all'
  const next = {
    life: LIFE_FILTERS.find(key => key === query.life) ?? 'WORKING' as const,
    page: Number.isSafeInteger(page * DIRECTORY_PAGE_SIZE) && page > 0 && Number.isInteger(page) ? page : 1,
    pageSize: DIRECTORY_PAGE_SIZE, q: typeof query.q === 'string' ? query.q.slice(0, DIRECTORY_SEARCH_LIMIT).trim() : '',
    delivery, mine: query.mine === '1' ? '1' as const : '0' as const,
  }
  // Selection lives in the same URL. Keep the fetch options stable when only the selected order changes.
  return previous && previous.life === next.life && previous.page === next.page && previous.q === next.q && previous.mine === next.mine && previous.delivery === next.delivery ? previous : next
})
const { data, status, error, refresh } = useApiFetch('/api/board-directory', {
  query: params, key: computed(() => 'board-directory:' + JSON.stringify(params.value)),
})
const ready = computed(() => status.value === 'success' && data.value?.page === params.value.page)
const pages = computed(() => Math.ceil((data.value?.total ?? 0) / DIRECTORY_PAGE_SIZE))
const rows = computed(() => ready.value ? data.value?.rows ?? [] : [])
const detailOpen = computed(() => route.query.dir !== '1' && Boolean(route.query.wo || route.query.edge))
const index = computed(() => {
  const pos = rows.value.findIndex(r => r.workOrderNumber === route.query.wo)
  return pos >= 0 ? pos : route.query.edge === 'last' ? rows.value.length - 1 : 0
})
const selected = computed(() => rows.value[index.value])
const canArchiveVerify = computed(() => params.value.life === 'VERIFY' && Boolean(data.value?.canArchiveVerify))
const checkedOrders = ref<string[]>([])
const archiving = ref(false)
watch([() => params.value.life, () => params.value.page, () => params.value.q], () => { checkedOrders.value = [] })
const allPageChecked = computed(() => rows.value.length > 0 && rows.value.every((r) => checkedOrders.value.includes(r.workOrderNumber)))
function toggleCheck(wo: string) {
  checkedOrders.value = checkedOrders.value.includes(wo)
    ? checkedOrders.value.filter((x) => x !== wo)
    : [...checkedOrders.value, wo]
}
function toggleAllPage() {
  checkedOrders.value = allPageChecked.value ? [] : rows.value.map((r) => r.workOrderNumber)
}
function archiveSelected(mode: 'ACCEPTED' | 'SHIPPED') {
  const targets = checkedOrders.value.filter((wo) => rows.value.some((r) => r.workOrderNumber === wo))
  if (!targets.length || archiving.value) return
  const label = mode === 'ACCEPTED' ? '履约完成（已发货已验收）' : '待验收（已发货，后续跟进验收）'
  Modal.confirm({
    title: `确认将 ${targets.length} 个历史工单批量设为「${label}」？`,
    content: '仅补齐缺失的离厂/验收日期（默认取各工单合同交期，不晚于今天），不会覆盖已登记的日期，也不会改动 QMS 状态。',
    okText: '确认归档',
    onOk: async () => {
      archiving.value = true
      try {
        const res = await clientRequest('/api/projects/verify-archive', { method: 'POST', body: { workOrderNumbers: targets, mode } })
        message.success(`已归档 ${res.archived} 个历史工单`)
        checkedOrders.value = []
        await Promise.all([refresh(), tree.value?.refresh()])
      } catch (e) {
        message.error(apiError(e))
      } finally {
        archiving.value = false
      }
    },
  })
}
const list = ref<HTMLElement>()
const workspace = ref<HTMLElement>()
const tree = ref<{ refresh: () => unknown }>()
const search = ref(params.value.q)
watch(() => params.value.q, value => { search.value = value })
function update(changes: Record<string, string | undefined>) {
  return router.replace({ query: { ...route.query, ...changes }, hash: route.hash })
}
function filter(changes: Record<string, string | undefined>) {
  return update({ p: undefined, wo: undefined, edge: undefined, dir: undefined, ...changes })
}
let timer: ReturnType<typeof setTimeout> | undefined
function searchNow() {
  clearTimeout(timer)
  if (search.value.trim() !== params.value.q) void filter({ q: search.value.trim() || undefined })
}
function scheduleSearch() { clearTimeout(timer); timer = setTimeout(searchNow, 250) }
onBeforeUnmount(() => clearTimeout(timer))
function turn(page: number, edge?: 'first' | 'last') {
  return update({ p: page > 1 ? String(page) : undefined, wo: undefined, edge, dir: undefined })
}
function select(wo: string, page = params.value.page) {
  const query = { ...route.query, p: page > 1 ? String(page) : undefined, wo, edge: undefined, dir: undefined }
  return props.mobile && !detailOpen.value ? router.push({ query }) : router.replace({ query })
}
async function openRisk() {
  const focus = data.value?.focus
  if (!ready.value || !focus) return
  await select(focus.workOrderNumber, focus.page)
  await nextTick()
  workspace.value?.scrollIntoView?.({ block: 'start' })
}
const detailKind = computed(() => BOARD_DETAIL_KINDS.find(key => key === route.query.tasks))
const detailTitle = computed(() => detailKind.value && detailKind.value !== 'UNFINISHED'
  ? BOARD_TASK_STATUS_TEXT[detailKind.value] + '明细' : '未完成节点')
const clearDetails = { tasks: undefined, taskWo: undefined, taskDept: undefined, taskOwner: undefined, taskSort: undefined, taskPage: undefined }
function taskLink(tasks: BoardDetailKind, taskWo?: string): RouteLocationRaw {
  return { path: route.path, query: { ...route.query, ...clearDetails, tasks, taskWo }, hash: route.hash }
}
function closeDetails() {
  return update(clearDetails)
}
watch([ready, pages], () => {
  if (ready.value && params.value.page > Math.max(1, pages.value)) void turn(Math.max(1, pages.value))
})
watch(() => JSON.stringify(params.value), () => { if (list.value) list.value.scrollTop = 0 })
watch(() => selected.value?.workOrderNumber, async () => {
  await nextTick()
  if (workspace.value) workspace.value.scrollTop = 0
  const row = list.value?.querySelector<HTMLElement>('[aria-pressed="true"]')
  if (list.value && row && list.value.clientHeight > 0) {
    const delta = row.getBoundingClientRect().top - list.value.getBoundingClientRect().top
    if (delta < 0) list.value.scrollTop += delta
    else if (delta + row.offsetHeight > list.value.clientHeight) list.value.scrollTop += delta + row.offsetHeight - list.value.clientHeight
  }
})
defineExpose({ refresh: () => Promise.all([refresh(), tree.value?.refresh()]) })
</script>

<template>
  <div class="board-overview" :class="{ mobile, detail: detailOpen }">
    <div class="life-tabs" aria-label="可见范围内的项目和合同台数">
      <UiStatCard v-for="item in data?.totals" :key="item.key" :label="LIFE_LABEL[item.key]"
        :value="ready ? item.projects : '—'" unit="项" :sub="ready ? '合同 ' + item.units + ' 台' : '—'"
        clickable :active="params.life === item.key" @click="filter({ life: item.key, delivery: undefined, ...clearDetails })" />
    </div>
    <div class="filter-bar" aria-label="筛选条件">
      <div class="filter-controls">
        <input
          v-model="search"
          type="search"
          class="search-input"
          aria-label="搜索工单"
          placeholder="搜工单号、项目或客户"
          :maxlength="DIRECTORY_SEARCH_LIMIT"
          @input="scheduleSearch"
          @keydown.enter="searchNow"
        >
        <select :value="params.delivery" aria-label="交期筛选" @change="filter({ delivery: ($event.target as HTMLSelectElement).value })">
          <option value="all">全部交期</option>
          <option value="risk">计划风险</option>
          <option value="late">预计拖期</option>
          <option value="soon">{{ DELIVERY_HORIZON_DAYS }} 天内交付</option>
        </select>
        <label class="mine-check" title="我担任项目经理的工单">
          <input type="checkbox" :checked="params.mine === '1'" @change="filter({ mine: params.mine === '1' ? undefined : '1' })">
          我负责的
        </label>
      </div>
      <div class="filter-right">
        <small v-if="ready" class="count-text">匹配 {{ data?.total }} / {{ data?.available }} 个项目</small>
        <small v-else-if="error" class="count-text">—</small>
        <NuxtLink class="follow-link weekly-link" to="/reports">周报月报</NuxtLink>
        <NuxtLink class="follow-link" :to="{ path: route.path, query: {
          ...route.query, view: 'follow', followMine: params.mine === '1' ? '1' : undefined,
          followQ: params.q || undefined, followDelivery: params.delivery === 'all' ? undefined : params.delivery,
        }, hash: route.hash }">跟进清单</NuxtLink>
        <UiRefreshButton v-if="showRefresh" @click="emit('refresh')" />
      </div>
    </div>

    <div v-if="ready && data?.focus" class="risk-focus">
      <button type="button" class="risk-project" @click="openRisk">
        <span class="risk-name">{{ data.focus.projectName || data.focus.workOrderNumber }}</span>
        <strong v-if="data.focus.late" class="ft-text-late">预计拖期 {{ data.focus.delayDays }} 天</strong>
        <strong v-else-if="data.focus.review" class="ft-text-risk">交期待核实</strong>
        <strong v-else class="ft-text-risk">节点延误 {{ data.focus.delayedNodes }} 项</strong>
        <span aria-hidden="true">›</span>
      </button>
      <span class="risk-count">计划风险 {{ data.riskCount }} 个项目</span>
    </div>
    <BoardOverviewCharts
      class="overview-charts"
      :charts="data?.charts"
      :ready="ready"
      :error="error"
      :mobile="mobile"
      :task-link="taskLink"
      @retry="refresh()"
    />

    <template v-if="detailKind">
      <van-popup v-if="mobile" :show="true" position="bottom" round safe-area-inset-bottom teleport="body" @click-overlay="closeDetails">
        <van-nav-bar :title="detailTitle" right-text="关闭" @click-right="closeDetails" />
        <BoardTaskDetails :kind="detailKind" :filters="params" mobile />
      </van-popup>
      <a-drawer v-else :open="true" :title="detailTitle" width="min(720px, 100vw)" @close="closeDetails">
        <BoardTaskDetails :kind="detailKind" :filters="params" />
      </a-drawer>
    </template>

    <div class="directory" :class="{ mobile, detail: detailOpen }">
      <aside aria-label="工单目录">
        <div class="aside-head line">
          <strong>{{ LIFE_LABEL[params.life] }} · {{ data?.total ?? '—' }} 项</strong>
          <label v-if="canArchiveVerify && rows.length" class="verify-all">
            <input type="checkbox" :checked="allPageChecked" @change="toggleAllPage">
            全选本页
          </label>
        </div>
        <div v-if="canArchiveVerify && rows.length" class="verify-bar">
          <button type="button" :disabled="!checkedOrders.length || archiving" @click="archiveSelected('ACCEPTED')">批量归档完成 ({{ checkedOrders.length }})</button>
          <button type="button" :disabled="!checkedOrders.length || archiving" @click="archiveSelected('SHIPPED')">批量转待验收</button>
        </div>
        <div ref="list" class="orders">
          <p v-if="error" role="alert">目录加载失败 · {{ apiError(error) }} <button @click="refresh()">重试</button></p>
          <p v-else-if="!ready">正在读取工单…</p>
          <button v-for="r in rows" :key="r.workOrderNumber" class="order" :aria-pressed="r.workOrderNumber === selected?.workOrderNumber" @click="select(r.workOrderNumber)">
            <span class="line">
              <span class="order-title">
                <input
                  v-if="canArchiveVerify"
                  type="checkbox"
                  class="verify-check"
                  :aria-label="`选择 ${r.workOrderNumber}`"
                  :checked="checkedOrders.includes(r.workOrderNumber)"
                  @click.stop
                  @change="toggleCheck(r.workOrderNumber)"
                >
                <b>{{ r.projectName || r.workOrderNumber }}</b>
              </span>
              <small v-if="r.lifecycle && r.lifecycle.stage !== 'WORKING'">{{ LIFE_LABEL[r.lifecycle.stage] }}</small>
              <small v-else-if="r.review" class="ft-text-risk">交期待核实</small>
              <small v-else-if="r.late" class="late">预计拖期 {{ r.delayDays }} 天</small>
              <small v-else-if="r.delayedNodes" class="ft-text-risk">节点延误 {{ r.delayedNodes }}</small>
              <small v-else-if="r.dueSoon">即将交付</small>
              <small v-else>{{ r.expectedDelivery ? '预计按期' : PLAN_STATUS_TEXT[r.status] }}</small>
            </span>
            <small v-if="r.lifecycle">离厂 {{ r.lifecycle.shipped }}/{{ r.lifecycle.quantity }} · 已验收 {{ r.lifecycle.accepted }} 台</small>
            <small v-if="r.lifecycle?.needsPlan" class="ft-text-risk">已执行，未发布总计划</small>
            <small v-if="r.lifecycle?.pending" class="ft-text-risk">QMS 状态待同步</small>
            <small v-else-if="r.lifecycle?.difference" class="ft-text-risk">{{ LIFE_DIFFERENCE[r.lifecycle.difference] }}</small>
            <small>{{ [r.workOrderNumber, r.customerName].filter(Boolean).join(' · ') }}</small>
          </button>
          <p v-if="ready && !rows.length">暂无数据</p>
        </div>
        <nav class="line pager" aria-label="目录分页">
          <button :disabled="!ready || params.page <= 1" @click="turn(params.page - 1)">上一页</button>
          <small>{{ ready ? (pages ? params.page : 0) + ' / ' + pages : '—' }}</small>
          <button :disabled="!ready || params.page >= pages" @click="turn(params.page + 1)">下一页</button>
        </nav>
      </aside>
      <section ref="workspace" class="workspace" aria-label="工单进展">
        <div class="line toolbar">
          <button class="back" @click="update({ dir: '1' })">‹ 工单目录</button>
        </div>
        <BoardOrderPlan v-if="selected && (!props.mobile || detailOpen)" :key="selected.workOrderNumber" ref="tree" :wo="selected.workOrderNumber" :mobile="mobile" />
        <p v-else-if="error" role="alert">工单目录加载失败。<button @click="refresh()">重试</button></p>
        <p v-else-if="!ready">正在读取工单…</p>
        <p v-else>当前筛选下没有工单。</p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.life-tabs { display: grid; grid-template-columns: repeat(auto-fit,minmax(124px,1fr)); gap: 8px; font-variant-numeric: tabular-nums; }
@media (max-width: 760px) {
  .life-tabs { display: flex; overflow-x: auto; }
  .life-tabs > * { flex: 0 0 126px; }
  .detail .life-tabs { display: none; }
}
.board-overview { display: flex; flex-direction: column; gap: 16px; }
.filter-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 12px;
  padding: 10px 14px;
  background: var(--ft-card-bg);
  border: 1px solid var(--ft-border);
  border-radius: var(--ft-card-radius);
  box-shadow: var(--ft-card-shadow);
}
.filter-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 10px; flex: 1 1 480px; min-width: 0; }
.search-input { width: clamp(200px, 28vw, 320px); max-width: 100%; padding: 6px 10px; }
.mine-check { display: inline-flex; align-items: center; gap: 5px; font-size: 13px; color: var(--ft-text-2); white-space: nowrap; }
.follow-link { display: inline-flex; align-items: center; min-height: 32px; padding: 0 12px; border: 1px solid var(--ft-border); border-radius: 6px; font-size: 13px; color: var(--ft-primary-text); }
.follow-link:hover { border-color: var(--ft-primary); }
.mobile .follow-link { min-height: 40px; }
.filter-right { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-left: auto; }
.count-text { font-size: 12px; color: var(--ft-text-2); font-variant-numeric: tabular-nums; white-space: nowrap; }

.directory { display: grid; grid-template-columns: clamp(245px, 23%, 345px) minmax(0, 1fr); height: clamp(460px, calc(100dvh - 148px), 860px); border: 1px solid var(--ft-border); border-radius: 12px; overflow: hidden; background: var(--ft-fill); }
aside { display: flex; flex-direction: column; min-height: 0; border-right: 1px solid var(--ft-border); background: var(--ft-card-bg); }
.aside-head, .pager { padding: 12px 14px; }
.verify-all { display: inline-flex; align-items: center; gap: 4px; color: var(--ft-text-2); }
.verify-bar { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 14px 10px; border-bottom: 1px solid var(--ft-border); }
.verify-bar button { font-size: 12px; padding: 4px 8px; }
.order-title { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
.verify-check { flex: none; margin: 0; }
.line { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
button, select, input[type=search] { font: inherit; color: var(--ft-text); background: var(--ft-card-bg); border: 1px solid var(--ft-border); border-radius: 6px; padding: 5px 10px; }
button, select, label { cursor: pointer; }
button:disabled { opacity: .45; cursor: default; }
small, .orders p, .workspace > p { color: var(--ft-text-3); }
label, small { font-size: 12px; }
.orders { flex: 1; min-height: 0; overflow: auto; }
.orders p, .workspace > p { padding: 12px; }
.order { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; width: 100%; text-align: left; border: 0; border-top: 1px solid var(--ft-border); border-radius: 0; padding: 10px 14px; }
.order > small { overflow-wrap: anywhere; line-height: 1.5; font-variant-numeric: tabular-nums; }
.order:hover { background: var(--ft-fill); }
.order[aria-pressed=true] { background: var(--ft-primary-bg); box-shadow: inset 3px 0 var(--ft-primary); }
.order b { overflow-wrap: anywhere; }
.order .line small { flex-shrink: 0; font-variant-numeric: tabular-nums; }
.late { color: var(--ft-late-text); }
.pager { border-top: 1px solid var(--ft-border); font-variant-numeric: tabular-nums; }
.workspace { min-width: 0; overflow: auto; padding: 18px clamp(16px, 2vw, 24px) 28px; background: var(--card-surface-bg); }
.toolbar { display: none; margin-bottom: 14px; }
.back { display: none; }

.risk-focus { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 16px; }
.risk-focus .risk-project { display: flex; align-items: center; gap: 10px; min-width: 0; max-width: 100%; padding: 10px 14px; background: var(--ft-risk-bg); border: 0; font-size: 14px; text-align: left; }
.risk-project strong { flex: none; }
.risk-name { overflow-wrap: anywhere; font-weight: 600; }
.risk-count { font-size: 12px; color: var(--ft-text-2); }
.mobile .risk-project { width: 100%; }
.mobile .risk-name { flex: 1; }
.board-overview.mobile.detail .risk-focus { display: none; }
.board-overview.mobile { gap: 12px; }
.board-overview.mobile .filter-controls, .board-overview.mobile .filter-right { flex-basis: 100%; justify-content: space-between; }
.board-overview.mobile .search-input { width: 100%; box-sizing: border-box; }
.board-overview.mobile .directory { display: block; height: auto; min-height: 280px; }
.board-overview.mobile aside { border-right: 0; }
.board-overview.mobile .workspace { display: none; }
.board-overview.mobile.detail .filter-bar,
.board-overview.mobile.detail .overview-charts,
.board-overview.mobile.detail aside { display: none; }
.board-overview.mobile.detail .workspace,
.board-overview.mobile.detail .toolbar,
.board-overview.mobile.detail .back { display: block; }
@media (max-width: 700px) {
  .search-input { width: 100%; }
  .directory { display: block; height: auto; min-height: 280px; }
  aside { border-right: 0; }
  .workspace { display: none; }
  .board-overview.detail .risk-focus,
  .board-overview.detail .filter-bar,
  .board-overview.detail .overview-charts,
  .board-overview.detail aside { display: none; }
  .board-overview.detail .workspace,
  .board-overview.detail .toolbar,
  .board-overview.detail .back { display: block; }
}
</style>
