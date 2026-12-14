import type { Prisma, Todo } from '@prisma/client'
import { prisma } from '../../utils/prisma'
import { loadDeptIndex, resolveBusinessDept } from '../auth/departments'
import { canOperate, leaderTeamOfStep } from '../auth/permissions'
import { canSee, resolveScopes } from '../auth/scope'
import { FlowError, FlowForbidden } from './errors'

/** 转交不改变工序负责人。候选列表和提交时的复核都使用实际开工、发出权限。 */
export async function stepRecipients(db: Prisma.TransactionClient, todo: Pick<Todo, 'refType' | 'refId' | 'ownerId'>, admins: string[], only?: string) {
  if (todo.refType !== 'step' && todo.refType !== 'part') throw new FlowError('该待办不属于工序')
  const step = await db.routeStep.findFirst({
    where: todo.refType === 'step' ? { id: todo.refId } : { partId: todo.refId },
    orderBy: { seq: 'asc' }, include: { part: { select: { workOrderNumber: true } } },
  })
  if (!step || step.status !== 'PENDING') throw new FlowError('工序已处理或不存在，请刷新工作台')
  const teamId = leaderTeamOfStep(step)
  const users = await db.qmsUser.findMany({
    where: { id: { equals: only, not: todo.ownerId }, isDeleted: false, status: 'ACTIVE' },
    select: { id: true, departmentId: true },
  })
  const ids = users.map(u => u.id)
  const [index, scopes, roles, leader] = await Promise.all([
    loadDeptIndex(db), resolveScopes(ids, admins, db),
    db.notifyRole.findMany({ where: { userId: { in: ids } }, select: { userId: true, role: true, department: true } }),
    teamId ? db.teamLeader.findFirst({ where: { supplierId: teamId, team: { isDeleted: false, kind: 'TEAM' } } }) : null,
  ])
  const byUser = Map.groupBy(roles, role => role.userId)
  return users.filter(({ id, departmentId }) => {
    const scope = scopes.get(id)
    if (!scope || !canSee(scope, step.part.workOrderNumber)) return false
    const mine = byUser.get(id) ?? []
    return canOperate({
      userId: id, isAdmin: admins.includes(id), roles: mine.map(r => r.role),
      businessDept: resolveBusinessDept(departmentId, index), pmOf: new Set(),
      deptHeadOf: mine.flatMap(r => r.role === 'DEPT_HEAD' && r.department ? [r.department] : []),
      leadOf: teamId && leader?.userId === id ? [teamId] : [],
    }, 'stepAction', { ownerId: step.ownerId, teamId })
  }).map(u => u.id)
}

export async function transferTargets(id: string, userId: string, admins: string[]) {
  const todo = await prisma.todo.findFirst({ where: { id, ownerId: userId, status: 'OPEN' } })
  if (!todo) throw new FlowForbidden('只能查看自己未处理的待办')
  return stepRecipients(prisma, todo, admins)
}
