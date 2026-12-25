<script setup lang="ts">
/**
 * 工单详情（前端改版第一轮，以工单为中心的页面）：
 *   头部：工单号 · 产品、项目经理 · 客户、总计划状态、交期对比条（开始 → 今天 → 合同交期，预计超出部分标红）；
 *   指标卡：总计划节点完成、总装齐套率 + 缺件原因、活动预警红 / 黄、未关闭异常 + 超期；
 *   总计划时间线：每个节点一行（虚线框 = 计划区间，实心条 = 预计 / 实际，颜色按状态，竖线 = 今天），点节点展开挂在上面的设计、采购、工序、装配记录；
 *   右侧：要处理的事（活动预警 + 未关闭异常，按严重度排）、谁在拖（源头延误天数按责任部门）、还没挂到节点的记录。
 * 地址 #node-<id> 定位并展开该节点（列表"总计划节点"列点过来）。日期全部用服务端给的 'YYYY-MM-DD'。
 * 总计划的编制、发布、调整、确认、分解在"项目计划"页 /plan?wo=（zhao 10-22 测试后定：工单详情只放概览，项目计划单独成菜单页）；
 *   旧地址 /wo/:no?tab=plan&node= 跳到 /plan?wo=&node=。
 * 编辑 / 取消工单（履约新建工单 10-27，写入 QMS 工单库）：项目部、项目部负责人、管理员（me.can.workOrder）在顶栏编辑工单或通过“更多”取消工单；
 *   取消要二次确认，只取消不删除；已取消的工单不再显示这两个按钮。手机端不加入口。
 */
import type { ClientResponse } from '../../utils/transport'
import { PLAN_STATUS_TEXT } from '#shared/plan'
import { BOARD_GROUP_TEXT, NODE_STATE_COLOR, NODE_STATE_TEXT, type NodeState, boardGroup, isClosedWorkOrder, isDeliveryLate, woStatusText } from '#shared/status'
import { deliveryBar, ganttRange, monthTicks, nodeBars, pct } from '#shared/gantt'

type WorkOrderDetail = ClientResponse<'/api/work-orders/:no/detail', 'GET'>
type ProjectBoard = ClientResponse<'/api/projects', 'GET'>

// 旧地址 ?tab=plan（总计划页签）跳到项目计划页，节点定位不丢
definePageMeta({
  middleware: (to) => {
    if (to.query.tab !== 'plan') return
    const node = typeof to.query.node === 'string' ? to.query.node : undefined
    return navigateTo({ path: '/plan', query: { wo: String(to.params.no ?? ''), node } }, { replace: true })
  },
})

const route = useRoute()
const no = computed(() => String(route.params.no ?? ''))
const { data, error, pending, refresh } = await useApiFetch<WorkOrderDetail>(() => `/api/work-orders/${encodeURIComponent(no.value)}/detail`, {
  key: computed(() => `wo-detail:${no.value}`),
})
const { data: projectBoard, refresh: refreshProjectBoard } = await useApiFetch<ProjectBoard>('/api/projects', { key: 'wo-project-board' })
const projectRow = computed(() => projectBoard.value?.rows.find((r) => r.wo === no.value) ?? null)
const unitDrawerOpen = ref(false)
const d = computed(() => data.value)

// ───── 总计划在"项目计划"页 ─────
const planLink = (nodeId?: string) => ({ path: '/plan', query: { wo: no.value, node: nodeId } })

useHead({ title: computed(() => (d.value ? `${d.value.workOrder.workOrderNumber} · 工单详情` : '工单详情')) })

const title = computed(() => d.value?.workOrder.projectName ?? d.value?.workOrder.customerName ?? '')

// ───── 整体状态（与项目总览分组同一口径）─────
const group = computed(() => {
  const x = d.value
  if (!x) return 'NO_PLAN' as const
  const color = x.alerts.red ? 'RED' : x.alerts.yellow || x.issues.overdue ? 'YELLOW' : 'GREEN'
  return boardGroup({ hasPlan: x.published, delayDays: x.delayDays, delayedPlanNodes: x.sourceNodes, upstreamNodes: x.progress.upstream, color, dateConflicts: x.dateConflicts })
})
const pill = computed(() => {
  const x = d.value
  if (!x) return { tone: 'none', icon: 'ring' as const, text: BOARD_GROUP_TEXT.NO_PLAN }
  switch (group.value) {
    case 'LATE':
      return { tone: 'late', icon: 'alert' as const, text: `预计拖期 ${x.delayDays} 天` }
    case 'RISK': {
      const text = x.dateConflicts?.length
        ? '计划风险'
        : x.progress.source
          ? `计划风险 · ${NODE_STATE_TEXT.SOURCE} ${x.progress.source} 个`
          : x.progress.upstream
            ? `计划风险 · ${NODE_STATE_TEXT.UPSTREAM} ${x.progress.upstream} 个`
            : '有风险 · 有活动预警或超期异常'
      return { tone: 'risk', icon: 'warn' as const, text }
    }
    case 'OK':
      return { tone: 'done', icon: 'check' as const, text: '按计划' }
    default:
      return { tone: 'none', icon: 'ring' as const, text: x.plan ? '总计划未发布' : BOARD_GROUP_TEXT.NO_PLAN }
  }
})

// ───── 交期对比条 ─────
const bar = computed(() => {
  const x = d.value
  if (!x) return null
  const start = x.plan?.startDate ?? null
  if (!start) return null
  return { start, ...deliveryBar(start, x.today, x.workOrder.deliveryDate, x.expectedDelivery) }
})

// ───── 时间线 ─────
const range = computed(() => {
  const x = d.value
  if (!x) return null
  const days = [x.today, x.workOrder.deliveryDate, x.expectedDelivery, x.plan?.startDate, ...x.nodes.flatMap((n) => [n.planDate, n.expectedDate, n.actualDate])]
  return ganttRange(days, x.today, 4, 30)
})
const ticks = computed(() => (range.value ? monthTicks(range.value) : []))
const todayLeft = computed(() => (range.value && d.value ? pct(d.value.today, range.value) : 0))
const bars = computed(() => {
  const x = d.value
  const firstNode = x?.nodes[0]
  if (!x || !firstNode) return []
  const first = firstNode.planDate
  const start = x.plan?.startDate && x.plan.startDate < first ? x.plan.startDate : first
  return nodeBars(
    x.nodes.map((n) => ({ planDay: n.planDate, endDay: n.actualDate ?? n.expectedDate })),
    start,
  )
})
function seg(from?: string, to?: string) {
  const r = range.value
  if (!r || !from || !to) return { left: '0%', width: '0%' }
  const l = pct(from, r)
  return { left: `${l}%`, width: `${Math.max(pct(to, r) - l, 0)}%` }
}

function nodeStatus(n: WorkOrderDetail['nodes'][number]) {
  if (!n.counted) return '汇总节点'
  const label = NODE_STATE_TEXT[n.state]
  if (n.state === 'SOURCE') return `${label} ${n.selfDelayDays} 天`
  if (n.state === 'UPSTREAM') return `${label} ${n.delayDays} 天`
  return label
}
const STATE_CLASS: Record<NodeState, string> = { DONE: 'ft-text-done', SOURCE: 'ft-text-late', UPSTREAM: 'ft-text-upstream', ON_TRACK: 'ft-muted', REVIEW: 'ft-text-risk' }

// 展开的节点（#node-<id> 定位）
const expanded = ref(new Set<string>())
function toggle(id: string) {
  const s = new Set(expanded.value)
  if (s.has(id)) s.delete(id)
  else s.add(id)
  expanded.value = s
}
async function focusHash() {
  const m = /^#node-(.+)$/.exec(route.hash)
  if (!m?.[1] || !d.value) return
  const id = decodeURIComponent(m[1])
  if (!d.value.nodes.some((n) => n.id === id)) return
  expanded.value = new Set([...expanded.value, id])
  await nextTick()
  document.getElementById(`node-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}
onMounted(focusHash)
watch(() => [route.hash, d.value?.nodes.length], focusHash)

const TASK_STATE_CLASS = { DONE: 'ft-text-done', OVERDUE: 'ft-text-late', LATE: 'ft-text-upstream', EXCLUDED: 'ft-muted', NORMAL: '' } as const
type Task = WorkOrderDetail['nodes'][number]['tasks'][number]
function taskStatus(t: Task) {
  if (t.state === 'OVERDUE') return `${t.statusText} · 逾期 ${t.overdueDays} 天`
  if (t.state === 'LATE') return `${t.statusText} · 晚于节点`
  if (t.state === 'EXCLUDED') return `${t.statusText}（不计入）`
  return t.statusText
}

// ───── 右侧 ─────
const lagItems = computed(() => (d.value?.lagByDept ?? []).map((x) => ({ key: x.dept, label: x.deptText, value: x.days, text: `${x.days} 天` })))
const unlinkedItems = computed(() => {
  const u = d.value?.unlinked
  const wo = encodeURIComponent(no.value)
  return u
    ? [
        { key: 'drawing', label: '设计', n: u.drawing, to: `/drawings?wo=${wo}&view=all` },
        { key: 'purchase', label: '采购', n: u.purchase, to: `/purchases?wo=${wo}&view=all` },
        { key: 'step', label: '工序', n: u.step, to: `/parts?wo=${wo}` },
        { key: 'assembly', label: '装配', n: u.assembly, to: `/kitting?wo=${wo}` },
      ]
    : []
})
type Action = WorkOrderDetail['actions'][number]
const actionIcon = (a: Action) => (a.level === 'RED' ? 'alert' : a.level === 'YELLOW' ? 'warn' : 'dot')
const actionLevelText = (a: Action) => (a.kind === 'issue' ? (a.level === 'RED' ? '超期异常' : '异常') : a.level === 'RED' ? '红' : a.level === 'YELLOW' ? '黄' : '提醒')
const ruleText = (r: string | null) => (r ? (RULE_TEXT[r as keyof typeof RULE_TEXT] ?? r) : '')
const showAllActions = ref(false)
const actions = computed(() => (showAllActions.value ? d.value?.actions ?? [] : (d.value?.actions ?? []).slice(0, 8)))

const enc = encodeURIComponent

// ───── 编辑 / 取消工单（写入 QMS）─────
const { data: me } = await useMe()
const canManage = computed(() => !!me.value?.can.workOrder && !!d.value && d.value.workOrder.status !== 'CANCELLED')
const editOpen = ref(false)
async function onEdited() {
  editOpen.value = false
  await refresh()
  void refreshNuxtData('work-orders')
}
const cancelling = ref(false)
function confirmCancel() {
  const x = d.value
  if (!x) return
  if (x.workOrder.edit.version == null) return message.warning('本地还没有同步到这个工单的版本号，请等下一轮 QMS 同步（约 5 分钟）后再取消')
  Modal.confirm({
    title: `取消工单 ${x.workOrder.workOrderNumber}？`,
    content: 'QMS 里的工单状态会改成“已取消”（不删除），项目总览和工单下拉默认不再显示它。取消后不能再编辑。',
    okText: '取消工单',
    okType: 'danger',
    cancelText: '不取消',
    async onOk() {
      cancelling.value = true
      try {
        // 带页面上看到的版本号（乐观锁）：别人在这期间改过，QMS 返回 409"请刷新后再改"
        await apiFetch(`/api/work-orders/${enc(x.workOrder.workOrderNumber)}/cancel`, { method: 'POST', body: { version: x.workOrder.edit.version } })
        message.success('工单已取消')
        await refresh()
        void refreshNuxtData('work-orders')
      } catch (e) {
        message.error(apiError(e))
      } finally {
        cancelling.value = false
      }
    },
  })
}
</script>

<template>
  <div class="page">
    <div class="topbar">
      <div class="crumbs">
        <NuxtLink to="/board">项目总览</NuxtLink><span class="sep">/</span><span>工单详情</span>
      </div>
      <div class="top-actions">
        <template v-if="canManage">
          <a-button size="small" @click="editOpen = true">编辑工单</a-button>
          <a-dropdown trigger="click" placement="bottomRight">
            <a-button size="small" :loading="cancelling" aria-label="更多工单操作">更多</a-button>
            <template #overlay>
              <a-menu>
                <a-menu-item key="cancel" danger :disabled="cancelling" @click="confirmCancel">取消工单</a-menu-item>
              </a-menu>
            </template>
          </a-dropdown>
        </template>
        <a-button v-if="projectRow" size="small" @click="unitDrawerOpen = true">设备交付与重点档案</a-button>
        <UiRefreshButton @click="() => { refresh(); refreshProjectBoard() }" />
        <NuxtLink :to="planLink()">项目计划 ›</NuxtLink>
      </div>
    </div>


    <a-result v-if="error" :status="error.statusCode === 403 ? '403' : error.statusCode === 404 ? '404' : 'error'" :title="error.statusCode === 403 ? '没有权限' : error.statusCode === 404 ? '工单不存在' : '加载失败'" :sub-title="apiError(error)">
      <template #extra><NuxtLink to="/board"><a-button type="primary">回项目总览</a-button></NuxtLink></template>
    </a-result>

    <a-spin v-else :spinning="pending && !d">
      <template v-if="d">
        <!-- 头部 -->
        <UiSectionCard class="head-card">
          <div class="head">
            <div class="head-main">
              <div class="title-row">
                <h1 class="wo-title">{{ d.workOrder.workOrderNumber }}<template v-if="title"> · {{ title }}</template></h1>
                <span class="pill" :class="`pill-${pill.tone}`"><UiStatusIcon :kind="pill.icon" :tone="pill.tone" />{{ pill.text }}</span>
                <UiStatusTag v-if="isClosedWorkOrder(d.workOrder.status)" tone="none" title="QMS 里的工单状态；已完工 / 已取消的工单默认不在项目总览和工单下拉里出现">QMS {{ woStatusText(d.workOrder.status) }}</UiStatusTag>
              </div>
              <div class="meta">
                <span>项目经理 {{ d.workOrder.projectManagerName ?? '未设置' }}</span>
                <span>客户 {{ d.workOrder.customerName }}</span>
                <span v-if="d.plan">
                  总计划{{ PLAN_STATUS_TEXT[d.plan.status] }}（{{ d.progress.total }} 个节点计入进度）
                  <UiHelpTip label="节点进度说明">每个末级节点计一次。父节点直接挂有有效任务时也计一次。时间线保留全部节点。</UiHelpTip>
                </span>
                <span v-else>还没有总计划</span>
              </div>
              <div class="dates">
                <span>合同交期 <b>{{ d.workOrder.deliveryDate }}</b></span>
                <span>预计交期 <b :class="{ 'ft-text-late': isDeliveryLate(d.delayDays) }">{{ d.dateConflicts.length ? '待核实' : d.plan && !d.published ? '发布后计算' : d.expectedDelivery ?? '—' }}</b></span>
                <span v-if="d.delayDays != null && !isDeliveryLate(d.delayDays)"><b class="ft-text-done">{{ d.delayDays < 0 ? `预计提前 ${-d.delayDays} 天` : '预计按期' }}</b></span>
                <span v-if="d.stuck">卡在 <b class="ft-text-late">{{ d.stuck.name }}（{{ d.stuck.deptText }}）</b></span>
              </div>
              <div v-if="projectRow" class="delivery-strip">
                <span>组装 <b>{{ projectRow.assembled }}/{{ projectRow.quantity }}</b></span>
                <span>离厂 <b>{{ projectRow.shipped }}/{{ projectRow.quantity }}</b></span>
                <span>验收 <b>{{ projectRow.accepted }}/{{ projectRow.quantity }}</b></span>
                <span v-if="projectRow.contract">合同号 <b>{{ projectRow.contract }}</b></span>
                <UiStatusTag v-if="projectRow.focus" tone="risk">{{ projectRow.focusLevelLabel || '重点' }} · {{ projectRow.focus }}</UiStatusTag>
                <span v-if="projectRow.historyCount > 0" class="ft-muted">历史佐证 {{ projectRow.historyCount }} 条</span>
                <a-button type="link" size="small" style="padding: 0; height: auto" @click="unitDrawerOpen = true">管理单台设备与档案 ›</a-button>
              </div>
              <PlanDateConflicts :key="no" :conflicts="d.dateConflicts" :published="d.published" class="conflicts">
                <template #node="{ id, label }">
                  <NuxtLink :to="planLink(id)">{{ label }} ›</NuxtLink>
                </template>
              </PlanDateConflicts>
            </div>
            <div v-if="bar" class="dbar">
              <div class="dbar-labels">
                <span>开始 {{ bar.start }}</span>
                <span>今天 {{ d.today }}</span>
                <span>合同交期 {{ d.workOrder.deliveryDate }}</span>
              </div>
              <div class="dbar-track">
                <span class="dbar-used" :style="{ width: `${Math.min(bar.today, bar.delivery)}%` }" />
                <span v-if="bar.overDays > 0 && bar.expected != null" class="dbar-over" :style="{ left: `${bar.delivery}%`, width: `${bar.expected - bar.delivery}%` }" />
                <span class="dbar-mark today" :style="{ left: `${bar.today}%` }" title="今天" />
                <span class="dbar-mark delivery" :style="{ left: `${bar.delivery}%` }" title="合同交期" />
              </div>
              <div class="dbar-legend">
                <span><i class="sq used" />已用工期 {{ bar.usedPercent }}%</span>
                <span v-if="bar.overDays > 0"><i class="sq over" />预计超出 {{ bar.overDays }} 天</span>
                <span v-else-if="d.expectedDelivery"><i class="sq ok" />预计按期</span>
              </div>
            </div>
          </div>
        </UiSectionCard>

        <!-- 指标卡 -->
        <div class="metrics">
          <UiSectionCard padding="tight" class="metric">
            <div class="ring-row">
              <UiRing :value="d.progress.done" :total="d.progress.total" :color="NODE_STATE_COLOR.DONE" />
              <div>
                <div class="m-label">总计划节点完成 <b v-if="d.progress.total">{{ d.progress.pct }}%</b></div>
                <div v-if="!d.progress.total" class="m-sub ft-muted">还没有节点</div>
                <div v-else-if="!d.published" class="m-sub ft-muted">发布后统计执行进度</div>
                <div v-else class="m-sub">
                  {{ NODE_STATE_TEXT.ON_TRACK }} {{ d.progress.onTrack }} · <span :class="{ 'ft-text-late': d.progress.source + d.progress.upstream }">延误 {{ d.progress.source + d.progress.upstream }}</span>
                  <span v-if="d.progress.review" class="ft-text-risk"> · {{ NODE_STATE_TEXT.REVIEW }} {{ d.progress.review }}</span>
                  <div v-if="d.progress.source || d.progress.upstream" class="ft-muted">{{ NODE_STATE_TEXT.SOURCE }} {{ d.progress.source }} · {{ NODE_STATE_TEXT.UPSTREAM }} {{ d.progress.upstream }}</div>
                </div>
              </div>
            </div>
          </UiSectionCard>
          <UiSectionCard padding="tight" class="metric">
            <div class="m-head">
              <span class="m-label">总装齐套率</span>
              <b v-if="d.kitting.main?.percent != null" class="m-big">{{ d.kitting.main.percent }}%</b>
            </div>
            <template v-if="d.kitting.main">
              <a-progress v-if="d.kitting.main.percent != null" :percent="d.kitting.main.percent" :show-info="false" :stroke-color="d.kitting.main.percent >= 100 ? NODE_STATE_COLOR.DONE : undefined" size="small" />
              <div class="m-sub">
                <NuxtLink :to="`/kitting?wo=${enc(no)}&id=${enc(d.kitting.main.id)}`">{{ d.kitting.main.name }}</NuxtLink>
                <template v-if="d.kitting.main.total === 0"> · 清单为空</template>
                <template v-else-if="d.kitting.main.shortageCount"> · 缺 {{ d.kitting.main.shortageCount }} 件：{{ d.kitting.main.reasons.map((r) => `${r.reason} ${r.count}`).join(' · ') }}</template>
                <template v-else> · <span class="ft-text-done">已齐套</span></template>
              </div>
            </template>
            <div v-else class="m-sub ft-muted">还没有装配节点</div>
          </UiSectionCard>
          <UiSectionCard padding="tight" class="metric">
            <div class="m-label">活动预警</div>
            <div class="m-counts">
              <NuxtLink :to="`/alerts?wo=${enc(no)}&level=RED`" class="cnt"><UiStatusIcon kind="alert" /><b>{{ d.alerts.red }}</b><span>红</span></NuxtLink>
              <NuxtLink :to="`/alerts?wo=${enc(no)}&level=YELLOW`" class="cnt"><UiStatusIcon kind="warn" /><b>{{ d.alerts.yellow }}</b><span>黄</span></NuxtLink>
            </div>
            <div class="m-sub ft-muted">{{ d.alerts.oldestDate ? `最早一条 ${d.alerts.oldestDate} 起` : '没有活动预警' }}</div>
          </UiSectionCard>
          <UiSectionCard padding="tight" class="metric">
            <div class="m-label">未关闭异常</div>
            <div class="m-counts">
              <NuxtLink :to="`/issues?wo=${enc(no)}&dept=0`" class="cnt"><b>{{ d.issues.open }}</b></NuxtLink>
              <span v-if="d.issues.overdue" class="ft-text-late">其中超期 {{ d.issues.overdue }}</span>
            </div>
            <div class="m-sub ft-muted ellipsis">{{ d.issues.byDept.length ? d.issues.byDept.map((x) => `${x.dept} ${x.count}`).join(' · ') : '没有未关闭的异常' }}</div>
          </UiSectionCard>
        </div>

        <div class="body">
          <!-- 时间线 -->
          <UiSectionCard tray title="总计划时间线" class="timeline-card">
            <template v-if="d.nodes.length" #extra>
              <div class="legend">
                <span><i class="lg plan" />计划</span>
                <span v-for="s in (['DONE', 'ON_TRACK', 'SOURCE', 'UPSTREAM'] as const)" :key="s"><i class="lg" :style="{ background: NODE_STATE_COLOR[s] }" />{{ NODE_STATE_TEXT[s] }}</span>
              </div>
            </template>

            <div v-if="!d.nodes.length" class="empty">
              <a-empty description="这个工单还没有总计划">
                <NuxtLink :to="planLink()"><a-button type="primary">去生成</a-button></NuxtLink>
              </a-empty>
            </div>
            <div v-else class="gantt-scroll">
              <div class="gantt">
                <div class="g-row g-axis">
                  <div class="g-label" />
                  <div class="g-track">
                    <span v-for="t in ticks" :key="t.label + t.left" class="tick" :class="{ end: t.left > 90 }" :style="{ left: `${t.left}%` }">{{ t.label }}</span>
                  </div>
                </div>
                <template v-for="(n, i) in d.nodes" :key="n.id">
                  <div :id="`node-${n.id}`" class="g-row node-row" :class="{ open: expanded.has(n.id) }" role="button" tabindex="0" :aria-expanded="expanded.has(n.id)" @click="toggle(n.id)" @keydown.enter.prevent="toggle(n.id)" @keydown.space.prevent="toggle(n.id)">
                    <div class="g-label">
                      <div class="n-name">
                        <span class="caret">{{ expanded.has(n.id) ? '▾' : '▸' }}</span><span class="n-text">{{ n.seq }} {{ n.name }}</span>
                        <span v-if="n.taskCount" class="n-count" :title="`挂了 ${n.taskCount} 条记录，完成 ${n.doneCount} 条`">{{ n.doneCount }}/{{ n.taskCount }}</span>
                      </div>
                      <div class="n-sub" :class="n.counted ? STATE_CLASS[n.state] : 'ft-muted'">{{ n.deptText }} · {{ d.published ? nodeStatus(n) : PLAN_STATUS_TEXT.DRAFT }}</div>
                    </div>
                    <div class="g-track" :title="`计划 ${n.planDate}${n.actualDate ? ` · 实际 ${n.actualDate}` : ` · 预计 ${n.expectedDate}`}${n.baselineDate && n.baselineDate !== n.planDate ? ` · 基线 ${n.baselineDate}` : ''}`">
                      <span class="today-line" :style="{ left: `${todayLeft}%` }" />
                      <span class="plan-box" :style="seg(bars[i]?.planFrom, bars[i]?.planTo)" />
                      <span class="real-bar" :style="{ ...seg(bars[i]?.from, bars[i]?.to), background: NODE_STATE_COLOR[n.state] }" />
                    </div>
                  </div>
                  <div v-if="expanded.has(n.id)" class="tasks">
                    <div v-if="!n.tasks.length" class="ft-muted no-task">这个节点上还没有挂设计、采购、工序或装配记录（挂上才计入预计交期）</div>
                    <NuxtLink v-for="t in n.tasks" :key="`${t.kind}:${t.id}`" :to="t.link" class="task">
                      <span class="kind">{{ t.kindText }}</span>
                      <span class="t-name" :title="t.name">{{ t.name }}</span>
                      <span class="t-status" :class="TASK_STATE_CLASS[t.state]">{{ taskStatus(t) }}<template v-if="t.payment"> · <span :class="t.payment === '已付' ? 'ft-text-done' : 'ft-text-late'">{{ t.payment }}</span></template></span>
                    </NuxtLink>
                  </div>
                </template>
              </div>
            </div>
            <p v-if="d.nodes.length" class="foot ft-muted">竖线 = 今天（{{ d.today }}）。点节点名展开挂在上面的设计、采购、工序、装配记录，点记录跳到对应部门列表。</p>
          </UiSectionCard>

          <!-- 右侧 -->
          <div class="side">
            <UiSectionCard title="要处理的事" :sub="d.actions.length ? `活动预警 ${d.alerts.total} · 未关闭异常 ${d.issues.open}` : undefined">
              <div v-if="!d.actions.length" class="ft-muted">没有活动预警和未关闭异常</div>
              <ul class="actions">
                <li v-for="a in actions" :key="`${a.kind}:${a.id}`">
                  <UiStatusIcon :kind="actionIcon(a)" :tone="a.level === 'RED' ? 'late' : a.level === 'YELLOW' ? 'risk' : 'primary'" />
                  <div class="a-body">
                    <div class="a-title">
                      <span :class="a.level === 'RED' ? 'ft-text-late' : a.level === 'YELLOW' ? 'ft-text-risk' : ''">{{ actionLevelText(a) }}</span>
                      <NuxtLink v-if="a.link" :to="a.link">{{ a.kind === 'issue' ? `${a.tag} ` : '' }}{{ a.title }}</NuxtLink>
                      <span v-else>{{ a.title }}</span>
                    </div>
                    <div class="a-sub" :title="[a.kind === 'alert' ? ruleText(a.rule) : '', a.detail, a.owners].filter(Boolean).join(' · ')">{{ [a.kind === 'alert' ? ruleText(a.rule) : '', a.detail, a.owners].filter(Boolean).join(' · ') }}<template v-if="a.kind === 'alert' && a.issueNo"> · 已转异常 {{ a.issueNo }}</template></div>
                  </div>
                </li>
              </ul>
              <a v-if="d.actions.length > 8" class="more" @click="showAllActions = !showAllActions">{{ showAllActions ? '收起' : `展开全部 ${d.actions.length} 条` }}</a>
            </UiSectionCard>

            <UiSectionCard title="谁在拖" sub="源头延误天数（只因上游顺延的不算），按节点责任部门汇总">
              <UiBarList :items="lagItems" :empty="d.published ? '没有源头延误的节点' : '总计划发布后才统计'" />
            </UiSectionCard>

            <UiSectionCard title="还没挂到节点的记录" sub="挂上节点才计入预计交期">
              <div class="unlinked">
                <NuxtLink v-for="u in unlinkedItems" :key="u.key" :to="u.to" class="u-cell" :class="{ has: u.n > 0 }">
                  <b>{{ u.n }}</b><span>{{ u.label }}</span>
                </NuxtLink>
              </div>
            </UiSectionCard>
          </div>
        </div>
      </template>
    </a-spin>
    <WorkOrderEditModal v-if="canManage && d" :open="editOpen" :work-order="d.workOrder" @close="editOpen = false" @done="onEdited" />
    <DeliveryUnitDrawer
      :open="unitDrawerOpen"
      :row="projectRow"
      :can-plan="!!projectBoard?.canPlan"
      :today="projectBoard?.today ?? d?.today ?? ''"
      @close="unitDrawerOpen = false"
      @changed="() => { refresh(); refreshProjectBoard() }"
    />
  </div>
</template>

<style scoped>
.page { display: flex; flex-direction: column; gap: 16px; }
.topbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-top: 4px; }
.top-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.crumbs { font-size: 12px; color: var(--ft-text-3); }
.crumbs .sep { margin: 0 6px; }
.head-card { margin-bottom: 16px; }
.head { display: flex; gap: 24px; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; }
.head-main { min-width: 0; flex: 1 1 380px; }
.title-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.wo-title { margin: 0; font-size: 22px; font-weight: 600; color: var(--ft-text); line-height: 1.3; word-break: break-all; }
.pill { display: inline-flex; align-items: center; gap: 6px; padding: 3px 12px; border-radius: 999px; font-size: 13px; white-space: nowrap; }
.pill-late { background: var(--ft-late-bg); color: var(--ft-late); }
.pill-risk { background: var(--ft-risk-bg); color: var(--ft-risk-text); }
.pill-done { background: var(--ft-done-bg); color: var(--ft-done); }
.pill-none { background: var(--ft-none-bg); color: var(--ft-text-2); }
.meta { margin-top: 8px; display: flex; flex-wrap: wrap; gap: 2px 16px; color: var(--ft-text-2); font-size: 13px; }
.meta > span { white-space: nowrap; }
.dot-sep { margin: 0 6px; color: var(--ft-text-3); }
.dates { margin-top: 10px; display: flex; flex-wrap: wrap; gap: 6px 20px; font-size: 13px; color: var(--ft-text-2); }
.dates b { color: var(--ft-text); font-weight: 600; }
.dates b.ft-text-late { color: var(--ft-late); }
.dates b.ft-text-done { color: var(--ft-done); }
.delivery-strip { margin-top: 8px; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; font-size: 12.5px; color: var(--ft-text-2); font-variant-numeric: tabular-nums; }
.delivery-strip b { color: var(--ft-text); font-weight: 600; }
.conflicts { margin-top: 10px; }
.dbar { flex: 1 1 420px; max-width: 600px; min-width: 0; }
.dbar-labels { display: flex; justify-content: space-between; font-size: 12px; color: var(--ft-text-2); gap: 8px; }
.dbar-track { position: relative; height: 14px; margin: 8px 0; border-radius: 7px; background: var(--ft-fill); }
.dbar-used { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 7px; background: var(--ft-primary); }
.dbar-over { position: absolute; top: 0; bottom: 0; border-radius: 0 7px 7px 0; background: var(--ft-late); }
.dbar-mark { position: absolute; top: -4px; bottom: -4px; width: 2px; margin-left: -1px; background: var(--ft-text); }
.dbar-mark.delivery { background: var(--ft-text-2); }
.dbar-legend { display: flex; gap: 16px; font-size: 12px; color: var(--ft-text-2); }
.sq { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 6px; vertical-align: -1px; }
.sq.used { background: var(--ft-primary); }
.sq.over { background: var(--ft-late); }
.sq.ok { background: var(--ft-done); }

.metrics { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; margin-bottom: 16px; }
.metric { min-height: 112px; }
.ring-row { display: flex; align-items: center; gap: 16px; }
.m-label { font-size: 13px; color: var(--ft-text-2); }
.m-head { display: flex; justify-content: space-between; align-items: baseline; }
.m-big { font-size: 24px; font-weight: 600; }
.m-sub { margin-top: 6px; font-size: 12px; color: var(--ft-text-2); }
.m-counts { display: flex; align-items: center; gap: 18px; margin-top: 6px; }
.cnt { display: inline-flex; align-items: center; gap: 6px; color: var(--ft-text); }
.cnt b { font-size: 24px; font-weight: 600; }
.cnt span { font-size: 12px; color: var(--ft-text-2); }
.ellipsis { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }

.body { display: grid; grid-template-columns: minmax(0, 1fr) 320px; gap: 16px; align-items: start; }
.side { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.legend { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 12px; color: var(--ft-text-2); }
.lg { display: inline-block; width: 16px; height: 8px; border-radius: 4px; margin-right: 5px; vertical-align: 0; }
.lg.plan { border: 1px dashed var(--ft-text-3); background: transparent; }

.gantt-scroll { overflow-x: auto; }
.gantt { min-width: 640px; }
.g-row { display: grid; grid-template-columns: 210px minmax(0, 1fr); align-items: center; }
.g-axis { height: 26px; border-bottom: 1px solid var(--ft-border); }
.g-axis .g-track { height: 26px; }
.tick { position: absolute; top: 4px; font-size: 12px; color: var(--ft-text-3); white-space: nowrap; transform: translateX(-2px); }
.tick.end { transform: translateX(-100%); }
.tick.end::before { left: auto; right: 0; }
.tick::before { content: ''; position: absolute; left: 0; top: 18px; height: 6px; border-left: 1px solid var(--ft-border); }
.node-row { min-height: 54px; border-bottom: 1px solid var(--ft-border); cursor: pointer; outline: none; }
.node-row:hover, .node-row:focus-visible { background: var(--ft-fill); }
.node-row.open { background: var(--ft-fill); }
.g-label { padding: 8px 10px 8px 2px; min-width: 0; }
.n-name { display: flex; align-items: center; font-weight: 600; color: var(--ft-text); min-width: 0; }
.n-text { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.n-count { flex: none; margin-left: 6px; padding: 0 6px; border-radius: 4px; background: var(--ft-fill); color: var(--ft-text-2); font-size: 11px; font-weight: normal; line-height: 18px; }
.caret { display: inline-block; width: 14px; color: var(--ft-text-3); font-weight: normal; }
.n-sub { font-size: 12px; padding-left: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.g-track { position: relative; height: 40px; }
.today-line { position: absolute; top: 0; bottom: 0; width: 0; border-left: 2px solid var(--ft-text); opacity: 0.85; z-index: 2; }
.plan-box { position: absolute; top: 9px; height: 14px; min-width: 8px; border: 1px dashed var(--ft-text-3); border-radius: 4px; }
.real-bar { position: absolute; top: 14px; height: 12px; min-width: 8px; border-radius: 6px; z-index: 1; }
.tasks { display: flex; flex-wrap: wrap; gap: 8px; padding: 12px; margin: 6px 0 10px; background: var(--ft-fill); border-radius: 10px; }
.task { display: inline-flex; align-items: center; gap: 8px; max-width: 100%; padding: 6px 10px; background: var(--ft-card-bg); border: 1px solid var(--ft-border); border-radius: 8px; color: var(--ft-text); font-size: 13px; }
.task:hover { border-color: var(--ft-primary); color: var(--ft-text); }
.kind { flex: none; font-size: 12px; padding: 0 6px; border-radius: 4px; background: var(--ft-fill); color: var(--ft-text-2); }
.t-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 260px; }
.t-status { flex: none; font-size: 12px; }
.no-task { font-size: 12px; }
.foot { margin: 12px 0 0; font-size: 12px; }
.empty { padding: 24px 0; }

.actions { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 12px; }
.actions li { display: flex; gap: 8px; align-items: flex-start; }
.actions li > .ft-icon { margin-top: 3px; }
.a-body { min-width: 0; }
.a-title { font-size: 13px; color: var(--ft-text); word-break: break-all; }
.a-title > span:first-child { margin-right: 6px; }
.a-sub { margin-top: 2px; font-size: 12px; color: var(--ft-text-3); word-break: break-all; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.more { display: inline-block; margin-top: 10px; font-size: 12px; }
.unlinked { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
.u-cell { display: flex; flex-direction: column; align-items: center; padding: 10px 4px; border-radius: 10px; background: var(--ft-fill); color: var(--ft-text-2); font-size: 12px; }
.u-cell b { font-size: 20px; color: var(--ft-text); }
.u-cell.has { background: var(--ft-upstream-bg); }
.u-cell:hover { color: var(--ft-text); }

@media (max-width: 1279px) {
  .body { grid-template-columns: minmax(0, 1fr); }
  .side { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); align-items: start; }
  .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 575px) {
  .metrics { grid-template-columns: minmax(0, 1fr); }
  .dbar-labels span:nth-child(2) { display: none; }
}
</style>
