import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PrismaClient } from '@prisma/client'
import type { RoleContext } from '../../server/services/auth/permissions'
import { getTestDatabaseUrl } from '../helpers/test-database'
import { addDays, parseDay } from '../../shared/dates'
import { classify } from '../../shared/lifecycle'
import { CONFIRM_PLAN_NODE } from '../../shared/todo-actions'
import { shanghaiDay } from '../../server/services/alerts/rules'

const DB = getTestDatabaseUrl(process.env.TEST_DATABASE_URL)

describe.skipIf(!DB)('plan kickoff auto-complete on publish (MySQL)', () => {
  let db: PrismaClient
  let plan: typeof import('../../server/services/plan/plan')
  let reviews: typeof import('../../server/services/projects/reviews')
  let projectCmd: typeof import('../../server/services/projects/commands')
  let verifyArchive: typeof import('../../server/services/projects/verify-archive')
  const woTpl = 'TEST-KICKOFF-TPL'
  const woFlag = 'TEST-KICKOFF-FLAG'
  const woDraft = 'TEST-DRAFT-DELETE'
  const woHist = 'TEST-DRAFT-HIST'
  const woArchAcc = 'TEST-VERIFY-ACC'
  const woArchShip = 'TEST-VERIFY-SHIP'
  const wos = [woTpl, woFlag, woDraft, woHist, woArchAcc, woArchShip]
  const plannerId = 'kickoff-planner'
  const leaderId = 'kickoff-leader'
  const techHeadId = 'kickoff-tech-head'
  const prodHeadId = 'kickoff-prod-head'

  const plannerCtx: RoleContext = {
    userId: plannerId,
    isAdmin: false,
    roles: [],
    deptHeadOf: [],
    businessDept: 'PROJECT',
    pmOf: new Set(wos),
    signers: { plannerId, leaderId },
  }
  const leaderCtx: RoleContext = {
    userId: leaderId,
    isAdmin: false,
    roles: ['PROJECT_DEPT_HEAD'],
    deptHeadOf: ['PROJECT'],
    businessDept: 'PROJECT',
    pmOf: new Set(),
    signers: { plannerId, leaderId },
  }

  async function clean() {
    const nodes = await db.planNode.findMany({ where: { workOrderNumber: { in: wos } }, select: { id: true } })
    if (nodes.length) {
      await db.todo.deleteMany({ where: { refType: 'planNode', refId: { in: nodes.map((n) => n.id) } } })
    }
    await db.projectUnit.deleteMany({ where: { workOrderNumber: { in: wos } } })
    await db.projectReview.deleteMany({ where: { workOrderNumber: { in: wos } } })
    await db.projectProfile.deleteMany({ where: { workOrderNumber: { in: wos } } })
    await db.planChangeLog.deleteMany({ where: { workOrderNumber: { in: wos } } })
    await db.planNode.deleteMany({ where: { workOrderNumber: { in: wos } } })
    await db.workOrderPlan.deleteMany({ where: { workOrderNumber: { in: wos } } })
    await db.qmsWorkOrder.deleteMany({ where: { workOrderNumber: { in: wos } } })
    await db.notifyRole.deleteMany({ where: { userId: { in: [leaderId, techHeadId, prodHeadId] } } })
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = DB
    plan = await import('../../server/services/plan/plan')
    reviews = await import('../../server/services/projects/reviews')
    projectCmd = await import('../../server/services/projects/commands')
    verifyArchive = await import('../../server/services/projects/verify-archive')
    db = (await import('../../server/utils/prisma')).prisma
    await clean()
    const delivery = parseDay(addDays(shanghaiDay(new Date()), 100))
    const pastDelivery = parseDay(addDays(shanghaiDay(new Date()), -10))
    for (const workOrderNumber of [woTpl, woFlag, woDraft, woHist]) {
      await db.qmsWorkOrder.create({
        data: { workOrderNumber, customerName: '开工通知自动完成回归', status: 'IN_PROGRESS', quantity: 1, deliveryDate: delivery, updatedAt: new Date() },
      })
    }
    for (const workOrderNumber of [woArchAcc, woArchShip]) {
      await db.qmsWorkOrder.create({
        data: { workOrderNumber, customerName: '待核实历史工单归档回归', status: 'COMPLETED', quantity: 2, deliveryDate: pastDelivery, updatedAt: new Date() },
      })
    }
    await db.notifyRole.createMany({
      data: [
        { userId: leaderId, role: 'PROJECT_DEPT_HEAD', department: null },
        { userId: techHeadId, role: 'DEPT_HEAD', department: 'TECH' },
        { userId: prodHeadId, role: 'DEPT_HEAD', department: 'PRODUCTION' },
      ],
    })
  })

  afterAll(async () => {
    if (!db) return
    try {
      await clean()
    } finally {
      await db.$disconnect()
    }
  })

  it('approving a template plan auto-completes 开工通知 without creating a confirm todo', async () => {
    const wo = woTpl
    await plan.generateFromTemplate(wo, 'plan-tpl-special-vehicle', plannerId)
    const before = await plan.getPlan(wo, plannerCtx)
    const kickoffDraft = before.nodes.find((n) => n.name === '开工通知')
    expect(kickoffDraft).toMatchObject({ completeOnPublish: true, done: false, confirmStatus: null })
    if (!kickoffDraft) throw new Error('expected kickoff node in template plan')

    // Submitting for approval does not complete 开工通知 yet.
    const proposed = await reviews.proposePlan(plannerCtx, { type: 'PUBLISH' }, wo)
    expect(proposed.pending).toBe(true)
    const pendingReview = await db.projectReview.findFirstOrThrow({ where: { workOrderNumber: wo, state: 'PENDING' } })
    expect((await plan.getPlan(wo, plannerCtx)).nodes.find((n) => n.id === kickoffDraft.id)?.done).toBe(false)

    // Leader approves -> plan publishes -> 开工通知 auto-confirms and auto-completes on the publish day.
    await projectCmd.projectCommand(leaderCtx, {
      workOrderNumber: wo,
      version: 0,
      action: { type: 'REVIEW', id: pendingReview.id, approve: true, comment: '同意发布' },
    })

    const today = shanghaiDay(new Date())
    const after = await plan.getPlan(wo, leaderCtx)
    const kickoff = after.nodes.find((n) => n.id === kickoffDraft.id)
    expect(kickoff).toMatchObject({
      completeOnPublish: true,
      confirmStatus: 'CONFIRMED',
      done: true,
      actualDate: today,
      canComplete: false,
    })

    // No CONFIRM_PLAN_NODE todo for 开工通知; downstream TECH nodes still get confirmation todos.
    expect(await db.todo.count({ where: { refType: 'planNode', refId: kickoffDraft.id, action: CONFIRM_PLAN_NODE } })).toBe(0)
    const techNode = after.nodes.find((n) => n.dept === 'TECH' && !n.childCount)
    expect(techNode).toMatchObject({ confirmStatus: 'PENDING', done: false })
    if (!techNode) throw new Error('expected downstream tech node')
    expect(await db.todo.count({ where: { refType: 'planNode', refId: techNode.id, action: CONFIRM_PLAN_NODE, ownerId: techHeadId, status: 'OPEN' } })).toBe(1)

    // Auto-completed publish node cannot be undone manually.
    await expect(plan.undoCompleteNode(kickoffDraft.id)).rejects.toThrow('发布时自动完成')
  })

  it('follows explicit completeOnPublish flag rather than node display name', async () => {
    const wo = woFlag
    const today = shanghaiDay(new Date())
    const renamedAuto = await plan.createNode(wo, {
      name: '项目启动令',
      dept: 'PROJECT',
      completeOnPublish: true,
      planDate: parseDay(addDays(today, 2)),
      preds: [],
    }, plannerId)
    const namedManual = await plan.createNode(wo, {
      name: '开工通知',
      dept: 'PROJECT',
      completeOnPublish: false,
      startDate: parseDay(addDays(today, 3)),
      planDate: parseDay(addDays(today, 5)),
      preds: [renamedAuto.id],
    }, plannerId)

    await plan.publishPlan(wo, leaderId)
    const view = await plan.getPlan(wo, leaderCtx)
    expect(view.nodes.find((n) => n.id === renamedAuto.id)).toMatchObject({
      completeOnPublish: true,
      confirmStatus: 'CONFIRMED',
      done: true,
      actualDate: today,
      canComplete: false,
    })
    expect(view.nodes.find((n) => n.id === namedManual.id)).toMatchObject({
      completeOnPublish: false,
      confirmStatus: 'PENDING',
      done: false,
      canComplete: true,
    })
    expect(await db.todo.count({ where: { refType: 'planNode', refId: renamedAuto.id, action: CONFIRM_PLAN_NODE } })).toBe(0)
    expect(await db.todo.count({ where: { refType: 'planNode', refId: namedManual.id, action: CONFIRM_PLAN_NODE, ownerId: leaderId, status: 'OPEN' } })).toBe(1)
  })

  it('deletes a draft plan along with pending publish reviews and rejects published plans', async () => {
    await expect(plan.deleteDraftPlan(woTpl, plannerId)).rejects.toThrow('总计划已发布，不能删除草稿')
    await expect(plan.deleteDraftPlan(woDraft, plannerId)).rejects.toThrow('还没有草稿总计划')

    await plan.generateFromTemplate(woDraft, 'plan-tpl-special-vehicle', plannerId)
    const proposed = await reviews.proposePlan(plannerCtx, { type: 'PUBLISH' }, woDraft)
    expect(proposed.pending).toBe(true)

    const deleted = await plan.deleteDraftPlan(woDraft, plannerId)
    expect(deleted.ok).toBe(true)
    expect(deleted.deletedNodes).toBeGreaterThan(0)
    expect(deleted.returnedReviews).toBe(1)

    const after = await plan.getPlan(woDraft, plannerCtx)
    expect(after.plan).toBeNull()
    expect(after.nodes).toEqual([])

    const review = await db.projectReview.findFirstOrThrow({ where: { workOrderNumber: woDraft } })
    expect(review).toMatchObject({ state: 'RETURNED', decidedBy: plannerId, comment: '草稿已删除' })
  })

  it('marks historical completed draft nodes and publishes them without confirm todos', async () => {
    const today = shanghaiDay(new Date())
    const doneDay = addDays(today, -5)
    const futureDay = addDays(today, 2)
    const techNode = await plan.createNode(woHist, {
      name: '结构图纸',
      dept: 'TECH',
      planDate: parseDay(addDays(today, -3)),
      preds: [],
    }, plannerId)
    const prodNode = await plan.createNode(woHist, {
      name: '装配',
      dept: 'PRODUCTION',
      startDate: parseDay(addDays(today, 1)),
      planDate: parseDay(addDays(today, 10)),
      preds: [techNode.id],
    }, plannerId)

    await expect(plan.updateNode(techNode.id, { historicalDoneDate: parseDay(futureDay) }, plannerId)).rejects.toThrow('不能晚于今天')
    await plan.updateNode(techNode.id, { historicalDoneDate: parseDay(doneDay) }, plannerId)

    await plan.publishPlan(woHist, leaderId)
    const view = await plan.getPlan(woHist, leaderCtx)
    expect(view.nodes.find((n) => n.id === techNode.id)).toMatchObject({
      done: true,
      doneBy: 'MANUAL',
      actualDate: doneDay,
      confirmStatus: 'CONFIRMED',
    })
    expect(view.nodes.find((n) => n.id === prodNode.id)).toMatchObject({
      done: false,
      confirmStatus: 'PENDING',
    })
    expect(await db.todo.count({ where: { refType: 'planNode', refId: techNode.id, action: CONFIRM_PLAN_NODE } })).toBe(0)
    expect(await db.todo.count({ where: { refType: 'planNode', refId: prodNode.id, action: CONFIRM_PLAN_NODE, ownerId: prodHeadId, status: 'OPEN' } })).toBe(1)
    await expect(plan.updateNode(prodNode.id, { historicalDoneDate: parseDay(doneDay) }, plannerId)).rejects.toThrow('仅草稿总计划可设置历史完成日期')
  })

  it('bulk-archives COMPLETED historical orders to ACCEPTED or SHIPPED without overwriting existing dates', async () => {
    const today = shanghaiDay(new Date())
    const pastDelivery = addDays(today, -10)
    const existingDeparted = addDays(today, -20)

    await expect(verifyArchive.archiveVerifiedOrders(plannerCtx, { workOrderNumbers: [woTpl], mode: 'ACCEPTED' }))
      .rejects.toThrow('在 QMS 中未完工')
    await expect(verifyArchive.archiveVerifiedOrders(plannerCtx, { workOrderNumbers: [woArchAcc], mode: 'ACCEPTED', date: addDays(today, 1) }))
      .rejects.toThrow('不能晚于今天')

    const accRes = await verifyArchive.archiveVerifiedOrders(plannerCtx, { workOrderNumbers: [woArchAcc], mode: 'ACCEPTED' })
    expect(accRes).toEqual({ archived: 1, mode: 'ACCEPTED', unitsUpdated: 2 })
    const accUnits = await db.projectUnit.findMany({ where: { workOrderNumber: woArchAcc }, orderBy: { ordinal: 'asc' } })
    expect(accUnits).toHaveLength(2)
    expect(accUnits.every((u) => u.departed === pastDelivery && u.accepted === pastDelivery && u.batch === '历史归档')).toBe(true)
    expect(classify({ quantity: 2, shipped: 2, accepted: 2, status: 'COMPLETED', published: false, executed: false }).stage).toBe('ACCEPTED')

    await db.projectUnit.create({ data: { workOrderNumber: woArchShip, ordinal: 1, departed: existingDeparted, batch: '第1批发货' } })
    const shipRes = await verifyArchive.archiveVerifiedOrders(plannerCtx, { workOrderNumbers: [woArchShip], mode: 'SHIPPED' })
    expect(shipRes).toEqual({ archived: 1, mode: 'SHIPPED', unitsUpdated: 1 })
    const shipUnits = await db.projectUnit.findMany({ where: { workOrderNumber: woArchShip }, orderBy: { ordinal: 'asc' } })
    expect(shipUnits[0]).toMatchObject({ ordinal: 1, departed: existingDeparted, batch: '第1批发货', accepted: null })
    expect(shipUnits[1]).toMatchObject({ ordinal: 2, departed: pastDelivery, batch: '历史归档', accepted: null })
    expect(classify({ quantity: 2, shipped: 2, accepted: 0, status: 'COMPLETED', published: false, executed: false }).stage).toBe('SHIPPED')
  })
})
