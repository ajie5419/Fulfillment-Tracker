import { BUSINESS_DEPT_NAME, type BusinessDeptCode } from './business-depts'
import { addDays, dayDiff, nextFactoryWorkDay } from './dates'

export const ARCHIVE_START_SOURCE_TEXT = {
  PLAN_PUBLISHED: '计划发布',
  FIRST_ACTUAL: '首个节点完成',
  CONTRACT_EFFECTIVE: '合同生效',
} as const
export type ArchiveStartSource = keyof typeof ARCHIVE_START_SOURCE_TEXT

export const DELAY_REASON_SOURCE_TEXT = {
  PLAN_CHANGE: '计划调整',
  NODE_REJECT: '部门退回',
  PURCHASE_DELAY: '采购延误',
  ISSUE: '异常问题',
  COORDINATION: '项目卡滞',
} as const
export type DelayReasonSource = keyof typeof DELAY_REASON_SOURCE_TEXT

export const ARCHIVE_MATERIAL_KIND_TEXT = {
  RELEASE: '发放文件',
  ACCEPTANCE: '客户验收单',
  DEVICE_RECORD: '单台设备档案',
  ISSUE_FILE: '异常整改附件',
} as const
export type ArchiveMaterialKind = keyof typeof ARCHIVE_MATERIAL_KIND_TEXT

export const ARCHIVE_FOLDER_TEXT = {
  ACCEPTANCE: '合同与验收资料',
  DESIGN: '设计图纸与变更',
  PROCESS_QUALITY: '工艺与质量检验',
  HISTORY: '历史台账佐证',
} as const
export type ArchiveFolderKey = keyof typeof ARCHIVE_FOLDER_TEXT

export const ARCHIVE_CHECK_TEXT = {
  SERIALS: '全部设备出厂编号已维护',
  INSPECTIONS: '全部设备出厂检验已登记',
  DEPARTED: '全部设备已登记离厂',
  ACCEPTED: '全部设备已完成验收归档',
  ISSUES_CLOSED: '异常问题与项目卡滞均已闭环',
  DOCUMENTS: '图纸 / 工艺 / 资料已发放归档',
} as const
export type ArchiveCheckKey = keyof typeof ARCHIVE_CHECK_TEXT

export interface ArchiveCheckItem {
  key: ArchiveCheckKey
  label: string
  done: boolean
  detail: string
}

export function buildArchiveChecklist(input: {
  quantity: number
  serialCount: number
  inspectedCount: number
  shippedCount: number
  acceptedCount: number
  receiptCount: number
  openIssues: number
  openCoords: number
  releaseCount: number
}): { readyCount: number; totalCount: number; items: ArchiveCheckItem[] } {
  const qty = Math.max(0, input.quantity)
  const items: ArchiveCheckItem[] = [
    { key: 'SERIALS', label: ARCHIVE_CHECK_TEXT.SERIALS, done: qty > 0 && input.serialCount >= qty, detail: `${input.serialCount}/${qty} 台` },
    { key: 'INSPECTIONS', label: ARCHIVE_CHECK_TEXT.INSPECTIONS, done: qty > 0 && input.inspectedCount >= qty, detail: `${input.inspectedCount}/${qty} 台` },
    { key: 'DEPARTED', label: ARCHIVE_CHECK_TEXT.DEPARTED, done: qty > 0 && input.shippedCount >= qty, detail: `${input.shippedCount}/${qty} 台` },
    { key: 'ACCEPTED', label: ARCHIVE_CHECK_TEXT.ACCEPTED, done: qty > 0 && input.acceptedCount >= qty, detail: `已验收 ${input.acceptedCount}/${qty} 台（附验收单 ${input.receiptCount} 份）` },
    {
      key: 'ISSUES_CLOSED',
      label: ARCHIVE_CHECK_TEXT.ISSUES_CLOSED,
      done: input.openIssues === 0 && input.openCoords === 0,
      detail: input.openIssues === 0 && input.openCoords === 0 ? '全部已关闭' : `未闭环异常 ${input.openIssues} 项 · 卡滞 ${input.openCoords} 项`,
    },
    { key: 'DOCUMENTS', label: ARCHIVE_CHECK_TEXT.DOCUMENTS, done: input.releaseCount > 0, detail: input.releaseCount > 0 ? `已发放 ${input.releaseCount} 份` : '暂无发放单' },
  ]
  return { readyCount: items.filter((i) => i.done).length, totalCount: items.length, items }
}

export interface ArchiveNodeInput {
  id: string
  name: string
  dept: string
  summary: boolean
  start?: string | null
  baseline: string | null
  planned: string
  expected: string | null
  actual: string | null
  delayDays: number
  source: boolean
  preds?: readonly string[]
}

export interface DeptDelayStat {
  dept: string
  label: string
  totalNodes: number
  delayedNodes: number
  sourceNodes: number
  carriedNodes: number
  maxDelayDays: number
  maxSourceDelayDays: number
  delayRate: number
  sourceDelayRate: number
}

export interface FulfillmentSummary {
  startedAt: string | null
  startSource: ArchiveStartSource | null
  /** 全部设备装车离厂日（交付完成时间，用于计算交期偏差） */
  shippedAt: string | null
  /** 全部设备客户验收完成日（归档收口时间） */
  completedAt: string | null
  /** 启动至交付完成（未发完时至今日）历时天数 */
  durationDays: number | null
  /** 离厂至验收完成间隔天数 */
  acceptanceLagDays: number | null
  /** 交付完成日（未发完按预计交期）相对合同交期偏差：>0 延期，<0 提前，0 按期 */
  deliveryVarianceDays: number | null
  totalLeafNodes: number
  completedLeafNodes: number
  onTimeLeafNodes: number
  delayedLeafNodes: number
  sourceDelayedNodes: number
  /** 主指标：源头延期率（仅统计自身造成延期的末级节点，不冤枉下游顺延节点） */
  sourceDelayRate: number | null
  /** 辅助指标：总延期节点占比（含受上游顺延节点） */
  delayRate: number | null
  /** 仅列存在源头延期的责任部门，按源头延期数与最长源头延期天数排序 */
  delayedDepts: DeptDelayStat[]
}

export function nodeDelayDays(node: ArchiveNodeInput): number {
  const reference = node.baseline ?? node.planned
  if (node.actual) return Math.max(0, dayDiff(reference, node.actual))
  if (node.expected) return Math.max(node.delayDays, Math.max(0, dayDiff(reference, node.expected)))
  return Math.max(0, node.delayDays)
}

/**
 * 计算单个前置节点通过 FS 依赖边实际传导到本节点的延误天数（扣减计划开始与前置计划完成之间的连接余量）：
 *   - 前置未延误时传导 0 天；
 *   - 本节点有计划开始日 start 时，按前置完成次日起算最早完工日并计入本节点计划工期，
 *     与本节点基准/计划完成日比对得出真实传导天数（不超过前置自身延误天数）；
 *   - 缺少计划开始日的旧数据保守按前置延误天数上限折算。
 */
export function propagatedDelayFromPred(
  pred: ArchiveNodeInput,
  node: ArchiveNodeInput,
  offDays: ReadonlySet<string> = new Set(),
): number {
  const predLate = nodeDelayDays(pred)
  if (predLate <= 0) return 0
  if (!node.start) return predLate
  const predFinish = pred.actual ?? pred.expected
  if (!predFinish) return predLate
  const duration = Math.max(0, dayDiff(node.start, node.planned))
  const earliestStart = nextFactoryWorkDay(predFinish, offDays)
  const earliestFinish = addDays(earliestStart, duration)
  const nodeRef = node.baseline ?? node.planned
  const pushedLate = Math.max(0, dayDiff(nodeRef, earliestFinish))
  return Math.min(predLate, pushedLate)
}

/**
 * 判定单个节点是否属于「源头延期」：
 *   - 未完成节点沿用预测引擎的 source 判定；
 *   - 已完成节点按每条前置边扣除连接余量后的最大实际传导延误天数比对：
 *     若本节点延误天数未超过任一前置实际传导的延误，则归为下游顺延（不计入本部门源头责任）；
 *     否则归为本节点源头延期。
 */
export function isSourceDelayedNode(
  node: ArchiveNodeInput,
  byId: ReadonlyMap<string, ArchiveNodeInput>,
  offDays: ReadonlySet<string> = new Set(),
): boolean {
  const late = nodeDelayDays(node)
  if (late <= 0) return false
  if (!node.actual) return node.source
  const preds = node.preds ?? []
  if (!preds.length) return true
  let maxPropagated = 0
  for (const predId of preds) {
    const pred = byId.get(predId)
    if (!pred) continue
    const propagated = propagatedDelayFromPred(pred, node, offDays)
    if (propagated > maxPropagated) maxPropagated = propagated
  }
  return late > maxPropagated
}

export function summarizeFulfillment(input: {
  publishedDay: string | null
  effectiveDay: string | null
  dueDay: string
  expectedDay: string | null
  today: string
  quantity: number
  units: readonly { departed: string | null; accepted: string | null }[]
  nodes: readonly ArchiveNodeInput[]
}): FulfillmentSummary {
  const leafNodes = input.nodes.filter((n) => !n.summary)
  const byId = new Map(input.nodes.map((n) => [n.id, n]))
  const earliestActual = leafNodes
    .map((n) => n.actual)
    .filter((d): d is string => Boolean(d))
    .sort()
    .at(0) ?? null

  let startedAt: string | null = null
  let startSource: ArchiveStartSource | null = null
  if (input.publishedDay) {
    startedAt = input.publishedDay
    startSource = 'PLAN_PUBLISHED'
  } else if (earliestActual) {
    startedAt = earliestActual
    startSource = 'FIRST_ACTUAL'
  } else if (input.effectiveDay) {
    startedAt = input.effectiveDay
    startSource = 'CONTRACT_EFFECTIVE'
  }

  const departedDays = input.units.map((u) => u.departed).filter((d): d is string => Boolean(d)).sort()
  const acceptedDays = input.units.map((u) => u.accepted).filter((d): d is string => Boolean(d)).sort()
  const shippedAt = input.quantity > 0 && departedDays.length >= input.quantity ? (departedDays.at(-1) ?? null) : null
  const completedAt = input.quantity > 0 && acceptedDays.length >= input.quantity ? (acceptedDays.at(-1) ?? null) : null

  // 交付周期与交期偏差均以「全部离厂日」为准；验收完成日单独计量。
  const durationDays = startedAt ? Math.max(0, dayDiff(startedAt, shippedAt ?? input.today)) : null
  const acceptanceLagDays = shippedAt && completedAt ? Math.max(0, dayDiff(shippedAt, completedAt)) : null
  const finishReference = shippedAt ?? input.expectedDay
  const deliveryVarianceDays = finishReference ? dayDiff(input.dueDay, finishReference) : null

  const deptMap = new Map<string, DeptDelayStat>()
  let completedLeafNodes = 0
  let delayedLeafNodes = 0
  let sourceDelayedNodes = 0
  for (const node of leafNodes) {
    const label = BUSINESS_DEPT_NAME[node.dept as BusinessDeptCode] ?? node.dept
    const stat = deptMap.get(node.dept) ?? {
      dept: node.dept,
      label,
      totalNodes: 0,
      delayedNodes: 0,
      sourceNodes: 0,
      carriedNodes: 0,
      maxDelayDays: 0,
      maxSourceDelayDays: 0,
      delayRate: 0,
      sourceDelayRate: 0,
    }
    stat.totalNodes++
    if (node.actual) completedLeafNodes++
    const lateDays = nodeDelayDays(node)
    if (lateDays > 0) {
      delayedLeafNodes++
      stat.delayedNodes++
      if (lateDays > stat.maxDelayDays) stat.maxDelayDays = lateDays
      if (isSourceDelayedNode(node, byId)) {
        sourceDelayedNodes++
        stat.sourceNodes++
        if (lateDays > stat.maxSourceDelayDays) stat.maxSourceDelayDays = lateDays
      } else {
        stat.carriedNodes++
      }
    }
    deptMap.set(node.dept, stat)
  }

  const delayedDepts = [...deptMap.values()]
    .map((d) => ({
      ...d,
      delayRate: d.totalNodes ? Number(((d.delayedNodes * 100) / d.totalNodes).toFixed(1)) : 0,
      sourceDelayRate: d.totalNodes ? Number(((d.sourceNodes * 100) / d.totalNodes).toFixed(1)) : 0,
    }))
    .filter((d) => d.sourceNodes > 0)
    .sort((a, b) => b.sourceNodes - a.sourceNodes || b.maxSourceDelayDays - a.maxSourceDelayDays || a.dept.localeCompare(b.dept))

  const totalLeafNodes = leafNodes.length
  const sourceDelayRate = totalLeafNodes ? Number(((sourceDelayedNodes * 100) / totalLeafNodes).toFixed(1)) : null
  const delayRate = totalLeafNodes ? Number(((delayedLeafNodes * 100) / totalLeafNodes).toFixed(1)) : null
  const onTimeLeafNodes = Math.max(0, totalLeafNodes - delayedLeafNodes)

  return {
    startedAt,
    startSource,
    shippedAt,
    completedAt,
    durationDays,
    acceptanceLagDays,
    deliveryVarianceDays,
    totalLeafNodes,
    completedLeafNodes,
    onTimeLeafNodes,
    delayedLeafNodes,
    sourceDelayedNodes,
    sourceDelayRate,
    delayRate,
    delayedDepts,
  }
}
