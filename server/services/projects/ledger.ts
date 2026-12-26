import { batchLabel } from '../../../shared/batch-plan'
import { summarizeFulfillment } from '../../../shared/project-archive'
import { awaitingDispatch } from '../../../shared/purchases'
import { planMetrics } from '../plan/metrics'
import {
  DEVICE_RECORD_KIND,
  FOCUS_KIND,
  FOCUS_LEVEL,
  LONG_UNACCEPTED_DAYS,
  MISSING_KIND,
  REVIEW_LABEL,
  REVIEW_STATE,
  STALE_TASK_DAYS,
  type DeviceRecordKind,
  type FocusKind,
  type FocusLevel,
  type MissingKind,
  type ProjectStatus,
} from '../../../shared/project-center'
import { BUSINESS_DEPT_NAME, departmentLabel } from '../../../shared/business-depts'
import { COORDINATION_KIND, impactsSchema } from '../../../shared/coordination'
import { prisma } from '../../utils/prisma'
import { dateFieldDay, dayDiff, todayDay } from '../../../shared/dates'
import { type RoleContext } from '../auth/permissions'
import { loadNames } from '../flow/names'
import { listIssues } from '../issues/queries'
import { loadPlans } from '../plan/queries'
import { processTaskWhere } from '../process/eligibility'
import { planner, approver, reviewText } from './reviews'
import { rights } from './commands'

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
  const now = new Date()
  const today = todayDay(now)
  const orders = await prisma.qmsWorkOrder.findMany({
    where: { isDeleted: false, status: { not: 'CANCELLED' }, workOrderNumber: { in: visible } },
    orderBy: { deliveryDate: 'asc' },
  })
  const ids = orders.map((o) => o.workOrderNumber)
  const where = { workOrderNumber: { in: ids } }
  const canPlan = planner(ctx)
  const canApprove = approver(ctx)

  const [
    profiles,
    extensions,
    devices,
    deviceRecords,
    historyCounts,
    drawings,
    processTasks,
    purchases,
    assemblyNodes,
    parts,
    plans,
    issues,
    coordinationCases,
    reviews,
    capacity,
  ] = await Promise.all([
    prisma.projectProfile.findMany({ where }),
    prisma.workOrderExt.findMany({ where }),
    prisma.projectUnit.findMany({ where, orderBy: { ordinal: 'asc' } }),
    prisma.projectDeviceRecord.findMany({ where, orderBy: { createdAt: 'desc' } }),
    ids.length
      ? prisma.projectHistorySnapshot.groupBy({ by: ['workOrderNumber'], where, _count: { _all: true } })
      : [],
    prisma.drawingTask.findMany({
      where: { ...where, status: { not: 'CANCELLED' } },
      select: { workOrderNumber: true, status: true },
    }),
    prisma.drawingTask.findMany({
      where: { ...where, ...processTaskWhere, status: { not: 'CANCELLED' } },
      select: { workOrderNumber: true, materialStatus: true, processStatus: true },
    }),
    prisma.purchaseLine.findMany({
      where: { ...where, status: { not: 'CANCELLED' } },
      select: { workOrderNumber: true, status: true, planBatch: true, stage: true, readyAt: true, dispatchedAt: true,
        payments: { select: { payment: { select: { kind: true, status: true, blocksDelivery: true } } } } },
    }),
    prisma.assemblyNode.findMany({
      where,
      select: {
        workOrderNumber: true,
        parts: { select: { part: { select: { status: true } } } },
        purchases: { select: { purchase: { select: { status: true } } } },
      },
    }),
    prisma.part.findMany({ where, select: { workOrderNumber: true, status: true } }),
    loadPlans({ workOrderNumbers: ids, publishedOnly: true }, now),
    listIssues({ status: 'UNCLOSED' }, ctx, now),
    prisma.projectCoordination.findMany({ where: { state: { in: ['OPEN', 'VERIFY'] } } }),
    canPlan || canApprove ? prisma.projectReview.findMany({ where, orderBy: { submittedAt: 'desc' } }) : [],
    prisma.assemblyCapacity.findMany(),
  ])

  const names = (
    await loadNames({
      user: [
        ...extensions.map((e) => e.projectManagerId),
        ...reviews.flatMap((r) => [r.submittedBy, r.decidedBy]),
        ...deviceRecords.map((r) => r.authorId),
        ...coordinationCases.map((c) => c.ownerId),
      ],
    })
  ).user

  const profile = group(profiles)
  const ext = group(extensions)
  const units = group(devices)
  const recordsByWo = group(deviceRecords)
  const historyMap = new Map(historyCounts.map((h) => [h.workOrderNumber, h._count._all]))
  const design = group(drawings)
  const proc = group(processTasks)
  const buy = group(purchases)
  const kits = group(assemblyNodes)
  const make = group(parts)
  const blocks = group(issues)

  const coordByWo = new Map<
    string,
    Array<{ id: string; title: string; category: string; owner: string; deadline: string; state: string; days: number; units: number[] }>
  >()
  for (const c of coordinationCases) {
    const parsed = impactsSchema.safeParse(c.impacts)
    if (!parsed.success) continue
    const cat = COORDINATION_KIND[c.category as keyof typeof COORDINATION_KIND] ?? c.category
    const owner = names.get(c.ownerId) ?? c.ownerId
    const deadline = dateFieldDay(c.deadline)
    for (const imp of parsed.data) {
      if (!ids.includes(imp.wo)) continue
      const list = coordByWo.get(imp.wo) ?? []
      list.push({
        id: c.id,
        title: c.title,
        category: cat,
        owner,
        deadline,
        state: c.state,
        days: imp.days,
        units: imp.units,
      })
      coordByWo.set(imp.wo, list)
    }
  }

  const deptTimelinessMap = new Map<string, { totalDue: number; updatedOnTime: number; staleCount: number }>()
  function recordDeptTimeliness(dept: string | null | undefined, onTime: boolean, stale: boolean) {
    const key = dept || 'UNASSIGNED'
    const entry = deptTimelinessMap.get(key) ?? { totalDue: 0, updatedOnTime: 0, staleCount: 0 }
    entry.totalDue++
    if (onTime) entry.updatedOnTime++
    if (stale) entry.staleCount++
    deptTimelinessMap.set(key, entry)
  }

  const rows = orders.map((o) => {
    const wo = o.workOrderNumber
    const p = profile(wo)[0]
    const manager = ext(wo)[0]?.projectManagerId
    const plan = plans.get(wo)
    const due = dateFieldDay(o.deliveryDate)
    const all = units(wo)
    const valid = all.filter((u) => u.ordinal <= o.quantity)
    const shipped = valid.filter((u) => u.departed).length
    const accepted = valid.filter((u) => u.accepted).length
    const complete = o.quantity > 0 && accepted === o.quantity

    const issueBlockers = blocks(wo).map((b) => ({
      id: b.id,
      issueNo: b.issueNo,
      title: b.title || b.description,
      owner: b.responsibleUserName || b.responsibleDeptName,
      deadline: b.dueDate && dateFieldDay(b.dueDate),
      state: b.statusText,
      category: b.categoryText,
      overdue: b.overdue,
      since: dateFieldDay(b.createdAt),
      impactOrders: 'impactOrders' in b && Array.isArray(b.impactOrders) ? b.impactOrders : [],
      impactUnits: 'impactUnits' in b && typeof b.impactUnits === 'number' ? b.impactUnits : null,
      delayDays: 'delayDays' in b && typeof b.delayDays === 'number' ? b.delayDays : null,
      directive: 'directive' in b && typeof b.directive === 'string' ? b.directive : null,
    }))
    const coordItems = coordByWo.get(wo) ?? []

    const forecast = plan?.forecast
    // A missing departure record is not proof that a legacy order was delayed.
    const unverified = o.status === 'COMPLETED' && shipped < o.quantity
    const delayed = !unverified && shipped < o.quantity && due < today

    const nodeById = new Map((plan?.nodes ?? []).map((n) => [n.id, n]))
    const parentIds = new Set((plan?.nodes ?? []).map((n) => n.parentId).filter((id): id is string => !!id))
    const missingItems: Array<{ kind: MissingKind; kindLabel: string; text: string; dept: string | null }> = []
    for (const t of plan?.tasks ?? []) {
      if (t.facts.excluded || !t.facts.planDay) continue
      const isDue = t.facts.planDay <= today
      if (!isDue) continue
      const node = nodeById.get(t.nodeId)
      const dept = node?.dept ?? null
      const stale = !t.facts.done && dayDiff(t.facts.planDay, today) >= STALE_TASK_DAYS
      recordDeptTimeliness(dept, t.facts.done, stale)
      if (!t.facts.done && t.facts.planDay < today) {
        const kind: MissingKind = stale ? 'STALE' : 'INCOMPLETE'
        missingItems.push({
          kind,
          kindLabel: MISSING_KIND[kind],
          text: `${t.name} · ${t.facts.planDay} 到期，${t.statusText}${stale ? `（超 ${STALE_TASK_DAYS} 天未更新）` : ''}`,
          dept,
        })
      }
    }
    for (const u of valid) {
      const updatedDay = dateFieldDay(u.updatedAt)
      const stale = dayDiff(updatedDay, today) >= STALE_TASK_DAYS
      if (u.assemblyMonth && u.assemblyMonth < today.slice(0, 7) && !u.assembled) {
        const kind: MissingKind = stale ? 'STALE' : 'UNREPORTED'
        missingItems.push({
          kind,
          kindLabel: MISSING_KIND[kind],
          text: `${u.ordinal} 号组装 ${u.assemblyMonth} 未报完成`,
          dept: 'PRODUCTION',
        })
      }
      if (u.shipmentPlan && u.shipmentPlan < today && !u.departed) {
        const kind: MissingKind = stale ? 'STALE' : 'UNREPORTED'
        missingItems.push({
          kind,
          kindLabel: MISSING_KIND[kind],
          text: `${u.ordinal} 号离厂 ${u.shipmentPlan} 未报完成`,
          dept: 'PROJECT',
        })
      }
      if (u.acceptancePlan && u.acceptancePlan < today && !u.accepted) {
        const kind: MissingKind = stale ? 'STALE' : 'UNREPORTED'
        missingItems.push({
          kind,
          kindLabel: MISSING_KIND[kind],
          text: `${u.ordinal} 号验收 ${u.acceptancePlan} 未收单`,
          dept: 'PROJECT',
        })
      }
    }
    if (unverified) {
      missingItems.push({
        kind: 'UNREPORTED',
        kindLabel: MISSING_KIND.UNREPORTED,
        text: '工单已完工，请核实历史离厂与验收资料',
        dept: 'PROJECT',
      })
    }
    const missing = missingItems.map((m) => m.text)

    const planConflicts: string[] = []
    for (const u of valid) {
      if (u.shipmentPlan && u.shipmentPlan > due) {
        planConflicts.push(`${u.ordinal} 号计划离厂 ${u.shipmentPlan} 晚于合同交期 ${due}`)
      }
      if (u.assemblyMonth && u.assemblyMonth > due.slice(0, 7)) {
        planConflicts.push(`${u.ordinal} 号计划组装月 ${u.assemblyMonth} 晚于合同交期 ${due}`)
      }
    }

    const { metrics } = planMetrics(plan, o.status === 'COMPLETED')
    const risk = !!(missing.length || issueBlockers.length || coordItems.length || metrics.risk || planConflicts.length)
    const status: ProjectStatus = complete
      ? 'ACCEPTED'
      : unverified
        ? 'UNVERIFIED'
        : delayed
          ? 'LATE'
          : risk
            ? 'RISK'
            : shipped && shipped === o.quantity
              ? 'AWAITING_ACCEPTANCE'
              : shipped
                ? 'PARTIAL'
                : plan
                  ? 'ACTIVE'
                  : 'UNVERIFIED'

    const nodes =
      plan?.nodes.map((n) => {
        const fact = forecast?.nodes.find((f) => f.id === n.id)
        return {
          id: n.id,
          name: n.name,
          dept: n.dept,
          summary: parentIds.has(n.id),
          start: n.startDate ? dateFieldDay(n.startDate) : null,
          baseline: n.baselineDate && dateFieldDay(n.baselineDate),
          planned: dateFieldDay(n.planDate),
          expected: fact?.expectedDay ?? null,
          actual: fact?.actualDay ?? null,
          delayDays: fact?.delayDays ?? 0,
          late: fact?.source,
          preds: fact?.preds ?? [],
        }
      }) ?? []

    const fulfillment = summarizeFulfillment({
      publishedDay: plan?.publishedAt ? dateFieldDay(plan.publishedAt) : null,
      effectiveDay: o.effectiveTime ? dateFieldDay(o.effectiveTime) : null,
      dueDay: due,
      expectedDay: metrics.expectedDelivery,
      today,
      quantity: o.quantity,
      units: valid,
      nodes: nodes.map((n) => ({
        id: n.id,
        name: n.name,
        dept: n.dept,
        summary: n.summary,
        start: n.start,
        baseline: n.baseline ?? null,
        planned: n.planned,
        expected: n.expected,
        actual: n.actual,
        delayDays: n.delayDays,
        source: Boolean(n.late),
        preds: n.preds,
      })),
    })

    const procList = proc(wo)
    const processSummary = procList.length
      ? `${procList.filter((t) => t.materialStatus === 'ISSUED' && t.processStatus === 'ISSUED').length}/${procList.length}`
      : '未填报'

    const kitList = kits(wo)
    const kitReady = kitList.filter(
      (k) => k.parts.every((pItem) => pItem.part.status === 'DONE') && k.purchases.every((pu) => pu.purchase.status !== 'OPEN'),
    ).length
    const kittingSummary = plan?.status === 'PUBLISHED' && plan.batches?.length
      ? plan.batches.map(b => batchLabel(b.batch) + ' ' + (b.awaitingPlan ? '待下发' : b.total ? b.readyCount + '/' + b.total : '待关联')).join(' · ')
      : kitList.length ? `${kitReady}/${kitList.length}` : '未填报'

    const deviceRecordList = recordsByWo(wo).map((rec) => ({
      id: rec.id,
      ordinal: rec.ordinal,
      kind: rec.kind as DeviceRecordKind,
      kindLabel: DEVICE_RECORD_KIND[rec.kind as DeviceRecordKind] ?? rec.kind,
      detail: rec.detail,
      fileId: rec.fileId,
      authorName: names.get(rec.authorId) ?? rec.authorId,
      createdAt: rec.createdAt,
    }))
    const qualityCount =
      issueBlockers.filter((b) => b.category.includes('质')).length +
      deviceRecordList.filter((r) => r.kind === 'QUALITY').length

    const longUnaccepted = valid.filter((u) => u.departed && !u.accepted && dayDiff(u.departed, today) >= LONG_UNACCEPTED_DAYS).length
    const recommendedReasons: string[] = []
    if (delayed) recommendedReasons.push('合同交期已逾期')
    if (coordItems.some((c) => c.days > 0 || c.deadline < today)) recommendedReasons.push('存在超期或影响交期的卡滞')
    if (longUnaccepted > 0) recommendedReasons.push(`${longUnaccepted} 台离厂超 ${LONG_UNACCEPTED_DAYS} 天未验收`)
    if (planConflicts.length > 0) recommendedReasons.push('排产与合同交期存在冲突')
    const recommendedFocus = !p?.focus && !complete && recommendedReasons.length > 0

    const focusLevel = (p?.focusLevel && p.focusLevel in FOCUS_LEVEL ? p.focusLevel : null) as FocusLevel | null
    const focusKind = (p?.focusKind && p.focusKind in FOCUS_KIND ? p.focusKind : null) as FocusKind | null

    return {
      wo,
      name: o.projectName,
      customer: o.customerName,
      division: o.division,
      quantity: o.quantity,
      due,
      effective: o.effectiveTime && dateFieldDay(o.effectiveTime),
      manager: manager ? (names.get(manager) ?? manager) : null,
      contract: p?.contract ?? null,
      sales: p?.sales ?? null,
      focus: p?.focus ?? null,
      focusLevel,
      focusLevelLabel: focusLevel ? FOCUS_LEVEL[focusLevel] : null,
      focusKind,
      focusKindLabel: focusKind ? FOCUS_KIND[focusKind] : null,
      nextAction: p?.nextAction ?? null,
      nextFollow: p?.nextFollow ?? null,
      decision: p?.decision ?? null,
      coordinatedAt: p?.coordinatedAt ?? null,
      recommendedFocus,
      recommendedReasons,
      version: p?.version ?? 0,
      rights: rights(ctx, wo),
      units: valid,
      deviceRecords: deviceRecordList,
      historyCount: historyMap.get(wo) ?? 0,
      quantityConflict: all.length !== valid.length,
      shipped,
      accepted,
      assembled: valid.filter((u) => u.assembled).length,
      completed: complete
        ? valid
            .map((u) => u.accepted ?? null)
            .sort()
            .at(-1) ?? null
        : null,
      design: tally(design(wo), 'DONE'),
      process: processSummary,
      purchase: tally(buy(wo), 'ARRIVED'),
      procurement: [...new Set(buy(wo).map(l => l.planBatch))].map(batch => {
        const lines = buy(wo).filter(l => l.planBatch === batch)
        const pending = lines.filter(awaitingDispatch).length
        const ready = lines.filter(l => l.status === 'OPEN' && l.readyAt && !l.dispatchedAt && !awaitingDispatch(l) && !['SHIPPED','ARRIVED_INSPECTING','ARRIVED_UNINSPECTED','UNQUALIFIED_REWORK'].includes(l.stage)).length
        return { batch, pending, ready, progress: tally(lines,'ARRIVED') }
      }),
      kitting: kittingSummary,
      production: tally(make(wo), 'DONE'),
      qualityCount,
      missing,
      missingItems,
      planConflicts,
      blockers: issueBlockers,
      coordination: coordItems,
      nodes,
      fulfillment,
      expected: metrics.expectedDelivery,
      delayed,
      risk,
      status,
    }
  })

  const deptTimeliness = [...deptTimelinessMap.entries()]
    .map(([dept, stats]) => ({
      dept,
      label: dept === 'UNASSIGNED' ? '未指定' : (BUSINESS_DEPT_NAME[dept as keyof typeof BUSINESS_DEPT_NAME] ?? departmentLabel(dept) ?? dept),
      totalDue: stats.totalDue,
      updatedOnTime: stats.updatedOnTime,
      staleCount: stats.staleCount,
      rate: stats.totalDue ? Number(((stats.updatedOnTime * 100) / stats.totalDue).toFixed(1)) : 100,
    }))
    .sort((a, b) => a.rate - b.rate || b.staleCount - a.staleCount)

  return {
    today,
    canPlan,
    canApprove,
    rows,
    capacity,
    deptTimeliness,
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
