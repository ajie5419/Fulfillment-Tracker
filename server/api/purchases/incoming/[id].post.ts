import { reviewIncoming } from '../../../services/purchases/incoming-review'
import { incomingAction } from '../../../schemas/incoming'

export default defineFlowHandler(async event =>
  reviewIncoming({ ctx: await getRoleContext(event), scope: await getScope(event) }, routeId(event), await parseBody(event, incomingAction)))
