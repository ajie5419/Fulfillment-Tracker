import { planMetrics } from '../plan/metrics'
import type { ProjectStatus } from '../../../shared/project-center'
import { prisma } from '../../utils/prisma'
import { dateFieldDay, todayDay } from '../../../shared/dates'
import { type RoleContext } from '../auth/permissions'
import { loadNames } from '../flow/names'
import { listIssues } from '../issues/queries'
import { loadPlans } from '../plan/queries'
import { planner, approver, reviewText } from './reviews'
import { rights } from './commands'
import { REVIEW_STATE, REVIEW_LABEL } from '../../../shared/project-center'

function group<T extends { workOrderNumber: string }>(rows: T[]) {
  const index = new Map<string, T[]>()
  for (const r of rows) {
    const list = index.get(r.workOrderNumber) ?? []
    list.push(r)
    index.set(r.workOrderNumber, list)
  }
  return (wo: string) => index.get(wo) ?? []
}
function tally(rows: { status: string }[], done: string) {
  return rows.length ? rows.filter((row) => row.status === done).length + '/' + rows.length : '未填报'
}
export async function ledger(ctx: RoleContext, visible?: string[]) {
  const now = new Date(),
    today = todayDay(now)
  const orders = await prisma.qmsWorkOrder.findMany({
    where: { isDeleted: false, status: { not: 'CANCELLED' }, workOrderNumber: { in: visible } },
    orderBy: { deliveryDate: 'asc' },
  })
  const ids = orders.map((o) => o.workOrderNumber)
  const where = { workOrderNumber: { in: ids } }
  const canPlan = planner(ctx),
    canApprove = approver(ctx)
  const [profiles, extensions, devices, drawings, purchases, parts, plans, issues, reviews, capacity] = await Promise.all([
    prisma.projectProfile.findMany({ where }),
    prisma.workOrderExt.findMany({ where }),
    prisma.projectUnit.findMany({ where, orderBy: { ordinal: 'asc' } }),
    prisma.drawingTask.findMany({
      where: { ...where, status: { not: 'CANCELLED' } },
      select: { workOrderNumber: true, status: true },
    }),
    prisma.purchaseLine.findMany({
      where: { ...where, status: { not: 'CANCELLED' } },
      select: { workOrderNumber: true, status: true },
    }),
    prisma.part.findMany({ where, select: { workOrderNumber: true, status: true } }),
    loadPlans({ workOrderNumbers: ids, publishedOnly: true }, now),
    listIssues({ status: 'UNCLOSED' }, ctx, now),
    canPlan || canApprove ? prisma.projectReview.findMany({ where, orderBy: { submittedAt: 'desc' } }) : [],
    prisma.assemblyCapacity.findMany(),
  ])
  const names = (
    await loadNames({ user: [...extensions.map((e) => e.projectManagerId), ...reviews.flatMap((r) => [r.submittedBy, r.decidedBy])] })
  ).user
  const profile = group(profiles),
    ext = group(extensions),
    units = group(devices),
    design = group(drawings),
    buy = group(purchases),
    make = group(parts),
    blocks = group(issues)
  const rows = orders.map((o) => {
    const wo = o.workOrderNumber,
      p = profile(wo)[0],
      manager = ext(wo)[0]?.projectManagerId
    const plan = plans.get(wo),
      due = dateFieldDay(o.deliveryDate)
    const all = units(wo),
      valid = all.filter((u) => u.ordinal <= o.quantity)
    const shipped = valid.filter((u) => u.departed).length
    const accepted = valid.filter((u) => u.accepted).length
    const complete = o.quantity > 0 && accepted === o.quantity
    const blockers = blocks(wo).map((b) => ({
      id: b.id,
      title: b.title || b.description,
      owner: b.responsibleUserName || b.responsibleDeptName,
      deadline: b.dueDate && dateFieldDay(b.dueDate),
      state: b.statusText,
      category: b.categoryText,
      overdue: b.overdue,
      since: dateFieldDay(b.createdAt),
    }))
    const forecast = plan?.forecast
    // A missing departure record is not proof that a legacy order was delayed.
    const unverified = o.status === 'COMPLETED' && shipped < o.quantity
    const delayed = !unverified && shipped < o.quantity && due < today
    const missing = [
      ...(plan?.tasks ?? [])
        .filter((t) => !t.facts.excluded && !t.facts.done && t.facts.planDay && t.facts.planDay < today)
        .map((t) => t.name + ' · ' + t.facts.planDay + ' 到期，' + t.statusText),
      ...valid.flatMap((u) =>
        [
          u.assemblyMonth && u.assemblyMonth < today.slice(0, 7) && !u.assembled
            ? u.ordinal + ' 号组装 ' + u.assemblyMonth + ' 未报完成'
            : null,
          u.shipmentPlan && u.shipmentPlan < today && !u.departed ? u.ordinal + ' 号离厂 ' + u.shipmentPlan + ' 未报完成' : null,
          u.acceptancePlan && u.acceptancePlan < today && !u.accepted ? u.ordinal + ' 号验收 ' + u.acceptancePlan + ' 未收单' : null,
        ].filter((v): v is string => !!v),
      ),
      ...(unverified ? ['工单已完工，请核实历史离厂与验收资料'] : []),
    ]
    const { metrics } = planMetrics(plan, o.status === 'COMPLETED')
    const risk = !!(missing.length || blockers.length || metrics.risk)
    const status: ProjectStatus = complete ? 'ACCEPTED' : unverified ? 'UNVERIFIED' : delayed ? 'LATE' :
      risk ? 'RISK' : shipped && shipped === o.quantity ? 'AWAITING_ACCEPTANCE' :
      shipped ? 'PARTIAL' : plan ? 'ACTIVE' : 'UNVERIFIED'
    const nodes =
      plan?.nodes.map((n) => {
        const fact = forecast?.nodes.find((f) => f.id === n.id)
        return {
          name: n.name,
          baseline: n.baselineDate && dateFieldDay(n.baselineDate),
          planned: dateFieldDay(n.planDate),
          expected: fact?.expectedDay,
          actual: fact?.actualDay,
          late: fact?.source,
        }
      }) ?? []
    return {
      wo,
      name: o.projectName,
      customer: o.customerName,
      division: o.division,
      quantity: o.quantity,
      due,
      effective: o.effectiveTime && dateFieldDay(o.effectiveTime),
      manager: manager ? (names.get(manager) ?? manager) : null,
      contract: p?.contract,
      sales: p?.sales,
      focus: p?.focus,
      nextAction: p?.nextAction,
      version: p?.version ?? 0,
      rights: rights(ctx, wo),
      units: valid,
      quantityConflict: all.length !== valid.length,
      shipped,
      accepted,
      assembled: valid.filter((u) => u.assembled).length,
      completed: complete
        ? valid
            .map((u) => u.accepted ?? null)
            .sort()
            .at(-1)
        : null,
      design: tally(design(wo), 'DONE'),
      purchase: tally(buy(wo), 'ARRIVED'),
      production: tally(make(wo), 'DONE'),
      missing,
      blockers,
      nodes,
      expected: metrics.expectedDelivery,
      delayed,
      risk,
      status,
    }
  })
  return {
    today,
    canPlan,
    canApprove,
    rows,
    capacity,
    limited: !!visible,
    reviews: reviews.map((r) => ({
      id: r.id,
      wo: r.workOrderNumber,
      label: REVIEW_LABEL[r.kind as keyof typeof REVIEW_LABEL],
      detail: reviewText(r),
      state: REVIEW_STATE[r.state as keyof typeof REVIEW_STATE],
      pending: r.state === 'PENDING',
      author: names.get(r.submittedBy) ?? r.submittedBy,
      approver: r.decidedBy && (names.get(r.decidedBy) ?? r.decidedBy),
      comment: r.comment,
      submitted: r.submittedAt,
      decided: r.decidedAt,
      actionable: canApprove && r.state === 'PENDING' && r.submittedBy !== ctx.userId,
    })),
  }
}
