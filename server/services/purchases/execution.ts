import type { z } from 'zod'
import type { executionBody } from '../../schemas/execution'
import { purchaseTx } from './purchases'
import { recordAudit } from '../audit/record'
import { FlowError, FlowForbidden } from '../flow/errors'
import { todayDate } from './constants'

export async function executePurchase(input: z.output<typeof executionBody>, actorId: string, head: boolean) {
  const ids = [...new Set(input.ids)].sort()
  return purchaseTx(async tx => {
    for (const id of ids) await tx.$queryRaw`SELECT id FROM purchase_line WHERE id = ${id} FOR UPDATE`
    const rows = await tx.purchaseLine.findMany({ where: { id: { in: ids } } })
    if (rows.length !== ids.length || rows.some(r => r.status !== 'OPEN')) throw new FlowError('只可更新未完成的采购行')
    if (!head && rows.some(r => r.buyerId !== actorId)) throw new FlowForbidden('只能更新本人负责的物料')
    const now = new Date()
    if (input.action === 'CONTRACT') {
      const { number, supplier, total, signed, terms, unitPrice } = input
      if (unitPrice && ids.length > 1) throw new FlowError('请逐行填写单价')
      if (rows.some(r => (r.contractNo && r.contractNo !== number) || (r.supplierId && r.supplierName !== supplier))) throw new FlowError('已关联合同或供应商不一致')
      // Never overwrite another project's shared contract through a line selection.
      const contract = await tx.procurementContract.upsert({ where: { number }, create: { number, supplier, signed, total, terms }, update: {} })
      if (contract.supplier !== supplier || !contract.total.equals(total) || +contract.signed !== +signed || contract.terms !== terms)
        throw new FlowError('合同编号已存在，合同信息不一致')
    }
    if (input.action === 'SEND' && input.date > todayDate(now)) throw new FlowError('发货日不能晚于今天')
    if (['SEND','NOTICE','READY'].includes(input.action) && rows.some(r => r.dispatchedAt || ['SHIPPED','ARRIVED_UNINSPECTED','ARRIVED_INSPECTING','UNQUALIFIED_REWORK','TECH_ALIGNMENT'].includes(r.stage))) throw new FlowError('存在已发货、检验中或技术对接中的物料')
    for (const r of rows) {
      const data = input.action === 'CONTRACT' ? { contractNo: input.number, supplierName: input.supplier, unitPrice: input.unitPrice ?? undefined, ...(r.stage === 'PLAN_RECEIVED' || r.stage === 'CONTRACT_REVIEW' ? { stage: 'CONTRACT_SIGNED' as const } : {}) }
        : input.action === 'READY' ? { readyAt: r.readyAt ?? now }
        : input.action === 'NOTICE' ? { notifiedAt: r.notifiedAt ?? now }
        : input.action === 'SEND' ? { dispatchedAt: input.date, tracking: input.tracking, stage: 'SHIPPED' as const }
        : input.action === 'EXPECT' ? { forecastDate: input.date } : {}
      await tx.purchaseLine.update({ where: { id: r.id }, data: { ...data, checkedAt: now, checkedBy: actorId } })
      await recordAudit(tx, { action: 'purchase.execution', actorId, entityId: r.id, entityType: 'PurchaseLine', metadata: { operation: input.action } })
    }
    return { count: ids.length }
  })
}
