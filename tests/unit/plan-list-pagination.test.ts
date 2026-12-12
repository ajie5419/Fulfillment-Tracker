import { beforeEach, expect, it, vi } from 'vitest'
import { method, resetServiceDb, returns } from '../helpers/service-db'
import { queryRows, matchesRow } from '../helpers/prisma-rows'
import type { RoleContext } from '../../server/services/auth/permissions'
import { forecastPlan } from '../../server/services/plan/forecast'
import type { NodeFacts } from '../../server/services/plan/estimate-types'

const loadPlans = vi.hoisted(() => vi.fn())
vi.mock('../../server/utils/prisma', async () => ({ prisma: (await import('../helpers/service-db')).serviceDb }))
vi.mock('../../server/services/plan/plan', () => ({ loadPlans }))
vi.mock('../../server/services/flow/names', () => ({ loadNames: async () => ({ user: new Map() }) }))
import { listBoardDirectory, listPlans, listPlansPage } from '../../server/services/plan/list'

const ctx: RoleContext = { userId: 'viewer', isAdmin: true, roles: [], deptHeadOf: [], businessDept: null, pmOf: new Set() }
beforeEach(() => {
  resetServiceDb()
  loadPlans.mockResolvedValue(new Map())
  returns('workOrderExt.findMany', [])
  returns('workOrderPlan.findMany', [])
})

it('项目计划三页与全量集合相等，交期相同以工单主键排序，汇总不变成当前页', async () => {
  const stored = Array.from({ length: 9 }, (_, i) => ({ workOrderNumber: `WO-${i}`, deliveryDate: new Date('2026-12-01'), status: 'IN_PROGRESS', isDeleted: false }))
  method('qmsWorkOrder.findMany').mockImplementation(async (q) => queryRows(stored, q))
  method('qmsWorkOrder.count').mockImplementation(async ({ where }) => stored.filter((r) => matchesRow(r, where)).length)
  const all = await listPlans(undefined, ctx)
  const pages = await Promise.all([1, 2, 3].map((page) => listPlansPage(undefined, ctx, new Date(), { page, pageSize: 3 })))
  const keys = pages.flatMap((p) => p.rows.map((r) => r.workOrderNumber))
  expect(keys).toEqual(all.rows.map((r) => r.workOrderNumber))
  expect(new Set(keys).size).toBe(9)
  expect(pages.every((p) => p.total === 9)).toBe(true)
  expect(all.summary.total).toBe(9)
  expect(all.rows[0]).toMatchObject({ status: 'NONE', nodeCount: 0, doneNodes: 0 })
})

it.each([
  { name: '纯汇总父节点', attached: 'none', allDone: false, published: true, total: 2, done: 1 },
  { name: '已完成的汇总父节点', attached: 'none', allDone: true, published: true, total: 2, done: 2 },
  { name: '父节点只挂了已取消的任务', attached: 'cancelled', allDone: false, published: true, total: 2, done: 1 },
  { name: '父节点直接挂了有效任务', attached: 'active', allDone: false, published: true, total: 3, done: 1 },
  { name: '父节点与子节点全部完成', attached: 'active', allDone: true, published: true, total: 3, done: 3 },
  { name: '草稿保留节点但不累计历史完成数', attached: 'none', allDone: true, published: false, total: 2, done: 0 },
])('项目计划全量、分页与总览进度一致：$name', async ({ attached, allDone, published, total, done }) => {
  const today = '2026-11-10'
  const now = new Date(today)
  const base = { startDay: '2026-11-01', planDay: '2026-11-15', manualDoneDay: null, tasks: [] }
  const nodes: NodeFacts[] = [
    { ...base, id: 'parent', tasks: attached === 'none' ? [] : [
      { kind: 'drawing', id: 'task', excluded: attached === 'cancelled', done: true, doneDay: today, planDay: today },
    ] },
    { ...base, id: 'cut', parent: 'parent', manualDoneDay: today },
    { ...base, id: 'weld', parent: 'parent', manualDoneDay: allDone ? today : null },
  ]
  const forecast = forecastPlan(nodes, '2026-12-01', today, new Set(), published)
  loadPlans.mockResolvedValue(new Map([['WO', { status: published ? 'PUBLISHED' : 'DRAFT', nodes, forecast }]]))
  returns('qmsWorkOrder.findMany', [{ workOrderNumber: 'WO', deliveryDate: new Date('2026-12-01'), status: 'IN_PROGRESS' }])
  returns('qmsWorkOrder.count', 1)

  const all = await listPlans(undefined, ctx, now)
  const page = await listPlansPage(undefined, ctx, now, { page: 1, pageSize: 1 })
  const { charts } = await listBoardDirectory(undefined, ctx, { page: 1, pageSize: 1, q: '', delivery: 'all', mine: '0' }, now)
  expect(charts).toMatchObject({ totalTasks: total, doneTasks: done, unfinishedTasks: total - done })
  const unsplit = published && !allDone ? 1 : 0
  expect(all.summary.unsplit).toBe(unsplit)
  for (const result of [all, page]) {
    expect(result.rows[0]).toMatchObject({ nodeCount: total, doneNodes: done, unsplit })
  }
})

it('子节点已有有效任务时，纯汇总父节点不会让工单进入未分解汇总，任务取消后只计子节点', async () => {
  const now = new Date('2026-11-10')
  const base = { planDay: '2026-11-15', manualDoneDay: null, tasks: [] }
  returns('qmsWorkOrder.findMany', [{ workOrderNumber: 'WO', deliveryDate: new Date('2026-12-01'), status: 'IN_PROGRESS' }])
  returns('qmsWorkOrder.count', 1)
  for (const excluded of [false, true]) {
    const nodes: NodeFacts[] = [
      { ...base, id: 'parent' },
      { ...base, id: 'leaf', parent: 'parent', tasks: [
        { kind: 'drawing', id: 'drawing', excluded, done: false, doneDay: null, planDay: base.planDay },
      ] },
    ]
    const forecast = forecastPlan(nodes, '2026-12-01', '2026-11-10')
    loadPlans.mockResolvedValue(new Map([['WO', { status: 'PUBLISHED', nodes, forecast }]]))
    const all = await listPlans(undefined, ctx, now)
    const page = await listPlansPage(undefined, ctx, now)
    const expected = excluded ? 1 : 0
    expect(all.summary.unsplit).toBe(expected)
    for (const result of [all, page]) {
      expect(result.rows[0]).toMatchObject({ nodeCount: 1, doneNodes: 0, unsplit: expected })
    }
  }
})
