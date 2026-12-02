import { updatePurchaseStage } from '../../../services/purchases/stage'
import { stageBody } from '../../../schemas/purchases'

/** 切换采购执行阶段（自由跳选；切到「合格入库」等价确认到货，切到「技术对接」自动反挂技术部待办）。 */
export default defineFlowHandler(async (event, user) => {
  const id = routeId(event)
  await assertCanSeePurchase(event, id)
  await assertCanOperatePurchase(event, id)
  return updatePurchaseStage(id, await parseBody(event, stageBody), user.qmsUserId)
})
