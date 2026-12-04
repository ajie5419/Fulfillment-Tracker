import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'

/** Seed an already matched inspection for scenarios that exercise downstream work, alerts and quality. */
export async function recordInspectionReturn(db: PrismaClient, stepId: string, qty: number, actorId: string) {
  const { recordReturn } = await import('../../server/services/flow/flow')
  return db.$transaction(async (tx) => {
    const step = await tx.routeStep.findUniqueOrThrow({ where: { id: stepId }, include: { part: true } })
    const id = randomUUID()
    const submittedAt = new Date()
    await tx.qmsInspection.create({ data: {
      id, requestNo: id, workOrderNumber: step.part.workOrderNumber, partName: step.part.name,
      processId: step.processId, processName: '', supplierId: step.supplierId, reporterId: actorId,
      quantity: qty, status: 'SUBMITTED', inspectionResult: 'PASS', submittedAt, updatedAt: submittedAt,
    } })
    return recordReturn(tx, { stepId, qty, actorId, qmsInspectionId: id, occurredAt: submittedAt })
  })
}
