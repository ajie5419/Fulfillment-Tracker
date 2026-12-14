import { DAY_MS, shanghaiDayStart } from './dates'
import type { DeptPlanTab } from './plan-view'

export const DEPT_TASK_DUE_DAYS = 7
export const SPLIT_WINDOW_DAYS = 3
export const SPLIT_REASON_LIMIT = 300

/** 已发布计划中，只有未完成、没有有效挂靠任务的末级节点仍需分解。 */
export function isUnsplitPlanNode(node: { done: boolean; taskCount: number; children: readonly string[] }): boolean {
  return !node.done && node.children.length === 0 && node.taskCount === 0
}

/** Off days pause the clock only for the portion after publication or node creation. */
export function splitDeadline(publishedAt: Date | null, createdAt: Date, offDays: Iterable<string>): Date | null {
  if (!publishedAt) return null
  const start = Math.max(+publishedAt, +createdAt)
  let end = start + SPLIT_WINDOW_DAYS * DAY_MS
  for (const day of [...new Set(offDays)].sort()) {
    const midnight = shanghaiDayStart(day)
    if (midnight >= end) break
    end += Math.max(0, midnight + DAY_MS - Math.max(start, midnight))
  }
  return new Date(end)
}

const deadlineFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export const splitTimeText = (date: string) => deadlineFormat.format(new Date(date))

/** 部门计划的卡片和明细只看已进入执行中的未分解节点。 */
export function isUnsplitDeptNode(node: { tab: DeptPlanTab; unsplit: boolean }): boolean {
  return node.tab === 'active' && node.unsplit
}
