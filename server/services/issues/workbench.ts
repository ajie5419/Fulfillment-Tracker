import { resolveDeptIdentities } from '../auth/departments'
import { prisma } from '../../utils/prisma'
import { dateFieldDay, todayDay } from '../../../shared/dates'
import { workBucket } from '../../../shared/workbench'
import { ACCEPT_ISSUE, RESOLVE_ISSUE, VERIFY_ISSUE, TODO_ACTION_TEXT } from '../../../shared/todo-actions'
import { CATEGORY_TEXT } from './constants'

// 待确认只给一位在职人员，代办权限仍由异常详情判断。无上报人的系统异常先交项目经理。
export async function myIssueWork(userId: string, now: Date, admins: string[] = []) {
  const [managed, heads] = await Promise.all([
    prisma.workOrderExt.findMany({ where: { projectManagerId: userId }, select: { workOrderNumber: true } }),
    prisma.notifyRole.findMany({ where: { role: { in: ['PROJECT_DEPT_HEAD', 'DEPT_HEAD'] } }, orderBy: { userId: 'asc' }, select: { userId: true, role: true, department: true } }),
  ])
  const projectHeads = heads.filter(h => h.role === 'PROJECT_DEPT_HEAD')
  const isHead = admins.includes(userId) || projectHeads.some(h => h.userId === userId)
  const handlesUnassigned = admins.includes(userId) || heads.some(h => h.role === 'DEPT_HEAD' && h.userId === userId)
  const issues = await prisma.issue.findMany({
    where: { OR: [
      { responsibleUserId: userId, status: { in: ['OPEN', 'ACCEPTED'] } },
      { status: 'OPEN', responsibleUserId: null, reporterId: handlesUnassigned ? undefined : userId },
      { status: 'RESOLVED', ...(isHead ? {} : { OR: [{ reporterId: userId }, { workOrderNumber: { in: managed.map(m => m.workOrderNumber) } }] }) },
    ] },
    orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
  })
  const pending = issues.filter(i => i.status === 'RESOLVED')
  const managers = new Map((pending.length ? await prisma.workOrderExt.findMany({
    where: { workOrderNumber: { in: pending.map(i => i.workOrderNumber) } },
    select: { workOrderNumber: true, projectManagerId: true },
  }) : []).map(m => [m.workOrderNumber, m.projectManagerId]))
  const unassigned = issues.filter(i => i.status === 'OPEN' && !i.responsibleUserId)
  const depts = await resolveDeptIdentities(unassigned.map(i => i.responsibleDeptId))
  const candidates = [...admins, ...unassigned.map(i => i.reporterId), ...pending.map(i => i.reporterId), ...managers.values(), ...heads.map(h => h.userId)]
  const active = new Set((pending.length || unassigned.length ? await prisma.qmsUser.findMany({
    where: { id: { in: [...new Set(candidates.filter((id): id is string => !!id))] }, status: 'ACTIVE', isDeleted: false },
    select: { id: true },
  }) : []).map(u => u.id))
  const admin = admins.find(id => active.has(id))
  const fallback = projectHeads.find(h => active.has(h.userId))?.userId ?? admin
  return issues.filter(i => {
    const reporter = i.reporterId && active.has(i.reporterId) ? i.reporterId : null
    if (i.status === 'RESOLVED') {
      const manager = managers.get(i.workOrderNumber)
      return (reporter ?? (manager && active.has(manager) ? manager : fallback)) === userId
    }
    if (i.responsibleUserId) return i.responsibleUserId === userId
    const dept = i.responsibleDeptId && depts.get(i.responsibleDeptId)
    const head = heads.find(h => dept && h.role === 'DEPT_HEAD' && h.department === dept && active.has(h.userId))
    return (reporter ?? head?.userId ?? admin) === userId
  }).map((issue) => {
    const verifying = issue.status === 'RESOLVED'
    const action = verifying ? VERIFY_ISSUE : !issue.responsibleUserId ? ACCEPT_ISSUE : RESOLVE_ISSUE
    const actionText = TODO_ACTION_TEXT[action]
    const dueAt = verifying ? null : issue.dueDate
    const dueDay = dueAt ? dateFieldDay(dueAt) : null
    const summary = (issue.title || issue.description).trim()
    const shortDesc = summary.length > 48 ? `${summary.slice(0, 48)}…` : summary
    return {
      id: `issue:${issue.id}`,
      ownerId: userId,
      action,
      refType: 'issue',
      refId: issue.id,
      status: 'OPEN' as const,
      dueAt,
      doneAt: null,
      createdAt: issue.createdAt,
      actionText,
      title: `${actionText}：${issue.issueNo}（${CATEGORY_TEXT[issue.category]}）· ${shortDesc}`,
      suggestion:
        verifying ? '处理结果已提交，请核实后确认关闭或退回。'
        : action === ACCEPT_ISSUE ? '尚未指定责任人，请受理或联系部门负责人安排处理。'
        : issue.status === 'OPEN'
          ? '异常待受理，请前往受理并安排处理；改派责任人请在异常详情中操作。'
          : '异常处理中，请跟进并填写处理结果；改派责任人请在异常详情中操作。',
      workOrderNumber: issue.workOrderNumber,
      dueDay,
      bucket: workBucket({ kind: 'todo', dueDay }, todayDay(now)),
      link: `/issues?id=${encodeURIComponent(issue.id)}`,
      step: null,
      release: null,
      plan: null,
      planTask: null,
      purchaseTech: null,
    }
  })
}
