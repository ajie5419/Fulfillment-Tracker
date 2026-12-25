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
  returns('drawingTask.findMany', [])
  returns('purchaseLine.findMany', [])
  returns('part.findMany', [])
  returns('projectUnit.findMany', [{ workOrderNumber: 'WO', ordinal: 1, assembled: '2026-11-01' }])
  returns('lifecycleSync.findMany', [])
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
  returns('qmsWorkOrder.findMany', [{ workOrderNumber: 'WO', quantity: 1, deliveryDate: new Date('2026-12-01'), status: 'IN_PROGRESS' }])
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

it('预计拖期只看合同交期，计划风险还包括节点延误和日期冲突。列表、筛选和图表按同一范围统计', async () => {
  const today = '2026-11-10'
  const now = new Date(today)
  const base = { planDay: '2026-11-16', manualDoneDay: null, tasks: [] }
  const parent = { ...base, id: 'parent' }
  const source = { ...base, id: 'cut', parent: parent.id, planDay: '2026-11-08' }
  const downstream = { ...base, id: 'weld', parent: parent.id, startDay: '2026-11-09', preds: [source.id] }
  const samples: Record<string, NodeFacts[]> = {
    late: [{ ...base, id: 'ship', planDay: '2026-12-03' }],
    buffered: [parent, source, downstream],
    review: [{ ...base, id: 'design', planDay: '2026-11-04', manualDoneDay: '2026-11-04' }, { ...base, id: 'build', planDay: '2026-11-06' }],
    upstream: [{ ...base, id: 'prep', planDay: '2026-11-07', manualDoneDay: '2026-11-09' }, { ...base, id: 'build', startDay: '2026-11-08' }],
    due: [{ ...base, id: 'due', planDay: '2026-12-01' }],
    draft: [source],
    closed: [{ ...base, id: 'ship', planDay: '2026-12-03' }],
  }
  const stored = Object.keys(samples).map(workOrderNumber => ({
    workOrderNumber, quantity: 1, deliveryDate: new Date('2026-12-01'), isDeleted: false,
    status: workOrderNumber === 'closed' ? 'COMPLETED' : 'IN_PROGRESS',
  }))
  returns('projectUnit.findMany', stored.map(({ workOrderNumber }) => ({ workOrderNumber, ordinal: 1, assembled: '2026-11-01' })))
  method('qmsWorkOrder.findMany').mockImplementation(async q => queryRows(stored, q))
  method('qmsWorkOrder.count').mockImplementation(async ({ where }) => stored.filter(r => matchesRow(r, where)).length)
  loadPlans.mockResolvedValue(new Map(Object.entries(samples).map(([wo, nodes]) => [wo, {
    status: wo === 'draft' ? 'DRAFT' : 'PUBLISHED', nodes,
    forecast: forecastPlan(nodes, '2026-12-01', today, new Set(), wo !== 'draft'),
  }])))
  const all = await listPlans(undefined, ctx, now, { withClosed: true })
  const page = await listPlansPage(undefined, ctx, now, { withClosed: true })
  expect(all.summary).toMatchObject({ total: 6, late: 1, risk: 4 })
  for (const list of [all, page]) {
    const row = (name: string) => list.rows.find(r => r.workOrderNumber === name)
    expect(row('late')).toMatchObject({ late: true, risk: true, delayDays: 2, sourceNodes: 0, upstreamNodes: 0 })
    expect(row('buffered')).toMatchObject({ late: false, risk: true, sourceNodes: 1, upstreamNodes: 1 })
    expect(row('upstream')).toMatchObject({ late: false, risk: true, sourceNodes: 0, upstreamNodes: 1 })
    expect(row('review')).toMatchObject({ late: false, risk: true, delayDays: null, sourceNodes: 0, upstreamNodes: 0, reviewNodes: 1 })
    for (const name of ['closed', 'draft', 'due']) expect(row(name)).toMatchObject({ late: false, risk: false })
  }
  const directory = (delivery: 'late' | 'risk') => listBoardDirectory(undefined, ctx, { page: 1, pageSize: 1, q: '', delivery, mine: '0' }, now)
  const late = await directory('late')
  expect(late.total).toBe(all.summary.late)
  expect(late.rows.map(r => r.workOrderNumber)).toEqual(['late'])
  const risk = await directory('risk')
  expect(risk.total).toBe(all.summary.risk)
  expect(risk.rows).toHaveLength(1)
  expect(risk.riskCount).toBe(4)
  expect(risk.focus).toMatchObject({ workOrderNumber: 'late', delayDays: 2, page: 2 })
  expect(late.focus).toMatchObject({ workOrderNumber: 'late', page: 1 })
  expect(risk.charts.totalTasks).toBe(7)
  expect(Object.fromEntries(risk.charts.statusBreakdown.map(r => [r.status, r.count]))).toEqual({ DONE: 2, ON_TRACK: 1, SOURCE: 1, UPSTREAM: 2, REVIEW: 1 })
})
