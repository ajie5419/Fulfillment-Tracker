import { inDept } from '../../../services/auth/permissions'
import { confirmTechAgreement } from '../../../services/purchases/stage'
import { techConfirmBody } from '../../../schemas/purchases'

/** 技术部确认采购技术协议：技术部人员、指定技术确认人、管理员均可操作。 */
export default defineFlowHandler(async (event, user) => {
  const id = routeId(event)
  const ctx = await getRoleContext(event)
  const body = await parseBody(event, techConfirmBody)
  return confirmTechAgreement(id, body.note, user.qmsUserId, { isAdmin: ctx.isAdmin, isTech: inDept(ctx, 'TECH') })
})
