import { incomingChoices } from '../../../services/purchases/incoming-review'

export default defineFlowHandler(async event =>
  incomingChoices({ ctx: await getRoleContext(event), scope: await getScope(event) }, routeId(event)))
