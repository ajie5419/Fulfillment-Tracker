import type { Prisma } from '@prisma/client'
import { prisma } from '../../utils/prisma'
import { recordAudit } from '../audit/record'
import { writeWorkOrderCopy } from '../sync/resources'
import { QmsRejected, type QmsWorkOrderApi } from '../sync/write-client'
import { REQUEST_TIMEOUT_MS } from '../sync/client'

type Tx = Prisma.TransactionClient
const RETRY_MS = 60_000
const LEASE_MS = 5 * REQUEST_TIMEOUT_MS
const SYNC_BATCH = 12
const clearAttempt = { completionAttemptVersion: null, completionAttemptQuantity: null, completionAttemptActor: null }

/** Coalesce events inside the business transaction. Never call QMS until commit. */
export async function queueLifecycle(tx: Tx, workOrderNumber: string, actorId: string) {
  const nextAttempt = new Date()
  await tx.lifecycleSync.upsert({
    where: { workOrderNumber },
    create: { workOrderNumber, actorId, nextAttempt },
    update: { pending: true, actorId, revision: { increment: 1 }, nextAttempt },
  })
}

type Api = Pick<QmsWorkOrderApi, 'findWorkOrder' | 'updateWorkOrder'>
export async function sendLifecycle(workOrderNumber: string, api: Api) {
  const key = { workOrderNumber }
  const now = new Date()
  const leaseUntil = new Date(now.getTime() + LEASE_MS)
  const claimed = await prisma.lifecycleSync.updateMany({
    where: { ...key, pending: true, nextAttempt: { lte: now }, OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }] },
    data: { leaseUntil },
  })
  if (!claimed.count) return
  const job = await prisma.lifecycleSync.findUniqueOrThrow({ where: key })
  const { actorId, revision } = job
  const claim = { ...key, leaseUntil }
  let ownedVersion = job.autoCompletedVersion
  try {
    for (const refresh of [false, true]) {
      const local = await prisma.qmsWorkOrder.findUnique({ where: key })
      if (!local || local.isDeleted || local.status === 'CANCELLED') break
      const recovering = !refresh && job.completionAttemptVersion != null
      const order = recovering || refresh || local.version == null ? await api.findWorkOrder(workOrderNumber) : local
      if (!order || order.workOrderNumber !== workOrderNumber || order.version == null) throw new Error('Missing QMS version')
      if (recovering || refresh || local.version == null) {
        // QMS increments exactly once per accepted write. Never adopt a later edit or a changed contract.
        const recovered = recovering && !order.isDeleted && order.status === 'COMPLETED'
          && order.version === job.completionAttemptVersion && order.quantity === job.completionAttemptQuantity
        if (recovered) ownedVersion = order.version
        await prisma.$transaction(async tx => {
          await writeWorkOrderCopy(tx, order)
          if (!recovering) return
          const saved = await tx.lifecycleSync.updateMany({ where: claim, data: { ...clearAttempt, autoCompletedVersion: ownedVersion } })
          if (!saved.count) throw new Error('Lifecycle lease expired')
          if (recovered) await recordAudit(tx, { entityType: 'WorkOrder', entityId: workOrderNumber,
            actorId: job.completionAttemptActor ?? actorId, action: 'project.qms.recovered',
            metadata: { version: order.version, toStatus: order.status } })
        })
      }
      if (order.isDeleted || order.status === 'CANCELLED') break
      const [plan, shipped] = await Promise.all([
        prisma.workOrderPlan.findUnique({ where: key }),
        prisma.projectUnit.count({ where: { ...key, ordinal: { gte: 1, lte: order.quantity }, departed: { not: null } } }),
      ])
      const full = order.quantity > 0 && shipped === order.quantity
      // Only undo our own completion at the exact version we wrote.
      const target = full && ['OPEN','IN_PROGRESS'].includes(order.status) ? 'COMPLETED'
        : !full && ((order.status === 'OPEN' && plan?.status === 'PUBLISHED') ||
          (order.status === 'COMPLETED' && ownedVersion === order.version)) ? 'IN_PROGRESS' : null
      if (!target || !await prisma.lifecycleSync.count({ where: { ...claim, revision } })) break
      if (target === 'COMPLETED') {
        // Keep the intent across transport errors, process exits and local transaction rollbacks.
        const saved = await prisma.lifecycleSync.updateMany({ where: { ...claim, revision }, data: {
          completionAttemptVersion: order.version + 1, completionAttemptQuantity: order.quantity, completionAttemptActor: actorId,
        } })
        if (!saved.count) break
      }
      try {
        const result = await api.updateWorkOrder(workOrderNumber, { status: target, actorUserId: actorId, version: order.version })
        if (result.workOrderNumber !== workOrderNumber || result.status !== target || result.version !== order.version + 1) throw new Error('Unexpected work order response')
        await prisma.$transaction(async tx => {
          await writeWorkOrderCopy(tx, result)
          await tx.lifecycleSync.updateMany({ where: claim, data: { ...clearAttempt, autoCompletedVersion: target === 'COMPLETED' ? result.version ?? null : null } })
          await recordAudit(tx, { entityType: 'WorkOrder', entityId: workOrderNumber, actorId,
            action: 'project.qms.sync', metadata: { revision, fromStatus: order.status, toStatus: target, version: result.version ?? null } })
        })
        break
      } catch (e) {
        // Explicit rejection rules out a lost success, even when another writer chose COMPLETED.
        if (target === 'COMPLETED' && e instanceof QmsRejected) {
          await prisma.lifecycleSync.updateMany({ where: claim, data: clearAttempt })
        }
        if (refresh || !(e instanceof QmsRejected && e.statusCode === 409)) throw e
      }
    }
    await prisma.lifecycleSync.updateMany({ where: { ...claim, revision }, data: { pending: false } })
  } catch {
    await prisma.$transaction(async tx => {
      await tx.lifecycleSync.updateMany({ where: { ...claim, revision }, data: { nextAttempt: new Date(Date.now() + RETRY_MS) } })
      await recordAudit(tx, { entityType: 'WorkOrder', entityId: workOrderNumber, actorId,
        action: 'project.qms.retry', metadata: { revision } })
    })
  } finally {
    await prisma.lifecycleSync.updateMany({ where: claim, data: { leaseUntil: null } })
  }
}

export async function retryLifecycle(api: Api) {
  const due = await prisma.lifecycleSync.findMany({ where: { pending: true, nextAttempt: { lte: new Date() } },
    orderBy: { nextAttempt: 'asc' }, take: SYNC_BATCH })
  for (const job of due) await sendLifecycle(job.workOrderNumber, api)
}
