import { ensureDrawingPurchasePlan } from '../../../services/drawings/drawings'

/** 采购计划类设计任务一键创建或获取关联的采购计划（与发放单签收配合使用）。 */
export default defineFlowHandler(async (event, user) => {
  const id = routeId(event)
  await assertCanSeeDrawing(event, id)
  await assertCanOperateDrawing(event, id)
  return ensureDrawingPurchasePlan(id, user.qmsUserId)
})
