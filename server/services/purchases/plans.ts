import { receivingTargets, targetFor } from './requirements'
import { recordAudit } from '../audit/record'
import { logEvent } from '../../observability/logger'
import type { Prisma } from '@prisma/client'
import type { z } from 'zod'
import { prisma } from '../../utils/prisma'
import { FlowError } from '../flow/errors'
import { resolvePlanNode } from '../plan/links'
import { createLine, lockParts, purchaseTx } from './purchases'
import { PURCHASE_PLAN_ISSUED, purchasePlanEditable, purchasePlanProgress, purchasePlanTransition } from '../../../shared/purchase-plans'
import type { newPlanBody, planHeadBody, planItemBody } from '../../schemas/purchase-plans'
import { DEFAULT_PAGE_SIZE } from '../../../shared/pagination'

type Tx = Prisma.TransactionClient
const itemInclude = { convertedLine: { select: { id: true, status: true, buyerId: true } }, part: { select: { id: true, name: true, drawingNo: true } } } as const
const include = { items: { include: itemInclude, orderBy: [{ sortOrder: 'asc' as const }, { id: 'asc' as const }] }, planNode: { select: { id: true, name: true, seq: true, planDate: true } } } satisfies Prisma.PurchasePlanInclude

async function lockPlan(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM purchase_plan WHERE id = ${id} FOR UPDATE`
  const plan = await tx.purchasePlan.findUnique({ where: { id } })
  if (!plan) throw new FlowError('采购计划不存在')
  return plan
}
function editable(status: Parameters<typeof purchasePlanEditable>[0]) {
  if (!purchasePlanEditable(status)) throw new FlowError('已下发的采购计划不可编辑，请先撤回')
}
export async function workOrderOfPurchasePlan(id: string) {
  const plan = await prisma.purchasePlan.findUnique({ where: { id }, select: { workOrderNumber: true } })
  if (!plan) throw new FlowError('采购计划不存在')
  return plan.workOrderNumber
}
export async function createPurchasePlan(input: z.output<typeof newPlanBody>, actorId: string) {
  return purchaseTx(async tx => {
    if (!await tx.qmsWorkOrder.findFirst({ where: { workOrderNumber: input.workOrderNumber, isDeleted: false } })) throw new FlowError('工单不存在或已删除')
    const link = await resolvePlanNode(tx, input.workOrderNumber, input.planNodeId, { creating: true })
    return tx.purchasePlan.create({ data: { ...input, planNodeId: link.value ?? null, createdBy: actorId } })
  })
}
export async function updatePurchasePlan(id: string, input: z.output<typeof planHeadBody>) {
  return purchaseTx(async tx => {
    const plan = await lockPlan(tx, id)
    editable(plan.status)
    const link = await resolvePlanNode(tx, plan.workOrderNumber, input.planNodeId, { creating: false, oldNodeId: plan.planNodeId })
    return tx.purchasePlan.update({ where: { id }, data: { ...input, planNodeId: link.value } })
  })
}
export async function savePurchasePlanItem(planId: string, id: string | null, input: z.output<typeof planItemBody>) {
  return purchaseTx(async tx => {
    // 与 createLine 一样，先锁工件，后锁计划头，所有明细写入由计划头串行化。
    await lockParts(tx, [input.partId])
    const plan = await lockPlan(tx, planId)
    editable(plan.status)
    const old = id ? await tx.purchasePlanItem.findFirst({ where: { id, planId } }) : null
    if (id && !old) throw new FlowError('计划明细不存在')
    if (old?.convertedLineId) throw new FlowError('已转采购行的明细不可修改')
    if (input.partId && !await tx.part.findFirst({ where: { id: input.partId, workOrderNumber: plan.workOrderNumber } })) throw new FlowError('工件不存在或不属于该工单')
    const { allocations, ...fields } = input
    const targets = await receivingTargets(tx, plan.workOrderNumber)
    const data = { ...fields, needDate: targetFor(targets, allocations ? null : old?.planBatch ?? null)?.planDate ?? input.needDate ?? null, partId: input.partId || null }
    if (allocations?.length) {
      const wo = plan.workOrderNumber
      await tx.$queryRaw`SELECT workOrderNumber FROM project_profile WHERE workOrderNumber = ${wo} FOR UPDATE`
      const units = await tx.projectUnit.findMany({ where: { workOrderNumber: wo } })
      const batches = new Set(allocations.map(x => x.batch))
      if (batches.size !== allocations.length || allocations.some(x => !units.some(u => u.planBatch === x.batch)))
        throw new FlowError('批次重复或不属于当前工单')
      const scale = 1000
      if (allocations.some(x => Math.abs(x.quantity * scale - Math.round(x.quantity * scale)) > 1e-6) ||
          allocations.reduce((n,x) => n + Math.round(x.quantity * scale), 0) !== Math.round(input.quantity * scale))
        throw new FlowError('每批最多三位小数，合计必须等于需求数量')
      // Persist one independently assignable line per batch in the same transaction.
      const lines = allocations.map(x => ({ ...data, planBatch: x.batch, quantity: x.quantity, needDate: targetFor(targets, x.batch)?.planDate ?? x.date }))
      if (lines.length > 1) await tx.purchasePlanItem.createMany({ data: lines.slice(1).map(line => ({ ...line, planId })) })
      Object.assign(data, lines[0])
    }
    if (allocations && !allocations.length) Object.assign(data, { planBatch: null })
    return id ? tx.purchasePlanItem.update({ where: { id }, data }) : tx.purchasePlanItem.create({ data: { ...data, planId } })
  })
}
export async function deletePurchasePlanItem(planId: string, id: string) {
  return purchaseTx(async tx => {
    editable((await lockPlan(tx, planId)).status)
    const item = await tx.purchasePlanItem.findFirst({ where: { id, planId } })
    if (!item) throw new FlowError('计划明细不存在')
    if (item.convertedLineId) throw new FlowError('已转采购行的明细不可删除')
    await tx.purchasePlanItem.delete({ where: { id } })
    return { ok: true }
  })
}
export async function changePurchasePlanStatus(id: string, action: 'issue' | 'withdraw', actorId: string) {
  return purchaseTx(async tx => {
    const plan = await lockPlan(tx, id)
    const status = purchasePlanTransition(plan.status, action)
    if (!status) throw new FlowError(action === 'issue' ? '计划已下发，请刷新' : '只有已下发的计划可以撤回')
    const now = new Date()
    if (action === 'issue') {
      const items = await tx.purchasePlanItem.findMany({ where: { planId: id } })
      if (!items.length) throw new FlowError('请先添加计划明细')
      const targets = await receivingTargets(tx, plan.workOrderNumber)
      const link = await resolvePlanNode(tx, plan.workOrderNumber, plan.planNodeId ?? targets[0]?.id, { creating: true })
      const legacy = !targets.length && link.node ? await tx.planNode.findUnique({
        where: { id: link.node.id }, select: { dept: true, planDate: true },
      }) : null
      const published = legacy && (await tx.workOrderPlan.findUnique({ where: { workOrderNumber: plan.workOrderNumber } }))?.status === 'PUBLISHED'
      if (published && legacy.dept !== 'PURCHASE') throw new FlowError('请先关联已发布的采购到货节点，技术下发日期不作为到货日')
      const useLegacyDate = published && legacy.dept === 'PURCHASE'
      for (const batch of new Set(items.filter(i => !i.convertedLineId).map(i => i.planBatch))) {
        const due = targetFor(targets, batch)?.planDate ?? (!batch && useLegacyDate ? legacy.planDate : null)
        if (due) await tx.purchasePlanItem.updateMany({ where: { planId: id, planBatch: batch, convertedLineId: null }, data: { needDate: due } })
        else if (items.some(i => i.planBatch === batch && !i.convertedLineId && !i.needDate)) throw new FlowError('请补齐每行需求日和大于 0 的数量再下发')
      }
      if (items.some(i => Number(i.quantity) <= 0)) throw new FlowError('请补齐每行需求日和大于 0 的数量再下发')
      let notified = 0
      if (items.some(i => i.convertedLineId === null)) {
        const heads = await tx.notifyRole.findMany({ where: { role: 'DEPT_HEAD', department: 'PURCHASE' }, select: { userId: true } })
        const owners = [...new Set(heads.map(h => h.userId))]
        await tx.todo.createMany({ data: owners.map(ownerId => ({ ownerId, action: PURCHASE_PLAN_ISSUED, refType: 'purchasePlan', refId: id })) })
        notified = owners.length
      }
      await tx.purchasePlan.update({ where: { id }, data: { status, revision: { increment: 1 }, issuedBy: actorId, issuedAt: now } })
      return { status, notified }
    }
    await tx.purchasePlan.update({ where: { id }, data: { status } })
    await tx.todo.updateMany({ where: { refType: 'purchasePlan', refId: id, action: PURCHASE_PLAN_ISSUED, status: 'OPEN' }, data: { status: 'CANCELLED', doneAt: now } })
    return { status, notified: 0 }
  })
}
export async function convertPurchasePlan(id: string, itemIds: string[] | undefined, actorId: string, buyerId = actorId) {
  const current = await prisma.purchasePlan.findUnique({ where: { id }, select: { status: true } })
  if (!current) throw new FlowError('采购计划不存在')
  if (current.status !== 'ISSUED') throw new FlowError('只有已下发的计划可以转入采购行')
  const wanted = await prisma.purchasePlanItem.findMany({ where: { planId: id, ...(itemIds ? { id: { in: itemIds } } : { convertedLineId: null }) }, select: { id: true }, orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] })
  const ids = itemIds ? [...new Set(itemIds)] : wanted.map(i => i.id)
  const results: { itemId: string; lineId?: string; error?: string }[] = []
  for (const itemId of ids) {
    try {
      const line = await purchaseTx(async tx => {
        const before = await tx.purchasePlanItem.findFirst({ where: { id: itemId, planId: id } })
        if (!before) throw new FlowError('计划明细不存在')
        await lockParts(tx, [before.partId])
        const plan = await lockPlan(tx, id)
        if (plan.status !== 'ISSUED') throw new FlowError('只有已下发的计划可以转入采购行')
        const item = await tx.purchasePlanItem.findFirstOrThrow({ where: { id: itemId, planId: id } })
        if (item.convertedLineId) throw new FlowError('这一行已转采购行，不可重复转入')
        if (!item.needDate || Number(item.quantity) <= 0) throw new FlowError('需求日或数量不完整')
        const target = targetFor(await receivingTargets(tx, plan.workOrderNumber), item.planBatch)
        if (!target && plan.planNodeId) {
          const linked = await tx.planNode.findUnique({ where: { id: plan.planNodeId }, select: { dept: true } })
          if (linked?.dept === 'TECH') throw new FlowError('请先由项目部设置采购到货节点，再分配采购员')
        }
        const line = await createLine({ workOrderNumber: plan.workOrderNumber, materialName: item.materialName, spec: item.spec, quantity: Number(item.quantity), unit: item.unit, needDate: target?.planDate ?? item.needDate, partId: item.partId, supplierName: item.supplierName, planNodeId: target?.id ?? plan.planNodeId, buyerId, planBatch: item.planBatch, note: item.note }, actorId, tx)
        await recordAudit(tx, { action: 'purchase.assign', entityType: 'PurchaseLine', entityId: line.id, actorId, metadata: { buyerId, itemId } })
        await tx.purchasePlanItem.update({ where: { id: itemId }, data: { convertedLineId: line.id } })
        if (!await tx.purchasePlanItem.count({ where: { planId: id, convertedLineId: null } })) {
          await tx.todo.updateMany({ where: { refType: 'purchasePlan', refId: id, action: PURCHASE_PLAN_ISSUED, status: 'OPEN' }, data: { status: 'DONE', doneAt: new Date() } })
        }
        return line
      })
      results.push({ itemId, lineId: line.id })
    } catch (err) {
      // 单行事务失败已回滚，其他行继续；不向客户端透传数据库内部错误。
      if (!(err instanceof FlowError)) logEvent('error', 'purchase.convert.failed', { entityId: itemId }, err)
      results.push({ itemId, error: err instanceof FlowError ? err.message : '转入失败，请刷新后重试' })
    }
  }
  return { results, succeeded: results.filter(r => r.lineId).length, failed: results.filter(r => r.error).length }
}
function describe(plan: Prisma.PurchasePlanGetPayload<{ include: typeof include }>) {
  return { ...plan, items: plan.items.map(i => ({ ...i, quantity: Number(i.quantity) })), progress: purchasePlanProgress(plan.items) }
}
export async function getPurchasePlan(id: string) {
  const plan = await prisma.purchasePlan.findUnique({ where: { id }, include })
  if (!plan) throw new FlowError('采购计划不存在')
  const units = await prisma.projectUnit.findMany({ where: { workOrderNumber: plan.workOrderNumber, planBatch: { not: null } }, select: { ordinal: true, serial: true, planBatch: true }, orderBy: { ordinal: 'asc' } })
  const targets = await receivingTargets(prisma, plan.workOrderNumber)
  return { ...describe(plan), units, targets }
}
export async function listPurchasePlans(filter: { workOrderNumber?: string; status?: 'DRAFT' | 'ISSUED' | 'WITHDRAWN'; page?: number; pageSize?: number; visibleWorkOrders?: string[] }) {
  const where: Prisma.PurchasePlanWhereInput = { AND: [filter.visibleWorkOrders ? { workOrderNumber: { in: filter.visibleWorkOrders } } : {}, filter.workOrderNumber ? { workOrderNumber: filter.workOrderNumber } : {}, filter.status ? { status: filter.status } : {}] }
  const total = await prisma.purchasePlan.count({ where })
  const pageSize = filter.pageSize ?? DEFAULT_PAGE_SIZE
  const page = Math.min(filter.page ?? 1, Math.max(1, Math.ceil(total / pageSize)))
  const rows = await prisma.purchasePlan.findMany({ where, include: { planNode: include.planNode, items: { select: { convertedLineId: true, convertedLine: { select: { status: true } } } } }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * pageSize, take: pageSize })
  return { rows: rows.map(({ items, ...plan }) => ({ ...plan, progress: purchasePlanProgress(items) })), total, page, pageSize }
}
