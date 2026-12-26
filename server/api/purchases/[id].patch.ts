import { assertProcurementBuyer } from '../../services/purchases/assignment'
import { FlowForbidden } from '../../services/flow/errors'
import { updateLine } from '../../services/purchases/purchases'
import { patchLineBody } from '../../schemas/purchases'
import { canOperate } from '../../services/auth/permissions'
import { dateFieldDay } from '../../services/alerts/rules'

/** 修改采购行（含延误原因、取消 / 重新启用、改到货日）。采购部、该工单项目经理、管理员；调整需求日（项目计划日期）需总计划权限 */
export default defineFlowHandler(async (event, user) => {
  const id = routeId(event)
  await assertCanSeePurchase(event, id)
  await assertCanOperatePurchase(event, id)
  const body = await parseBody(event, patchLineBody)
  if (body.needDate !== undefined) {
    const current = await prisma.purchaseLine.findUnique({ where: { id }, select: { workOrderNumber: true, needDate: true } })
    if (current && dateFieldDay(body.needDate) !== dateFieldDay(current.needDate)) {
      const ctx = await getRoleContext(event)
      if (!canOperate(ctx, 'plan', { workOrderNumber: current.workOrderNumber })) {
        throw new FlowForbidden('需求日为项目计划日期，仅项目经理或项目部可调整')
      }
    }
  }
  if (body.buyerId !== undefined) {
    const current = await prisma.purchaseLine.findUnique({ where: { id }, select: { buyerId: true, purchasePlanItem: { select: { id: true } } } })
    if (current?.buyerId === body.buyerId) delete body.buyerId
    else if (current?.purchasePlanItem) {
      await assertCanOperate(event, 'purchasePlanConvert')
      if (!body.buyerId) throw new FlowForbidden('已分配任务须保留负责人')
      await assertProcurementBuyer(body.buyerId)
    }
  }
  const line = await updateLine(id, body, user.qmsUserId)
  return { id: line.id, planWarning: line.planWarning }
})
