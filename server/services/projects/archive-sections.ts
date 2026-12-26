import { prisma } from '../../utils/prisma'
import { canSeeAmount, type RoleContext } from '../auth/permissions'
import { loadNames } from '../flow/names'
import { dateFieldDay, dayDiff } from '../../../shared/dates'
import { REVIEW_LABEL, REVIEW_STATE } from '../../../shared/project-center'
import { buildArchiveChecklist } from '../../../shared/project-archive'

const MAX_SUPPLIER_RANK = 8

interface SectionContext {
  workOrderNumber: string
  quantity: number
  today: string
  ctx?: RoleContext
  units: readonly {
    ordinal: number
    serial: string | null
    inspected: string | null
    inspectionRef: string | null
    departed: string | null
    accepted: string | null
    receipt: string | null
  }[]
  purchases: readonly {
    id: string
    status: string
    supplierName: string | null
    contractNo: string | null
    needDate: Date
    arrivedDate: Date | null
    promisedDate: Date | null
    buyerId: string | null
    contract?: { number: string; total: unknown } | null
  }[]
  releases: readonly {
    id: string
    releaseNo: string
    type: string
    version: string | null
    description: string
    issuerId: string
    createdAt: Date
    changeConfirmedAt: Date | null
    changeConfirmNote: string | null
  }[]
  issues: readonly {
    status: string
    source: string
  }[]
  openCoordCount: number
}

/** 汇总项目归档的 6 块扩展履历 + 归档完整性检查清单（全部取自既有业务表，零额外填报）。 */
export async function loadArchiveSections(input: SectionContext) {
  const { workOrderNumber, quantity, today, ctx, units, purchases, releases, issues, openCoordCount } = input

  const [inspections, payments, parts, assemblyNodes, reviews, drawingTasks, ext, profile] = await Promise.all([
    prisma.qmsInspection.findMany({
      where: { workOrderNumber, isDeleted: false, status: { not: 'CANCELLED' } },
      select: {
        id: true,
        status: true,
        inspectionResult: true,
        unqualifiedQuantity: true,
        linkedIssueId: true,
        linkedIssueNo: true,
      },
    }),
    prisma.paymentRequest.findMany({
      where: { workOrderNumber },
      select: { id: true, status: true, amount: true, paidAmount: true },
    }),
    prisma.part.findMany({
      where: { workOrderNumber },
      select: {
        id: true,
        status: true,
        steps: {
          select: {
            id: true,
            mode: true,
            status: true,
            supplierId: true,
            ownerId: true,
            dueDate: true,
            promisedReturnDate: true,
            finishedAt: true,
          },
        },
      },
    }),
    prisma.assemblyNode.findMany({
      where: { workOrderNumber },
      select: {
        id: true,
        parts: { select: { part: { select: { status: true } } } },
        purchases: { select: { purchase: { select: { status: true } } } },
      },
    }),
    prisma.projectReview.findMany({
      where: { workOrderNumber },
      orderBy: { submittedAt: 'desc' },
    }),
    prisma.drawingTask.findMany({
      where: { workOrderNumber, status: { not: 'CANCELLED' } },
      select: { ownerId: true, drawnBy: true },
    }),
    prisma.workOrderExt.findUnique({ where: { workOrderNumber }, select: { projectManagerId: true } }),
    prisma.projectProfile.findUnique({ where: { workOrderNumber }, select: { sales: true } }),
  ])

  const allSteps = parts.flatMap((p) => p.steps)
  const names = await loadNames({
    user: [
      ext?.projectManagerId ?? null,
      ...releases.map((r) => r.issuerId),
      ...reviews.flatMap((r) => [r.submittedBy, r.decidedBy]),
      ...drawingTasks.flatMap((t) => [t.ownerId, t.drawnBy]),
      ...purchases.map((p) => p.buyerId),
      ...allSteps.map((s) => s.ownerId),
    ],
    supplier: allSteps.map((s) => s.supplierId),
  })
  const userName = (id: string | null | undefined) => (id ? (names.user.get(id) ?? id) : null)
  const uniqNames = (ids: Array<string | null | undefined>) =>
    [...new Set(ids.map((id) => userName(id)).filter((v): v is string => Boolean(v)))]

  // 1. 质量与检验履历
  const failedInspections = inspections.filter(
    (i) => i.inspectionResult === 'FAIL' || Boolean(i.linkedIssueId) || Boolean(i.linkedIssueNo),
  )
  const closedInspections = inspections.filter((i) => i.status === 'CLOSED')
  const concludedIds = new Set([...closedInspections.map((i) => i.id), ...failedInspections.map((i) => i.id)])
  const firstPassCount = closedInspections.filter(
    (i) => i.inspectionResult !== 'FAIL' && !i.linkedIssueId && !i.linkedIssueNo,
  ).length
  const passRate = concludedIds.size ? Number(((firstPassCount * 100) / concludedIds.size).toFixed(1)) : null
  const unqualifiedQty = failedInspections.reduce((sum, i) => sum + (i.unqualifiedQuantity ?? 0), 0)
  const quality = {
    totalInspections: inspections.length,
    closedInspections: closedInspections.length,
    failedInspections: failedInspections.length,
    passRate,
    unqualifiedQty,
    scrapIssues: issues.filter((i) => i.source === 'SCRAP').length,
    nonconformingIssues: issues.filter((i) => i.source === 'QMS_NONCONFORMING').length,
    unitInspections: units
      .filter((u) => u.inspected || u.inspectionRef)
      .map((u) => ({
        ordinal: u.ordinal,
        serial: u.serial,
        inspected: u.inspected,
        inspectionRef: u.inspectionRef,
      })),
  }

  // 2. 设计变更统计
  const changeReleases = releases.filter((r) => r.type === 'CHANGE')
  const changes = {
    count: changeReleases.length,
    confirmedCount: changeReleases.filter((r) => Boolean(r.changeConfirmedAt)).length,
    items: changeReleases.map((r) => ({
      releaseNo: r.releaseNo,
      version: r.version,
      description: r.description,
      issuerName: userName(r.issuerId),
      createdAt: dateFieldDay(r.createdAt),
      confirmedAt: r.changeConfirmedAt ? dateFieldDay(r.changeConfirmedAt) : null,
      confirmNote: r.changeConfirmNote,
    })),
  }

  // 3. 采购与供应商履约（金额严格按 canSeeAmount 权限门禁）
  const supplierDelayMap = new Map<string, { name: string; delayedLines: number; maxDelayDays: number }>()
  let delayedLines = 0
  let arrivedLines = 0
  let onTimeArrived = 0
  const contractsSeen = new Map<string, number>()
  for (const line of purchases) {
    if (line.contractNo && !contractsSeen.has(line.contractNo)) {
      contractsSeen.set(line.contractNo, line.contract ? Number(line.contract.total) : 0)
    }
    const needDay = dateFieldDay(line.needDate)
    const compareDay = line.arrivedDate ? dateFieldDay(line.arrivedDate) : line.promisedDate ? dateFieldDay(line.promisedDate) : today
    const lateDays = Math.max(0, dayDiff(needDay, compareDay))
    if (line.status === 'ARRIVED') {
      arrivedLines++
      if (lateDays === 0) onTimeArrived++
    }
    if (lateDays > 0) {
      delayedLines++
      const sName = line.supplierName?.trim() || '未指定供应商'
      const cur = supplierDelayMap.get(sName) ?? { name: sName, delayedLines: 0, maxDelayDays: 0 }
      cur.delayedLines++
      if (lateDays > cur.maxDelayDays) cur.maxDelayDays = lateDays
      supplierDelayMap.set(sName, cur)
    }
  }
  const showAmount = ctx ? canSeeAmount(ctx, workOrderNumber) : false
  const procurement = {
    totalLines: purchases.length,
    arrivedLines,
    delayedLines,
    onTimeRate: arrivedLines ? Number(((onTimeArrived * 100) / arrivedLines).toFixed(1)) : null,
    delayedSuppliers: [...supplierDelayMap.values()]
      .sort((a, b) => b.delayedLines - a.delayedLines || b.maxDelayDays - a.maxDelayDays)
      .slice(0, MAX_SUPPLIER_RANK),
    contractCount: contractsSeen.size,
    paymentCount: payments.length,
    paidPaymentCount: payments.filter((p) => p.status === 'PAID').length,
    canSeeAmount: showAmount,
    contractTotal: showAmount ? Number([...contractsSeen.values()].reduce((s, n) => s + n, 0).toFixed(2)) : null,
    paymentRequested: showAmount ? Number(payments.reduce((s, p) => s + Number(p.amount), 0).toFixed(2)) : null,
    paymentPaid: showAmount ? Number(payments.reduce((s, p) => s + Number(p.paidAmount), 0).toFixed(2)) : null,
  }

  // 4. 生产制造与外协履历
  const outsourcerDelayMap = new Map<string, { name: string; delayedSteps: number; maxDelayDays: number }>()
  let outsourceSteps = 0
  let outsourceDone = 0
  let outsourceOnTime = 0
  let delayedOutsourceSteps = 0
  for (const step of allSteps) {
    if (step.mode === 'SELF') continue
    outsourceSteps++
    const due = step.dueDate ? dateFieldDay(step.dueDate) : null
    const compare = step.finishedAt ? dateFieldDay(step.finishedAt) : step.promisedReturnDate ? dateFieldDay(step.promisedReturnDate) : today
    const lateDays = due ? Math.max(0, dayDiff(due, compare)) : 0
    if (step.status === 'DONE') {
      outsourceDone++
      if (lateDays === 0) outsourceOnTime++
    }
    if (lateDays > 0) {
      delayedOutsourceSteps++
      const sName = (step.supplierId ? names.supplier.get(step.supplierId) : null) ?? '未指定外协厂'
      const cur = outsourcerDelayMap.get(sName) ?? { name: sName, delayedSteps: 0, maxDelayDays: 0 }
      cur.delayedSteps++
      if (lateDays > cur.maxDelayDays) cur.maxDelayDays = lateDays
      outsourcerDelayMap.set(sName, cur)
    }
  }
  const assemblyReady = assemblyNodes.filter(
    (k) => k.parts.every((p) => p.part.status === 'DONE') && k.purchases.every((pu) => pu.purchase.status !== 'OPEN'),
  ).length
  const production = {
    totalParts: parts.length,
    doneParts: parts.filter((p) => p.status === 'DONE').length,
    totalSteps: allSteps.length,
    doneSteps: allSteps.filter((s) => s.status === 'DONE').length,
    outsourceSteps,
    delayedOutsourceSteps,
    outsourceOnTimeRate: outsourceDone ? Number(((outsourceOnTime * 100) / outsourceDone).toFixed(1)) : null,
    delayedOutsourcers: [...outsourcerDelayMap.values()]
      .sort((a, b) => b.delayedSteps - a.delayedSteps || b.maxDelayDays - a.maxDelayDays)
      .slice(0, MAX_SUPPLIER_RANK),
    assemblyTotal: assemblyNodes.length,
    assemblyReady,
  }

  // 5. 计划版本与审批记录
  const reviewSummary = {
    total: reviews.length,
    approved: reviews.filter((r) => r.state === 'APPROVED').length,
    returned: reviews.filter((r) => r.state === 'RETURNED').length,
    pending: reviews.filter((r) => r.state === 'PENDING').length,
    items: reviews.map((r) => ({
      id: r.id,
      label: REVIEW_LABEL[r.kind as keyof typeof REVIEW_LABEL] ?? r.kind,
      state: r.state,
      stateLabel: REVIEW_STATE[r.state as keyof typeof REVIEW_STATE] ?? r.state,
      submittedByName: userName(r.submittedBy),
      submittedAt: dateFieldDay(r.submittedAt),
      decidedByName: userName(r.decidedBy),
      decidedAt: r.decidedAt ? dateFieldDay(r.decidedAt) : null,
      comment: r.comment,
    })),
  }

  // 6. 项目参与人员清单
  const participants = [
    { role: '项目经理', names: uniqNames([ext?.projectManagerId]) },
    { role: '销售', names: profile?.sales?.trim() ? [profile.sales.trim()] : [] },
    { role: '设计负责人', names: uniqNames(drawingTasks.flatMap((t) => [t.ownerId, t.drawnBy])) },
    { role: '资料发放人', names: uniqNames(releases.map((r) => r.issuerId)) },
    { role: '采购员', names: uniqNames(purchases.map((p) => p.buyerId)) },
    { role: '生产 / 外协负责人', names: uniqNames(allSteps.map((s) => s.ownerId)) },
    { role: '计划编制 / 审批', names: uniqNames(reviews.flatMap((r) => [r.submittedBy, r.decidedBy])) },
  ].filter((g) => g.names.length > 0)

  // 7. 归档完整性检查清单
  const checklist = buildArchiveChecklist({
    quantity,
    serialCount: units.filter((u) => Boolean(u.serial)).length,
    inspectedCount: units.filter((u) => Boolean(u.inspected || u.inspectionRef)).length,
    shippedCount: units.filter((u) => Boolean(u.departed)).length,
    acceptedCount: units.filter((u) => Boolean(u.accepted)).length,
    receiptCount: units.filter((u) => Boolean(u.receipt)).length,
    openIssues: issues.filter((i) => i.status !== 'CLOSED').length,
    openCoords: openCoordCount,
    releaseCount: releases.length,
  })

  return {
    checklist,
    quality,
    changes,
    procurement,
    production,
    reviews: reviewSummary,
    participants,
  }
}
