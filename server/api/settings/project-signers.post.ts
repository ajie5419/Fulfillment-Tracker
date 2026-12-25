import { signerBody } from '../../../shared/project-center'
import { recordAudit } from '../../services/audit/record'
import { FlowError } from '../../services/flow/errors'
export default defineAdminHandler(async (event, user) => {
  const pair = await parseBody(event, signerBody)
  return prisma.$transaction(async (tx) => {
    const people = await tx.qmsUser.findMany({
      where: { id: { in: [pair.plannerId, pair.leaderId] }, isDeleted: false, status: 'ACTIVE' },
      select: { id: true },
    })
    if (!Object.values(pair).every((id) => people.some((p) => p.id === id))) throw new FlowError('请选择两名不同的在职人员')
    const saved = await tx.projectSigners.upsert({ where: { id: 1 }, create: { id: 1, ...pair }, update: pair })
    await recordAudit(tx, {
      action: 'project.signers',
      actorId: user.qmsUserId,
      entityType: 'ProjectSigners',
      entityId: '1',
      metadata: pair,
    })
    return saved
  })
})
