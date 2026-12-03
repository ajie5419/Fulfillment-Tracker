import { dateFieldDay } from '../../../shared/dates'
import { prisma } from '../../utils/prisma'
import { ACTIVE_WO_WHERE } from '../workorder/active'
import { partIdsOf } from '../releases/constants'
import { RETURN_TYPES } from './flow'
import { loadNames } from './names'

/** The matrix includes queued steps and older completions that the actionable queue intentionally omits. */
export async function listDeliveryProgress(visible?: string[], wo?: string) {
  const orders = await prisma.qmsWorkOrder.findMany({
    where: { ...ACTIVE_WO_WHERE, workOrderNumber: { equals: wo, in: visible } },
    select: { workOrderNumber: true, projectName: true, customerName: true, deliveryDate: true },
    orderBy: [{ deliveryDate: 'asc' }, { workOrderNumber: 'asc' }],
  })
  const numbers = orders.map((order) => order.workOrderNumber)
  const parts = await prisma.part.findMany({
    where: { workOrderNumber: { in: numbers } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      workOrderNumber: true,
      name: true,
      drawingNo: true,
      productName: true,
      setLabel: true,
      quantity: true,
      drawingTasks: {
        where: { task: { taskType: 'DRAWING', status: { not: 'CANCELLED' } } },
        select: { task: { select: { id: true, planDate: true } } },
      },
      steps: {
        orderBy: { seq: 'asc' },
        select: {
          id: true,
          processId: true,
          seq: true,
          mode: true,
          status: true,
          supplierId: true,
          ownerId: true,
          planStartDate: true,
          dueDate: true,
          promisedReturnDate: true,
        },
      },
    },
  })
  const steps = parts.flatMap((p) => p.steps)
  const [names, releases, sums] = await Promise.all([
    loadNames({
      process: steps.map((s) => s.processId),
      supplier: steps.map((s) => s.supplierId),
      user: steps.map((s) => s.ownerId),
    }),
    prisma.release.findMany({
      where: {
        workOrderNumber: { in: [...new Set(parts.map((p) => p.workOrderNumber))] },
        type: 'DRAWING',
        status: 'ACTIVE',
      },
      select: { partIds: true, drawingTaskId: true },
    }),
    prisma.flowEvent.groupBy({
      by: ['stepId'],
      where: { stepId: { in: steps.map((s) => s.id) }, type: { in: RETURN_TYPES } },
      _sum: { qty: true },
    }),
  ])
  const issuedTasks = new Set(releases.map((r) => r.drawingTaskId))
  const issuedParts = new Set(releases.flatMap((r) => partIdsOf(r.partIds)))
  const quantities = new Map(sums.map((s) => [s.stepId, s._sum.qty ?? 0]))
  const day = (d: Date | null) => d && dateFieldDay(d)
  return {
    orders: orders.map((o) => ({ ...o, deliveryDate: dateFieldDay(o.deliveryDate) })),
    parts: parts.map((p) => {
      const { drawingTasks, steps: route, ...part } = p
      const pending = drawingTasks.filter((t) => !issuedTasks.has(t.task.id))
      const planDates = (pending.length ? pending : drawingTasks).map((t) => dateFieldDay(t.task.planDate)).sort()
      const drawing = drawingTasks.length
        ? { planned: drawingTasks.length, done: drawingTasks.length - pending.length, due: planDates[0] ?? null }
        : issuedParts.has(p.id)
          ? { planned: 1, done: 1, due: null }
          : null
      return {
        ...part,
        drawing,
        steps: route.map((s) => ({
          id: s.id,
          seq: s.seq,
          processId: s.processId,
          name: names.process.get(s.processId) ?? s.processId,
          mode: s.mode,
          status: s.status,
          team: names.supplier.get(s.supplierId ?? '') ?? null,
          owner: names.user.get(s.ownerId ?? '') ?? null,
          start: day(s.planStartDate),
          due: day(s.dueDate),
          promised: day(s.promisedReturnDate),
          done: quantities.get(s.id) ?? 0,
        })),
      }
    }),
  }
}
