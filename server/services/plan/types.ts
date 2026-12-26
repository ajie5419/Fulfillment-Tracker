import type { PlanNode, RouteStep } from '@prisma/client'
import type { PlanForecast, TaskFacts, TaskKind } from './constants'

export interface TaskRow {
  kind: TaskKind
  id: string
  nodeId: string
  name: string
  /** 部门日期叫什么（计划完成日 / 承诺到货日 / 需求日 / 承诺返回日 / 要求完成日） */
  dateLabel: string
  statusText: string
  link: string
  facts: TaskFacts
  step?: Pick<RouteStep, 'id' | 'partId' | 'status' | 'mode'>
  owner?: { id: string; name: string }
  note?: string | null
}

export interface PlanData {
  batches?: import('./batch-progress').BatchProgress[]
  workOrderNumber: string
  status: 'DRAFT' | 'PUBLISHED' | null
  /** 发布时间（W9 未分解提醒从这里起计时） */
  publishedAt: Date | null
  offDays?: ReadonlySet<string>
  deliveryDay: string | null
  nodes: PlanNode[]
  tasks: TaskRow[]
  forecast: PlanForecast
}
