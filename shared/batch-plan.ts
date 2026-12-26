import { z } from 'zod'
import { MAX_BATCH } from './project-center'

/** An explicit link keeps execution independent of editable node names. */
export const MILESTONES = {
  ISSUE: '采购计划下发', MATERIAL: '物料到货', KIT: '生产齐套', ASSEMBLED: '组装完成', TESTED: '调试完成',
  INSPECTED: '出厂检验合格', DEPARTED: '装车离厂', ACCEPTED: '客户验收',
} as const
export type Milestone = keyof typeof MILESTONES
export const UNIT_DATES = {
  ASSEMBLED: 'assembled', TESTED: 'tested', INSPECTED: 'inspected', DEPARTED: 'departed', ACCEPTED: 'accepted',
} as const
export type UnitMilestone = keyof typeof UNIT_DATES
export const isUnitMilestone = (code: string): code is UnitMilestone => Object.hasOwn(UNIT_DATES, code)
export const MILESTONE_DEPT = {
  ISSUE: 'TECH', MATERIAL: 'PURCHASE', KIT: 'PRODUCTION', ASSEMBLED: 'PRODUCTION', TESTED: 'PRODUCTION',
  INSPECTED: 'QUALITY', DEPARTED: 'PRODUCTION', ACCEPTED: 'PROJECT',
} as const
export const milestoneOptions = Object.entries(MILESTONES).map(([value, label]) => ({ value, label }))
export const isMilestone = (code: unknown): code is Milestone => typeof code === 'string' && Object.hasOwn(MILESTONES, code)
export const batchFields = {
  planBatch: z.number().int().positive().max(MAX_BATCH).nullish(),
  milestone: z.custom<Milestone>(isMilestone, '请选择有效的联动节点').nullish(),
}
export function batchLabel(batch?: number | null) {
  return batch ? '第' + batch + '批' : '共用'
}
