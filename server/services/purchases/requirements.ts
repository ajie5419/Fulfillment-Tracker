import type { Prisma } from '@prisma/client'
import { FlowError } from '../flow/errors'

type Tx = Prisma.TransactionClient
type Target = { id: string; planBatch: number | null; planDate: Date }

/** The technical issue node is not the receiving commitment. Shared demand must
 * be available for the first batch that needs it. Never rewrite a vendor promise. */
export async function receivingTargets(tx: Tx, workOrderNumber: string) {
  const plan = await tx.workOrderPlan.findUnique({ where: { workOrderNumber }, select: { status: true } })
  if (plan?.status !== 'PUBLISHED') return []
  return tx.planNode.findMany({
    where: { workOrderNumber, milestone: 'MATERIAL', planBatch: { not: null } },
    select: { id: true, planBatch: true, planDate: true }, orderBy: [{ planDate: 'asc' }, { planBatch: 'asc' }],
  })
}

export function targetFor(targets: Target[], batch: number | null) {
  if (!targets.length) return null
  const node = batch ? targets.find(n => n.planBatch === batch) : targets[0]
  if (!node) throw new FlowError('请项目部先发布第' + batch + '批的物料到货节点')
  return node
}

/** Reconcile open demand only inside the approval transaction. Historical
 * arrivals, cancelled lines and draft change proposals retain their dates. */
export async function syncRequirements(tx: Tx, workOrderNumber: string) {
  const targets = await receivingTargets(tx, workOrderNumber)
  if (!targets.length) return
  for (const target of targets) {
    const scope = target === targets[0] ? { OR: [{ planBatch: target.planBatch }, { planBatch: null }] } : { planBatch: target.planBatch }
    await tx.purchasePlanItem.updateMany({
      where: { plan: { workOrderNumber }, AND: [
        scope, { OR: [{ needDate: null }, { needDate: { not: target.planDate } }] },
        { OR: [{ convertedLineId: null }, { convertedLine: { status: 'OPEN' } }] },
      ] }, data: { needDate: target.planDate },
    })
    await tx.purchaseLine.updateMany({
      where: { workOrderNumber, status: 'OPEN', purchasePlanItem: { isNot: null },
        AND: [scope, { OR: [{ planNodeId: null }, { planNodeId: { not: target.id } }, { needDate: { not: target.planDate } }] }] },
      data: { planNodeId: target.id, needDate: target.planDate },
    })
  }
}
