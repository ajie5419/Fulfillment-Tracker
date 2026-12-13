import { issueCategory } from './issue-category'
import { z } from 'zod'
import { paginationFields, safePageOffset } from './pagination'
import { DIRECTORY_PAGE_SIZE } from './board-directory'

export { ISSUE_CATEGORY_TEXT, ISSUE_STATUS_TEXT } from './issues'
export const FOLLOW_NOTE_LIMIT = 1000
export const FOLLOW_STATES = ['all', 'open', 'due', 'closed'] as const
export function followNote(entry?: { communication: string; measures: string; result: string } | null) {
  return [entry?.communication, entry?.measures, entry?.result].filter(Boolean).join('，')
}
export const FOLLOW_REMINDER = 'BOARD_FOLLOW'
export const followLink = (id: string) => '/board?view=journal&record=' + id
export function followIssueLink(id: string, wo: string, returnTo: string, mobile?: boolean) {
  return mobile
    ? { path: '/m/issues', query: { tab: 'all', workOrderNumber: wo, id, returnTo } }
    : { path: '/risks', query: { tab: 'issues', id, dept: '0', wo, returnTo } }
}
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
  communication: note, measures: note.default(''), promisedDay: day.default(null), nextDay: day.default(null), result: note.default(''),
  category: issueCategory.optional(),
  action: z.enum(['save', 'close', 'reopen', 'convert']),
}).strict().superRefine((v, ctx) => {
  if (v.action === 'convert') {
    if (v.target === 'issue' || !v.category || v.nextDay || v.measures || v.result || v.promisedDay)
      ctx.addIssue({ code: 'custom', message: '请选择异常分类，转异常后由异常处理统一提醒' })
    return
  }
  if (v.category) ctx.addIssue({ code: 'custom', message: '仅转异常时可选分类' })
  if (v.action === 'close') {
    if (!v.result) ctx.addIssue({ code: 'custom', message: '关闭前请填写处理结果' })
    if (v.nextDay) ctx.addIssue({ code: 'custom', message: '关闭后不能设置提醒' })
  } else if (!v.communication && !v.measures && !v.result) {
    ctx.addIssue({ code: 'custom', message: '请填写备注' })
  }
})
export const followRead = z.object({
  ...paginationFields, pageSize: paginationFields.pageSize.default(DIRECTORY_PAGE_SIZE),
  workOrderNumber: followRef.shape.workOrderNumber.optional(), state: z.enum(FOLLOW_STATES).default('all'), id: identifier.optional(),
}).strict().superRefine(safePageOffset)
export type FollowRead = z.output<typeof followRead>
export type FollowWrite = z.output<typeof followWrite>
