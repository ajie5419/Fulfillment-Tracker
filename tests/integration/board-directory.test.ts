import type { PrismaClient } from '@prisma/client'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { getTestDatabaseUrl } from '../helpers/test-database'
import { boardDetailQuery, boardFollowQuery, weeklyQuery } from '../../shared/board-directory-query'
import { DIRECTORY_PAGE_SIZE } from '../../shared/board-directory'
import type { RoleContext } from '../../server/services/auth/permissions'

const url = getTestDatabaseUrl(process.env.TEST_DATABASE_URL)
describe.skipIf(!url)('项目总览目录', () => {
  const prefix = 'T-BOARD-DIR-'
  const nos = Array.from({ length: 113 }, (_, i) => prefix + String(i).padStart(3, '0'))
  const now = new Date('2040-05-01T12:00:00Z')
  const scope = nos.slice(0, -1)
  const ctx: RoleContext = { userId: 'directory-pm', isAdmin: false, roles: [], deptHeadOf: [], businessDept: null, pmOf: new Set([nos[109]!, nos[112]!]) }
  const options = { page: 1, pageSize: DIRECTORY_PAGE_SIZE, q: '', delivery: 'all', mine: '0' } as const
  let db: PrismaClient
  let directory: typeof import('../../server/services/plan/list').listBoardDirectory
  const where = { workOrderNumber: { in: nos } }
  async function clean() {
    await db.projectUnit.deleteMany({ where })
    await db.planNode.deleteMany({ where })
    await db.workOrderPlan.deleteMany({ where })
    await db.qmsWorkOrder.deleteMany({ where })
  }
  beforeAll(async () => {
    process.env.DATABASE_URL = url
    db = (await import('../../server/utils/prisma')).prisma
    directory = (await import('../../server/services/plan/list')).listBoardDirectory
    await clean()
    await db.qmsWorkOrder.createMany({ data: nos.map((workOrderNumber, i) => ({
      workOrderNumber, customerName: i >= 100 ? '目标客户' : '普通客户', projectName: '目录验证 ' + i,
      quantity: 1, deliveryDate: new Date(i === 109 ? '2040-05-15' : '2040-05-16'), status: i === 110 ? 'COMPLETED' : 'IN_PROGRESS', isDeleted: i === 111, updatedAt: now,
    })) })
    // Provide execution evidence for pagination independently of QMS status.
    await db.projectUnit.createMany({ data: nos.map(workOrderNumber => ({ workOrderNumber, ordinal: 1, assembled: '2040-04-29' })) })
    for (const i of [0, 107, 108]) {
      const workOrderNumber = nos[i]!
      await db.workOrderPlan.create({ data: { workOrderNumber, status: i === 0 ? 'DRAFT' : 'PUBLISHED' } })
      if (i === 108) {
        // 按主线顺序建 3 个节点（补齐 startDate 避免 MISSING_START 冲突，1 个已完成、2 个未完成，末节点发运晚 6 天）
        await db.planNode.createMany({ data: [
          { workOrderNumber, seq: 1, name: '备料', dept: 'PURCHASE', startDate: new Date('2040-04-28'), planDate: new Date('2040-05-10'), manualDoneAt: now, actualDate: new Date('2040-04-30') },
          { workOrderNumber, seq: 2, name: '组装', dept: 'PRODUCTION', startDate: new Date('2040-05-11'), planDate: new Date('2040-05-18') },
          { workOrderNumber, seq: 3, name: '发运', dept: 'PROJECT', startDate: new Date('2040-05-19'), planDate: new Date('2040-05-22') },
        ] })
      } else {
        await db.planNode.create({ data: { workOrderNumber, seq: 1, name: '发运', dept: 'PROJECT', planDate: new Date('2040-05-22') } })
      }
    }
  })
  afterAll(async () => { if (db) { await clean(); await db.$disconnect() } })
  it('分页不漏单并在服务端组合搜索、交期和负责人范围', async () => {
    const first = await directory(scope, ctx, options, now)
    const last = await directory(scope, ctx, { ...options, page: 10 }, now)
    expect(first.total).toBe(110)
    expect(first.rows).toHaveLength(DIRECTORY_PAGE_SIZE)
    expect(last.rows).toHaveLength(2)
    // 图表统计覆盖全量筛选结果（不限于当前页），按未完成任务数降序
    expect(first.charts.unfinishedProjects.map(p => [p.workOrderNumber, p.unfinished])).toEqual([
      [nos[108], 2],
      [nos[0], 1],
      [nos[107], 1],
    ])
    expect(first.focus).toMatchObject({ workOrderNumber: nos[107], page: Math.ceil(109 / DIRECTORY_PAGE_SIZE) })
    expect(first.riskCount).toBe(2)
    expect(first.charts.totalTasks).toBe(5)
    expect(first.charts.doneTasks).toBe(1)
    const mine = await directory(scope, ctx, { ...options, delivery: 'soon', q: '目标客户', mine: '1' }, now)
    expect(mine.rows.map(r => r.workOrderNumber)).toEqual([nos[109]])
    expect(mine.rows[0]?.dueSoon).toBe(true)
    expect(mine.focus).toBeNull()
    expect(mine.riskCount).toBe(0)
    expect(mine.available).toBe(110)
    expect(mine.charts.totalTasks).toBe(0)
    expect(mine.charts.unfinishedProjects).toEqual([])
    expect((await directory([], ctx, options, now)).available).toBe(0)
  })
  it('先对完整范围判断预计拖期，再分页；草稿不参与', async () => {
    const result = await directory(scope, ctx, { ...options, delivery: 'late', pageSize: 1, page: 2 }, now)
    expect(result.total).toBe(2)
    expect(result.rows.map(r => r.workOrderNumber)).toEqual([nos[108]])
    expect(result.rows[0]?.delayDays).toBe(6)
    expect(result.charts.unfinishedProjects.map(p => [p.workOrderNumber, p.unfinished])).toEqual([
      [nos[108], 2],
      [nos[107], 1],
    ])
    expect(result.charts.totalTasks).toBe(4)
    expect(result.charts.doneTasks).toBe(1)
  })

  it('项目筛选只预测选中工单，保留完整候选；权限、目录条件和交期风险不能被项目参数绕过', async () => {
    const { boardWeekly } = await import('../../server/services/plan/weekly')
    const { listBoardFollow } = await import('../../server/services/plan/board-follow')
    const plan = await import('../../server/services/plan/plan')
    const project = nos[108]!
    const manager = 'trial-manager'
    const read = (filters: Record<string, unknown>) => boardWeekly(scope, ctx, weeklyQuery.parse(filters), now)
    const forecast = vi.spyOn(plan, 'loadPlans')
    const loaded = () => forecast.mock.calls.flatMap(([filter]) => filter.workOrderNumbers ?? [])
    try {
      await db.workOrderExt.create({ data: { workOrderNumber: project, projectManagerId: manager } })
      const report = await read({ manager })
      expect(loaded()).toEqual([project])
      expect(report.projects).toHaveLength(110)
      expect(report.projectRows.map(p => p.wo)).toEqual([project])
      expect(report.summary).toMatchObject({ projects: 1, total: 3, done: 1 })
      forecast.mockClear()
      const single = await read({ project: nos[0] })
      expect(loaded()).toEqual([nos[0]])
      expect(single.departments.map(d => d.id)).toContain('PURCHASE')
      expect(single.managers.map(m => m.id)).toContain(manager)
      forecast.mockClear()
      const follow = await listBoardFollow(scope, ctx, boardFollowQuery.parse({ project }), now)
      expect(loaded()).toEqual([project])
      expect(follow.projects).toHaveLength(110)
      expect(follow.rows.every(r => r.project.id === project)).toBe(true)
      forecast.mockClear()
      for (const filters of [{ project: nos[112] }, { project, q: '不存在' }, { project, mine: '1' },
        { project: nos[0], manager }, { project, delivery: 'soon' }]) {
        expect((await read(filters)).summary.projects).toBe(0)
      }
      expect(loaded()).toEqual([])
      const late = await read({ project: nos[0], delivery: 'late' })
      expect(late.projects.map(p => p.id)).toEqual([nos[107], project])
      expect(late.total).toBe(0)
      expect((await read({ project, delivery: 'risk' })).summary.projects).toBe(1)
    } finally {
      forecast.mockRestore()
      await db.workOrderExt.deleteMany({ where: { workOrderNumber: project } })
    }
  })

  it('周报以工厂自然周分开统计计划与实绩，延误按可见 W9 周期，先筛选再分页', async () => {
    const { boardWeekly } = await import('../../server/services/plan/weekly')
    const wo = nos[109]!
    const where = { workOrderNumber: wo }
    const input = [wo, nos[0]!, nos[110]!, nos[111]!]
    const read = (filters = {}, actor = ctx) => boardWeekly(input, actor, weeklyQuery.parse(filters), now)
    const before = new Date('2040-04-29T15:59:59Z')
    const monday = new Date('2040-04-29T16:00:00Z')
    const ids: string[] = []
    try {
      await db.workOrderExt.create({ data: { ...where, projectManagerId: ctx.userId } })
      await db.workOrderPlan.create({ data: { ...where, status: 'PUBLISHED', publishedAt: before } })
      const base = { ...where, customDeps: true, dept: 'TECH' as const, startDate: new Date('2040-04-10') }
      const n = await db.planNode.create({ data: { ...base, seq: 1, name: '跨周补做', planDate: new Date('2040-04-29'), manualDoneAt: now, actualDate: new Date('2040-04-30') } })
      await db.planNode.createMany({ data: [
        { ...base, seq: 2, name: '周一', planDate: new Date('2040-04-30'), manualDoneAt: now, actualDate: new Date('2040-05-01') },
        { ...base, seq: 3, name: '周日', planDate: new Date('2040-05-06'), dept: 'PROJECT' },
        { ...base, seq: 4, name: '下周一', planDate: new Date('2040-05-07') },
        { ...base, seq: 5, name: '下周日', planDate: new Date('2040-05-13') },
        { ...base, seq: 6, name: '下下周', planDate: new Date('2040-05-14') },
      ] })
      const alert = { rule: 'W9' as const, level: 'YELLOW' as const, levelAt: monday, refId: n.id, refType: 'planNode' }
      for (const data of [
        { ...alert, firstAt: monday, status: 'CLEARED' as const, updatedAt: now },
        { ...alert, firstAt: before, status: 'CLEARED' as const, updatedAt: monday, refType: 'plan', refId: wo },
        { ...alert, firstAt: before, status: 'CLEARED' as const, updatedAt: before },
        { ...alert, firstAt: now, refType: 'planConfirm' },
      ]) ids.push((await db.alert.create({ data })).id)
      const all = await read()
      expect(all.summary).toMatchObject({ projects: 2, total: 7, done: 2, draft: 1, planned: 2, met: 1, completed: 2, next: 2, added: 1, cleared: 2 })
      expect(all.summary.total).toEqual((await directory(input, ctx, options, now)).charts.totalTasks)
      expect((await read({ project: wo, section: 'planned', page: 2, pageSize: 1 })).details[0]?.title).toContain('周日')
      expect((await read({ section: 'completed' })).details.map(d => d.day)).toEqual(['2040-04-30', '2040-05-01'])
      expect((await read({ section: 'next', manager: ctx.userId })).details.map(d => d.day)).toEqual(['2040-05-07', '2040-05-13'])
      expect((await read({ dept: 'TECH', mine: '1' })).summary).toMatchObject({ projects: 1, total: 5, planned: 1, cleared: 1 })
      expect((await read({ section: 'added' })).details[0]).toMatchObject({ node: n.id, day: '2040-04-30' })
      expect((await read({ section: 'cleared' }, { ...ctx, userId: 'unrelated', pmOf: new Set() })).total).toBe(0)
      expect((await read({ manager: 'unknown' })).summary.projects).toBe(0)
      expect((await read({ section: 'coordinate' })).coordination.some(row => row.kinds.includes('UNSPLIT'))).toBe(true)
      expect((await boardWeekly([], ctx, weeklyQuery.parse({ project: wo }), now))).toMatchObject({ projects: [], managers: [], departments: [], total: 0 })
    } finally {
      await db.alert.deleteMany({ where: { id: { in: ids } } })
      await db.planNode.deleteMany({ where })
      await db.workOrderPlan.deleteMany({ where })
      await db.workOrderExt.deleteMany({ where })
    }
  })

  it('跟进清单按对象去重，七天含今天，按责任范围筛异常，筛选和排序先于分页', async () => {
    const { listBoardFollow } = await import('../../server/services/plan/board-follow')
    const wo = nos[109]!
    const other = nos[104]!
    const read = (filters = {}) => listBoardFollow([wo, other, nos[0]!, nos[110]!], ctx, boardFollowQuery.parse(filters), now)
    const base = { workOrderNumber: wo, dept: 'TECH' as const, customDeps: true }
    const issue = { description: '超期问题', category: 'OTHER' as const, source: 'MANUAL' as const, status: 'ACCEPTED' as const,
      dueDate: new Date('2040-04-25'), createdAt: new Date('2040-04-20'), workOrderNumber: other, reporterId: 'someone-else' }
    const orders = { workOrderNumber: { in: [wo, nos[110]!] } }
    try {
      await db.workOrderExt.create({ data: { workOrderNumber: wo, projectManagerId: ctx.userId } })
      await db.workOrderPlan.createMany({ data: [wo, nos[110]!].map(workOrderNumber => ({ workOrderNumber, status: 'PUBLISHED', publishedAt: now })) })
      await db.planNode.createMany({ data: [
        { ...base, seq: 1, name: '今天', planDate: new Date('2040-05-01'), confirmStatus: 'PENDING' },
        { ...base, seq: 2, name: '第七天', planDate: new Date('2040-05-07') },
        { ...base, seq: 3, name: '第八天', planDate: new Date('2040-05-08') },
        { ...base, seq: 4, name: '已完', planDate: new Date('2040-05-02'), manualDoneAt: now, actualDate: now },
        { ...base, seq: 5, name: '发运', planDate: new Date('2040-05-20') },
        { ...base, seq: 1, workOrderNumber: nos[110]!, name: '已关闭', planDate: new Date('2040-05-01') },
      ] })
      const node = await db.planNode.create({ data: { ...base, seq: 0, name: '源头', planDate: new Date('2040-04-26') } })
      await db.planTask.createMany({ data: ['甲', '乙'].map(name => ({ workOrderNumber: wo, planNodeId: node.id, ownerId: 'worker', name, planDate: node.planDate })) })
      await db.issue.createMany({ data: [
        { ...issue, issueNo: prefix + 'allowed', responsibleUserId: ctx.userId },
        { ...issue, issueNo: prefix + 'hidden', responsibleUserId: 'hidden-owner' },
        { ...issue, issueNo: prefix + 'closed', responsibleUserId: ctx.userId, status: 'CLOSED' },
      ] })
      const all = await read()
      expect(all.counts).toEqual({ LATE: 1, SOURCE: 1, DUE: 2, PENDING: 1, UNSPLIT: 4, ISSUE: 1, REVIEW: 0 })
      expect(all.total).toBe(7)
      expect(all.rows.map(r => r.priority)).toEqual([0, 0, 0, 1, 1, 1, 1])
      expect(all.rows.find(r => r.title.endsWith('今天'))?.kinds).toEqual(['DUE', 'UNSPLIT', 'PENDING'])
      expect(all.rows.find(r => r.target === 'order')?.owners[0]?.id).toBe(ctx.userId)
      expect(all.rows.find(r => r.id === node.id)?.owners).toHaveLength(1)
      expect(JSON.stringify(all)).not.toContain('hidden-owner')
      expect((await read({ mine: '1' })).counts.ISSUE).toBe(0)
      expect((await read({ project: other })).total).toBe(1)
      expect((await read({ owner: 'worker', dept: 'TECH' })).rows.map(r => r.id)).toEqual([node.id])
      const page = await read({ kind: 'DUE', sort: 'date', pageSize: 1, page: 2 })
      expect(page.total).toBe(2)
      expect(page.rows[0]?.date).toBe('2040-05-07')
      expect((await read({ sort: 'delay', pageSize: 1 })).rows[0]?.target).toBe('issue')
      await db.planNode.update({ where: { id: node.id }, data: { startDate: new Date('2040-05-01') } })
      const review = await read({ kind: 'REVIEW' })
      expect(review.counts).toMatchObject({ LATE: 0, SOURCE: 0, REVIEW: 1 })
      expect(review.rows[0]?.reason).toContain('晚于计划完成')
    } finally {
      await db.issue.deleteMany({ where: { issueNo: { startsWith: prefix } } })
      await db.planNode.deleteMany({ where: orders })
      await db.workOrderPlan.deleteMany({ where: orders })
      await db.workOrderExt.deleteMany({ where: { workOrderNumber: wo } })
    }
  })

  it('图表明细覆盖全部目录页，沿用筛选和权限，草稿单列、已完成不计入排行', async () => {
    const { listBoardTasks } = await import('../../server/services/plan/board-tasks')
    const read = (values: Record<string, unknown>) => listBoardTasks(scope, ctx, boardDetailQuery.parse(values), now)
    const { charts } = await directory(scope, ctx, options, now)
    for (const segment of charts.statusBreakdown) {
      const result = await read({ kind: segment.status })
      expect(result.total).toBe(segment.count)
      expect(result.rows.every(row => row.status === segment.status)).toBe(true)
    }
    const draft = await read({ kind: 'DRAFT' })
    expect(draft.rows[0]).toMatchObject({ workOrderNumber: nos[0], expectedDate: null, delayDays: 0 })
    const bar = { kind: 'UNFINISHED', project: nos[108], pageSize: 1 }
    const first = await read(bar)
    expect(first.total).toBe(2)
    expect(first.rows.map(r => r.name)).toEqual(['组装'])
    expect((await read({ ...bar, page: 2 })).rows.map(r => r.name)).toEqual(['发运'])
    expect((await read({ ...bar, dept: 'PROJECT' })).total).toBe(1)
    expect((await read({ ...bar, mine: '1' })).total).toBe(0)
    expect((await read({ ...bar, q: '普通客户' })).total).toBe(0)
    expect((await read({ ...bar, delivery: 'soon' })).total).toBe(0)
    expect((await read({ ...bar, delivery: 'late' })).total).toBe(2)
    const hidden = await listBoardTasks([nos[0]!], ctx, boardDetailQuery.parse(bar), now)
    expect(hidden).toMatchObject({ total: 0, rows: [], owners: [], projects: [] })
  })

  it('排队和历史工序在电脑端定位完整工序链，手机端回到节点，进行中的工序仍能直接打开', async () => {
    const { listBoardTasks } = await import('../../server/services/plan/board-tasks')
    const workOrderNumber = nos[105]!
    const part = await db.part.create({ data: { workOrderNumber, name: '工件' } })
    try {
      await db.workOrderPlan.create({ data: { workOrderNumber, status: 'PUBLISHED', publishedAt: now } })
      const node = await db.planNode.create({ data: { workOrderNumber, name: '加工', seq: 1, dept: 'PRODUCTION', planDate: new Date('2040-05-10') } })
      const common = { partId: part.id, planNodeId: node.id, processId: 'process', mode: 'SELF' as const }
      const old = await db.routeStep.create({ data: { ...common, seq: 1, status: 'DONE', finishedAt: new Date('2040-04-01') } })
      const active = await db.routeStep.create({ data: { ...common, seq: 2, status: 'IN_PROGRESS' } })
      const queued = await db.routeStep.create({ data: { ...common, seq: 3, status: 'PENDING' } })
      const query = boardDetailQuery.parse({ kind: 'UNFINISHED', project: workOrderNumber })
      const result = await listBoardTasks([workOrderNumber], ctx, query, now)
      const row = result.rows[0]
      expect(row?.link).toContain('node=' + node.id)
      for (const step of [queued, old, active]) {
        const record = row?.records.find(r => r.id === step.id)
        expect(record?.link).toBe('/parts?wo=' + workOrderNumber + '&part=' + part.id + '&step=' + step.id)
        if (step === active) expect(record?.mobileLink).toContain('stepId=' + step.id)
        else expect(record?.mobileLink).toBeNull()
      }
    } finally {
      await db.routeStep.deleteMany({ where: { partId: part.id } })
      await db.part.delete({ where: { id: part.id } })
      await db.planNode.deleteMany({ where: { workOrderNumber } })
      await db.workOrderPlan.deleteMany({ where: { workOrderNumber } })
    }
  })

  it('节点延误被交期余量吸收，日期冲突转待核实，真正超出合同日才进入预计拖期', async () => {
    const { listPlans } = await import('../../server/services/plan/list')
    const { getPlan } = await import('../../server/services/plan/plan')
    const { getWorkOrderDetail } = await import('../../server/services/workorder/detail')
    const workOrderNumber = nos[106]!
    const only = [workOrderNumber]
    const base = { workOrderNumber, dept: 'PRODUCTION' as const }
    await db.workOrderPlan.create({ data: { workOrderNumber, status: 'PUBLISHED', publishedAt: now } })
    try {
      const parent = await db.planNode.create({ data: { ...base, name: '生产', seq: 1, planDate: new Date('2040-05-10') } })
      const a = await db.planNode.create({ data: { ...base, name: '下料', parentId: parent.id, seq: 1, planDate: new Date('2040-04-29') } })
      const b = await db.planNode.create({ data: {
        ...base, name: '焊接', parentId: parent.id, seq: 2, startDate: new Date('2040-04-30'), planDate: parent.planDate,
        customDeps: true, preds: { create: { predId: a.id } },
      } })
      async function check(upstream: number, review: number, days: number | null) {
        const expected = { sourceNodes: 1, upstreamNodes: upstream, reviewNodes: review, delayedNodes: 1 + upstream }
        const list = await listPlans(only, ctx, now)
        const late = days != null && days > 0
        expect(list.summary).toMatchObject({ late: Number(late), risk: 1 })
        expect(list.rows[0]).toMatchObject({ ...expected, delayDays: days })
        const risk = await directory(only, ctx, { ...options, delivery: 'risk' }, now)
        expect(risk.rows).toMatchObject([{ ...expected, delayDays: days }])
        expect(risk.charts.totalTasks).toBe(2)
        const { listBoardTasks } = await import('../../server/services/plan/board-tasks')
        for (const segment of risk.charts.statusBreakdown) {
          const result = await listBoardTasks(only, ctx, boardDetailQuery.parse({ delivery: 'risk', kind: segment.status }), now)
          expect(result.total).toBe(segment.count)
          if (segment.status === 'UPSTREAM') expect(result.rows[0]?.pushedBy).toBe('下料')
          if (segment.status === 'REVIEW') expect(result.rows[0]?.conflicts.length).toBeGreaterThan(0)
        }
        expect((await directory(only, ctx, { ...options, delivery: 'late' }, now)).total).toBe(Number(late))
        expect(await getPlan(workOrderNumber, ctx, now)).toMatchObject({ ...expected, deliveryDelayDays: days })
        const detail = await getWorkOrderDetail(workOrderNumber, ctx, ctx, only, now)
        expect(detail?.progress).toMatchObject({ total: 2, source: 1, upstream, review })
        expect(detail?.nodes.filter(n => n.counted).map(n => n.id)).toEqual([a.id, b.id])
      }
      await check(1, 0, -4)
      await db.planNode.update({ where: { id: b.id }, data: { startDate: null } })
      await check(0, 1, null)
      await db.planNode.update({ where: { id: b.id }, data: { startDate: new Date('2040-04-30'), planDate: new Date('2040-05-16') } })
      await check(1, 0, 2)
    } finally {
      await db.planNode.deleteMany({ where: { workOrderNumber } })
      await db.workOrderPlan.deleteMany({ where: { workOrderNumber } })
    }
  })

  it('同一工单的总览、计划列表、分页明细和独立工单详情随父节点直接任务同步更新', async () => {
    const { listPlans, listPlansPage } = await import('../../server/services/plan/list')
    const { getWorkOrderDetail } = await import('../../server/services/workorder/detail')
    const workOrderNumber = nos[112]! // 独立于上面的目录筛选范围
    const only = [workOrderNumber]
    const base = { workOrderNumber, dept: 'PRODUCTION' as const, startDate: new Date('2040-04-28'), planDate: new Date('2040-05-10') }
    await db.workOrderPlan.create({ data: { workOrderNumber, status: 'PUBLISHED', publishedAt: now } })
    const parent = await db.planNode.create({ data: { ...base, seq: 1, name: '生产' } })
    await db.planNode.createMany({ data: [
      { ...base, parentId: parent.id, seq: 1, name: '下料', manualDoneAt: now, actualDate: now },
      { ...base, parentId: parent.id, seq: 2, name: '焊接' },
    ] })

    async function checkProgress(total: number, pct: number) {
      const board = await directory(only, ctx, options, now)
      expect(board.charts).toMatchObject({ totalTasks: total, doneTasks: 1, unfinishedTasks: total - 1 })
      const all = await listPlans(only, ctx, now)
      const page = await listPlansPage(only, ctx, now, { page: 1, pageSize: 1 })
      for (const result of [all, page]) {
        expect(result.rows[0]).toMatchObject({ workOrderNumber, nodeCount: total, doneNodes: 1 })
      }
      const detail = await getWorkOrderDetail(workOrderNumber, ctx, ctx, only, now)
      expect(detail?.progress).toMatchObject({ total, done: 1, pct, onTrack: total - 1, source: 0, upstream: 0, review: 0 })
      expect(detail?.nodes).toHaveLength(3)
    }
    await checkProgress(2, 50)
    await db.planTask.create({ data: { workOrderNumber, planNodeId: parent.id, name: '生产复核', ownerId: ctx.userId, planDate: base.planDate } })
    await checkProgress(3, 33)
    await db.planTask.create({ data: { workOrderNumber, planNodeId: parent.id, name: '复核二', ownerId: 'second', planDate: base.planDate } })
    const { listBoardTasks } = await import('../../server/services/plan/board-tasks')
    const result = await listBoardTasks(only, ctx, boardDetailQuery.parse({ kind: 'ON_TRACK', owner: 'second' }), now)
    expect(result.total).toBe(1)
    expect(result.owners.map(o => o.id).sort()).toEqual([ctx.userId, 'second'])
    expect(result.rows[0]?.records).toHaveLength(2)
    expect(result.rows[0]?.link).toContain('node=' + parent.id)
  })
})
