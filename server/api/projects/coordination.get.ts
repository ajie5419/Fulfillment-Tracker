import { coordinationBoard } from '../../services/projects/coordination'
export default defineFlowHandler(async event=>coordinationBoard(await getRoleContext(event),scopeWorkOrders(await getScope(event))))
