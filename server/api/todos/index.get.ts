import { batchWork } from '../../services/projects/batch-work'
import { purchaseWork } from '../../services/purchases/workbench'
import { listMyTodos } from '../../services/flow/todos'

/** 我的待办（只列可见工单上的） */
export default defineFlowHandler(async (event, user) => {
  const scope = scopeWorkOrders(await getScope(event))
  const now = new Date()
  const ctx = await getRoleContext(event)
  const [existing, purchase, batches] = await Promise.all([
    listMyTodos(user.qmsUserId, scope, now, adminIds(event)), purchaseWork(ctx, scope, now), batchWork(ctx, scope, now),
  ])
  return [...existing, ...purchase, ...batches]
})
