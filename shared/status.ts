/**
 * 全站状态色与状态归类：唯一来源（前端 app/ 与服务端 server/ 共用，纯数据 + 纯函数，不依赖任何运行时）。
 * 颜色口径（前端改版第一轮）：已完成 / 正常 绿，有风险 黄，受上游影响 橙，延误 红，未开始 / 未建计划 灰，按计划 主色蓝。
 * 状态永远同时给文字（或图标），不能只靠颜色区分。CSS 里同名变量在 app/assets/base.css（--ft-*），两处保持一致。
 * 前端用 #shared/status，服务端用相对路径引用。
 */

export const STATUS_COLOR = {
  /** 已完成 / 正常（清透翡翠绿） */
  done: '#10B981',
  /** 有风险（柔和琥珀黄） */
  risk: '#F59E0B',
  /** 受上游影响（克制暖橙） */
  upstream: '#F97316',
  /** 延误（现代玫红，低浑浊度） */
  late: '#E11D48',
  /** 未开始 / 未建计划（冷岩灰） */
  none: '#94A3B8',
  /** 按计划进行中（Linear / Stripe 清透石板蓝主色） */
  onTrack: '#2563EB',
} as const

/** 看板红黄绿（工单整体） */
export type BoardColorKey = 'RED' | 'YELLOW' | 'GREEN'
export const BOARD_COLOR: Readonly<Record<BoardColorKey, string>> = { RED: STATUS_COLOR.late, YELLOW: STATUS_COLOR.risk, GREEN: STATUS_COLOR.done }
export const BOARD_TEXT: Readonly<Record<BoardColorKey, string>> = { RED: '红', YELLOW: '黄', GREEN: '绿' }

// ───────────── 总计划节点状态 ─────────────

/**
 * 节点状态（总计划时间线、项目总览的节点圆点共用）：
 *   DONE 已完成；SOURCE 源头延误（自身就晚了）；UPSTREAM 受上游影响（只因前面节点顺延而晚）；ON_TRACK 按计划（还没完成、不晚）。
 */
export type NodeState = 'DONE' | 'SOURCE' | 'UPSTREAM' | 'ON_TRACK' | 'REVIEW'
export const NODE_STATE_TEXT: Readonly<Record<NodeState, string>> = { DONE: '已完成', SOURCE: '源头延误', UPSTREAM: '受上游影响', ON_TRACK: '按计划', REVIEW: '日期待核实' }
export const NODE_STATE_COLOR: Readonly<Record<NodeState, string>> = {
  DONE: STATUS_COLOR.done,
  SOURCE: STATUS_COLOR.late,
  UPSTREAM: STATUS_COLOR.upstream,
  ON_TRACK: STATUS_COLOR.onTrack,
  REVIEW: STATUS_COLOR.risk,
}

/** 预测信号可以重叠。统计时依次归为已完成、日期待核实、源头延误、仅受上游影响、按计划。 */
export function nodeState(n: Pick<NodeExecutionInput, 'done' | 'source' | 'upstream' | 'dateConflict'>): NodeState {
  if (n.done) return 'DONE'
  if (n.dateConflict) return 'REVIEW'
  if (n.source) return 'SOURCE'
  if (n.upstream) return 'UPSTREAM'
  return 'ON_TRACK'
}

/** 当前卡点 = 按主线顺序最早的源头延误节点；没有为 null */
export function stuckNode<T extends { seq: number; state: NodeState }>(nodes: T[]): T | null {
  return [...nodes].sort((a, b) => a.seq - b.seq).find((n) => n.state === 'SOURCE') ?? null
}

/** "谁在拖"：源头延误节点按责任部门汇总自身延误天数（天数多的在前，同天数按部门编码） */
export function lagByDept<D extends string>(nodes: { dept: D; state: NodeState; selfDelayDays: number }[]): { dept: D; days: number; nodes: number }[] {
  const m = new Map<D, { dept: D; days: number; nodes: number }>()
  for (const n of nodes) {
    if (n.state !== 'SOURCE') continue
    const row = m.get(n.dept) ?? { dept: n.dept, days: 0, nodes: 0 }
    row.days += Math.max(0, n.selfDelayDays)
    row.nodes++
    m.set(n.dept, row)
  }
  return [...m.values()].sort((a, b) => b.days - a.days || (a.dept < b.dept ? -1 : a.dept > b.dept ? 1 : 0))
}

/** 节点名称缩写（项目总览卡片的圆点下方）：去掉序号空白，最多 n 个字 */
export function shortName(name: string, n = 4): string {
  const s = name.trim()
  return s.length > n ? s.slice(0, n) : s
}

/**
 * 节点多时圆点只显示头尾、省略中间：返回要显示的下标，null 表示"…"。
 * 不超过 max 个时全显示；否则保留前 head 个、后 max - head - 1 个，中间一个省略号。
 * 卡点（keep）一定保留：它在中间时两侧各一个省略号，真实节点只取 max - 2 个，总格数仍不超过 max。
 */
export function compactIndexes(count: number, max = 7, keep: number | null = null): (number | null)[] {
  const all = Array.from({ length: count }, (_, i) => i)
  if (count <= max) return all
  let head = Math.ceil((max - 1) / 2)
  let tail = max - 1 - head
  const inMiddle = keep != null && keep >= head && keep < count - tail
  if (inMiddle) {
    head = Math.ceil((max - 3) / 2)
    tail = max - 3 - head
  }
  const shown = new Set([...all.slice(0, head), ...all.slice(count - tail)])
  if (inMiddle) shown.add(keep)
  const out: (number | null)[] = []
  for (const i of all) {
    if (shown.has(i)) out.push(i)
    else if (out.at(-1) !== null) out.push(null)
  }
  return out
}

// ───────────── 工单（QMS）状态 ─────────────

/**
 * QMS 工单状态（qms_work_order.status 原样存 QMS 的值）。
 * 已完工 / 已取消 = "已关闭"：同步照常全部保存（查历史用），但项目总览、工单下拉、设置里的工单列表、
 * 进度类预警（W2/W3/W5–W9）默认不算它们（zhao 10-22 定"默认隐藏，可开关查看"）。
 * 只按"是不是已关闭"排除，QMS 以后多出别的状态值也照样显示，不会被误藏。
 */
export const CLOSED_WO_STATUSES = ['COMPLETED', 'CANCELLED'] as const
export const WO_STATUS_TEXT: Readonly<Record<string, string>> = { OPEN: '未开工', IN_PROGRESS: '进行中', COMPLETED: '已完工', CANCELLED: '已取消' }
export function isClosedWorkOrder(status: string | null | undefined): boolean {
  return !!status && (CLOSED_WO_STATUSES as readonly string[]).includes(status.toUpperCase())
}
export function woStatusText(status: string | null | undefined): string {
  return status ? (WO_STATUS_TEXT[status.toUpperCase()] ?? status) : '—'
}

// ───────────── 项目总览分组 ─────────────

/** 项目总览按状态分组：预计拖期 / 有风险 / 正常 / 未建总计划（没有已发布的总计划） */
export type BoardGroup = 'LATE' | 'RISK' | 'OK' | 'NO_PLAN'
export const BOARD_GROUP_TEXT: Readonly<Record<BoardGroup, string>> = { LATE: '预计拖期', RISK: '有风险', OK: '正常', NO_PLAN: '未建总计划' }

/** 仅在预计交期可用且晚于合同交期时判定拖期。 */
export function isDeliveryLate(days: number | null): boolean {
  return days != null && days > 0
}

type PlanRiskInput = { delayDays: number | null; delayedPlanNodes: number; upstreamNodes?: number; dateConflicts?: readonly unknown[] }

/** 计划风险按工单去重，节点晚了但工期仍有余量的工单也要跟进。 */
export function hasPlanRisk(r: PlanRiskInput): boolean {
  return !!r.dateConflicts?.length || isDeliveryLate(r.delayDays) || r.delayedPlanNodes > 0 || (r.upstreamNodes ?? 0) > 0
}

/**
 * 分组规则：
 *   没有已发布总计划 → NO_PLAN（草稿不算，预计交期只按已发布的算）；
 *   预计交期晚于合同交期（拖期天数 > 0）→ LATE；
 *   有计划风险，或看板红 / 黄 → RISK；
 *   否则 OK。
 */
export function boardGroup(r: PlanRiskInput & { hasPlan: boolean; color: BoardColorKey }): BoardGroup {
  if (r.dateConflicts?.length) return 'RISK'
  if (!r.hasPlan) return 'NO_PLAN'
  if (isDeliveryLate(r.delayDays)) return 'LATE'
  if (hasPlanRisk(r) || r.color !== 'GREEN') return 'RISK'
  return 'OK'
}

// ───────────── 工单详情"要处理的事" ─────────────

export interface ActionItem {
  kind: 'alert' | 'issue'
  /** RED / YELLOW / REMIND（预警）；异常：超期按红、其余按黄 */
  level: 'RED' | 'YELLOW' | 'REMIND'
  /** 超期天数等，用来同级排序（大的在前） */
  weight: number
}

const LEVEL_RANK = { RED: 0, YELLOW: 1, REMIND: 2 } as const

/** 按严重度排：红 → 黄 → 提醒；同级时 weight 大的在前，再预警在前 */
export function sortActions<T extends ActionItem>(items: T[]): T[] {
  return [...items].sort((a, b) => LEVEL_RANK[a.level] - LEVEL_RANK[b.level] || b.weight - a.weight || (a.kind === b.kind ? 0 : a.kind === 'alert' ? -1 : 1))
}

/** Distinct work orders with a warning, issue, shortage or schedule risk. */
export function hasWorkOrderRisk(r: PlanRiskInput & { redAlerts: number; yellowAlerts: number; openIssues: number; shortage: number; incompleteNodes: number }): boolean {
  return hasPlanRisk(r) || r.redAlerts > 0 || r.yellowAlerts > 0 || r.openIssues > 0 || r.shortage > 0 || r.incompleteNodes > 0
}

/** 总览关注分区允许重叠：风险卡片就是两区并集（按工单去重）。 */
export function boardRiskSections<T extends Parameters<typeof hasWorkOrderRisk>[0]>(rows: T[]) {
  return {
    LATE: rows.filter(r => isDeliveryLate(r.delayDays)),
    RISK: rows.filter(hasWorkOrderRisk),
  }
}

// ───────────── 总计划节点真实执行状态（关联各部门业务状态 + 排期健康度） ─────────────

export type ExecutionTone = 'done' | 'late' | 'risk' | 'primary' | 'none'

export interface ExecutionStatusBadge {
  text: string
  tone: ExecutionTone
}

export interface NodeExecutionInput {
  done?: boolean
  source?: boolean
  upstream?: boolean
  dateConflict?: boolean
  selfDelayDays?: number
  confirmStatus?: string | null
  taskCount?: number
  doneCount?: number
  childCount?: number
  tasks?: { statusText?: string | null; doneDate?: string | null }[]
}

const WAITING_TASK_STATUSES = new Set(['未开始', '待开工', '待采购', '待下单', '待接单', '待发放', '待签收', '未建清单', '清单为空'])

function normalizeTaskStatus(raw: string): string {
  const s = raw.trim()
  if (s.startsWith('负责人 ')) return '进行中'
  return s
}

function collectActiveStatuses(nodes: readonly NodeExecutionInput[]): string[] {
  const out: string[] = []
  for (const n of nodes) {
    for (const t of n.tasks ?? []) {
      if (t.doneDate || !t.statusText) continue
      const norm = normalizeTaskStatus(t.statusText)
      if (!norm || norm === '已完成' || norm === '已完工' || norm === '已到货' || norm === '合格入库') continue
      out.push(norm)
    }
  }
  return out
}

function withDelaySuffix(base: string, n: NodeExecutionInput): string {
  if (n.source) return n.selfDelayDays && n.selfDelayDays > 0 ? `${base} · 晚${n.selfDelayDays}天` : `${base} · 延误`
  if (n.upstream) return `${base} · 受影响`
  return base
}

/** 汇总一组叶子节点（某阶段或汇总节点）的真实业务执行状态与风险色 */
export function phaseExecutionStatus(leaves: readonly NodeExecutionInput[], published: boolean): ExecutionStatusBadge {
  if (!published) return { text: '草稿', tone: 'none' }
  const total = leaves.length
  const done = leaves.filter(n => n.done).length
  if (total > 0 && done === total) return { text: '已完成', tone: 'done' }

  const unfinished = leaves.filter(n => !n.done)
  const states = new Set(unfinished.map(nodeState))
  const hasSource = states.has('SOURCE')
  const hasUpstream = states.has('UPSTREAM')
  const hasConflict = states.has('REVIEW')
  const activeStatuses = collectActiveStatuses(unfinished)
  const distinct = [...new Set(activeStatuses)]

  let base: string
  let waiting = false
  if (distinct.length === 1 && distinct[0]) {
    base = total > 1 && done > 0 ? `${distinct[0]} ${done}/${total}` : distinct[0]
    waiting = WAITING_TASK_STATUSES.has(distinct[0])
  } else if (distinct.length > 1) {
    base = done > 0 ? `推进中 ${done}/${total}` : '推进中'
  } else if (unfinished.length > 0 && unfinished.every(n => n.confirmStatus === 'PENDING')) {
    base = '待接收'
    waiting = true
  } else if (unfinished.some(n => n.confirmStatus === 'REJECTED')) {
    base = '已退回'
  } else if (unfinished.length > 0 && unfinished.every(n => (n.taskCount ?? (n.tasks?.length ?? 0)) === 0)) {
    if (done > 0) {
      base = `推进中 ${done}/${total}`
    } else {
      base = '待分解'
      waiting = true
    }
  } else {
    base = done > 0 ? `推进中 ${done}/${total}` : '已分解'
  }

  const tone: ExecutionTone = hasSource
    ? 'late'
    : hasUpstream || hasConflict || unfinished.some(n => n.confirmStatus === 'REJECTED')
      ? 'risk'
      : waiting
        ? 'none'
        : 'primary'
  const text = hasSource ? `${base} · 延误` : hasUpstream ? `${base} · 受影响` : hasConflict ? `${base} · ${NODE_STATE_TEXT.REVIEW}` : base
  return { text, tone }
}

/** 单个计划节点的真实执行状态（优先反映各部门挂靠任务的实际状态，颜色反映排期风险） */
export function planNodeExecutionStatus(
  node: NodeExecutionInput,
  published: boolean,
  descendants?: readonly NodeExecutionInput[],
): ExecutionStatusBadge {
  if (!published) return { text: '草稿', tone: 'none' }
  if (node.done) return { text: '已完成', tone: 'done' }
  if (descendants && descendants.length > 0) return phaseExecutionStatus(descendants, published)
  if (node.dateConflict) return { text: NODE_STATE_TEXT.REVIEW, tone: 'risk' }

  if (node.confirmStatus === 'REJECTED') {
    return { text: withDelaySuffix('已退回', node), tone: node.source ? 'late' : 'risk' }
  }
  if (node.confirmStatus === 'PENDING') {
    return { text: withDelaySuffix('待接收', node), tone: node.source ? 'late' : node.upstream || node.dateConflict ? 'risk' : 'none' }
  }

  const active = collectActiveStatuses([node])
  const distinct = [...new Set(active)]
  const taskCount = node.taskCount ?? (node.tasks?.length ?? 0)
  const doneCount = node.doneCount ?? 0

  let base: string
  let waiting = false
  if (distinct.length === 1 && distinct[0]) {
    base = distinct[0]
    waiting = WAITING_TASK_STATUSES.has(distinct[0])
  } else if (distinct.length > 1) {
    base = doneCount > 0 && taskCount > 1 ? `执行中 ${doneCount}/${taskCount}` : '执行中'
  } else if (taskCount === 0) {
    base = '待分解'
    waiting = true
  } else {
    base = '已分解'
  }

  const tone: ExecutionTone = node.source
    ? 'late'
    : node.upstream || node.dateConflict
      ? 'risk'
      : waiting
        ? 'none'
        : 'primary'
  return { text: withDelaySuffix(base, node), tone }
}
