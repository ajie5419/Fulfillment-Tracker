import { todayDay } from '../../../shared/dates'
import { batchLabel } from '../../../shared/batch-plan'
import { prisma } from '../../utils/prisma'
import { canCompilePlan, isDeptHead, type RoleContext } from '../auth/permissions'
import { loadPlans } from '../plan/queries'
import { batchSteps } from '../plan/batch-progress'
import { handoff } from './handoff'

/** Workbench cards are derived from the same rows as the project overview.
 * Keep completed QMS orders until the customer receipt has been collected. */
export async function batchWork(ctx: RoleContext, scope: string[] | undefined, now: Date) {
  const production = isDeptHead(ctx, 'PRODUCTION')
  const technical = isDeptHead(ctx, 'TECH')
  const quality = isDeptHead(ctx, 'QUALITY')
  const planner = canCompilePlan(ctx)
  if (!technical && !production && !quality && !planner && !ctx.pmOf.size) return []
  const allowed = !technical && !production && !quality && !planner ? [...ctx.pmOf].filter(wo => !scope || scope.includes(wo)) : scope
  if (allowed && !allowed.length) return []
  const batches = await prisma.planNode.findMany({
    where: { workOrderNumber: allowed ? { in: allowed } : undefined, planBatch: { not: null } },
    distinct: ['workOrderNumber'], select: { workOrderNumber: true },
  })
  if (!batches.length) return []
  const orders = await prisma.qmsWorkOrder.findMany({
    where: { workOrderNumber: { in: batches.map(b => b.workOrderNumber) }, isDeleted: false, status: { not: 'CANCELLED' } },
    select: { workOrderNumber: true },
  })
  const numbers = orders.map(o => o.workOrderNumber)
  const [plans, managers] = await Promise.all([
    loadPlans({ workOrderNumbers: numbers, publishedOnly: true }, now),
    prisma.workOrderExt.findMany({ where: { workOrderNumber: { in: numbers } }, select: { workOrderNumber: true, projectManagerId: true } }),
  ])
  const managed = new Set(managers.filter(m => m.projectManagerId).map(m => m.workOrderNumber))
  const tasks: ReturnType<typeof handoff>[] = []
  for (const [wo, plan] of plans) {
    const manage = ctx.pmOf.has(wo) || (!managed.has(wo) && planner)
    for (const batch of plan.batches ?? []) for (const next of batchSteps(plan, batch)) {
      const mine = next.action === 'BUY_ISSUE' ? technical : next.action === 'INSPECT_BATCH' ? quality
        : next.action === 'SITE_FOLLOW' || next.action === 'ACCEPT_BATCH' ? manage : production
      if (!mine) continue
      tasks.push(handoff(ctx.userId, todayDay(now), next.action, wo + '/' + batch.batch, wo,
        batchLabel(batch.batch) + ' · ' + next.units.join('、') + ' 号设备',
        next.label + '，完成登记后自动更新项目计划。', next.link, next.due, plan.publishedAt ?? now))
    }
  }
  return tasks
}
