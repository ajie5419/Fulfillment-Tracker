/** 页面叫“接收”；数据库保留原确认状态码。 */
export const PLAN_CONFIRM_TEXT = { PENDING: '待接收', CONFIRMED: '已接收', REJECTED: '已退回' } as const
export type PlanConfirmStatus = keyof typeof PLAN_CONFIRM_TEXT

/** 其他任务是部门计划二次分解记录，另四类直接挂靠业务记录。 */
export type TaskKind = 'drawing' | 'purchase' | 'step' | 'assembly' | 'task'
export const TASK_KIND_TEXT: Record<TaskKind, string> = { drawing: '设计', purchase: '采购', step: '工序', assembly: '装配', task: '其他任务' }

export type PlanListStatus = 'NONE' | 'DRAFT' | 'PUBLISHED'
export const PLAN_STATUS_TEXT: Record<PlanListStatus, string> = { NONE: '未编制', DRAFT: '草稿', PUBLISHED: '已发布' }

export function planDisplayState(status: Exclude<PlanListStatus, 'NONE'> | null | undefined, nodeCount: number): PlanListStatus {
  return nodeCount > 0 && status ? status : 'NONE'
}

export interface PlanProgressNode {
  childCount: number
  /** 直接挂靠的有效任务数，已排除取消项，不含子节点。 */
  taskCount: number
  done: boolean
}

/** 末级节点和直接承担任务的父节点各计一次，纯汇总行不重复计数。 */
export function isPlanProgressNode(node: Pick<PlanProgressNode, 'childCount' | 'taskCount'>): boolean {
  return node.childCount === 0 || node.taskCount > 0
}

export function planProgressPercent(done: number, total: number): number {
  return total ? Math.round((done / total) * 100) : 0
}

/** 节点完成状态来自计划预测。草稿只统计规模，不计已完成。 */
export function summarizePlanProgress<T extends PlanProgressNode>(nodes: readonly T[], published: boolean) {
  const counted: T[] = []
  let done = 0
  for (const node of nodes) {
    if (!isPlanProgressNode(node)) continue
    counted.push(node)
    if (published && node.done) done++
  }
  const total = counted.length
  return { counted, total, done, pct: planProgressPercent(done, total) }
}
