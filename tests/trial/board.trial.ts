import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { getTestDatabaseUrl } from '../helpers/test-database'
import { boardDirectoryQuery, boardFollowQuery, weeklyQuery } from '../../shared/board-directory-query'
import type { RoleContext } from '../../server/services/auth/permissions'

const PROJECTS = 240
const NODES = 20
const MANAGERS = 12
const READERS = 6
const SAMPLES = 5
const INSERT_BATCH = 500

// 以正确性作为验收条件。耗时仅用于相同环境对照，不用固定毫秒阈值判断不同机器。
async function measure(name: string, run: () => Promise<void>) {
  await run()
  const samples = []
  for (let i = 0; i < SAMPLES; i++) {
    const start = performance.now()
    await run()
    samples.push(Math.round(performance.now() - start))
  }
  samples.sort((a, b) => a - b)
  console.info(name, { medianMs: samples[Math.floor(samples.length / 2)], samples })
}

it('大批量项目总览、跟进、周报及并发权限隔离', async () => {
  const url = getTestDatabaseUrl(process.env.TEST_DATABASE_URL)
  if (!url) throw new Error('试运行需要独立 MySQL TEST_DATABASE_URL')
  process.env.DATABASE_URL = url
  const { prisma: db } = await import('../../server/utils/prisma')
  const { listBoardDirectory } = await import('../../server/services/plan/list')
  const { listBoardFollow } = await import('../../server/services/plan/board-follow')
  const { boardWeekly } = await import('../../server/services/plan/weekly')
  const now = new Date('2040-05-01T04:00:00Z')
  const planDate = new Date('2040-05-03')
  const prefix = 'trial-' + randomUUID()
  const scope = Array.from({ length: PROJECTS }, (_, i) => prefix + '-' + i)
  const where = { workOrderNumber: { in: scope } }
  const manager = (i: number) => prefix + '-pm-' + i % MANAGERS
  const ctx: RoleContext = { userId: prefix, isAdmin: true, businessDept: null, pmOf: new Set(), deptHeadOf: [], roles: [] }
  const project = scope.at(-1)
  try {
    await db.qmsWorkOrder.createMany({ data: scope.map(workOrderNumber => ({
      workOrderNumber, projectName: '试运行', customerName: '模拟客户', status: 'IN_PROGRESS',
      updatedAt: now, deliveryDate: new Date('2040-05-31'), quantity: 1,
    })) })
    await db.workOrderExt.createMany({ data: scope.map((workOrderNumber, i) => ({ workOrderNumber, projectManagerId: manager(i) })) })
    await db.workOrderPlan.createMany({ data: scope.map(workOrderNumber => ({ workOrderNumber, status: 'PUBLISHED', publishedAt: now })) })
    const nodes = scope.flatMap(workOrderNumber => Array.from({ length: NODES }, (_, seq) => ({
      id: workOrderNumber + '-' + seq, workOrderNumber, seq, name: '节点' + seq, dept: 'TECH' as const,
      customDeps: true, startDate: new Date('2040-04-30'), planDate,
    })))
    for (let i = 0; i < nodes.length; i += INSERT_BATCH) {
      const batch = nodes.slice(i, i + INSERT_BATCH)
      await db.planNode.createMany({ data: batch })
      await db.planTask.createMany({ data: batch.map(n => ({
        workOrderNumber: n.workOrderNumber, planNodeId: n.id, name: '任务', ownerId: prefix, planDate,
        doneDate: n.seq === 0 ? now : null,
      })) })
    }
    await measure('目录全量', async () => {
      const result = await listBoardDirectory(scope, ctx, boardDirectoryQuery.parse({}), now)
      expect(result.charts.totalTasks).toBe(PROJECTS * NODES)
      expect(result.charts.doneTasks).toBe(PROJECTS)
    })
    await measure('周报全量', async () => {
      const report = await boardWeekly(scope, ctx, weeklyQuery.parse({}), now)
      expect(report.summary).toMatchObject({ projects: PROJECTS, planned: PROJECTS * NODES, completed: PROJECTS })
    })
    await measure('周报单项目', async () => {
      const report = await boardWeekly(scope, ctx, weeklyQuery.parse({ project }), now)
      expect(report.summary).toMatchObject({ projects: 1, total: NODES, done: 1 })
      expect(report.projects).toHaveLength(PROJECTS)
    })
    await measure('周报单经理', async () => {
      const report = await boardWeekly(scope, ctx, weeklyQuery.parse({ manager: manager(0) }), now)
      expect(report.summary.projects).toBe(PROJECTS / MANAGERS)
      expect(report.managers).toHaveLength(MANAGERS)
    })
    await measure('跟进单项目', async () => {
      const result = await listBoardFollow(scope, ctx, boardFollowQuery.parse({ project }), now)
      expect(result.total).toBe(NODES - 1)
      expect(result.projects).toHaveLength(PROJECTS)
    })
    await measure('并发周报', async () => {
      await Promise.all(Array.from({ length: READERS }, async (_, i) => {
        const mine = scope.filter((_, j) => manager(j) === manager(i))
        const actor = { ...ctx, userId: manager(i), isAdmin: false, pmOf: new Set(mine) }
        const report = await boardWeekly(mine, actor, weeklyQuery.parse({ project: mine[0] }), now)
        expect(report.projects.map(p => p.id).sort()).toEqual([...mine].sort())
        expect(report.projectRows.map(p => p.wo)).toEqual([mine[0]])
        expect(report.managers.map(m => m.id)).toEqual([actor.userId])
      }))
    })
  } finally {
    await db.planNode.deleteMany({ where })
    await db.workOrderPlan.deleteMany({ where })
    await db.workOrderExt.deleteMany({ where })
    await db.qmsWorkOrder.deleteMany({ where })
    await db.$disconnect()
  }
})
