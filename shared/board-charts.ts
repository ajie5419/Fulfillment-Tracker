/**
 * 项目总览图表统计口径（前后端共用，纯数据 + 纯函数）：
 *   与 BoardOrderPlan 现有「节点完成 / 阶段卡片 / 部门接力」卡片使用同一进度节点口径：
 *   无子节点的末级节点，或直接挂靠了有效任务的父节点（避免汇总行与子节点重复计数）。
 */
import { NODE_STATE_TEXT, nodeState, type NodeState } from './status'

export const BOARD_CHART_MAX_PROJECTS = 8

export type BoardTaskStatus = NodeState | 'DRAFT'
export type BoardChartTone = 'done' | 'primary' | 'late' | 'upstream' | 'risk' | 'none'

export const BOARD_TASK_STATUS_ORDER: readonly BoardTaskStatus[] = [
  'DONE',
  'ON_TRACK',
  'SOURCE',
  'UPSTREAM',
  'REVIEW',
  'DRAFT',
] as const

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

export interface ProgressNodeSample {
  childCount: number
  taskCount: number
  done: boolean
  source: boolean
  upstream: boolean
  dateConflict?: boolean
}

export interface BoardProjectChartInput {
  workOrderNumber: string
  projectName: string | null
  published: boolean
  page: number
  nodes: readonly ProgressNodeSample[]
}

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

/** 进度节点口径：无子节点，或自身直接挂靠有效任务。与 BoardOrderPlan 现有卡片一致。 */
export function isPlanProgressNode(node: Pick<ProgressNodeSample, 'childCount' | 'taskCount'>): boolean {
  return node.childCount === 0 || node.taskCount > 0
}

/** 进度节点对应的任务状态（已发布沿用 shared/status 的 nodeState，草稿单列）。 */
export function boardTaskStatus(
  node: Pick<ProgressNodeSample, 'done' | 'source' | 'upstream' | 'dateConflict'>,
  published: boolean,
): BoardTaskStatus {
  if (!published) return 'DRAFT'
  return nodeState(node)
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
    const counted = project.nodes.filter(isPlanProgressNode)
    let projectDone = 0
    for (const node of counted) {
      const status = boardTaskStatus(node, project.published)
      statusCounts.set(status, (statusCounts.get(status) ?? 0) + 1)
      if (status === 'DONE') projectDone++
    }
    const projectTotal = counted.length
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
