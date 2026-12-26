import { INCOMING_REVIEW_TEXT, needsIncomingReview } from '../../../shared/purchases'
import { prisma } from '../../utils/prisma'
import { canOperate, type RoleContext } from '../auth/permissions'
import { canSee, type Scope } from '../auth/scope'
import { recordAudit } from '../audit/record'
import { FlowError, FlowForbidden } from '../flow/errors'
import { inspectionWorkOrders } from '../flow/inspection'
import { findPurchaseCandidates, isIncomingInspection } from './constants'
import { applyInspection, MANUAL_TRACKING, TRACKING } from './incoming'
import { lockExistingLine, purchaseTx } from './purchases'
import type { IncomingAction } from '../../schemas/incoming'

type Access = { ctx: RoleContext; scope: Scope }
const allowed = ({ ctx, scope }: Access, workOrderNumber: string) =>
  canSee(scope, workOrderNumber) && canOperate(ctx, 'purchase', { workOrderNumber })

/** 列表只返回有采购处理权限的工单。展开一条时才拉取可关联的采购行。 */
export async function pendingIncoming(access: Access, wo?: string) {
  const checks = await prisma.incomingCheck.findMany({
    where: { result: { in: Object.keys(INCOMING_REVIEW_TEXT) } }, select: { qmsInspectionId: true, result: true },
  })
  const reasons = new Map(checks.map(c => [c.qmsInspectionId, c.result]))
  const inspections = await prisma.qmsInspection.findMany({
    where: { id: { in: [...reasons.keys()] }, isDeleted: false, status: { not: 'CANCELLED' } },
    orderBy: [{ submittedAt: 'desc' }, { id: 'asc' }],
    select: { id: true, requestNo: true, partName: true, quantity: true, supplierName: true, submittedAt: true,
      category: true, processName: true, workOrderNumber: true, workOrderNumbers: true },
  })
  return inspections.flatMap(ins => {
    const reason = reasons.get(ins.id)
    if (!reason || !needsIncomingReview(reason) || !isIncomingInspection(ins)) return []
    const all = inspectionWorkOrders(ins)
    const orders = all.filter(n => allowed(access, n))
    if (!orders.length || (wo && !orders.includes(wo))) return []
    return [{ id: ins.id, requestNo: ins.requestNo, orders, reason, partName: ins.partName, quantity: ins.quantity,
      supplierName: ins.supplierName, submittedAt: ins.submittedAt, canDismiss: orders.length === all.length }]
  })
}

export async function incomingChoices(access: Access, id: string) {
  const ins = await prisma.qmsInspection.findUnique({ where: { id } })
  if (!ins || ins.isDeleted || ins.status === 'CANCELLED' || !isIncomingInspection(ins)) throw new FlowError('报检已失效')
  const orders = inspectionWorkOrders(ins).filter(n => allowed(access, n))
  if (!orders.length) throw new FlowForbidden('没有采购处理权限')
  const check = await prisma.incomingCheck.findUnique({ where: { qmsInspectionId: id } })
  if (!check || !needsIncomingReview(check.result)) throw new FlowError('报检已处理，请刷新')
  const lines = await prisma.purchaseLine.findMany({
    where: { workOrderNumber: { in: orders }, status: 'OPEN', qmsInspectionId: null },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
  })
  const exact = new Set(findPurchaseCandidates(ins, lines).map(l => l.id))
  return findPurchaseCandidates(ins, lines, true).map(l => ({
    id: l.id, workOrderNumber: l.workOrderNumber, materialName: l.materialName, spec: l.spec,
    planBatch: l.planBatch, qualifiedQty: l.qualifiedQty, quantity: l.quantity.toString(), unit: l.unit, supplierName: l.supplierName, needDate: l.needDate, exact: exact.has(l.id),
  })).sort((a, b) => Number(b.exact) - Number(a.exact))
}

export function reviewIncoming(access: Access, id: string, input: IncomingAction) {
  return purchaseTx(async tx => {
    await tx.$queryRaw`SELECT id FROM qms_inspection WHERE id = ${id} FOR UPDATE`
    const where = { qmsInspectionId: id }
    const ins = await tx.qmsInspection.findUnique({ where: { id } })
    const check = await tx.incomingCheck.findUnique({ where })
    if (!ins || ins.isDeleted || ins.status === 'CANCELLED' || !isIncomingInspection(ins) || !check || !needsIncomingReview(check.result))
      throw new FlowError('报检已处理或失效，请刷新')
    const orders = inspectionWorkOrders(ins)
    if (!orders.some(n => allowed(access, n))) throw new FlowForbidden('没有采购处理权限')
    const actorId = access.ctx.userId
    const audit = (result: string, lineId?: string) => recordAudit(tx, {
      action: 'purchase.inspection.' + input.action, entityType: 'QmsInspection', entityId: id, actorId,
      metadata: { previous: check.result, result, purchaseLineId: lineId ?? null },
    })
    if (input.action === 'dismiss') {
      if (!orders.every(n => allowed(access, n))) throw new FlowForbidden('请由有全部关联工单权限的采购人员复核')
      await tx.incomingCheck.update({ where, data: { result: 'SKIPPED', purchaseLineId: null } })
      await audit('SKIPPED')
      return { result: 'SKIPPED' } as const
    }
    let lineId: string
    if (input.action === 'retry') {
      const lines = await tx.purchaseLine.findMany({ where: { workOrderNumber: { in: orders }, status: 'OPEN', qmsInspectionId: null } })
      const hits = findPurchaseCandidates(ins, lines)
      const first = hits[0]
      if (!first || hits.length !== 1) {
        const result = first ? 'MULTIPLE' : 'NO_CANDIDATE'
        await tx.incomingCheck.update({ where, data: { result } })
        await audit(result)
        return { result } as const
      }
      lineId = first.id
    } else lineId = input.lineId
    const line = await lockExistingLine(tx, lineId)
    if (!line || !orders.includes(line.workOrderNumber) || !allowed(access, line.workOrderNumber))
      throw new FlowForbidden('请在有权限的关联工单内选择采购行')
    if (!findPurchaseCandidates(ins, [line], input.action === 'link').length)
      throw new FlowError('采购行已处理、供应商不符或登记晚于报检，请重新选择')
    // 只有本次明确核对过的异名关联可放宽后续名称检查，普通重试仍走原自动匹配规则。
    const tracking = input.action === 'link' && !findPurchaseCandidates(ins, [line]).length ? MANUAL_TRACKING : TRACKING
    await tx.incomingCheck.update({ where, data: { result: tracking, purchaseLineId: line.id } })
    await applyInspection(tx, ins, line, actorId)
    const { result } = await tx.incomingCheck.findUniqueOrThrow({ where, select: { result: true } })
    await audit(result, line.id)
    return { result } as const
  })
}
