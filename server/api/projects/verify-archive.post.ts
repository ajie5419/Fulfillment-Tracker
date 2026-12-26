import { verifyArchiveBody } from '../../../shared/project-center'
import { archiveVerifiedOrders } from '../../services/projects/verify-archive'

/** 批量清理「待核实」历史老工单（仅 QMS 已完工的工单可用） */
export default defineFlowHandler(async (event) => {
  const input = await parseBody(event, verifyArchiveBody)
  for (const wo of new Set(input.workOrderNumbers)) await assertCanSee(event, wo)
  return archiveVerifiedOrders(await getRoleContext(event), input)
})
