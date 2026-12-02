import { recordPlanChange } from '../audit/record'
import type { Prisma } from '@prisma/client'
import { dateFieldDay } from '../../../shared/dates'
import { splitDeadline, SPLIT_REASON_LIMIT } from '../../../shared/plan-split'
import { FlowError } from '../flow/errors'

/** Called before a manual attachment, in the same transaction as the new task.
 * Existing links and automated downstream conversions are not new department submissions.
 */
export async function recordSplit(
  tx: Prisma.TransactionClient,
  nodeId: string | null | undefined,
  actorId: string | undefined,
  reason: string | undefined,
  taskNames: string | string[],
  oldNodeId?: string | null,
) {
  if (!nodeId || nodeId === oldNodeId) return
  const names = Array.isArray(taskNames) ? taskNames : [taskNames]
  if (!names.length) return
  const node = await tx.planNode.findUniqueOrThrow({
    where: { id: nodeId }, select: { id: true, workOrderNumber: true, name: true, createdAt: true },
  })
  const plan = await tx.workOrderPlan.findUnique({ where: { workOrderNumber: node.workOrderNumber }, select: { status: true, publishedAt: true } })
  if (plan?.status !== 'PUBLISHED' || !plan.publishedAt) return
  const offDays = await tx.offDay.findMany({ select: { date: true } })
  const deadline = splitDeadline(plan.publishedAt, node.createdAt, offDays.map(d => dateFieldDay(d.date)))
  if (!deadline || Date.now() < +deadline) return
  if (!reason?.trim()) throw new FlowError('已过分解截止时间，请填写追加原因', 'SPLIT_REASON_REQUIRED')
  if (!actorId) throw new FlowError('缺少分解操作人')
  if (reason.trim().length > SPLIT_REASON_LIMIT) throw new FlowError(`追加原因最多 ${SPLIT_REASON_LIMIT} 字`)

  // Serialize concurrent first submissions. A locking read also sees a log committed
  // after this transaction acquired its original MySQL read snapshot.
  await tx.$queryRaw`SELECT id FROM plan_node WHERE id = ${nodeId} FOR UPDATE`
  const prior = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM plan_change_log WHERE nodeId = ${nodeId} AND kind IN ('LATE_FIRST','LATE_ADD') LIMIT 1 FOR UPDATE`
  const where = { planNodeId: nodeId }
  const counts = prior.length ? [] : await Promise.all([
    tx.planTask.count({ where }), tx.drawingTask.count({ where }), tx.purchaseLine.count({ where }),
    tx.routeStep.count({ where }), tx.assemblyNode.count({ where }),
  ])
  let hasPrevious = prior.length > 0 || counts.some(Boolean)
  for (const name of names) {
    await recordPlanChange(tx, { data: {
      workOrderNumber: node.workOrderNumber, nodeId, nodeName: node.name,
      kind: hasPrevious ? 'LATE_ADD' : 'LATE_FIRST',
      reason: name.slice(0, 191) + '：' + reason.trim(), actorId,
    } })
    hasPrevious = true
  }
}
