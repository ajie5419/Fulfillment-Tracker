import type { BoardDetailQuery } from '../../../shared/board-directory-query'
import type { BoardTaskStatus } from '../../../shared/board-charts'
import { nodeState } from '../../../shared/status'
import { dateFieldDay } from '../alerts/rules'
import type { RoleContext } from '../auth/permissions'
import { BUSINESS_DEPT_NAME } from '../auth/departments'
import { drawingMobileLink } from '../drawings/constants'
import { purchaseMobileLink } from '../purchases/constants'
import { kittingMobileLink } from '../kitting/constants'
import { monitoringDetailLink } from '../../../shared/monitoring'
import { stepMobileLink } from '../flow/step-links'
import { outlineCodes, planLink, TASK_KIND_TEXT } from './constants'
import { boardPlans } from './list'
import type { TaskRow } from './types'

function recordLink(task: TaskRow, wo: string) {
  const record = {
    id: task.id, kind: task.kind, kindText: TASK_KIND_TEXT[task.kind],
    name: task.name, owner: task.owner ?? null, link: task.link,
  }
  if (task.step) {
    // 调度列表不含排队和早期完工的工序。电脑端查完整工序链，手机端仅直达确定在列表中的状态。
    const step = task.step
    const mobileLink = step.status === 'IN_PROGRESS' || step.status === 'OUT'
      ? stepMobileLink(step, encodeURIComponent(wo)) : null
    return { ...record, link: monitoringDetailLink(wo, step.partId, step.id), mobileLink }
  }
  const mobileLink = task.kind === 'drawing' ? drawingMobileLink(task.id)
    : task.kind === 'purchase' ? purchaseMobileLink(task.id)
    : task.kind === 'assembly' ? kittingMobileLink(task.id)
    : null
  return { ...record, mobileLink }
}

/** 每个进度节点一行。多个直接挂靠的责任人只影响筛选，不展开成多行。 */
export async function listBoardTasks(scope: string[] | undefined, ctx: RoleContext, query: BoardDetailQuery, now = new Date()) {
  const { kind, project, owner, dept, sort, page, pageSize } = query
  const projects = new Map<string, string>()
  const owners = new Map<string, string>()
  const rows = []
  const fixed = kind === 'UNFINISHED'
  for await (const { w, plan, stats } of boardPlans(scope, ctx, query, now, fixed ? project : undefined)) {
    if (!plan || !(fixed ? stats.metrics.nodeCount - stats.metrics.doneNodes : stats.counts[kind])) continue
    const wo = w.workOrderNumber
    const projectName = w.projectName?.trim() || wo
    projects.set(wo, projectName)
    if (project && wo !== project) continue
    const codes = outlineCodes(plan.nodes)
    const nodes = new Map(plan.nodes.map(n => [n.id, n]))
    const byNode = Map.groupBy(plan.tasks.filter(t => !t.facts.excluded), t => t.nodeId)
    for (const { estimate: e } of stats.counted) {
      const status: BoardTaskStatus = stats.published ? nodeState(e) : 'DRAFT'
      if (fixed ? status === 'DONE' : status !== kind) continue
      const node = nodes.get(e.id)
      if (!node || (dept && node.dept !== dept)) continue
      const tasks = byNode.get(e.id) ?? []
      for (const t of tasks) if (t.owner) owners.set(t.owner.id, t.owner.name)
      if (owner && !tasks.some(t => t.owner?.id === owner)) continue
      const upstream = e.pushedBy ? nodes.get(e.pushedBy) : null
      rows.push({
        workOrderNumber: wo, projectName, id: node.id, name: node.name, code: codes.get(node.id),
        dept: node.dept, deptText: BUSINESS_DEPT_NAME[node.dept], status,
        planDate: dateFieldDay(node.planDate), actualDate: e.actualDay,
        expectedDate: stats.published && !e.dateConflict ? e.expectedDay : null,
        delayDays: status === 'SOURCE' || status === 'UPSTREAM' ? e.delayDays : 0,
        selfDelayDays: status === 'SOURCE' ? e.selfDelayDays : 0,
        pushedBy: upstream && e.upstream && !e.dateConflict ? upstream.name : null,
        conflicts: stats.dateConflicts.filter(c => c.nodeId === node.id).map(c => c.message),
        link: planLink(wo, node.id), records: tasks.map(t => recordLink(t, wo)),
      })
    }
  }
  // 同天数保留目录及节点顺序。先排序再分页，跨工单也能找到延误最久的节点。
  rows.sort((a, b) => sort === 'asc' ? a.delayDays - b.delayDays : b.delayDays - a.delayDays)
  const start = (page - 1) * pageSize
  return {
    rows: rows.slice(start, start + pageSize), total: rows.length, page, pageSize,
    projects: [...projects].map(([id, name]) => ({ id, name })),
    owners: [...owners].map(([id, name]) => ({ id, name })),
  }
}
