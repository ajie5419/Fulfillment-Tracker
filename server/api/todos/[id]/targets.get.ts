import { transferTargets } from '../../../services/flow/transfer-targets'

export default defineFlowHandler((event, user) => transferTargets(routeId(event), user.qmsUserId, adminIds(event)))
