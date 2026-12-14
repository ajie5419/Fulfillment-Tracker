import { pendingIncoming } from '../../../services/purchases/incoming-review'
import { incomingQuery } from '../../../schemas/incoming'

export default defineFlowHandler(async event => {
  const { workOrderNumber } = parseQuery(event, incomingQuery)
  if (workOrderNumber) await assertCanSee(event, workOrderNumber)
  return pendingIncoming({ ctx: await getRoleContext(event), scope: await getScope(event) }, workOrderNumber)
})
