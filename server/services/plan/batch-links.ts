import type { PlanNode, Prisma } from '@prisma/client'
import { FlowError } from '../flow/errors'
import { BUSINESS_DEPT_NAME } from '../../../shared/business-depts'
import { MILESTONES, MILESTONE_DEPT, isMilestone } from '../../../shared/batch-plan'

type Tx = Prisma.TransactionClient
type Link = Pick<PlanNode, 'workOrderNumber' | 'planBatch' | 'milestone' | 'dept'>

/** A batch link is execution identity. Do not silently transfer existing tasks between batches. */
export async function checkBatchLink(tx: Tx, link: Link, previous?: PlanNode) {
  const { workOrderNumber, planBatch, milestone, dept } = link
  if (previous && (previous.planBatch !== planBatch || previous.milestone !== milestone)) {
    await ensureUnbound(tx, previous.id)
  }
  if (milestone && !planBatch) throw new FlowError('请先选择设备批次')
  if (!planBatch) return
  if (isMilestone(milestone) && dept !== MILESTONE_DEPT[milestone])
    throw new FlowError(MILESTONES[milestone] + '节点请选择' + BUSINESS_DEPT_NAME[MILESTONE_DEPT[milestone]])
  if (isMilestone(milestone) && await tx.planNode.count({ where: {
    workOrderNumber, planBatch, milestone, ...(previous ? { id: { not: previous.id } } : {}),
  } })) throw new FlowError('该批次已关联' + MILESTONES[milestone] + '节点')
  const order = await tx.qmsWorkOrder.findUniqueOrThrow({ where: { workOrderNumber }, select: { quantity: true } })
  const exists = await tx.projectUnit.count({ where: { workOrderNumber, planBatch, ordinal: { lte: order.quantity } } })
  if (!exists) throw new FlowError('当前工单没有该批次的设备，请先设置设备分批')
}

export async function ensureUnbound(tx: Tx, id: string) {
  const used = await tx.planNode.count({ where: { id, OR: [
    { manualDoneAt: { not: null } }, { purchaseLines: { some: {} } }, { drawingTasks: { some: {} } },
    { routeSteps: { some: {} } }, { assemblyNodes: { some: {} } }, { planTasks: { some: {} } },
    { purchasePlans: { some: {} } },
  ] } })
  if (used) throw new FlowError('已有执行记录或关联任务，请先核对后再调整批次关联')
}
