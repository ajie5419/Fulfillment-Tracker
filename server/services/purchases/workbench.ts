import type { Prisma } from '@prisma/client'
import { prisma } from '../../utils/prisma'
import { awaitingDispatch } from '../../../shared/purchases'
import { dateFieldDay, todayDay, factoryDay } from '../../../shared/dates'
import { batchLabel } from '../../../shared/batch-plan'
import type { HandoffAction } from '../../../shared/todo-actions'
import { inDept, isDeptHead, type RoleContext } from '../auth/permissions'
import { handoff } from '../projects/handoff'
import { purchaseLink } from './constants'

export const handoffFields = {
  id: true, workOrderNumber: true, materialName: true, buyerId: true, planBatch: true, stage: true, status: true,
  supplierName: true, contractNo: true, pickupPriority: true, readyAt: true, notifiedAt: true, dispatchedAt: true,
  createdAt: true, checkedAt: true, needDate: true, forecastDate: true, promisedDate: true, qualifiedQty: true, quantity: true,
  payments: { select: { payment: { select: { id: true, kind: true, status: true, statusAt: true, blocksDelivery: true } } } },
} satisfies Prisma.PurchaseLineSelect

export type SupplyLine = Prisma.PurchaseLineGetPayload<{ select: typeof handoffFields }>
export function purchaseStep(line: SupplyLine): HandoffAction | null {
  if (line.status !== 'OPEN' || line.stage === 'TECH_ALIGNMENT') return null
  if (line.stage === 'UNQUALIFIED_REWORK') return 'FIX_RECEIPT'
  if (line.stage === 'ARRIVED_INSPECTING' || line.stage === 'ARRIVED_UNINSPECTED') return 'CHECK_RECEIPT'
  if (line.dispatchedAt || line.stage === 'SHIPPED') return 'TRACK_TRANSIT'
  if (awaitingDispatch(line)) return line.notifiedAt ? 'SEND_FOLLOW' : 'SEND_NOTICE'
  if (line.pickupPriority && !line.readyAt) return 'PICKUP_CHECK'
  if (line.payments.some(({ payment: p }) => p.status !== 'PAID' && (p.kind === 'DELIVERY_PAYMENT' || p.blocksDelivery))) return 'PAY_CONFIRM'
  if (line.pickupPriority && line.readyAt && !line.notifiedAt) return 'PICKUP_REQUEST'
  if (line.notifiedAt) return 'SEND_FOLLOW'
  return !line.contractNo && ['PLAN_RECEIVED', 'CONTRACT_REVIEW'].includes(line.stage) ? 'BUY_CONTRACT' : 'BUY_CHECK'
}

/** Show designated, ready items before a payment request exists. Never create
 * a financial document from the pickup flag or suggest paying the same item twice. */
export async function fundingNeeds(wo: string | undefined, scope?: string[]) {
  if (scope && (!scope.length || (wo && !scope.includes(wo)))) return []
  const candidates = await prisma.purchaseLine.findMany({
    where: { workOrderNumber: wo ?? (scope ? { in: scope } : undefined), status: 'OPEN',
      pickupPriority: { not: null }, readyAt: { not: null }, dispatchedAt: null, notifiedAt: null,
      payments: { none: { payment: { kind: 'DELIVERY_PAYMENT' } } } },
    orderBy: [{ pickupPriority: 'asc' }, { needDate: 'asc' }, { id: 'asc' }], select: handoffFields,
  })
  if (!candidates.length) return []
  const orders = await prisma.qmsWorkOrder.findMany({
    where: { workOrderNumber: { in: [...new Set(candidates.map(l => l.workOrderNumber))] },
      isDeleted: false, status: { not: 'CANCELLED' } }, select: { workOrderNumber: true },
  })
  const active = new Set(orders.map(o => o.workOrderNumber))
  return candidates.filter(l => active.has(l.workOrderNumber) && purchaseStep(l) === 'PICKUP_REQUEST')
    .map(l => ({ id: l.id, workOrderNumber: l.workOrderNumber, batch: batchLabel(l.planBatch), name: l.materialName,
      priority: l.pickupPriority, due: dateFieldDay(l.needDate), link: purchaseLink(l.id) }))
}

export async function purchaseWork(ctx: RoleContext, scope: string[] | undefined, now: Date) {
  const buyer = inDept(ctx, 'PURCHASE')
  const head = isDeptHead(ctx, 'PURCHASE')
  const finance = ctx.roles.includes('FINANCE')
  if ((!buyer && !finance) || (scope && !scope.length)) return []
  const today = todayDay(now)
  const user = ctx.userId
  const orders = await prisma.qmsWorkOrder.findMany({
    where: { workOrderNumber: scope ? { in: scope } : undefined, isDeleted: false, status: { not: 'CANCELLED' } },
    select: { workOrderNumber: true },
  })
  const workOrderNumber = { in: orders.map(o => o.workOrderNumber) }
  const work: ReturnType<typeof handoff>[] = []
  if (finance) {
    const requests = await prisma.paymentRequest.findMany({
      where: { workOrderNumber, status: { not: 'PAID' }, lines: { some: { purchaseLine: { status: 'OPEN' } } } },
      select: { id: true, createdAt: true, workOrderNumber: true, lines: { where: { purchaseLine: { status: 'OPEN' } },
        select: { purchaseLine: { select: { needDate: true, planBatch: true, materialName: true, pickupPriority: true } } } } },
    })
    for (const r of requests) {
      const first = r.lines.map(l => l.purchaseLine).sort((a,b) => +a.needDate - +b.needDate)[0]
      if (!first) continue
      work.push(handoff(user, today, 'PAY_CONFIRM', r.id, r.workOrderNumber,
        batchLabel(first.planBatch) + ' · ' + first.materialName + ' 等' + r.lines.length + '项',
        '按实际付款逐笔登记，未付清保留待办。', '/payments?wo=' + encodeURIComponent(r.workOrderNumber), dateFieldDay(first.needDate), r.createdAt))
    }
  }
  if (!buyer) return work
  const lines = await prisma.purchaseLine.findMany({
    where: { workOrderNumber, status: 'OPEN', ...(head ? {} : { buyerId: user }) },
    select: handoffFields, orderBy: [{ pickupPriority: 'asc' }, { needDate: 'asc' }, { id: 'asc' }],
  })
  for (const line of lines) {
    const next = purchaseStep(line)
    if (!next) continue
    const paid = awaitingDispatch(line)
    const paidOn = paid ? line.payments.flatMap(({payment: p}) => p.kind === 'DELIVERY_PAYMENT' && p.statusAt ? [factoryDay(p.statusAt)] : []).sort().at(-1) : null
    // Escalate on the next factory date while paid goods are still unshipped.
    const escalation = head && line.buyerId !== user && paidOn && paidOn < today && !!line.buyerId
    const pickupReview = head && next === 'PICKUP_CHECK'
    if (!escalation && !pickupReview && line.buyerId && line.buyerId !== user) continue
    const action = escalation ? 'SEND_ESCALATE' : !line.buyerId ? 'BUY_ASSIGN' : next
    const daily = ['BUY_CHECK', 'TRACK_TRANSIT', 'CHECK_RECEIPT', 'PAY_CONFIRM'].includes(action)
    if (daily && line.checkedAt && factoryDay(line.checkedAt) === today) continue
    const due = dateFieldDay(line.needDate)
    const detail = [line.supplierName, line.pickupPriority && '提货顺序 ' + line.pickupPriority, paidOn && paidOn + ' 已付清',
      line.notifiedAt && '已通知供应商', '要求到货 ' + due].filter(Boolean).join(' · ')
    work.push(handoff(user, today, action === 'PAY_CONFIRM' ? 'BUY_CHECK' : action, line.id, line.workOrderNumber,
      batchLabel(line.planBatch) + ' · ' + line.materialName, detail, purchaseLink(line.id),
      [due, paidOn ?? today].sort()[0] ?? due, line.createdAt))
  }
  return work
}
