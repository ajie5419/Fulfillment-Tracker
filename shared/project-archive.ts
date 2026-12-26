import { BUSINESS_DEPT_NAME, type BusinessDeptCode } from './business-depts'
import { dayDiff } from './dates'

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
    {
      key: 'SERIALS',
      label: ARCHIVE_CHECK_TEXT.SERIALS,
      done: qty > 0 && input.serialCount >= qty,
      detail: `${input.serialCount}/${qty} 台`,
    },
    {
      key: 'INSPECTIONS',
      label: ARCHIVE_CHECK_TEXT.INSPECTIONS,
      done: qty > 0 && input.inspectedCount >= qty,
      detail: `${input.inspectedCount}/${qty} 台`,
    },
    {
      key: 'DEPARTED',
      label: ARCHIVE_CHECK_TEXT.DEPARTED,
      done: qty > 0 && input.shippedCount >= qty,
      detail: `${input.shippedCount}/${qty} 台`,
    },
    {
      key: 'ACCEPTED',
      label: ARCHIVE_CHECK_TEXT.ACCEPTED,
      done: qty > 0 && input.acceptedCount >= qty,
      detail: `已验收 ${input.acceptedCount}/${qty} 台（附验收单 ${input.receiptCount} 份）`,
    },
    {
      key: 'ISSUES_CLOSED',
      label: ARCHIVE_CHECK_TEXT.ISSUES_CLOSED,
      done: input.openIssues === 0 && input.openCoords === 0,
      detail: input.openIssues === 0 && input.openCoords === 0
        ? '全部已关闭'
        : `未闭环异常 ${input.openIssues} 项 · 卡滞 ${input.openCoords} 项`,
    },
    {
      key: 'DOCUMENTS',
      label: ARCHIVE_CHECK_TEXT.DOCUMENTS,
      done: input.releaseCount > 0,
      detail: input.releaseCount > 0 ? `已发放 ${input.releaseCount} 份` : '暂无发放单',
    },
  ]
  return {
    readyCount: items.filter((i) => i.done).length,
    totalCount: items.length,
    items,
  }
}

export interface ArchiveNodeInput {
  id: string
  name: string
  dept: string
  summary: boolean
  baseline: string | null
  planned: string
  expected: string | null
  actual: string | null
  delayDays: number
  source: boolean
}

export interface DeptDelayStat {
  dept: string
  label: string
  totalNodes: number
  delayedNodes: number
  sourceNodes: number
  maxDelayDays: number
  delayRate: number
}

export interface FulfillmentSummary {
  startedAt: string | null
  startSource: ArchiveStartSource | null
  shippedAt: string | null
  completedAt: string | null
  durationDays: number | null
  deliveryVarianceDays: number | null
  totalLeafNodes: number
  completedLeafNodes: number
  onTimeLeafNodes: number
  delayedLeafNodes: number
  sourceDelayedNodes: number
  delayRate: number | null
  delayedDepts: DeptDelayStat[]
}

export function nodeDelayDays(node: ArchiveNodeInput): number {
  const reference = node.baseline ?? node.planned
  if (node.actual) return Math.max(0, dayDiff(reference, node.actual))
  if (node.expected) return Math.max(node.delayDays, Math.max(0, dayDiff(reference, node.expected)))
  return Math.max(0, node.delayDays)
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

  const endDay = completedAt ?? shippedAt ?? input.today
  const durationDays = startedAt ? Math.max(0, dayDiff(startedAt, endDay)) : null
  const finishReference = completedAt ?? shippedAt ?? input.expectedDay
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
      maxDelayDays: 0,
      delayRate: 0,
    }
    stat.totalNodes++
    if (node.actual) completedLeafNodes++
    const lateDays = nodeDelayDays(node)
    if (lateDays > 0) {
      delayedLeafNodes++
      stat.delayedNodes++
      if (lateDays > stat.maxDelayDays) stat.maxDelayDays = lateDays
      const isSource = node.actual ? lateDays > 0 : node.source
      if (isSource) {
        sourceDelayedNodes++
        stat.sourceNodes++
      }
    }
    deptMap.set(node.dept, stat)
  }

  const delayedDepts = [...deptMap.values()]
    .map((d) => ({ ...d, delayRate: d.totalNodes ? Number(((d.delayedNodes * 100) / d.totalNodes).toFixed(1)) : 0 }))
    .filter((d) => d.delayedNodes > 0)
    .sort((a, b) => b.delayedNodes - a.delayedNodes || b.maxDelayDays - a.maxDelayDays || a.dept.localeCompare(b.dept))

  const totalLeafNodes = leafNodes.length
  const delayRate = totalLeafNodes ? Number(((delayedLeafNodes * 100) / totalLeafNodes).toFixed(1)) : null
  const onTimeLeafNodes = Math.max(0, totalLeafNodes - delayedLeafNodes)

  return {
    startedAt,
    startSource,
    shippedAt,
    completedAt,
    durationDays,
    deliveryVarianceDays,
    totalLeafNodes,
    completedLeafNodes,
    onTimeLeafNodes,
    delayedLeafNodes,
    sourceDelayedNodes,
    delayRate,
    delayedDepts,
  }
}
