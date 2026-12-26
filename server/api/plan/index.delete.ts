import { requirePlanner } from '../../services/projects/reviews'
import { deleteDraftPlan } from '../../services/plan/plan'
import { woBody } from '../../schemas/plan'

/** 删除草稿总计划（清空草稿节点并恢复为未建计划，已发布不可删除） */
export default defineFlowHandler(async (event, user) => {
  requirePlanner(await getRoleContext(event))
  const { workOrderNumber } = await parseBody(event, woBody)
  await assertCanSee(event, workOrderNumber)
  await assertCanOperate(event, 'plan', { workOrderNumber })
  return deleteDraftPlan(workOrderNumber, user.qmsUserId)
})
