import { capacityBody } from '../../../shared/project-center'
import { requirePlanner } from '../../services/projects/reviews'
import { FlowError } from '../../services/flow/errors'
import { recordAudit } from '../../services/audit/record'

export default defineFlowHandler(async (event, user) => {
  requirePlanner(await getRoleContext(event))
  const { month, units, previous } = await parseBody(event, capacityBody)
  const changed = '产能已变化，请刷新后再保存'
  try {
    return await prisma.$transaction(async (tx) => {
      if (previous === null) await tx.assemblyCapacity.create({ data: { month, units } })
      else if (!(await tx.assemblyCapacity.updateMany({ where: { month, units: previous }, data: { units } })).count)
        throw new FlowError(changed)
      await recordAudit(tx, {
        action: 'project.capacity',
        actorId: user.qmsUserId,
        entityType: 'AssemblyCapacity',
        entityId: month,
        metadata: { previous, units },
      })
      return { month, units }
    })
  } catch (e) {
    if (e instanceof Error && 'code' in e && e.code === 'P2002') throw new FlowError(changed)
    throw e
  }
})
