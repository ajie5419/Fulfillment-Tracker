/**
 * 在真实 MySQL 上核对月卡、周明细和工作台的合同交期口径，以及独立的计划日、实际完成日。
 * 运行：TEST_DATABASE_URL=mysql://…/fulfillment_test pnpm test:integration
 */
import { execFileSync } from 'node:child_process'
import type { PrismaClient } from '@prisma/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getTestDatabaseUrl } from '../helpers/test-database'

const DB = getTestDatabaseUrl(process.env.TEST_DATABASE_URL)

describe.skipIf(!DB)('项目日历', () => {
  let db: PrismaClient
  let cal: typeof import('../../server/services/calendar/calendar')
  let plan: typeof import('../../server/services/plan/plan')
  const NOW = new Date('2026-10-21T04:00:00.000Z')
  const D = (s: string) => new Date(`${s}T00:00:00.000Z`)

  async function clean() {
    await db.reminder.deleteMany()
    await db.alert.deleteMany()
    await db.todo.deleteMany()
    await db.planChangeLog.deleteMany()
    await db.planNode.deleteMany()
    await db.workOrderPlan.deleteMany()
    await db.qmsWorkOrder.deleteMany()
  }

  beforeAll(async () => {
    execFileSync('npx', ['prisma', 'migrate', 'deploy'], { env: { ...process.env, DATABASE_URL: DB }, stdio: 'ignore' })
    process.env.DATABASE_URL = DB
    cal = await import('../../server/services/calendar/calendar')
    plan = await import('../../server/services/plan/plan')
    db = (await import('../../server/utils/prisma')).prisma
    await clean()
    const wo = (no: string, quantity: number, delivery: string, extra: { status?: string; isDeleted?: boolean } = {}) => ({
      workOrderNumber: no,
      customerName: `客户${no}`,
      projectName: `项目${no}`,
      quantity,
      deliveryDate: D(delivery),
      status: extra.status ?? 'IN_PROGRESS',
      isDeleted: extra.isDeleted ?? false,
      updatedAt: NOW,
    })
    await db.qmsWorkOrder.createMany({
      data: [
        wo('C-A', 2, '2026-10-22'), // 已过发运计划日 10-20，尚未过合同交期
        wo('C-B', 3, '2026-11-10'), // 11 月合同，发运计划 10-28，10-15 提前完成
        wo('C-C', 1, '2026-10-30'), // 草稿 → 按 QMS 交期
        wo('C-D', 5, '2026-11-16'),
        wo('C-E', 4, '2026-10-25', { status: 'CANCELLED' }),
        wo('C-F', 4, '2026-10-25', { isDeleted: true }),
        wo('C-G', 6, '2026-12-20', { status: 'COMPLETED' }), // 已发布：发运 12-10 没点完成，但 QMS 已完工 → 已完成
        wo('C-H', 7, '2026-12-15', { status: 'COMPLETED' }), // 已完工，无总计划和实际完工日
        wo('C-I', 5, '2026-09-18'), // 上月合同，进行中，尚未排计划
        wo('C-J', 0, '2026-09-22'), // 数量缺失，合同在 9 月，计划在 10 月
      ],
    })
    await db.workOrderPlan.createMany({
      data: [
        { workOrderNumber: 'C-A', status: 'PUBLISHED', publishedAt: NOW },
        { workOrderNumber: 'C-B', status: 'PUBLISHED', publishedAt: NOW },
        { workOrderNumber: 'C-C', status: 'DRAFT' },
        { workOrderNumber: 'C-G', status: 'PUBLISHED', publishedAt: NOW },
        { workOrderNumber: 'C-J', status: 'PUBLISHED', publishedAt: NOW },
      ],
    })
    const node = (id: string, workOrderNumber: string, seq: number, name: string, dept: 'TECH' | 'PROJECT', planDate: string) => ({ id, workOrderNumber, seq, name, dept, planDate: D(planDate), baselineDate: D(planDate) })
    await db.planNode.createMany({
      data: [
        node('n-a1', 'C-A', 1, '设计出图', 'TECH', '2026-10-05'),
        node('n-a2', 'C-A', 2, '发运', 'PROJECT', '2026-10-20'),
        node('n-b1', 'C-B', 1, '发运', 'PROJECT', '2026-10-28'),
        node('n-c1', 'C-C', 1, '发运', 'PROJECT', '2026-10-29'),
        node('n-g1', 'C-G', 1, '发运', 'PROJECT', '2026-12-10'),
        node('n-j1', 'C-J', 1, '发运', 'PROJECT', '2026-10-23'),
      ],
    })
    await plan.completeNode('n-a1', D('2026-10-04'), 'u-test', NOW)
    await plan.completeNode('n-b1', D('2026-10-15'), 'u-test', NOW)
  })

  afterAll(async () => {
    if (db) await clean()
  })

  it('月卡及明细按合同交期归月，计划和实际完成独立统计', async () => {
    const r = await cal.getCalendar('month', '2026-10-09', NOW)
    expect(r.period).toMatchObject({ start: '2026-10-01', end: '2026-10-31' })
    expect(r.summary.contractDue).toEqual({ orders: 2, units: 3 }) // A、C；排除已取消的 E 和已删除的 F
    expect(r.summary.contractCompleted).toEqual({ orders: 0, units: 0 })
    expect(r.summary.planned).toEqual({ orders: 4, units: 6 }) // A 2 + B 3 + C 1 + J 0
    expect(r.summary.actual).toEqual({ orders: 1, units: 3 }) // B 的实际完工在 10 月
    expect(r.summary.overdue).toEqual({ orders: 0, units: 0 })
    expect(r.summary.missingQuantity).toBe(0)
    expect(r.summary.noPlan).toEqual({ orders: 1, units: 1 }) // C
    expect(r.completions.map((c) => [c.workOrderNumber, c.displayDay, c.state])).toEqual([
      ['C-A', '2026-10-22', 'PENDING'],
      ['C-C', '2026-10-30', 'NO_PLAN'],
    ])
    expect(r.completions.find((c) => c.workOrderNumber === 'C-C')!.planDay).toBe('2026-10-30') // 草稿不用节点日，用 QMS 交期
    expect(r.trend).toHaveLength(6)
    expect(r.trend[2]!.period.start).toBe('2026-10-01')
    expect(r.trend[2]!.summary).toEqual(r.summary)
    expect(r.trend[3]!.summary.contractDue).toEqual({ orders: 2, units: 8 }) // 11 月：B、D
    expect(r.trend[3]!.summary.planned).toEqual({ orders: 1, units: 5 })
  })

  it('月接口提供周入口所需的跨月明细，月度汇总仅计本月合同', async () => {
    const r = await cal.getCalendar('month', '2026-11-05', NOW)
    expect(r.period).toMatchObject({ start: '2026-11-01', end: '2026-11-30' })
    // C 供 10-26 至 11-01 的整周入口使用。提前完成的 B 仍归入 11 月 10 日。
    expect(r.completions.map((c) => c.workOrderNumber)).toEqual(['C-C', 'C-B', 'C-D'])
    expect(r.completions.find((c) => c.workOrderNumber === 'C-B')).toMatchObject({
      displayDay: '2026-11-10', deliveryDay: '2026-11-10', actualDay: '2026-10-15', state: 'DONE',
    })
    expect(r.summary.contractDue).toEqual({ orders: 2, units: 8 })
    expect(r.summary.contractCompleted).toEqual({ orders: 1, units: 3 })
    expect(r.summary.actual).toEqual({ orders: 0, units: 0 })
    expect(r.summary.planned).toEqual({ orders: 1, units: 5 }) // 只算 11 月的 D
  })

  it('周视图：按周一到周日', async () => {
    const r = await cal.getCalendar('week', null, NOW)
    expect(r.period).toMatchObject({ start: '2026-10-19', end: '2026-10-25' })
    expect(r.summary.planned).toEqual({ orders: 2, units: 2 }) // A、J
    expect(r.summary.contractDue).toEqual({ orders: 1, units: 2 })
    expect(r.completions.map((c) => c.workOrderNumber)).toEqual(['C-A'])
  })

  it('跨月后逾期工单和缺数量提示仍留在原合同月份', async () => {
    const later = D('2026-12-03')
    const september = await cal.getCalendar('month', '2026-09-01', later)
    expect(september.summary.contractDue).toEqual({ orders: 2, units: 5 })
    expect(september.summary.overdue).toEqual({ orders: 2, units: 5 })
    expect(september.summary.missingQuantity).toBe(1)
    expect(september.completions.map((c) => [c.workOrderNumber, c.displayDay, c.state])).toEqual([
      ['C-I', '2026-09-18', 'OVERDUE'],
      ['C-J', '2026-09-22', 'OVERDUE'],
    ])
    const december = await cal.getCalendar('month', '2026-12-01', later)
    expect(december.summary.contractDue).toEqual({ orders: 2, units: 13 })
    expect(december.summary.overdue).toEqual({ orders: 0, units: 0 })
  })

  it('QMS 已完工的工单按合同交期显示，有无总计划均不推断实际完工日', async () => {
    const r = await cal.getCalendar('month', '2026-12-01', NOW)
    expect(r.completions.map((c) => [c.workOrderNumber, c.displayDay, c.state, c.actualDay])).toEqual([
      ['C-H', '2026-12-15', 'DONE', null],
      ['C-G', '2026-12-20', 'DONE', null],
    ])
    expect(r.summary.contractDue).toEqual({ orders: 2, units: 13 })
    expect(r.summary.contractCompleted).toEqual({ orders: 2, units: 13 })
    expect(r.summary.planned).toEqual({ orders: 2, units: 13 })
    expect(r.summary.noPlan).toEqual({ orders: 1, units: 7 }) // H 的 QMS 状态和有无总计划分别记录
    expect(r.summary.actual).toEqual({ orders: 0, units: 0 })
    expect(r.summary.overdue).toEqual({ orders: 0, units: 0 })
  })

  it('工作台卡片：本周 / 下周 / 本月', async () => {
    const r = await cal.getCalendarSummary(NOW)
    const by = Object.fromEntries(r.items.map((i) => [i.key, i.summary]))
    expect(by.thisWeek!.planned.units).toBe(2)
    expect(by.nextWeek!.planned).toEqual({ orders: 2, units: 4 }) // B 10-28、C 10-30
    expect(by.thisMonth!.actual.units).toBe(3)
    expect(by.thisWeek!.contractDue).toEqual({ orders: 1, units: 2 })
    expect(by.nextWeek!.contractDue).toEqual({ orders: 1, units: 1 })
    expect(by.thisMonth!.contractDue).toEqual({ orders: 2, units: 3 })
  })
})
