import { directIssue } from '../../../services/issues/issues'
import { noteBody } from '../../../schemas/issues'

/** 领导批示督办：仅分管领导、项目部负责人、指定审批领导或管理员可用 */
export default defineFlowHandler(async (event, user) => {
  const id = routeId(event)
  const { note } = await parseBody(event, noteBody)
  return directIssue(id, { userId: user.qmsUserId, isAdmin: isAdmin(event, user) }, note)
})
