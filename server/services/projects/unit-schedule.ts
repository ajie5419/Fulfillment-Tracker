import type { Prisma } from '@prisma/client'
import { dateFieldDay } from '../../../shared/dates'
import { FlowError } from '../flow/errors'
import type { Schedule } from '../../../shared/project-center'

type Tx = Prisma.TransactionClient
const dates = { ASSEMBLED: 'assemblyMonth', DEPARTED: 'shipmentPlan', ACCEPTED: 'acceptancePlan' } as const

/** Approval owns planned dates. A completed actual is never rescheduled. */
export async function syncUnitSchedule(tx: Tx, workOrderNumber: string) {
  const nodes = await tx.planNode.findMany({
    where: { workOrderNumber, planBatch: { not: null }, milestone: { in: Object.keys(dates) } },
    select: { planBatch: true, planDate: true, milestone: true },
  })
  for (const n of nodes) {
    const date = dateFieldDay(n.planDate)
    const where = { workOrderNumber, planBatch: n.planBatch }
    if (n.milestone === 'ASSEMBLED') {
      const assemblyMonth = date.slice(0,7)
      await tx.projectUnit.updateMany({ where: { ...where, assembled: null, OR: [{ assemblyMonth: null }, { assemblyMonth: { not: assemblyMonth } }] }, data: { assemblyMonth } })
    }
    if (n.milestone === 'DEPARTED') await tx.projectUnit.updateMany({ where: { ...where, departed: null, OR: [{ shipmentPlan: null }, { shipmentPlan: { not: date } }] }, data: { shipmentPlan: date } })
    if (n.milestone === 'ACCEPTED') await tx.projectUnit.updateMany({ where: { ...where, accepted: null, OR: [{ acceptancePlan: null }, { acceptancePlan: { not: date } }] }, data: { acceptancePlan: date } })
  }
}

export async function checkUnitSchedule(tx: Tx, workOrderNumber: string, rows: { planBatch: number | null }[], s: Schedule) {
  const batches = [...new Set(rows.flatMap(r => r.planBatch ? [r.planBatch] : []))]
  if (!batches.length && !s.syncPlan) return
  const plan = await tx.workOrderPlan.findUnique({ where: { workOrderNumber } })
  if (plan?.status !== 'PUBLISHED') return
  const nodes = await tx.planNode.findMany({ where: { workOrderNumber, planBatch: { not: null } } })
  if (nodes.length && s.syncPlan) throw new FlowError('已启用分批计划，请在项目总计划调整对应批次节点')
  for (const n of nodes) {
    if (!n.planBatch || !batches.includes(n.planBatch) || !n.milestone || !Object.hasOwn(dates, n.milestone)) continue
    const field = dates[n.milestone as keyof typeof dates]
    const expected = dateFieldDay(n.planDate)
    if (s[field] !== (field === 'assemblyMonth' ? expected.slice(0,7) : expected))
      throw new FlowError('该设备排期已由批次节点控制，请在项目总计划调整')
  }
}
