import { dayDiff } from './dates'

export { DO_DESIGN_TASK } from './todo-actions'
export const MAX_CUSTOMER_CONFIRMATION_NOTE_LENGTH = 500

/** 设计任务类型：图纸设计 / 外购件采购计划 / 原材料采购计划 */
export const DRAWING_TASK_TYPE_TEXT = {
  DRAWING: '图纸设计',
  PURCHASE_OUTSOURCE: '外购件采购计划',
  PURCHASE_RAW: '原材料采购计划',
} as const
export type DrawingTaskTypeKey = keyof typeof DRAWING_TASK_TYPE_TEXT

/** 外购件采购计划细分专业：液压 / 电气 / 机械 */
export const OUTSOURCE_DISCIPLINE_TEXT = {
  HYDRAULIC: '液压',
  ELECTRICAL: '电气',
  MECHANICAL: '机械',
} as const
export type OutsourceDisciplineKey = keyof typeof OUTSOURCE_DISCIPLINE_TEXT

/** 技术专业组：起重机技术 / 车辆技术 / 模具技术 / 新品技术 */
export const TECH_GROUP_TEXT = {
  CRANE: '起重机技术',
  VEHICLE: '车辆技术',
  MOLD: '模具技术',
  NEW_PRODUCT: '新品技术',
} as const
export type TechGroupKey = keyof typeof TECH_GROUP_TEXT

/** 根据工单事业部/项目名称自动推导技术组 */
export function inferTechGroup(division?: string | null, projectName?: string | null): TechGroupKey | null {
  const text = `${division ?? ''} ${projectName ?? ''}`.trim()
  if (!text) return null
  if (/起重|架桥|龙门|提梁|跨缆|吊机/.test(text)) return 'CRANE'
  if (/车辆|运梁|平板车|运输车|目标车|双头车|管片车/.test(text)) return 'VEHICLE'
  if (/模具|模板|台车/.test(text)) return 'MOLD'
  if (/新品|研发|试制|创新/.test(text)) return 'NEW_PRODUCT'
  return null
}

/** 任务类型 + 外购件专业的组合展示标签 */
export function drawingTypeLabel(taskType: DrawingTaskTypeKey, subType?: OutsourceDisciplineKey | null): string {
  if (taskType === 'PURCHASE_OUTSOURCE' && subType && OUTSOURCE_DISCIPLINE_TEXT[subType]) {
    return `外购件 · ${OUTSOURCE_DISCIPLINE_TEXT[subType]}`
  }
  return DRAWING_TASK_TYPE_TEXT[taskType] ?? DRAWING_TASK_TYPE_TEXT.DRAWING
}

export const isPurchasePlanTask = (taskType?: string | null) =>
  taskType === 'PURCHASE_OUTSOURCE' || taskType === 'PURCHASE_RAW'

export function canLinkTaskRelease(taskType: DrawingTaskTypeKey | undefined, releaseType: string) {
  return releaseType === 'DRAWING' || releaseType === 'CHANGE' || (releaseType === 'PURCHASE_PLAN' && isPurchasePlanTask(taskType))
}

/** Keep lifecycle facts separate from schedule warnings; callers supply factory-local today. */
export function drawingPresentation(task: {
  status: string; planDate: string; drawnDate: string | null; released: boolean;
  needsCustomerConfirm: boolean; customerPlanDate: string | null; customerConfirmedDate: string | null;
  alertLevel: string | null;
  taskType?: DrawingTaskTypeKey;
}, today: string) {
  const cancelled = task.status === 'CANCELLED'
  const isPlan = isPurchasePlanTask(task.taskType)
  const designText = cancelled
    ? '已取消'
    : task.drawnDate
      ? isPlan
        ? `编制完成 · ${task.released ? '已下发' : '待下发'}`
        : `设计完成 · ${task.released ? '已发放' : '待发放'}`
      : isPlan
        ? '编制中'
        : '设计中'
  const daysLeft = dayDiff(today, task.planDate)
  const prefix = isPlan ? '计划' : '设计'
  const designWarning = cancelled || task.drawnDate ? null : daysLeft < 0 ? `${prefix}逾期 ${-daysLeft} 天`
    : task.alertLevel === 'YELLOW' ? daysLeft === 0 ? `${prefix}今日到期` : daysLeft === 1 ? `${prefix}明日到期` : `${prefix} ${daysLeft} 天后到期` : null
  const confirmDays = task.customerPlanDate ? dayDiff(today, task.customerPlanDate) : null
  const customerOverdue = !cancelled && task.needsCustomerConfirm && !task.customerConfirmedDate && confirmDays !== null && confirmDays < 0
  const customerText = cancelled || !task.needsCustomerConfirm ? null
    : task.customerConfirmedDate ? `已确认 · ${task.customerConfirmedDate.slice(5)}`
    : customerOverdue ? `客户确认逾期 ${-(confirmDays ?? 0)} 天`
    : `待客户确认 · ${task.customerPlanDate ? `计划 ${task.customerPlanDate.slice(5)}` : '日期未定'}`
  return { designText, designWarning, designOverdue: !!designWarning && daysLeft < 0, customerText, customerOverdue }
}

/** Design completed, including customer confirmation / release follow-up. */
export const isDesignComplete = (status: string) => ['DRAWN', 'CUSTOMER_PENDING', 'DONE'].includes(status)

/** 设计任务状态。 */
export const DRAWING_STATUS_TEXT = { PENDING: '设计中', DRAWN: '设计完成', CUSTOMER_PENDING: '待客户确认', DONE: '已完成', CANCELLED: '已取消' } as const
