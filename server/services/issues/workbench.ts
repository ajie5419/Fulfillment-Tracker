import { prisma } from '../../utils/prisma'
import { dateFieldDay, todayDay } from '../../../shared/dates'
import { workBucket } from '../../../shared/workbench'
import { RESOLVE_ISSUE } from '../../../shared/todo-actions'
import { CATEGORY_TEXT } from './constants'

/** Project open/accepted issues assigned to the user directly into My Todos.
 * Reassignment, resolution, and closing take effect immediately without syncing todo rows.
 */
export async function myIssueWork(userId: string, now: Date) {
  const issues = await prisma.issue.findMany({
    where: { responsibleUserId: userId, status: { in: ['OPEN', 'ACCEPTED'] } },
    orderBy: [{ dueDate: 'asc' }, { createdAt: 'asc' }],
  })
  return issues.map((issue) => {
    const dueDay = issue.dueDate ? dateFieldDay(issue.dueDate) : null
    const summary = (issue.title || issue.description).trim()
    const shortDesc = summary.length > 48 ? `${summary.slice(0, 48)}…` : summary
    return {
      id: `issue:${issue.id}`,
      ownerId: userId,
      action: RESOLVE_ISSUE,
      refType: 'issue',
      refId: issue.id,
      status: 'OPEN' as const,
      dueAt: issue.dueDate,
      doneAt: null,
      createdAt: issue.createdAt,
      actionText: '处理异常',
      title: `处理异常：${issue.issueNo}（${CATEGORY_TEXT[issue.category]}）· ${shortDesc}`,
      suggestion:
        issue.status === 'OPEN'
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
