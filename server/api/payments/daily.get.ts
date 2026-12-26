import { canOperate, canSeeAmount } from '../../services/auth/permissions'
import { receiptDay } from '../../schemas/purchases'
import { FlowForbidden } from '../../services/flow/errors'

export default defineFlowHandler(async event => {
  const ctx = await getRoleContext(event)
  if (!canSeeAmount(ctx, null)) throw new FlowForbidden('无付款明细权限')
  const { date } = parseQuery(event, receiptDay)
  const orders = scopeWorkOrders(await getScope(event))
  const canPublish = canOperate(ctx,'purchase')
  const rows = await prisma.paymentReceipt.findMany({
    where: { paidDate: date, request: orders ? { workOrderNumber: { in: orders } } : undefined },
    select: { id: true, amount: true, publishedAt: true, request: { select: {
      id: true, workOrderNumber: true, lines: { select: { purchaseLine: { select: { materialName: true, supplierName: true, planBatch: true, contractNo: true } } } }
    } } }, orderBy: { createdAt: 'asc' }
  })
  return { canPublish, rows: rows.map(r => ({
    id: r.id, amount: Number(r.amount), publishedAt: r.publishedAt, wo: r.request.workOrderNumber, requestId: r.request.id,
    suppliers: [...new Set(r.request.lines.map(l => l.purchaseLine.supplierName).filter(Boolean))].join('、'),
    detail: r.request.lines.map(({purchaseLine:l}) => [l.planBatch ? '第' + l.planBatch + '批' : '', l.materialName, l.contractNo].filter(Boolean).join(' ')).join('、'),
  })) }
})
