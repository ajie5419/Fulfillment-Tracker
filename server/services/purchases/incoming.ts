import type { Prisma, QmsInspection, PurchaseLine } from '@prisma/client'
/**
 * QMS 进货检验（INCOMING）→ 采购行自动确认到货（R10）。同步任务每轮报检同步成功后调用，演示工具也调用。
 *
 * 匹配规则见 constants.ts findPurchaseCandidates（工单 + 物料名称，两边都有 QMS 供应商 ID 时还要供应商相同，报检不早于登记日）。
 * 唯一匹配时，待检或返修的采购行随报检结果更新；合格结案后记到货并完成匹配。
 * incoming_check 从首次匹配开始固定采购行；待检和返修继续跟进原行，已手工收货、取消或删除的原行退出自动处理。
 *
 * 只看有采购行的工单上的报检：QMS 全量同步过来的其他报检不处理、也不记录（之后建了采购行，登记前的报检本来也不算）。
 * 撤销（CANCELLED）的报检不处理；已经自动到货后 QMS 再撤销报检的，到货不回退（实物已到，有问题人工撤销到货）。
 */
import { prisma } from '../../utils/prisma'
import type { LeaseGuard } from '../jobs/lease'
import { FlowError } from '../flow/errors'
import { inspectionWorkOrders } from '../flow/inspection'
import { findPurchaseCandidates, isIncomingInspection, todayDate } from './constants'
import { applyArrival, lockExistingLine, purchaseTx } from './purchases'

export interface IncomingResult {
  inspectionId: string
  result: 'MATCHED' | 'NO_CANDIDATE' | 'MULTIPLE' | 'SKIPPED'
  purchaseLineId?: string
}

export const TRACKING = 'TRACKING'
export const MANUAL_TRACKING = 'MANUAL_TRACKING'
const isUniqueViolation = (err: unknown) => (err as { code?: string })?.code === 'P2002'

/** 处理一条进货检验（自带事务）。已处理过、不是进货检验、已撤销的返回 SKIPPED */
export async function matchIncoming(inspectionId: string, lease?: LeaseGuard): Promise<IncomingResult> {
  try {
    return await purchaseTx(async (tx): Promise<IncomingResult> => {
      await lease?.(tx)
      // 串行化同一条报检的认领和复核。读取最新检验结果后，仍按工件 → 采购行的既有顺序加锁。
      await tx.$queryRaw`SELECT id FROM qms_inspection WHERE id = ${inspectionId} FOR UPDATE`
      const where = { qmsInspectionId: inspectionId }
      const check = await tx.incomingCheck.findUnique({ where })
      if (check && (![TRACKING, MANUAL_TRACKING].includes(check.result) || !check.purchaseLineId)) return { inspectionId, result: 'SKIPPED' }
      const ins = await tx.qmsInspection.findUnique({ where: { id: inspectionId } })
      if (!ins || ins.isDeleted || ins.status === 'CANCELLED' || !isIncomingInspection(ins)) return { inspectionId, result: 'SKIPPED' }

      let lineId = check?.purchaseLineId
      if (!lineId) {
        const lines = await tx.purchaseLine.findMany({ where: { workOrderNumber: { in: inspectionWorkOrders(ins) }, status: 'OPEN', qmsInspectionId: null } })
        const hits = findPurchaseCandidates(ins, lines)
        const first = hits[0]
        if (hits.length !== 1 || !first) {
          const result = hits.length ? 'MULTIPLE' : 'NO_CANDIDATE'
          await tx.incomingCheck.create({ data: { ...where, result } })
          return { inspectionId, result }
        }
        lineId = first.id
        await tx.incomingCheck.create({ data: { ...where, result: TRACKING, purchaseLineId: lineId } })
      }
      const line = await lockExistingLine(tx, lineId)
      if (!line || !findPurchaseCandidates(ins, [line], check?.result === MANUAL_TRACKING).length) {
        const result = check ? 'SKIPPED' : 'NO_CANDIDATE'
        await tx.incomingCheck.update({ where, data: { result } })
        return { inspectionId, result }
      }
      return applyInspection(tx, ins, line, null)
    })
  } catch (err) {
    if (err instanceof SkipMatch || isUniqueViolation(err)) return { inspectionId, result: 'SKIPPED' }
    throw err
  }
}

class SkipMatch extends Error {}

/** 自动匹配与人工确认共用同一套质检、入库、齐套和待办联动。 */
export async function applyInspection(tx: Prisma.TransactionClient, ins: QmsInspection, line: PurchaseLine, actorId: string | null): Promise<IncomingResult> {
  // 按 QMS 进货检验结论驱动采购阶段：检验中 → 到货已报检；不合格 → 不合格返修；结案合格 → 合格入库（确认到货）
  // The feed has no purchase item key. Never distribute excess units across batches by guesswork.
  const completed = line.qualifiedQty + ins.quantity
  if (ins.quantity <= 0 || completed > Number(line.quantity)) {
    if (actorId) throw new FlowError('报检数量超过剩余需求或数量无效，请核对报检单')
    await tx.incomingCheck.update({ where: { qmsInspectionId: ins.id }, data: { result: 'MULTIPLE', purchaseLineId: null } })
    return { inspectionId: ins.id, result: 'MULTIPLE' }
  }
  const reportedAt = line.reportedAt && line.reportedAt > ins.submittedAt ? line.reportedAt : ins.submittedAt
  const failed = ins.inspectionResult === 'FAIL' || Boolean(ins.linkedIssueId || ins.linkedIssueNo)
  const passed = !failed && ins.status === 'CLOSED' && ins.inspectionResult === 'PASS'
  if (!passed) {
    const stage = failed ? 'UNQUALIFIED_REWORK' : 'ARRIVED_INSPECTING'
    if (line.stage !== stage || !line.reportedAt || +reportedAt !== +line.reportedAt) await tx.purchaseLine.update({ where: { id: line.id }, data: { stage, reportedAt } })
    return { inspectionId: ins.id, result: 'MATCHED', purchaseLineId: line.id }
  }
  // Submission is the best available receipt proxy, never use QA close time as arrival.
  const arrivedDate = todayDate(reportedAt)
  await tx.incomingCheck.update({ where: { qmsInspectionId: ins.id }, data: { result: 'MATCHED' } })
  await tx.purchaseLine.update({ where: { id: line.id }, data: { reportedAt, qualifiedQty: completed } })
  if (completed < Number(line.quantity)) {
    await tx.purchaseLine.update({ where: { id: line.id }, data: { stage: 'ARRIVED_INSPECTING' } })
    return { inspectionId: ins.id, result: 'MATCHED', purchaseLineId: line.id }
  }
  try {
    await applyArrival(tx, line, { arrivedDate, source: 'QMS_INSPECTION', qmsInspectionId: ins.id }, actorId)
  } catch (err) {
    // 报检日期在"今天"之后（服务器时钟偏差）等：不自动确认
    if (!actorId && err instanceof FlowError) throw new SkipMatch()
    throw err
  }
  return { inspectionId: ins.id, result: 'MATCHED', purchaseLineId: line.id }
}

/**
 * 处理已有固定采购行、仍需跟进的报检，以及主工单或关联工单有采购行的新报检。
 * 按提交时间先后处理（同一行对上两条报检时，先到的那条确认到货）。
 */
export async function matchIncomingInspections(lease?: LeaseGuard): Promise<IncomingResult[]> {
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT i.id FROM qms_inspection i
    LEFT JOIN incoming_check c ON c.qmsInspectionId = i.id
    WHERE i.isDeleted = false
      AND i.status <> 'CANCELLED'
      AND (UPPER(TRIM(COALESCE(i.category, ''))) = 'INCOMING' OR (TRIM(COALESCE(i.category, '')) = '' AND TRIM(i.processName) = '进货检验'))
      AND (
        c.result IN (${TRACKING}, ${MANUAL_TRACKING})
        OR (c.qmsInspectionId IS NULL AND EXISTS (
          SELECT 1 FROM purchase_line p
          WHERE p.workOrderNumber = i.workOrderNumber
            OR (i.workOrderNumbers IS NOT NULL AND JSON_CONTAINS(i.workOrderNumbers, JSON_QUOTE(p.workOrderNumber)))
        ))
      )
    ORDER BY i.submittedAt, i.id`
  const out: IncomingResult[] = []
  for (const { id } of rows) out.push(await matchIncoming(id, lease))
  return out
}
