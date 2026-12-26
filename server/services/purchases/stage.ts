/**
 * 采购执行阶段推进与技术协议反挂确认：
 * - 自由跳选 12 个阶段；仅 QUALIFIED_STORED 计入已到货（status = ARRIVED）并触发齐套/开工提醒。
 * - 进入 TECH_ALIGNMENT（技术对接）时，自动反挂技术部生成「确认技术协议」待办（refType = 'purchase'）。
 * - 技术部确认技术协议后，记录确认人/时间/备注，消掉待办，自动推进到 CONTRACT_SIGNED（合同签订），并提醒采购员。
 */
import type { DelayReason, PurchaseLine, PurchaseStage } from '@prisma/client'
import { prisma } from '../../utils/prisma'
import { recordAudit } from '../audit/record'
import { FlowError, FlowForbidden } from '../flow/errors'
import { canSee, resolveScope } from '../auth/scope'
import { loadNames } from '../flow/names'
import { dateFieldDay } from '../alerts/rules'
import { CONFIRM_TECH_AGREEMENT } from '../../../shared/todo-actions'
import { applyArrival, lockLine, purchaseTx, refreshPartReady, type Tx } from './purchases'

export const PURCHASE_TECH_REF = 'purchase'

// Confirmation and delegation both take the purchase-line lock before touching its todos.
export async function lockTechAgreementLine(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM purchase_line WHERE id = ${id} FOR UPDATE`
  const line = await tx.purchaseLine.findUnique({ where: { id }, select: {
    id: true, workOrderNumber: true, materialName: true, status: true, stage: true, techOwnerId: true, techConfirmedBy: true, buyerId: true,
  } })
  if (!line) throw new FlowError('采购行不存在', 'NOT_FOUND')
  return line
}

export function openTechTodo(lineId: string, ownerId: string) {
  return { action: CONFIRM_TECH_AGREEMENT, refType: PURCHASE_TECH_REF, refId: lineId, ownerId, status: 'OPEN' as const }
}

async function closeTechTodos(tx: Tx, lineId: string, now: Date) {
  await tx.todo.updateMany({
    where: { refType: PURCHASE_TECH_REF, refId: lineId, action: CONFIRM_TECH_AGREEMENT, status: 'OPEN' },
    data: { status: 'DONE', doneAt: now },
  })
}

async function resolveTechOwners(tx: Tx, preferredOwnerId: string | null | undefined, workOrderNumber: string): Promise<string[]> {
  if (preferredOwnerId) return [preferredOwnerId]
  const heads = await tx.notifyRole.findMany({ where: { role: 'DEPT_HEAD', department: 'TECH' }, select: { userId: true } })
  if (heads.length) return [...new Set(heads.map((h) => h.userId))]
  const drawing = await tx.drawingTask.findFirst({ where: { workOrderNumber, ownerId: { not: null } }, orderBy: { createdAt: 'asc' }, select: { ownerId: true } })
  if (drawing?.ownerId) return [drawing.ownerId]
  return []
}

async function resolveBuyerNotifyTargets(tx: Tx, buyerId: string | null): Promise<string[]> {
  if (buyerId) return [buyerId]
  const heads = await tx.notifyRole.findMany({ where: { role: 'DEPT_HEAD', department: 'PURCHASE' }, select: { userId: true } })
  return [...new Set(heads.map((h) => h.userId))]
}

export interface StageUpdateInput {
  stage: PurchaseStage
  techOwnerId?: string | null
  arrivedDate?: Date | null
  delayReason?: DelayReason | null
  delayNote?: string | null
}

/** 自由切换采购阶段（允许跳步）；切到「合格入库」等价确认到货，切到「技术对接」自动反挂技术部待办 */
export async function updatePurchaseStage(id: string, input: StageUpdateInput, actorId: string) {
  return purchaseTx(async (tx) => {
    const line = await lockLine(tx, id)
    if (line.status === 'CANCELLED') throw new FlowError('这一项已取消，不能切换阶段')
    // All completion paths use applyArrival, including manual recovery after undo.
    if (input.stage !== 'QUALIFIED_STORED' && (line.planBatch || line.qualifiedQty || await tx.purchasePlanItem.count({ where: { convertedLineId: id } }))) {
      if (line.reportedAt || line.dispatchedAt || ['ARRIVED_UNINSPECTED','ARRIVED_INSPECTING','QUALIFIED_STORED','UNQUALIFIED_REWORK'].includes(input.stage))
        throw new FlowError('由 QMS 报检和检验结果更新到货阶段')
      if (input.stage === 'SHIPPED') throw new FlowError('请在批量更新中填写实际发货日期和物流信息')
    }
    const result = await applyStage(tx, line, input, actorId)
    await recordAudit(tx, {
      action: 'purchase.stage', entityType: 'PurchaseLine', entityId: line.id, actorId,
      metadata: {
        fromStage: line.stage, toStage: result.stage, fromStatus: line.status,
        toStatus: result.stage === 'QUALIFIED_STORED' ? 'ARRIVED' : 'OPEN',
      },
    })
    return result
  })
}

async function applyStage(tx: Tx, line: PurchaseLine, input: StageUpdateInput, actorId: string) {
  const now = new Date()

  if (input.stage === 'QUALIFIED_STORED') {
    await closeTechTodos(tx, line.id, now)
    if (line.status === 'OPEN') {
      const r = await applyArrival(
        tx,
        line,
        { arrivedDate: input.arrivedDate, delayReason: input.delayReason, delayNote: input.delayNote, source: 'PC', qmsInspectionId: null },
        actorId,
      )
      return { id: line.id, stage: 'QUALIFIED_STORED' as PurchaseStage, readySent: r.readySent }
    }
    await tx.purchaseLine.update({ where: { id: line.id }, data: { stage: 'QUALIFIED_STORED' } })
    return { id: line.id, stage: 'QUALIFIED_STORED' as PurchaseStage, readySent: false }
  }

  // 从「合格入库」退回未入库阶段：撤回到货并重算齐套
  const wasArrived = line.status === 'ARRIVED'
  const baseData = wasArrived
    ? { status: 'OPEN' as const, arrivedDate: null, arrivalSource: null, arrivedBy: null, arrivedAt: null }
    : {}

  if (input.stage === 'TECH_ALIGNMENT') {
    const owners = await resolveTechOwners(tx, input.techOwnerId ?? line.techOwnerId, line.workOrderNumber)
    const primaryOwner = owners[0] ?? null
    await closeTechTodos(tx, line.id, now)
    await tx.purchaseLine.update({
      where: { id: line.id },
      data: {
        ...baseData,
        stage: 'TECH_ALIGNMENT',
        techOwnerId: primaryOwner,
        techConfirmedBy: null,
        techConfirmedAt: null,
        techConfirmNote: null,
      },
    })
    if (owners.length) {
      await tx.todo.createMany({
        data: owners.map((ownerId) => ({
          ownerId,
          action: CONFIRM_TECH_AGREEMENT,
          refType: PURCHASE_TECH_REF,
          refId: line.id,
          dueAt: line.needDate,
        })),
      })
    }
    if (wasArrived) await refreshPartReady(tx, line.partId, false)
    return { id: line.id, stage: 'TECH_ALIGNMENT' as PurchaseStage, readySent: false, techOwnerId: primaryOwner }
  }

  await closeTechTodos(tx, line.id, now)
  await tx.purchaseLine.update({
    where: { id: line.id },
    data: { ...baseData, stage: input.stage },
  })
  if (wasArrived) await refreshPartReady(tx, line.partId, false)
  return { id: line.id, stage: input.stage, readySent: false }
}

/** 技术部确认技术协议：消掉待办、记录确认人/时间、自动推进至「合同签订」并通知采购员 */
export async function confirmTechAgreement(id: string, note: string | null | undefined, actorId: string, role: { isAdmin: boolean; isTech: boolean }) {
  return purchaseTx(async (tx) => {
    const line = await lockTechAgreementLine(tx, id)
    if (!role.isAdmin && line.techOwnerId !== actorId) {
      const scope = await resolveScope(actorId, false, tx)
      if (!canSee(scope, line.workOrderNumber)) throw new FlowForbidden('无权查看该工单的数据')
      if (!role.isTech && (line.stage !== 'TECH_ALIGNMENT' || !await tx.todo.findFirst({ where: openTechTodo(id, actorId), select: { id: true } }))) {
        throw new FlowForbidden('仅技术部人员或指定的技术确认人可确认技术协议')
      }
    }
    if (line.status === 'CANCELLED') throw new FlowError('这一项已取消，无需确认技术协议')
    if (line.status === 'ARRIVED') throw new FlowError('这一项已合格入库，无需确认技术协议')
    const now = new Date()
    const nextStage: PurchaseStage = line.stage === 'TECH_ALIGNMENT' ? 'CONTRACT_SIGNED' : line.stage
    await tx.purchaseLine.update({
      where: { id: line.id },
      data: {
        stage: nextStage,
        techConfirmedBy: actorId,
        techConfirmedAt: now,
        techConfirmNote: note?.trim() || null,
      },
    })
    await closeTechTodos(tx, line.id, now)

    const targets = (await resolveBuyerNotifyTargets(tx, line.buyerId)).filter((u) => u !== actorId)
    if (targets.length) {
      const names = await loadNames({ user: [actorId] })
      const actorName = names.user.get(actorId) ?? actorId
      const link = `/purchases?id=${encodeURIComponent(line.id)}`
      const title = `技术协议已确认：${line.workOrderNumber} · ${line.materialName}（${actorName}已确认，已推进至合同签订）`
      await tx.reminder.createMany({
        data: targets.map((userId) => ({
          userId,
          kind: 'PURCHASE',
          title,
          body: note?.trim() || null,
          link,
          dedupeKey: `TECH_CONFIRM:${line.id}:${now.getTime()}:${userId}`,
        })),
      })
    }
    await recordAudit(tx, {
      action: 'purchase.techConfirm', entityType: 'PurchaseLine', entityId: line.id, actorId,
      metadata: { fromStage: line.stage, toStage: nextStage, previousConfirmer: line.techConfirmedBy },
    })
    return { id: line.id, stage: nextStage }
  })
}

/** 给「我的待办」补全技术协议确认关联的采购物料信息 */
export async function describePurchaseTechTodos(ids: string[]) {
  if (!ids.length) return new Map<string, { id: string; workOrderNumber: string; materialName: string; supplierName: string | null; needDate: string; buyerName: string | null }>()
  const lines = await prisma.purchaseLine.findMany({
    where: { id: { in: ids } },
    select: { id: true, workOrderNumber: true, materialName: true, supplierName: true, needDate: true, buyerId: true },
  })
  const names = await loadNames({ user: lines.map((l) => l.buyerId) })
  return new Map(
    lines.map((l) => [
      l.id,
      {
        id: l.id,
        workOrderNumber: l.workOrderNumber,
        materialName: l.materialName,
        supplierName: l.supplierName,
        needDate: dateFieldDay(l.needDate),
        buyerName: l.buyerId ? (names.user.get(l.buyerId) ?? l.buyerId) : null,
      },
    ]),
  )
}
