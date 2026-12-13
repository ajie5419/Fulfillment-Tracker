/** 项目总览图表与项目计划共用节点进度统计。 */
import { summarizePlanProgress, type PlanProgressNode } from './plan'
import { NODE_STATE_TEXT, type NodeState } from './status'
export { isPlanProgressNode } from './plan'

export const BOARD_CHART_MAX_PROJECTS = 8

export type BoardTaskStatus = NodeState | 'DRAFT'
export type BoardChartTone = 'done' | 'primary' | 'late' | 'upstream' | 'risk' | 'none'

export const BOARD_TASK_STATUS_ORDER = [
  'DONE',
  'ON_TRACK',
  'SOURCE',
  'UPSTREAM',
  'REVIEW',
  'DRAFT',
] as const satisfies readonly BoardTaskStatus[]

export const BOARD_DETAIL_KINDS = ['UNFINISHED', ...BOARD_TASK_STATUS_ORDER] as const
export type BoardDetailKind = typeof BOARD_DETAIL_KINDS[number]
export const BOARD_DETAIL_SORTS = ['desc', 'asc'] as const

export const BOARD_TASK_STATUS_TEXT: Readonly<Record<BoardTaskStatus, string>> = {
  ...NODE_STATE_TEXT,
  DRAFT: '草稿',
}

export const BOARD_TASK_STATUS_TONE: Readonly<Record<BoardTaskStatus, BoardChartTone>> = {
  DONE: 'done',
  ON_TRACK: 'primary',
  SOURCE: 'late',
  UPSTREAM: 'upstream',
  REVIEW: 'risk',
  DRAFT: 'none',
}

export type ProgressNodeSample = PlanProgressNode

export type BoardProjectChartInput = {
  workOrderNumber: string
  projectName: string | null
  page: number
} & ({ published: boolean; nodes: readonly ProgressNodeSample[] } | { counts: Record<BoardTaskStatus, number> })

export interface BoardProjectUnfinishedItem {
  workOrderNumber: string
  projectName: string
  unfinished: number
  done: number
  total: number
  page: number
}

export interface BoardTaskStatusItem {
  status: BoardTaskStatus
  label: string
  tone: BoardChartTone
  count: number
}

export interface BoardDirectoryCharts {
  unfinishedProjects: BoardProjectUnfinishedItem[]
  unfinishedProjectCount: number
  totalTasks: number
  doneTasks: number
  unfinishedTasks: number
  statusBreakdown: BoardTaskStatusItem[]
}

export function formatSharePercent(value: number, total: number): string {
  if (!total || value <= 0) return '0%'
  const p = (value / total) * 100
  return p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`
}

export function formatTaskStatusShare(label: string, count: number, total: number, unit = '项'): string {
  return `${label} ${count} ${unit}，占 ${formatSharePercent(count, total)}`
}

export function buildBoardCharts(
  projects: readonly BoardProjectChartInput[],
  maxProjects = BOARD_CHART_MAX_PROJECTS,
): BoardDirectoryCharts {
  const statusCounts = new Map<BoardTaskStatus, number>(BOARD_TASK_STATUS_ORDER.map((s) => [s, 0]))
  const pendingProjects: (BoardProjectUnfinishedItem & { order: number })[] = []
  let totalTasks = 0
  let doneTasks = 0

  for (const [order, project] of projects.entries()) {
    // 服务端目录按批读取后只保留状态计数，筛选和图表共用同一次分类。
    const counts = 'counts' in project ? project.counts : summarizePlanProgress(project.nodes, project.published).counts
    const projectDone = counts.DONE
    let projectTotal = 0
    for (const status of BOARD_TASK_STATUS_ORDER) {
      const count = counts[status]
      projectTotal += count
      statusCounts.set(status, (statusCounts.get(status) ?? 0) + count)
    }
    const unfinished = projectTotal - projectDone
    totalTasks += projectTotal
    doneTasks += projectDone
    if (unfinished > 0) {
      pendingProjects.push({
        workOrderNumber: project.workOrderNumber,
        projectName: project.projectName?.trim() || project.workOrderNumber,
        unfinished,
        done: projectDone,
        total: projectTotal,
        page: project.page,
        order,
      })
    }
  }

  pendingProjects.sort((a, b) => b.unfinished - a.unfinished || a.order - b.order)
  const unfinishedProjects: BoardProjectUnfinishedItem[] = pendingProjects
    .slice(0, maxProjects)
    .map(({ order: _order, ...item }) => item)

  const statusBreakdown: BoardTaskStatusItem[] = totalTasks > 0
    ? BOARD_TASK_STATUS_ORDER
      .map((status) => ({
        status,
        label: BOARD_TASK_STATUS_TEXT[status],
        tone: BOARD_TASK_STATUS_TONE[status],
        count: statusCounts.get(status) ?? 0,
      }))
      .filter((item) => item.status === 'DONE' || item.count > 0)
    : []

  return {
    unfinishedProjects,
    unfinishedProjectCount: pendingProjects.length,
    totalTasks,
    doneTasks,
    unfinishedTasks: totalTasks - doneTasks,
    statusBreakdown,
  }
}
