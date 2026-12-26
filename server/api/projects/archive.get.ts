import { batchQuery } from '../../../shared/project-center'
import { getProjectArchive } from '../../services/projects/archive'

/** 单工单「归档与验收」全貌总结（启动/完成时间、延期率、延期部门、延期原因与全过程资料） */
export default defineFlowHandler(async (event) => {
  const { workOrderNumber } = parseQuery(event, batchQuery)
  await assertCanSee(event, workOrderNumber)
  return getProjectArchive(workOrderNumber, await getRoleContext(event))
})
