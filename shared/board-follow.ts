import { BOARD_GROUP_TEXT, NODE_STATE_TEXT } from './status'
import { PLAN_CONFIRM_TEXT } from './plan'

/** 含工厂当天的连续自然日。 */
export const FOLLOW_WINDOW_DAYS = 7
export const FOLLOW_KINDS = ['LATE', 'SOURCE', 'ISSUE', 'DUE', 'UNSPLIT', 'PENDING', 'REVIEW'] as const
export type FollowKind = typeof FOLLOW_KINDS[number]
export const FOLLOW_SORTS = ['priority', 'date', 'delay'] as const
export const FOLLOW_LABEL = {
  LATE: BOARD_GROUP_TEXT.LATE, SOURCE: NODE_STATE_TEXT.SOURCE, ISSUE: '超期异常',
  DUE: '即将到期', UNSPLIT: '未分解', PENDING: PLAN_CONFIRM_TEXT.PENDING, REVIEW: NODE_STATE_TEXT.REVIEW,
} satisfies Record<FollowKind, string>
export const FOLLOW_PRIORITY = { LATE: 0, SOURCE: 0, ISSUE: 0, DUE: 1, UNSPLIT: 1, PENDING: 2, REVIEW: 2 } as const
export const FOLLOW_LEVELS = [
  { label: '紧急', tone: 'late' },
  { label: '重点', tone: 'risk' },
  { label: '关注', tone: 'primary' },
] as const
