import { LIFE_FILTERS } from './lifecycle'
import { WEEKLY_SECTIONS } from './board-weekly'
import { FOLLOW_KINDS, FOLLOW_SORTS } from './board-follow'
import { z } from 'zod'
import { DELIVERY_FILTERS, DIRECTORY_PAGE_SIZE, DIRECTORY_SEARCH_LIMIT } from './board-directory'
import { paginationFields, safePageOffset } from './pagination'
import { BOARD_DETAIL_KINDS, BOARD_DETAIL_SORTS } from './board-charts'
import { isBusinessDeptCode } from './business-depts'

const directoryQuery = z.object({
  ...paginationFields,
  pageSize: paginationFields.pageSize.default(DIRECTORY_PAGE_SIZE),
  q: z.string().trim().max(DIRECTORY_SEARCH_LIMIT).default(''),
  delivery: z.enum(DELIVERY_FILTERS).default('all'),
  mine: z.enum(['0', '1']).default('0'),
})

export const boardDirectoryQuery = directoryQuery.extend({ life: z.enum(LIFE_FILTERS).default('WORKING') }).superRefine(safePageOffset)

const identifier = z.string().min(1).max(DIRECTORY_SEARCH_LIMIT)
export const boardDetailQuery = directoryQuery.extend({
  life: z.enum(LIFE_FILTERS).optional(),
  kind: z.enum(BOARD_DETAIL_KINDS),
  project: identifier.optional(),
  dept: identifier.refine(isBusinessDeptCode).optional(),
  owner: identifier.optional(),
  sort: z.enum(BOARD_DETAIL_SORTS).default('desc'),
}).superRefine((value, ctx) => {
  safePageOffset(value, ctx)
  if (value.kind === 'UNFINISHED' && !value.project) {
    ctx.addIssue({ code: 'custom', path: ['project'], message: '请选择要查看未完成节点的项目' })
  }
})

export type BoardDetailQuery = z.output<typeof boardDetailQuery>

export const boardFollowQuery = directoryQuery.extend({
  project: identifier.optional(),
  dept: identifier.optional(),
  owner: identifier.optional(),
  kind: z.enum(FOLLOW_KINDS).optional(),
  sort: z.enum(FOLLOW_SORTS).default('priority'),
}).superRefine(safePageOffset)
export type BoardFollowQuery = z.output<typeof boardFollowQuery>

export const weeklyQuery = directoryQuery.extend({
  section: z.enum(WEEKLY_SECTIONS).default('projects'),
  project: identifier.optional(),
  manager: identifier.optional(),
  dept: identifier.optional(),
}).strict().superRefine(safePageOffset)
export type WeeklyQuery = z.output<typeof weeklyQuery>
