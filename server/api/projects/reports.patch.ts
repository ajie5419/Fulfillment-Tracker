import { commentReport, reportCommentBody } from '../../services/projects/reports'

export default defineFlowHandler(async (event) =>
  commentReport(await getRoleContext(event), await parseBody(event, reportCommentBody)),
)
