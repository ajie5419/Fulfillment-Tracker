import { z } from 'zod'
import { listDeliveryProgress } from '../../services/flow/delivery-progress'

const query = z.object({ wo: z.string().max(64).optional() })
export type RequestQuery = z.input<typeof query>

export default defineFlowHandler(async event => {
  const { wo } = parseQuery(event, query)
  if (wo) await assertCanSee(event, wo)
  return listDeliveryProgress(scopeWorkOrders(await getScope(event)), wo)
})
