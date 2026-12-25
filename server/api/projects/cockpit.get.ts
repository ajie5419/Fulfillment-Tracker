import { projectCockpit } from '../../services/projects/reports'

export default defineFlowHandler(async (event) =>
  projectCockpit(await getRoleContext(event), scopeWorkOrders(await getScope(event))),
)
