import { syncConfigured } from '../../services/sync/client'
import { sendLifecycle } from '../../services/workorder/lifecycle-sync'
import { projectBody } from '../../../shared/project-center'
import { projectCommand } from '../../services/projects/commands'
import { FlowError } from '../../services/flow/errors'
export default defineFlowHandler(async (event) => {
  const input = await parseBody(event, projectBody)
  await assertCanSee(event, input.workOrderNumber)
  try {
    const result = await projectCommand(await getRoleContext(event), input)
    if (result.syncPending) {
      const cfg = qmsSyncConfig(event)
      if (syncConfigured(cfg)) event.waitUntil(sendLifecycle(input.workOrderNumber, qmsWorkOrderApi(event)))
    }
    return result
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'P2002') throw new FlowError('合同号或出厂编号已存在')
    throw error
  }
})
