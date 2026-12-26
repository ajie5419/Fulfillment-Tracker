import type { PrismaClient } from '@prisma/client'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getTestDatabaseUrl } from '../helpers/test-database'

const DB = getTestDatabaseUrl(process.env.TEST_DATABASE_URL)
const WO = 'T-PURCHASE-PLAN'
describe.skipIf(!DB)('采购计划下发集成', () => {
  let db: PrismaClient
  let plans: typeof import('../../server/services/purchases/plans')
  let purchases: typeof import('../../server/services/purchases/purchases')
  let todos: typeof import('../../server/services/flow/todos')
  beforeAll(async () => {
    process.env.DATABASE_URL = DB
    db = (await import('../../server/utils/prisma')).prisma
    plans = await import('../../server/services/purchases/plans')
    purchases = await import('../../server/services/purchases/purchases')
    todos = await import('../../server/services/flow/todos')
    await db.purchasePlan.deleteMany({ where: { workOrderNumber: WO } })
    await db.purchaseLine.deleteMany({ where: { workOrderNumber: WO } })
    await db.part.deleteMany({ where: { workOrderNumber: WO } })
    await db.qmsWorkOrder.upsert({ where: { workOrderNumber: WO }, create: { workOrderNumber: WO, customerName: '采购计划测试', quantity: 1, deliveryDate: new Date('2026-12-31'), status: 'IN_PROGRESS', updatedAt: new Date() }, update: { isDeleted: false } })
    for (const id of ['pp-tech', 'pp-buyer', 'pp-head']) await db.qmsUser.upsert({ where: { id }, create: { id, realName: id, username: id, status: 'ACTIVE', updatedAt: new Date() }, update: { status: 'ACTIVE', isDeleted: false } })
    await db.notifyRole.deleteMany({ where: { userId: 'pp-head' } })
    await db.notifyRole.create({ data: { userId: 'pp-head', role: 'DEPT_HEAD', department: 'PURCHASE' } })
  })
  afterAll(async () => {
    if (!db) return
    const ids = (await db.purchasePlan.findMany({ where: { workOrderNumber: WO }, select: { id: true } })).map(p => p.id)
    await db.todo.deleteMany({ where: { refType: 'purchasePlan', refId: { in: ids } } })
    await db.purchasePlan.deleteMany({ where: { workOrderNumber: WO } })
    await db.purchaseLine.deleteMany({ where: { workOrderNumber: WO } })
    await db.part.deleteMany({ where: { workOrderNumber: WO } })
    await db.notifyRole.deleteMany({ where: { userId: 'pp-head' } })
    await db.qmsWorkOrder.deleteMany({ where: { workOrderNumber: WO } })
    await db.qmsUser.deleteMany({ where: { id: { in: ['pp-tech', 'pp-buyer', 'pp-head'] } } })
    await db.$disconnect()
  })
  it('splits a single demand into independent batches, preserving quantity and buyer', async () => {
    await db.projectUnit.deleteMany({ where: { workOrderNumber: WO } })
    await db.projectUnit.createMany({ data: [1,2,3,4].map(ordinal => ({ workOrderNumber: WO, ordinal, planBatch: ordinal <= 2 ? 1 : 2 })) })
    try {
      const p = await plans.createPurchasePlan(head(), 'pp-tech')
      const allocations = [1,2].map(batch => ({ batch, quantity: 2, date: new Date('2026-12-0' + batch) }))
      await expect(plans.savePurchasePlanItem(p.id, null, { ...item(), allocations })).rejects.toThrow('合计')
      expect((await plans.getPurchasePlan(p.id)).items).toHaveLength(0)
      await plans.savePurchasePlanItem(p.id, null, { ...item(), quantity: 4, allocations })
      await plans.changePurchasePlanStatus(p.id, 'issue', 'pp-tech')
      const detail = await plans.getPurchasePlan(p.id)
      expect(detail.revision).toBe(1)
      const first = detail.items.find(i => i.planBatch === 1)!
      expect((await plans.convertPurchasePlan(p.id, [first.id], 'pp-head', 'pp-buyer')).succeeded).toBe(1)
      const lines = await db.purchaseLine.findMany({ where: { purchasePlanItem: { planId: p.id } } })
      expect(lines).toHaveLength(1)
      expect(lines[0]).toMatchObject({ planBatch: 1, buyerId: 'pp-buyer', needDate: allocations[0]!.date })
      expect(Number(lines[0]!.quantity)).toBe(2)
      await plans.convertPurchasePlan(p.id, undefined, 'pp-head', 'pp-buyer')
      const all = await db.purchaseLine.findMany({ where: { purchasePlanItem: { planId: p.id } } })
      const { workOrderOfLines } = await import('../../server/services/purchases/payments')
      await expect(workOrderOfLines(all.map(l => l.id))).rejects.toThrow('批次')
    } finally {
      await db.projectUnit.deleteMany({ where: { workOrderNumber: WO } })
    }
  })
  it('executes assigned materials without overwriting shared contracts', async () => {
    const { executePurchase } = await import('../../server/services/purchases/execution')
    const plan = await plans.createPurchasePlan(head(), 'pp-tech')
    await plans.savePurchasePlanItem(plan.id, null, item())
    await plans.changePurchasePlanStatus(plan.id, 'issue', 'pp-tech')
    const id = (await plans.convertPurchasePlan(plan.id, undefined, 'pp-buyer')).results[0]?.lineId
    if (!id) throw new Error('missing assignment')
    const contract = { ids: [id], action: 'CONTRACT' as const, number: plan.id, supplier: '测试', signed: new Date('2026-01-01'), terms: '通知后5天', total: 100 }
    await expect(executePurchase(contract, 'pp-tech', false)).rejects.toThrow('本人')
    await executePurchase(contract, 'pp-buyer', false)
    await expect(executePurchase({ ...contract, total: 200 }, 'pp-buyer', false)).rejects.toThrow('不一致')
    await executePurchase({ ids: [id], action: 'EXPECT', date: new Date('2026-01-06') }, 'pp-buyer', false)
    expect(await purchases.getLine(id)).toMatchObject({ promisedDate: null, contract: { total: 100 } })
    expect(await purchases.getLine(id, new Date(), () => false)).toMatchObject({ contract: null, unitPrice: null })
    await executePurchase({ ids: [id], action: 'READY' }, 'pp-buyer', false)
    await executePurchase({ ids: [id], action: 'NOTICE' }, 'pp-buyer', false)
    expect((await db.purchaseLine.findUniqueOrThrow({ where: { id } })).stage).toBe('CONTRACT_SIGNED')
    await executePurchase({ ids: [id], action: 'SEND', date: new Date('2026-01-02'), tracking: '物流' }, 'pp-buyer', false)
    expect((await db.purchaseLine.findUniqueOrThrow({ where: { id } })).stage).toBe('SHIPPED')
    await db.procurementContract.delete({ where: { number: plan.id } })
  })
  it('records installments once and keeps paid goods unshipped', async () => {
    const { createPayment, setPaymentStatus } = await import('../../server/services/purchases/payments')
    const line = await purchases.createLine({ ...item(), workOrderNumber: WO, buyerId: 'pp-buyer' }, 'pp-buyer')
    const { purchaseWork, fundingNeeds } = await import('../../server/services/purchases/workbench')
    const { executePurchase } = await import('../../server/services/purchases/execution')
    const buyer = { userId: 'pp-buyer', businessDept: 'PURCHASE' as const, isAdmin: false, roles: [], deptHeadOf: [], pmOf: new Set<string>() }
    const work = async () => (await purchaseWork(buyer, [WO], new Date())).find(t => t.refId === line.id)
    const date = new Date('2026-01-01')
    const actor = { userId: 'pp-head', isAdmin: true }
    const head = { ...buyer, userId: 'pp-head', deptHeadOf: ['PURCHASE'] }
    await db.purchaseLine.update({ where: { id: line.id }, data: { pickupPriority: 1 } })
    expect((await purchaseWork(head, [WO], new Date())).find(t => t.refId === line.id)?.action).toBe('PICKUP_CHECK')
    expect(await fundingNeeds(WO, [WO])).toEqual([])
    await executePurchase({ action: 'READY', ids: [line.id] }, buyer.userId, false)
    expect(await fundingNeeds(WO, [])).toEqual([])
    expect(await fundingNeeds(WO, [WO])).toMatchObject([{ id: line.id, priority: 1 }])
    const p = await createPayment({ purchaseLineIds: [line.id], amount: 100, requestDate: date, kind: 'DELIVERY_PAYMENT', blocksDelivery: true }, 'pp-buyer')
    try {
      expect(await fundingNeeds(WO, [WO])).toEqual([])
      const pay = (amount: number, previous: number) => setPaymentStatus(p.id,'PAID',null,actor,{ amount, previous, date })
      expect((await pay(40,0)).status).toBe('PENDING')
      expect((await work())?.action).not.toBe('SEND_NOTICE')
      expect(await purchaseWork(buyer, [], new Date())).toEqual([])
      expect((await purchaseWork({ ...buyer, roles: ['FINANCE'], businessDept: null }, [WO], new Date())).some(t => t.refId === p.id)).toBe(true)
      await expect(pay(40,0)).rejects.toThrow('刷新')
      await expect(pay(61,40)).rejects.toThrow('剩余')
      expect((await pay(60,40)).status).toBe('PAID')
      expect(await purchases.getLine(line.id)).toMatchObject({ stage: 'DELIVERY_PAYMENT', awaitingDispatch: true })
      expect((await work())?.action).toBe('SEND_NOTICE')
      await executePurchase({ action: 'NOTICE', ids: [line.id] }, buyer.userId, false)
      expect((await work())?.action).toBe('SEND_FOLLOW')
      const tomorrow = new Date(Date.now() + 86_400_000)
      expect((await purchaseWork(head, [WO], tomorrow)).find(t => t.refId === line.id)?.action).toBe('SEND_ESCALATE')
      await executePurchase({ action: 'SEND', date, tracking: 'T-1', ids: [line.id] }, buyer.userId, false)
      expect(await work()).toBeUndefined()
      expect((await purchaseWork(buyer, [WO], tomorrow)).find(t => t.refId === line.id)?.action).toBe('TRACK_TRANSIT')
    } finally {
      await db.paymentReceipt.deleteMany({ where: { requestId: p.id } })
      await db.paymentRequest.delete({ where: { id: p.id } })
    }
  })
  const head = () => ({ workOrderNumber: WO, title: '第一批外购件', category: '主要外购件' })
  const item = (name = '减速机') => ({ materialName: name, spec: 'X1', quantity: 2.5, unit: '套', needDate: new Date('2026-12-01'), supplierName: '手填供应商', sortOrder: 0 })
  it('建计划→下发→负责人待办→逐行转入回链→到货完成度', async () => {
    const p = await plans.createPurchasePlan(head(), 'pp-tech')
    const i = await plans.savePurchasePlanItem(p.id, null, { ...item('独立减速机'), quantity: 2 })
    const j = await plans.savePurchasePlanItem(p.id, null, item('电机'))
    expect((await plans.changePurchasePlanStatus(p.id, 'issue', 'pp-tech')).notified).toBeGreaterThan(0)
    expect(await db.todo.count({ where: { ownerId: 'pp-head', action: 'PURCHASE_PLAN_ISSUED', refId: p.id, status: 'OPEN' } })).toBe(1)
    expect((await todos.listMyTodos('pp-head', [WO])).find(t => t.refId === p.id)).toMatchObject({ title: expect.stringContaining('第一批外购件'), link: `/purchase-plans/${p.id}`, workOrderNumber: WO })
    expect((await todos.listMyTodos('pp-head', ['hidden'])).some(t => t.refId === p.id)).toBe(false)
    await expect(plans.savePurchasePlanItem(p.id, i.id, item('改名'))).rejects.toThrow('不可编辑')
    const r = await plans.convertPurchasePlan(p.id, [i.id], 'pp-buyer')
    expect(r).toMatchObject({ succeeded: 1, failed: 0 })
    const lineId = r.results[0]!.lineId!
    expect(await db.purchasePlanItem.findUnique({ where: { id: i.id } })).toMatchObject({ convertedLineId: lineId })
    expect(await db.purchaseLine.findUnique({ where: { id: lineId } })).toMatchObject({ materialName: '独立减速机', supplierName: '手填供应商', supplierId: null, buyerId: 'pp-buyer', workOrderNumber: WO })
    expect((await plans.getPurchasePlan(p.id)).progress).toEqual({ total: 2, converted: 1, arrived: 0 })
    await expect(purchases.confirmArrival(lineId, { source: 'PC' }, 'pp-buyer')).rejects.toThrow('QMS')
    const incoming = await import('../../server/services/purchases/incoming')
    const now = new Date()
    await db.qmsInspection.create({ data: { id: lineId, requestNo: lineId, workOrderNumber: WO, partName: '独立减速机', processName: '进货检验', category: 'INCOMING', quantity: 2, status: 'CLOSED', inspectionResult: 'PASS', submittedAt: now, updatedAt: now } })
    try {
      expect(await incoming.matchIncoming(lineId)).toMatchObject({ result: 'MATCHED', purchaseLineId: lineId })
    } finally {
      await db.incomingCheck.deleteMany({ where: { qmsInspectionId: lineId } })
      await db.qmsInspection.delete({ where: { id: lineId } })
    }
    expect((await plans.getPurchasePlan(p.id)).progress).toEqual({ total: 2, converted: 1, arrived: 1 })
    expect((await plans.listPurchasePlans({ workOrderNumber: WO })).rows.find(x => x.id === p.id)?.progress.arrived).toBe(1)
    await purchases.undoArrival(lineId)
    expect((await plans.getPurchasePlan(p.id)).progress.arrived).toBe(0)
    expect(await purchases.getLine(lineId)).toMatchObject({ manualReconciliation: true, qmsInspectionId: lineId })
    const { updatePurchaseStage } = await import('../../server/services/purchases/stage')
    await updatePurchaseStage(lineId, { stage: 'QUALIFIED_STORED' }, 'pp-buyer')
    expect((await plans.getPurchasePlan(p.id)).progress.arrived).toBe(1)
    expect((await plans.convertPurchasePlan(p.id, [i.id], 'pp-buyer')).failed).toBe(1)
    expect((await plans.convertPurchasePlan(p.id, [j.id], 'pp-buyer')).succeeded).toBe(1)
    expect(await db.todo.count({ where: { refId: p.id, status: 'OPEN' } })).toBe(0)
    await expect(purchases.deleteLine(lineId)).rejects.toThrow()
  })
  it('allows explicit reconciliation of a fractional plan line without rounding QMS counts', async () => {
    const plan = await plans.createPurchasePlan(head(), 'pp-tech')
    await plans.savePurchasePlanItem(plan.id, null, item('小数线缆'))
    await plans.changePurchasePlanStatus(plan.id, 'issue', 'pp-tech')
    const id = (await plans.convertPurchasePlan(plan.id, undefined, 'pp-buyer')).results[0]?.lineId
    if (!id) throw new Error('missing line')
    expect(await purchases.getLine(id)).toMatchObject({ manualReconciliation: true, quantity: 2.5 })
    await db.incomingCheck.create({ data: { qmsInspectionId: id, purchaseLineId: id, result: 'TRACKING' } })
    try {
      await expect(purchases.confirmArrival(id, { source: 'PC' }, 'pp-buyer')).rejects.toThrow('待检')
    } finally { await db.incomingCheck.delete({ where: { qmsInspectionId: id } }) }
    await purchases.confirmArrival(id, { source: 'PC' }, 'pp-buyer')
    expect(await purchases.getLine(id)).toMatchObject({ status: 'ARRIVED', quantity: 2.5, qualifiedQty: 0 })
  })
  it('撤回作废未处理待办，再下发保留已转项且不重复转入', async () => {
    const p = await plans.createPurchasePlan(head(), 'pp-tech')
    const i = await plans.savePurchasePlanItem(p.id, null, item())
    await plans.savePurchasePlanItem(p.id, null, item('电器'))
    await plans.changePurchasePlanStatus(p.id, 'issue', 'pp-tech')
    await plans.convertPurchasePlan(p.id, [i.id], 'pp-buyer')
    await plans.changePurchasePlanStatus(p.id, 'withdraw', 'pp-tech')
    expect(await db.todo.count({ where: { ownerId: 'pp-head', refId: p.id, status: 'CANCELLED' } })).toBe(1)
    await expect(plans.deletePurchasePlanItem(p.id, i.id)).rejects.toThrow('不可删除')
    await expect(plans.savePurchasePlanItem(p.id, i.id, item())).rejects.toThrow('不可修改')
    await expect(plans.convertPurchasePlan(p.id, undefined, 'pp-buyer')).rejects.toThrow('只有已下发')
    await plans.savePurchasePlanItem(p.id, null, item('新增'))
    await plans.changePurchasePlanStatus(p.id, 'issue', 'pp-tech')
    expect((await plans.convertPurchasePlan(p.id, undefined, 'pp-buyer')).succeeded).toBe(2)
  })
  it('两行全部转入后撤回、改标题再下发，不新增执行待办且负责人列表无死待办', async () => {
    const p = await plans.createPurchasePlan(head(), 'pp-tech')
    await plans.savePurchasePlanItem(p.id, null, item())
    await plans.savePurchasePlanItem(p.id, null, item('电机'))
    await plans.changePurchasePlanStatus(p.id, 'issue', 'pp-tech')
    expect(await plans.convertPurchasePlan(p.id, undefined, 'pp-buyer')).toMatchObject({ succeeded: 2, failed: 0 })
    const where = { refType: 'purchasePlan', refId: p.id, action: 'PURCHASE_PLAN_ISSUED' }
    const completed = await db.todo.findMany({ where, orderBy: { id: 'asc' } })
    expect(completed.length).toBeGreaterThan(0)
    expect(completed.every(t => t.status === 'DONE' && t.doneAt !== null)).toBe(true)
    await plans.changePurchasePlanStatus(p.id, 'withdraw', 'pp-tech')
    await plans.updatePurchasePlan(p.id, { title: '全部转入后修改标题', category: head().category })
    expect((await plans.getPurchasePlan(p.id)).title).toBe('全部转入后修改标题')
    expect(await plans.changePurchasePlanStatus(p.id, 'issue', 'pp-tech')).toMatchObject({ status: 'ISSUED', notified: 0 })
    expect(await db.todo.findMany({ where, orderBy: { id: 'asc' } })).toEqual(completed)
    expect(await db.todo.count({ where: { ...where, status: 'OPEN' } })).toBe(0)
    expect((await todos.listMyTodos('pp-head', [WO])).some(t => t.refType === 'purchasePlan' && t.refId === p.id)).toBe(false)
  })
  it('整单逐行事务：失败不连坐、失败不留采购行，重试可成功', async () => {
    const p = await plans.createPurchasePlan(head(), 'pp-tech')
    await plans.savePurchasePlanItem(p.id, null, item())
    const bad = await plans.savePurchasePlanItem(p.id, null, item('异常行'))
    await plans.changePurchasePlanStatus(p.id, 'issue', 'pp-tech')
    // 模拟遗留或损坏数据；正式接口不会允许已下发后修改。
    await db.purchasePlanItem.update({ where: { id: bad.id }, data: { needDate: null } })
    const before = await db.purchaseLine.count({ where: { workOrderNumber: WO } })
    const r = await plans.convertPurchasePlan(p.id, undefined, 'pp-buyer')
    expect(r).toMatchObject({ succeeded: 1, failed: 1 })
    expect(await db.purchaseLine.count({ where: { workOrderNumber: WO } })).toBe(before + 1)
    expect((await db.purchasePlanItem.findUniqueOrThrow({ where: { id: bad.id } })).convertedLineId).toBeNull()
    expect(await db.todo.count({ where: { ownerId: 'pp-head', refType: 'purchasePlan', refId: p.id, action: 'PURCHASE_PLAN_ISSUED', status: 'OPEN' } })).toBe(1)
    await db.purchasePlanItem.update({ where: { id: bad.id }, data: { needDate: item().needDate } })
    expect((await plans.convertPurchasePlan(p.id, undefined, 'pp-buyer')).succeeded).toBe(1)
    expect(await db.todo.count({ where: { refType: 'purchasePlan', refId: p.id, action: 'PURCHASE_PLAN_ISSUED', status: 'OPEN' } })).toBe(0)
  })
  it('并发转同一行只创建一条采购行', async () => {
    const p = await plans.createPurchasePlan(head(), 'pp-tech')
    const i = await plans.savePurchasePlanItem(p.id, null, item())
    await plans.changePurchasePlanStatus(p.id, 'issue', 'pp-tech')
    const results = await Promise.all([plans.convertPurchasePlan(p.id, [i.id], 'pp-buyer'), plans.convertPurchasePlan(p.id, [i.id], 'pp-buyer')])
    expect(results.reduce((n, r) => n + r.succeeded, 0)).toBe(1)
    expect(results.reduce((n, r) => n + r.failed, 0)).toBe(1)
  })
  it('空单和缺数量/日期的草稿不可下发', async () => {
    const p = await plans.createPurchasePlan(head(), 'pp-tech')
    await expect(plans.changePurchasePlanStatus(p.id, 'issue', 'pp-tech')).rejects.toThrow('先添加')
    await plans.savePurchasePlanItem(p.id, null, { ...item(), quantity: 0, needDate: null })
    await expect(plans.changePurchasePlanStatus(p.id, 'issue', 'pp-tech')).rejects.toThrow('补齐')
  })
  it('BOM 无图号行按解析数量生成单张草稿，排除辅材；没有外购件不建', async () => {
    const bom = await import('../../server/services/bom/excel')
    const rows = [
      { row: 2, drawingNo: null, revision: null, name: '自动电机', quantity: 3 },
      { row: 3, drawingNo: null, revision: null, name: '六角螺母', quantity: 20 },
      { row: 4, drawingNo: null, revision: null, name: '待核对外购件', quantity: null },
    ]
    const before = await db.purchasePlan.count({ where: { workOrderNumber: WO } })
    // 预览使用的纯归类不会写库。
    expect(bom.classifyBom(rows, []).lines).toHaveLength(3)
    expect(await db.purchasePlan.count({ where: { workOrderNumber: WO } })).toBe(before)
    const result = await db.$transaction(tx => bom.applyTechBom(tx, WO, rows, { createdBy: 'pp-tech' }))
    expect(result.purchasePlanItems).toBe(2)
    const p = await plans.getPurchasePlan(result.purchasePlanId!)
    expect(p).toMatchObject({ source: 'BOM_AUTO', status: 'DRAFT', createdBy: 'pp-tech' })
    expect(p.items.map(i => [i.materialName, i.quantity, i.needDate])).toEqual([['自动电机', 3, null], ['待核对外购件', 0, null]])
    expect(await db.purchasePlan.count({ where: { workOrderNumber: WO } })).toBe(before + 1)
    const no = await db.$transaction(tx => bom.applyTechBom(tx, WO, [{ row: 2, drawingNo: 'PP-DRAW', revision: null, name: '图号工件', quantity: 1 }], { createdBy: 'pp-tech' }))
    expect(no.purchasePlanId).toBeUndefined()
    expect(await db.purchasePlan.count({ where: { workOrderNumber: WO } })).toBe(before + 1)
  })
  it('BOM 应用后事务失败，采购计划与新工件一起回滚', async () => {
    const bom = await import('../../server/services/bom/excel')
    const before = await db.purchasePlan.count({ where: { workOrderNumber: WO } })
    await expect(db.$transaction(async tx => {
      await bom.applyTechBom(tx, WO, [
        { row: 2, drawingNo: 'PP-ROLLBACK', revision: null, name: '回滚工件', quantity: 1 },
        { row: 3, drawingNo: null, revision: null, name: '回滚采购件', quantity: 2 },
      ], { createdBy: 'pp-tech' })
      throw new Error('后续发放失败')
    })).rejects.toThrow('后续发放失败')
    expect(await db.purchasePlan.count({ where: { workOrderNumber: WO } })).toBe(before)
    expect(await db.part.count({ where: { workOrderNumber: WO, drawingNo: 'PP-ROLLBACK' } })).toBe(0)
  })

})
