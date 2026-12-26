import { executionBody } from '../../schemas/execution'
import { executePurchase } from '../../services/purchases/execution'
import { canOperate } from '../../services/auth/permissions'

export default defineFlowHandler(async (event, user) => {
  const input = await parseBody(event, executionBody)
  const ctx = await getRoleContext(event)
  await assertCanOperate(event, 'purchase')
  for (const id of new Set(input.ids)) await assertCanSeePurchase(event, id)
  return executePurchase(input, user.qmsUserId, canOperate(ctx, 'purchasePlanConvert'))
})
