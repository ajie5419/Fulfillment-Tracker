import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getTestDatabaseUrl } from '../helpers/test-database'
import { addDays, parseDay, todayDay } from '../../shared/dates'
import type { RoleContext } from '../../server/services/auth/permissions'
import type { ProjectAction } from '../../shared/project-center'
import type { Milestone } from '../../shared/batch-plan'

const url = getTestDatabaseUrl(process.env.TEST_DATABASE_URL)
describe.skipIf(!url)('two batches in one work order', () => {
  const wo = 'BRIDGE-4'
  const key = { workOrderNumber: wo }
  const today = todayDay()
  const date = (offset: number) => parseDay(addDays(today, offset))
  const author: RoleContext = { isAdmin: false, deptHeadOf: [], pmOf: new Set(), userId: 'bridge-plan', businessDept: 'PROJECT', roles: [] }
  const leader: RoleContext = { ...author, userId: 'bridge-lead', roles: ['LEADER'] }
  const users = [author.userId, leader.userId, 'bridge-buyer', 'bridge-production', 'bridge-quality']
  let db: typeof import('../../server/utils/prisma').prisma
  const command = async (action: ProjectAction, actor = author) => {
    const { projectCommand } = await import('../../server/services/projects/commands')
    const version = (await db.projectProfile.findUnique({ where: key }))?.version ?? 0
    return projectCommand(actor, { ...key, action, version })
  }
  async function clean() {
    const ins = { startsWith: wo }
    await db.incomingCheck.deleteMany({ where: { qmsInspectionId: ins } })
    await db.qmsInspection.deleteMany({ where: key })
    const refs = [...await db.purchasePlan.findMany({ where: key }), ...await db.planNode.findMany({ where: key })]
    await db.todo.deleteMany({ where: { refId: { in: refs.map(r => r.id) } } })
    await db.purchasePlan.deleteMany({ where: key })
    await db.purchaseLine.deleteMany({ where: key })
    await db.projectReview.deleteMany({ where: key })
    await db.projectUnit.deleteMany({ where: key })
    await db.projectProfile.deleteMany({ where: key })
    await db.lifecycleSync.deleteMany({ where: key })
    await db.uploadFile.deleteMany({ where: { uploaderId: author.userId } })
    await db.part.deleteMany({ where: key })
    await db.planNode.deleteMany({ where: key })
    await db.workOrderPlan.deleteMany({ where: key })
    await db.qmsWorkOrder.deleteMany({ where: key })
    await db.qmsUser.deleteMany({ where: { id: { in: users } } })
  }
  beforeAll(async () => {
    process.env.DATABASE_URL = url
    db = (await import('../../server/utils/prisma')).prisma
    await clean()
    await db.qmsUser.createMany({ data: users.map(id => ({ id, username: id, realName: id, status: 'ACTIVE', updatedAt: new Date() })) })
    await db.qmsWorkOrder.create({ data: { ...key, quantity: 4, status: 'IN_PROGRESS', updatedAt: new Date(), deliveryDate: date(30), customerName: 'Test' } })
  })
  afterAll(async () => { if (db) { await clean(); await db.$disconnect() } })
  it('carries approved demand into assignments and recalculates readiness from qualified receipts', async () => {
    const { proposePlan } = await import('../../server/services/projects/reviews')
    const { getPlan } = await import('../../server/services/plan/queries')
    const { createPurchasePlan, savePurchasePlanItem, changePurchasePlanStatus, convertPurchasePlan } = await import('../../server/services/purchases/plans')
    const { confirmArrival, undoArrival, updateLine, createLine } = await import('../../server/services/purchases/purchases')
    const { matchIncoming } = await import('../../server/services/purchases/incoming')
    const view = () => getPlan(wo, author)
    await command({ type: 'PLAN_BATCH', units: [1,2], planBatch: 1 })
    await command({ type: 'PLAN_BATCH', units: [3,4], planBatch: 2 })
    const phases: Milestone[] = ['ISSUE', 'MATERIAL', 'KIT', 'ASSEMBLED', 'TESTED', 'INSPECTED', 'DEPARTED', 'ACCEPTED']
    for (const batch of [1,2]) {
      for (const [index, milestone] of phases.entries()) {
        const day = date(milestone === 'ISSUE' ? 5 : 10 * batch + index - 1)
        await proposePlan(author, { type: 'ADD', input: {
          name: milestone, planBatch: batch, milestone, startDate: day, planDate: day,
          dept: milestone === 'ISSUE' ? 'TECH' : milestone === 'MATERIAL' ? 'PURCHASE' : milestone === 'INSPECTED' ? 'QUALITY' : milestone === 'ACCEPTED' ? 'PROJECT' : 'PRODUCTION',
        } }, wo)
      }
    }
    await proposePlan(author, { type: 'PUBLISH' }, wo)
    const review = await db.projectReview.findFirstOrThrow({ where: key })
    await command({ type: 'REVIEW', id: review.id, approve: true, comment: 'approve' }, leader)
    const nodes = (await view()).nodes
    const first = nodes.find(n => n.planBatch === 1 && n.milestone === 'ISSUE')
    const { batchWork } = await import('../../server/services/projects/batch-work')
    const technical: RoleContext = { ...author, userId: 'bridge-tech', businessDept: 'TECH', deptHeadOf: ['TECH'] }
    const tasks = async (actor: RoleContext) => (await batchWork(actor, [wo], new Date())).map(t => t.action)
    expect(await tasks(technical)).toEqual(['BUY_ISSUE', 'BUY_ISSUE'])
    const plan = await createPurchasePlan({ ...key, planNodeId: first?.id, title: 'motor', category: 'parts' }, author.userId)
    for (const batch of [1,2]) await savePurchasePlanItem(plan.id, null, { materialName: 'motor' + batch, quantity: 2, sortOrder: batch,
      allocations: [{ batch, quantity: 2, date: date(1) }] })
    await changePurchasePlanStatus(plan.id, 'issue', author.userId)
    expect(await tasks(technical)).toEqual([])
    const issued = await view()
    expect(issued.batchProgress.map(b => b.pending)).toEqual([1,1])
    expect(issued.nodes.filter(n => n.milestone === 'ISSUE').every(n => n.done)).toBe(true)
    expect((await convertPurchasePlan(plan.id, undefined, 'bridge-head', 'bridge-buyer')).succeeded).toBe(2)
    const lines = await db.purchaseLine.findMany({ where: key, orderBy: { planBatch: 'asc' } })
    expect(lines.map(l => l.needDate)).toEqual([date(10), date(20)])
    expect(lines.map(l => l.planNodeId)).toEqual(nodes.filter(n => n.milestone === 'MATERIAL').map(n => n.id))
    const line = lines[0]
    const target = nodes.find(n => n.id === line?.planNodeId)
    if (!line || !target) throw new Error('Missing purchase line or target')
    expect((await view()).nodes.find(n => n.id === target.id)?.taskCount).toBe(1)
    await expect(createLine({ ...key, planNodeId: target.id, materialName: 'duplicate', quantity: 1, needDate: date(30) }, 'bridge-buyer'))
      .rejects.toThrow('从采购计划分配')
    await expect(updateLine(line.id, { needDate: date(30) })).rejects.toThrow('计划控制')
    await updateLine(line.id, { promisedDate: date(9) })
    const { executePurchase } = await import('../../server/services/purchases/execution')
    await executePurchase({ action: 'EXPECT', ids: [line.id], date: date(16) }, 'bridge-buyer', false)
    const predicted = (await view()).batchProgress
    expect(predicted[0]?.estimatedShipment).toBe(addDays(today, 21))
    expect(predicted[1]?.estimatedShipment).toBe(addDays(today, 25))
    await proposePlan(author, { type: 'EDIT', id: target.id, input: { planDate: date(8), startDate: date(8), reason: 'adjust date' } })
    const adjustment = await db.projectReview.findFirstOrThrow({ where: { ...key, state: 'PENDING' } })
    expect((await db.purchaseLine.findUniqueOrThrow({ where: { id: line.id } })).needDate).toEqual(date(10))
    await command({ type: 'REVIEW', id: adjustment.id, approve: true, comment: 'approved' }, leader)
    expect(await db.purchaseLine.findUniqueOrThrow({ where: { id: line.id } })).toMatchObject({
      needDate: date(8), promisedDate: date(9), forecastDate: date(16),
    })
    expect((await db.purchasePlanItem.findFirstOrThrow({ where: { convertedLineId: line.id } })).needDate).toEqual(date(8))
    for (const serial of [1,2]) {
      const id = wo + serial
      await db.qmsInspection.create({ data: { ...key, id, requestNo: id, partName: 'motor1', category: 'INCOMING', processName: '进货检验',
        status: 'CLOSED', inspectionResult: 'PASS', quantity: 1, submittedAt: new Date(), updatedAt: new Date() } })
      expect((await matchIncoming(id)).result).toBe('MATCHED')
      await matchIncoming(id)
      expect((await view()).batchProgress.map(b => b.ready)).toEqual([serial === 2,false])
    }
    // A single shared line participates in both batches, without duplicating
    // the purchase or borrowing the other batch's private receipt.
    const common = await createPurchasePlan({ ...key, planNodeId: first?.id, title: 'common', category: 'parts' }, author.userId)
    await savePurchasePlanItem(common.id, null, { materialName: 'shared', quantity: 1, sortOrder: 1 })
    await changePurchasePlanStatus(common.id, 'issue', author.userId)
    expect((await view()).batchProgress.map(b => b.pending)).toEqual([1, 1])
    expect((await convertPurchasePlan(common.id, undefined, 'bridge-head', 'bridge-buyer')).succeeded).toBe(1)
    const shared = await db.purchaseLine.findFirstOrThrow({ where: { ...key, planBatch: null } })
    expect(shared.needDate).toEqual(date(8))
    expect(await db.purchaseLine.count({ where: key })).toBe(3)
    expect((await view()).batchProgress.map(b => b.ready)).toEqual([false, false])
    const sharedId = wo + '-shared'
    await db.qmsInspection.create({ data: { ...key, id: sharedId, requestNo: sharedId, partName: 'shared', category: 'INCOMING',
      processName: '进货检验', status: 'CLOSED', inspectionResult: 'PASS', quantity: 1, submittedAt: new Date(), updatedAt: new Date() } })
    expect((await matchIncoming(sharedId)).result).toBe('MATCHED')
    expect((await view()).batchProgress.map(b => [b.ready, b.received, b.materials])).toEqual([[true, 2, 2], [false, 1, 2]])
    const part = await db.part.create({ data: { ...key, name: 'frame' } })
    expect((await view()).batchProgress[0]?.ready).toBe(false)
    await db.part.update({ where: { id: part.id }, data: { status: 'DONE' } })
    expect((await view()).batchProgress[0]?.ready).toBe(true)
    await undoArrival(line.id)
    expect((await view()).batchProgress[0]?.ready).toBe(false)
    await confirmArrival(line.id, { source: 'PC' }, 'bridge-buyer')

    const production: RoleContext = { ...author, userId: 'bridge-production', businessDept: 'PRODUCTION', deptHeadOf: ['PRODUCTION'] }
    const quality: RoleContext = { ...author, userId: 'bridge-quality', businessDept: 'QUALITY', deptHeadOf: ['QUALITY'] }
    expect(await batchWork(production, [], new Date())).toEqual([])
    expect(await tasks(production)).toEqual(['BUILD_BATCH'])
    const units = [1, 2]
    const initialSync = await db.lifecycleSync.findUnique({ where: key })
    expect((await db.projectUnit.findFirstOrThrow({ where: { ...key, ordinal: 1 } })).shipmentPlan).toBe(addDays(today, 15))
    for (const ordinal of units) await command({ type: 'SERIAL', ordinal, serial: 'BRIDGE-U' + ordinal })
    const event = { type: 'EVENT', units, date: today, note: 'inspection-12' } as const
    await expect(command({ ...event, event: 'tested' }, production)).rejects.toThrow('组装')
    await command({ ...event, event: 'assembled' }, production)
    await expect(command({ ...event, event: 'departed' }, production)).rejects.toThrow('调试')
    expect(await tasks(production)).toEqual(['TEST_BATCH'])
    await command({ ...event, event: 'tested' }, production)
    expect(await tasks(quality)).toEqual(['INSPECT_BATCH'])
    await expect(command({ ...event, event: 'departed' }, production)).rejects.toThrow('出厂检验')
    await expect(command({ ...event, event: 'inspected' }, production)).rejects.toThrow('权限')
    await command({ ...event, event: 'inspected' }, quality)
    expect(await tasks(quality)).toEqual([])
    await command({ ...event, event: 'departed', units: [1] }, production)
    expect((await view()).batchProgress[0]?.shipped).toBe(1)
    expect(await tasks(production)).toEqual(['SHIP_BATCH'])
    expect(await tasks(author)).toEqual(['SITE_FOLLOW'])
    await command({ ...event, event: 'departed', units: [2] }, production)
    await command({ ...event, event: 'siteNote', note: 'installed' })
    expect(await tasks(author)).toEqual(['ACCEPT_BATCH'])
    await expect(command({ ...event, event: 'accepted' })).rejects.toThrow('客户验收单')
    const receipt = 'bridge-receipt'
    await db.uploadFile.create({ data: { id: receipt, storedName: 'accept.pdf', uploaderId: author.userId, mime: 'application/pdf', size: 12 } })
    await command({ ...event, event: 'accepted', receipt })
    expect((await view()).batchProgress.map(b => b.accepted)).toEqual([2, 0])
    expect(await tasks(author)).toEqual([])
    expect(await db.lifecycleSync.findUnique({ where: key })).toEqual(initialSync)
    await command({ type: 'REVOKE_EVENT', units: [2], event: 'accepted', reason: 'wrong unit' })
    expect((await view()).batchProgress[0]?.accepted).toBe(1)
    expect(await tasks(author)).toEqual(['ACCEPT_BATCH'])
  })
})
