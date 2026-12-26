import { z } from 'zod'
import { fundingNeeds } from '../../services/purchases/workbench'
import { paymentStats } from '../../services/purchases/payments'

const query = z.object({ workOrderNumber: z.string().max(64).optional() })

/** 付款申请页顶部统计卡：待付、暂缓、卡交期未付、已付（只数可见工单上的，与 GET /api/payments 同一范围） */
export default defineFlowHandler(async (event) => {
  const q = parseQuery(event, query)
  if (q.workOrderNumber) await assertCanSee(event, q.workOrderNumber)
  const visibleWorkOrders = scopeWorkOrders(await getScope(event))
  const [counts, needs] = await Promise.all([
    paymentStats({ workOrderNumber: q.workOrderNumber || undefined, visibleWorkOrders }),
    fundingNeeds(q.workOrderNumber || undefined, visibleWorkOrders),
  ])
  return { ...counts, needs }
})

/** 客户端请求契约（仅类型导出）。 */
export type RequestQuery = z.input<typeof query>
