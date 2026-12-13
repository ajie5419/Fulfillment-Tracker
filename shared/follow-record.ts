import { z } from 'zod'
import { paginationFields, safePageOffset } from './pagination'
import { DIRECTORY_PAGE_SIZE } from './board-directory'

export const FOLLOW_NOTE_LIMIT = 1000
export const FOLLOW_STATES = ['all', 'open', 'due', 'closed'] as const
export const FOLLOW_STATE_TEXT = { all: '全部记录', open: '跟进中', due: '到期跟进', closed: '已关闭' }
export const FOLLOW_REMINDER = 'BOARD_FOLLOW'
export const followLink = (id: string) => '/board?view=journal&record=' + id
const WO_LENGTH = 64
const ID_LENGTH = 191
const identifier = z.string().min(1).max(ID_LENGTH)
export const followRef = z.object({
  workOrderNumber: z.string().min(1).max(WO_LENGTH),
  target: z.enum(['order', 'node', 'issue']),
  targetId: identifier,
})
const note = z.string().trim().max(FOLLOW_NOTE_LIMIT, `每项最多 ${FOLLOW_NOTE_LIMIT} 字`)
const day = z.string().date('日期无效').refine(d => d >= '1000-01-01', '日期无效').nullable()
export const followWrite = followRef.extend({
  version: z.number().int().nonnegative().safe(),
  communication: note, measures: note, promisedDay: day, nextDay: day, result: note,
  action: z.enum(['save', 'close', 'reopen']),
}).strict().superRefine((v, ctx) => {
  if (v.action === 'close') {
    if (!v.result) ctx.addIssue({ code: 'custom', message: '关闭前请填写处理结果' })
    if (v.nextDay) ctx.addIssue({ code: 'custom', message: '关闭后不能设置提醒' })
  } else if (!v.communication && !v.measures && !v.result) {
    ctx.addIssue({ code: 'custom', message: '请填写沟通情况、处理措施或处理结果' })
  }
})
export const followRead = z.object({
  ...paginationFields, pageSize: paginationFields.pageSize.default(DIRECTORY_PAGE_SIZE),
  state: z.enum(FOLLOW_STATES).default('all'), id: identifier.optional(),
}).strict().superRefine(safePageOffset)
export type FollowRead = z.output<typeof followRead>
export type FollowWrite = z.output<typeof followWrite>
