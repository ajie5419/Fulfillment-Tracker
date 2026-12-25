import { reports, archiveBody } from '../../services/projects/reports'
export default defineFlowHandler(async (event) => {
  const input = await parseBody(event, archiveBody)
  return reports(await getRoleContext(event), scopeWorkOrders(await getScope(event)), input, input.note)
})
