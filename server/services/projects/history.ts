import { createHash } from 'node:crypto'
import type { HistoryEntry } from '../../../shared/project-history'
import { prisma } from '../../utils/prisma'
import type { RoleContext } from '../auth/permissions'
import { recordAudit } from '../audit/record'
import { FlowError } from '../flow/errors'
import { requirePlanner } from './reviews'

/** Imported evidence never changes live plans or establishes dispatch or acceptance. */
export async function saveHistory(ctx: RoleContext, entries: HistoryEntry[]) {
  requirePlanner(ctx)
  const actorId = ctx.userId
  const orders = [...new Set(entries.map((row) => row.workOrderNumber))]
  return prisma.$transaction(async (tx) => {
    const active = await tx.qmsWorkOrder.findMany({
      where: { workOrderNumber: { in: orders }, isDeleted: false, status: { not: 'CANCELLED' } },
      select: { workOrderNumber: true },
    })
    if (!orders.every((wo) => active.some((o) => o.workOrderNumber === wo))) throw new FlowError('工单不可用，请刷新核对')
    let added = 0
    for (const entry of entries) {
      const { workOrderNumber, kind, sheet, description } = entry
      // Ignore line number changes after sorting the same workbook.
      const id = createHash('sha256').update(JSON.stringify([workOrderNumber, kind, sheet, description])).digest('hex')
      const result = await tx.projectHistorySnapshot.createMany({ data: [{ ...entry, actorId, id }], skipDuplicates: true })
      if (!result.count) continue
      added++
      await recordAudit(tx, {
        actorId, entityType: 'ProjectHistorySnapshot', entityId: id, action: 'project.import',
        metadata: { workOrderNumber, kind, row: entry.row },
      })
    }
    return { added, skipped: entries.length - added }
  })
}
