import { ledger } from '../../services/projects/ledger'
export default defineFlowHandler(async (event) => ledger(await getRoleContext(event), scopeWorkOrders(await getScope(event))))
