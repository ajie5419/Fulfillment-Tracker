import { coordinationBody } from '../../../shared/coordination'
import { changeCoordination } from '../../services/projects/coordination'

export default defineFlowHandler(async (event) =>
  changeCoordination(await getRoleContext(event), await parseBody(event, coordinationBody), scopeWorkOrders(await getScope(event))),
)
