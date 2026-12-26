import { batchQuery } from '../../../shared/project-center'
import { FlowError } from '../../services/flow/errors'
import { requirePlanner } from '../../services/projects/reviews'

export default defineFlowHandler(async (event) => {
  const key = parseQuery(event, batchQuery)
  await assertCanSee(event, key.workOrderNumber)
  requirePlanner(await getRoleContext(event))
  const [order, profile, units] = await prisma.$transaction([
    prisma.qmsWorkOrder.findFirst({
      where: { ...key, isDeleted: false, status: { not: 'CANCELLED' } },
      select: { workOrderNumber: true, quantity: true },
    }),
    prisma.projectProfile.findUnique({ where: key, select: { version: true } }),
    prisma.projectUnit.findMany({ where: key, select: { ordinal: true, serial: true, planBatch: true, departed: true } }),
  ])
  if (order?.workOrderNumber !== key.workOrderNumber) throw new FlowError('工单不可用')
  return { quantity: order.quantity, version: profile?.version ?? 0, units }
})
