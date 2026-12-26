import { z } from 'zod'
import { addDays, parseDay } from './dates'

export const PROJECT_STATUS = {
  ACCEPTED: '已验收',
  UNVERIFIED: '待核实',
  LATE: '交付延期',
  RISK: '需协调',
  AWAITING_ACCEPTANCE: '待验收',
  PARTIAL: '部分发货',
  ACTIVE: '执行中',
} as const
export type ProjectStatus = keyof typeof PROJECT_STATUS

export const PROJECT_STATUS_TONE: Record<ProjectStatus, 'done' | 'none' | 'late' | 'risk' | 'primary'> = {
  ACCEPTED: 'done',
  UNVERIFIED: 'none',
  LATE: 'late',
  RISK: 'risk',
  AWAITING_ACCEPTANCE: 'primary',
  PARTIAL: 'primary',
  ACTIVE: 'primary',
}

export const REVIEW_LABEL = {
  PUBLISH: '总计划发布',
  ADD: '新增节点',
  EDIT: '调整节点',
  DELETE: '删除节点',
  SCHEDULE: '设备排产与交付',
} as const
export const REVIEW_STATE = { PENDING: '待审批', APPROVED: '已批准', RETURNED: '已退回' } as const
export const EVENT_TEXT = {
  assembled: '组装完成',
  tested: '调试完成',
  inspected: '出厂检验合格',
  departed: '装车离厂',
  siteNote: '现场跟进',
  accepted: '取得客户验收单',
} as const
export const FOCUS_LEVEL = {
  COMPANY: '公司重点',
  DEPT: '部门重点',
} as const
export type FocusLevel = keyof typeof FOCUS_LEVEL

export const FOCUS_KIND = {
  LEADER: '领导重点关注',
  STRATEGIC: '战略客户',
  MAJOR: '重大合同',
  DELAYED: '严重延期',
  FUND: '资金受阻',
  OVERSEAS: '海外项目',
  FIRST_UNIT: '首台套产品',
  UNACCEPTED: '长期未验收',
  QUALITY: '重大质量问题',
} as const
export type FocusKind = keyof typeof FOCUS_KIND

export const DEVICE_RECORD_KIND = {
  QUALITY: '质量检验与整改',
  TRANSPORT: '运输与交付档案',
  ARCHIVE: '出厂资料与照片',
  ACCEPTANCE: '验收遗留闭环',
} as const
export type DeviceRecordKind = keyof typeof DEVICE_RECORD_KIND

export const MISSING_KIND = {
  INCOMPLETE: '实际未完成',
  UNREPORTED: '已完成待核实',
  STALE: '长期未更新',
} as const
export type MissingKind = keyof typeof MISSING_KIND

export const PROJECT_READY_REMINDER = 'PROJECT_READY'
export const PROJECT_TIMELINESS_REMINDER = 'PROJECT_TIMELINESS'

export const DEFAULT_CAPACITY = 10
export const ROLLING_MONTHS = 6
export const MAX_BATCH = 200
export const TEXT_LIMIT = 191
export const SITE_LIMIT = TEXT_LIMIT - 'YYYY-MM-DD '.length
export const CODE_LIMIT = 100
export const DEVICE_DETAIL_LIMIT = 1000
export const REPORT_NOTE_LIMIT = 1000
export const LEADER_COMMENT_LIMIT = 1000
export const STALE_TASK_DAYS = 7

const id = z.string().trim().min(1).max(TEXT_LIMIT)
export const signerBody = z.object({ plannerId: id, leaderId: id }).refine((v) => v.plannerId !== v.leaderId, '编制人与审批人必须不同')
const note = z.string().trim().max(TEXT_LIMIT)
const code = z.string().trim().min(1).max(CODE_LIMIT)
export const calendarDay = z.string().date()
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)
const units = z
  .array(z.number().int().positive())
  .min(1)
  .max(MAX_BATCH)
  .refine((v) => new Set(v).size === v.length, '设备重复')

const focusLevelEnum = z.enum(Object.keys(FOCUS_LEVEL) as [FocusLevel, ...FocusLevel[]])
const focusKindEnum = z.enum(Object.keys(FOCUS_KIND) as [FocusKind, ...FocusKind[]])
const deviceRecordKindEnum = z.enum(Object.keys(DEVICE_RECORD_KIND) as [DeviceRecordKind, ...DeviceRecordKind[]])

export const schedule = z.object({
  type: z.literal('SCHEDULE'),
  units,
  assemblyMonth: month.nullable(),
  shipmentPlan: calendarDay.nullable(),
  acceptancePlan: calendarDay.nullable(),
  reason: id,
  syncPlan: z.boolean().optional(),
})
export const projectAction = z.discriminatedUnion('type', [
  schedule,
  z.object({
    type: z.literal('PROFILE'),
    contract: code.nullable(),
    sales: note,
    focus: note,
    nextAction: note,
    focusLevel: focusLevelEnum.nullable().optional(),
    focusKind: focusKindEnum.nullable().optional(),
    nextFollow: calendarDay.nullable().optional(),
    decision: note.nullable().optional(),
  }),
  z.object({ type: z.literal('PLAN_BATCH'), units, planBatch: z.number().int().positive().max(MAX_BATCH) }),
  z.object({ type: z.literal('SERIAL'), ordinal: z.number().int().positive(), serial: code }),
  z.object({
    type: z.literal('EVENT'),
    units,
    event: z.enum(Object.keys(EVENT_TEXT) as [keyof typeof EVENT_TEXT, ...(keyof typeof EVENT_TEXT)[]]),
    date: calendarDay,
    note,
    receipt: id.optional(),
  }),
  z.object({
    type: z.literal('REVOKE_EVENT'),
    units,
    event: z.enum(['assembled', 'tested', 'inspected', 'departed', 'accepted']),
    reason: id,
  }),
  z.object({
    type: z.literal('DEVICE_RECORD'),
    ordinal: z.number().int().positive(),
    kind: deviceRecordKindEnum,
    detail: z.string().trim().min(1).max(DEVICE_DETAIL_LIMIT),
    fileId: id.optional(),
  }),
  z.object({ type: z.literal('REVIEW'), id, approve: z.boolean(), comment: note }),
])
export const capacityBody = z.object({
  month,
  units: z.number().int().nonnegative().max(99999),
  previous: z.number().int().nonnegative().nullable(),
})
export const projectBody = z.object({
  workOrderNumber: z.string().trim().min(1).max(64),
  version: z.number().int().nonnegative(),
  action: projectAction,
})
export const batchQuery = projectBody.pick({ workOrderNumber: true })
export const MAX_VERIFY_ARCHIVE_BATCH = 100
export const LONG_UNACCEPTED_DAYS = 30
export const verifyArchiveBody = z.object({
  workOrderNumbers: z
    .array(z.string().trim().min(1).max(64))
    .min(1, '请至少选择一个工单')
    .max(MAX_VERIFY_ARCHIVE_BATCH, '单次最多处理 ' + MAX_VERIFY_ARCHIVE_BATCH + ' 个工单'),
  mode: z.enum(['ACCEPTED', 'SHIPPED']),
  date: calendarDay.nullish(),
}).strict()
export const reportQuery = z.object({ day: calendarDay, mode: z.enum(['week', 'month']) })
export const archiveBody = reportQuery.extend({ note: z.string().trim().max(REPORT_NOTE_LIMIT) })
export const reportCommentBody = z.object({
  id,
  comment: z.string().trim().min(1).max(LEADER_COMMENT_LIMIT),
})

export type ProjectAction = z.infer<typeof projectAction>
export type Schedule = z.infer<typeof schedule>
export function mayRegisterEvent(event: string, rights: { ship: boolean; production: boolean; quality: boolean; manage: boolean }) {
  if (event === 'inspected') return rights.quality
  if (event === 'departed') return rights.ship
  if (event === 'assembled' || event === 'tested') return rights.production
  return rights.manage
}

export type Progress = {
  serial: string | null
  assembled: string | null
  tested: string | null
  inspected?: string | null
  departed: string | null
  accepted: string | null
}

/** Unknown upstream dates are allowed for legacy shipments. Known milestones must stay ordered. */
export function eventError(unit: Progress, action: Extract<ProjectAction, { type: 'EVENT' }>, today: string) {
  const { event, date, note, receipt } = action
  if (date > today) return '实际日期不能晚于今天'
  if (event === 'siteNote' && note.length > SITE_LIMIT) return '现场进展最多 ' + SITE_LIMIT + ' 字'
  if (event === 'siteNote') return !unit.departed || date < unit.departed || !note ? '请在离厂后填写现场进展' : ''
  if (unit[event]) return '所选设备已登记该节点'
  if (event === 'inspected' && (!unit.serial || !unit.tested || !note.trim())) return '请先维护出厂编号、调试完成记录和出厂检验单号'
  if (event === 'departed' && (!unit.serial || !note)) return '离厂前请补齐出厂编号和发货批次'
  if (event === 'accepted' && (!unit.departed || !receipt)) return '验收需要离厂记录和客户验收单'
  const next = { ...unit, [event]: date }
  const dates = [next.assembled, next.tested, next.inspected, next.departed, next.accepted].filter((v): v is string => !!v)
  return dates.some((d, i) => i && d < (dates[i - 1] ?? '')) ? '日期应按组装、调试、离厂、验收排序' : ''
}

/** Revoking an earlier milestone requires downstream milestones to be cleared first. */
export function revokeEventError(unit: Progress, event: Extract<ProjectAction, { type: 'REVOKE_EVENT' }>['event']) {
  if (!unit[event]) return '所选设备尚未登记该节点，无需撤销'
  if ((event === 'assembled' || event === 'tested') && unit.inspected) return '请先撤销出厂检验记录'
  if (event === 'inspected' && (unit.departed || unit.accepted)) return '请先撤销离厂或验收记录'
  if (event === 'assembled' && (unit.tested || unit.departed || unit.accepted)) return '请先撤销调试、离厂或验收记录'
  if (event === 'tested' && (unit.departed || unit.accepted)) return '请先撤销离厂或验收记录'
  if (event === 'departed' && unit.accepted) return '请先撤销客户验收记录'
  return ''
}

export function reportRange(day: string, mode: 'week' | 'month') {
  const d = parseDay(day)
  const start = mode === 'week' ? addDays(day, -((d.getUTCDay() + 6) % 7)) : day.slice(0, 7) + '-01'
  const end =
    mode === 'week' ? addDays(start, 6) : new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).toISOString().slice(0, 10)
  return { start, end }
}

export function rollingMonths(month: string) {
  const start = parseDay(month + '-01')
  return Array.from({ length: ROLLING_MONTHS }, (_, i) =>
    new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + i, 1)).toISOString().slice(0, 7),
  )
}
