import { FlowError, FlowForbidden } from '../../../services/flow/errors'
import { inDept } from '../../../services/auth/permissions'
import { confirmTechAgreement } from '../../../services/purchases/stage'
import { techConfirmBody } from '../../../schemas/purchases'

/** 技术部确认采购技术协议：技术部人员、指定技术确认人、管理员均可操作。 */
export default defineFlowHandler(async (event, user) => {
  const id = routeId(event)
  const line = await prisma.purchaseLine.findUnique({ where: { id }, select: { id: true, workOrderNumber: true, techOwnerId: true } })
  if (!line) throw new FlowError('采购行不存在', 'NOT_FOUND')
  const ctx = await getRoleContext(event)
  const isAssignedTech = line.techOwnerId === user.qmsUserId
  if (!isAssignedTech) await assertCanSee(event, line.workOrderNumber)
  if (!ctx.isAdmin && !inDept(ctx, 'TECH') && !isAssignedTech) {
    throw new FlowForbidden('仅技术部人员或指定的技术确认人可确认技术协议')
  }
  const body = await parseBody(event, techConfirmBody)
  return confirmTechAgreement(id, body.note, user.qmsUserId)
})
