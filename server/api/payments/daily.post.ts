import { publishReceipts } from '../../schemas/purchases'
import { recordAudit } from '../../services/audit/record'
import { FlowError } from '../../services/flow/errors'

export default defineFlowHandler(async (event,user) => {
  await assertCanOperate(event,'purchase')
  const { ids, date } = await parseBody(event, publishReceipts)
  const orders = scopeWorkOrders(await getScope(event))
  return prisma.$transaction(async tx => {
    // Publish only the exact reviewed set. New or concurrently published rows require a refresh.
    const { count } = await tx.paymentReceipt.updateMany({
      where: { id: { in: ids }, paidDate: date, publishedAt: null, request: orders ? { workOrderNumber: { in: orders } } : undefined },
      data: { publishedAt: new Date(), publishedBy: user.qmsUserId }
    })
    if (count !== ids.length) throw new FlowError('付款明细已变动，请刷新后核对')
    await recordAudit(tx, { action: 'payment.publish', entityType: 'PaymentReceiptDay', entityId: date.toISOString().slice(0,10), actorId: user.qmsUserId, metadata: { count } })
    return { count }
  })
})
