import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PrismaClient } from '@prisma/client'
import type { RoleContext } from '../../server/services/auth/permissions'
import { getTestDatabaseUrl } from '../helpers/test-database'
import { addDays, parseDay } from '../../shared/dates'
import { CONFIRM_PLAN_NODE } from '../../shared/todo-actions'
import { shanghaiDay } from '../../server/services/alerts/rules'

const DB = getTestDatabaseUrl(process.env.TEST_DATABASE_URL)

describe.skipIf(!DB)('plan kickoff auto-complete on publish (MySQL)', () => {
  let db: PrismaClient
  let plan: typeof import('../../server/services/plan/plan')
  let reviews: typeof import('../../server/services/projects/reviews')
  let projectCmd: typeof import('../../server/services/projects/commands')
  const woTpl = 'TEST-KICKOFF-TPL'
  const woFlag = 'TEST-KICKOFF-FLAG'
  const woDraft = 'TEST-DRAFT-DELETE'
  const wos = [woTpl, woFlag, woDraft]
  const plannerId = 'kickoff-planner'
  const leaderId = 'kickoff-leader'
  const techHeadId = 'kickoff-tech-head'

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
    await db.projectReview.deleteMany({ where: { workOrderNumber: { in: wos } } })
    await db.projectProfile.deleteMany({ where: { workOrderNumber: { in: wos } } })
    await db.planChangeLog.deleteMany({ where: { workOrderNumber: { in: wos } } })
    await db.planNode.deleteMany({ where: { workOrderNumber: { in: wos } } })
    await db.workOrderPlan.deleteMany({ where: { workOrderNumber: { in: wos } } })
    await db.qmsWorkOrder.deleteMany({ where: { workOrderNumber: { in: wos } } })
    await db.notifyRole.deleteMany({ where: { userId: { in: [leaderId, techHeadId] } } })
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = DB
    plan = await import('../../server/services/plan/plan')
    reviews = await import('../../server/services/projects/reviews')
    projectCmd = await import('../../server/services/projects/commands')
    db = (await import('../../server/utils/prisma')).prisma
    await clean()
    const delivery = parseDay(addDays(shanghaiDay(new Date()), 100))
    for (const workOrderNumber of wos) {
      await db.qmsWorkOrder.create({
        data: { workOrderNumber, customerName: '开工通知自动完成回归', status: 'IN_PROGRESS', quantity: 1, deliveryDate: delivery, updatedAt: new Date() },
      })
    }
    await db.notifyRole.createMany({
      data: [
        { userId: leaderId, role: 'PROJECT_DEPT_HEAD', department: null },
        { userId: techHeadId, role: 'DEPT_HEAD', department: 'TECH' },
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
})
