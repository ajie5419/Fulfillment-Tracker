import { pickupBody } from '../../schemas/purchases'
import { isDeptHead } from '../../services/auth/permissions'
import { FlowForbidden, FlowError } from '../../services/flow/errors'
import { recordAudit } from '../../services/audit/record'
export default defineFlowHandler(async (event,user) => {
  const { workOrderNumber, planBatch, priority } = await parseBody(event,pickupBody)
  await assertCanSee(event,workOrderNumber)
  const ctx = await getRoleContext(event)
  if (!ctx.isAdmin && !isDeptHead(ctx,'PROJECT')) throw new FlowForbidden('仅项目部负责人可指定提货项目')
  return prisma.$transaction(async tx => {
    const { count } = await tx.purchaseLine.updateMany({ where: { workOrderNumber, planBatch: planBatch ?? undefined, status: 'OPEN' }, data: { pickupPriority: priority } })
    if (!count) throw new FlowError('该项目或批次没有待到货物料')
    await recordAudit(tx, { action:'purchase.pickup', entityType:'WorkOrder', entityId:workOrderNumber, actorId:user.qmsUserId, metadata:{ priority, planBatch:planBatch ?? null, count } })
    return { count }
  })
})
