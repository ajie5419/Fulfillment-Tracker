import { workBucket } from '../../../shared/workbench'
import { HANDOFF_TEXT, type HandoffAction } from '../../../shared/todo-actions'
import { parseDay } from '../../../shared/dates'

/** Live work references the originating object. An actual business update,
 * not a read receipt or a separate "done" button, clears it for everyone. */
export function handoff(ownerId: string, today: string, action: HandoffAction, refId: string,
  workOrderNumber: string, subject: string, suggestion: string, link: string, dueDay: string | null, createdAt: Date) {
  const actionText = HANDOFF_TEXT[action]
  return {
    id: `handoff:${action}:${refId}`, ownerId, action, refType: 'handoff', refId,
    status: 'OPEN' as const, dueAt: dueDay ? parseDay(dueDay) : null, doneAt: null, createdAt,
    actionText, title: `${actionText}：${workOrderNumber} · ${subject}`,
    suggestion, workOrderNumber, dueDay, bucket: workBucket({ kind: 'todo', dueDay }, today),
    link, step: null, release: null, plan: null, planTask: null, purchaseTech: null,
  }
}
