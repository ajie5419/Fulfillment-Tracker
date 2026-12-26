import { assertProcurementBuyer } from '../../../services/purchases/assignment'
import { convertPlanBody } from '../../../schemas/purchase-plans'
import { convertPurchasePlan, workOrderOfPurchasePlan } from '../../../services/purchases/plans'
export default defineFlowHandler(async (event, user) => {
  const id = routeId(event)
  await assertCanSee(event, await workOrderOfPurchasePlan(id))
  await assertCanOperate(event, 'purchasePlanConvert')
  const { itemIds, buyerId } = await parseBody(event, convertPlanBody)
  await assertProcurementBuyer(buyerId)
  return convertPurchasePlan(id, itemIds, user.qmsUserId, buyerId)
})
