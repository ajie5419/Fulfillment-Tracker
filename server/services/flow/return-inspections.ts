import type { QmsInspection } from '@prisma/client'
import { outsourceInspectionState } from '../../../shared/outsource-inspection'
import { prisma } from '../../utils/prisma'
import { RETURN_TYPES } from './flow'

type Inspection = Pick<QmsInspection, 'requestNo' | 'quantity' | 'status' | 'inspectionResult' | 'isDeleted' | 'unqualifiedQuantity' | 'linkedIssueId' | 'linkedIssueNo'>

function inspectionBatch(event: { id: string; qty: number; qmsInspectionId: string | null }, inspection?: Inspection) {
  const status = inspection ? outsourceInspectionState(inspection) : event.qmsInspectionId ? 'UNKNOWN' : 'UNLINKED'
  const quantity = inspection?.quantity ?? event.qty
  const failed = inspection?.unqualifiedQuantity
  return {
    id: event.id,
    requestNo: inspection?.requestNo ?? null,
    status,
    quantity,
    failedQty: status === 'FAILED' && failed != null && failed > 0 && failed <= quantity ? failed : null,
  }
}

/** 只读取调用方已按工单权限筛出的工序。实物数量取返厂流水，检验结论取同一报检单的最新同步值。 */
export async function loadReturnInspections(stepIds: string[]) {
  const byStep = new Map<string, { returnedQty: number; lastReturnAt: Date; batches: ReturnType<typeof inspectionBatch>[] }>()
  if (!stepIds.length) return byStep
  const events = await prisma.flowEvent.findMany({
    where: { stepId: { in: stepIds }, type: { in: RETURN_TYPES } },
    select: { id: true, stepId: true, qty: true, qmsInspectionId: true, occurredAt: true },
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
  })
  const ids = events.flatMap(e => e.qmsInspectionId ? [e.qmsInspectionId] : [])
  const inspections = ids.length ? await prisma.qmsInspection.findMany({
    where: { id: { in: ids } },
    select: { id: true, requestNo: true, quantity: true, status: true, inspectionResult: true, isDeleted: true, unqualifiedQuantity: true, linkedIssueId: true, linkedIssueNo: true },
  }) : []
  const byId = new Map(inspections.map(i => [i.id, i]))
  for (const event of events) {
    const batch = inspectionBatch(event, event.qmsInspectionId ? byId.get(event.qmsInspectionId) : undefined)
    const row = byStep.get(event.stepId)
    if (row) {
      row.returnedQty += event.qty
      row.batches.push(batch)
    } else {
      byStep.set(event.stepId, { returnedQty: event.qty, lastReturnAt: event.occurredAt, batches: [batch] })
    }
  }
  return byStep
}
