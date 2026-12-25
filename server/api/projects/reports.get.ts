import { reports, reportQuery } from '../../services/projects/reports'
export default defineFlowHandler(async (event) =>
  reports(await getRoleContext(event), scopeWorkOrders(await getScope(event)), parseQuery(event, reportQuery)),
)
