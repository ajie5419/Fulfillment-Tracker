import { prisma } from '../../utils/prisma'
import type { RoleContext } from '../auth/permissions'
import { FlowError } from '../flow/errors'
import { loadNames } from '../flow/names'
import { loadPlans } from '../plan/queries'
import { rights } from './commands'
import { loadArchiveSections } from './archive-sections'
import { dateFieldDay, dayDiff, todayDay } from '../../../shared/dates'
import { BUSINESS_DEPT_NAME, type BusinessDeptCode } from '../../../shared/business-depts'
import { COORDINATION_KIND, COORDINATION_STATE, impactsSchema } from '../../../shared/coordination'
import { ISSUE_CATEGORY_TEXT, ISSUE_STATUS_TEXT } from '../../../shared/issues'
import { PLAN_CHANGE_KIND } from '../../../shared/plan-validation'
import { DEVICE_RECORD_KIND, type DeviceRecordKind } from '../../../shared/project-center'
import {
  ARCHIVE_FOLDER_TEXT,
  ARCHIVE_MATERIAL_KIND_TEXT,
  ARCHIVE_START_SOURCE_TEXT,
  DELAY_REASON_SOURCE_TEXT,
  isSourceDelayedNode,
  nodeDelayDays,
  summarizeFulfillment,
  type ArchiveFolderKey,
  type ArchiveMaterialKind,
  type ArchiveNodeInput,
  type DelayReasonSource,
} from '../../../shared/project-archive'
import { DELAY_REASON_TEXT } from '../../../shared/purchases'
import { RELEASE_TYPE_TEXT } from '../../../shared/releases'

export interface ArchiveDelayReasonItem {
  source: DelayReasonSource
  sourceLabel: string
  deptLabel: string | null
  title: string
  detail: string
  delayDays: number | null
  statusLabel: string | null
  date: string
  actorName: string | null
}

export interface ArchiveMaterialItem {
  folder: ArchiveFolderKey
  folderLabel: string
  kind: ArchiveMaterialKind
  kindLabel: string
  category: string
  title: string
  fileId: string
  fileName: string
  mime: string
  size: number
  uploaderName: string | null
  createdAt: string
}

/** 单工单「归档与验收」全貌总结：启动/完成时间、延期率、延期部门、全过程延期原因、6 块执行履历、完整性清单及所有执行过程资料。 */
export async function getProjectArchive(workOrderNumber: string, ctx?: RoleContext, now = new Date()) {
  const order = await prisma.qmsWorkOrder.findFirst({
    where: { workOrderNumber, isDeleted: false },
    select: {
      workOrderNumber: true,
      projectName: true,
      customerName: true,
      division: true,
      quantity: true,
      deliveryDate: true,
      effectiveTime: true,
      status: true,
    },
  })
  if (!order) throw new FlowError('工单不存在或已删除')

  const today = todayDay(now)
  const dueDay = dateFieldDay(order.deliveryDate)
  const effectiveDay = order.effectiveTime ? dateFieldDay(order.effectiveTime) : null

  const [
    planMap,
    units,
    profile,
    ext,
    drawings,
    changeLogs,
    purchases,
    issues,
    coordinationCases,
    releases,
    deviceRecords,
    historyCount,
  ] = await Promise.all([
    loadPlans({ workOrderNumbers: [workOrderNumber] }, now),
    prisma.projectUnit.findMany({
      where: { workOrderNumber, ordinal: { gte: 1, lte: order.quantity } },
      orderBy: { ordinal: 'asc' },
    }),
    prisma.projectProfile.findUnique({ where: { workOrderNumber } }),
    prisma.workOrderExt.findUnique({ where: { workOrderNumber }, select: { projectManagerId: true } }),
    prisma.drawingTask.findMany({
      where: { workOrderNumber, status: { not: 'CANCELLED' } },
      select: { status: true, drawnDate: true },
    }),
    prisma.planChangeLog.findMany({ where: { workOrderNumber }, orderBy: { createdAt: 'desc' } }),
    prisma.purchaseLine.findMany({
      where: { workOrderNumber, status: { not: 'CANCELLED' } },
      select: {
        id: true,
        materialName: true,
        spec: true,
        status: true,
        supplierName: true,
        contractNo: true,
        contract: { select: { number: true, total: true } },
        needDate: true,
        arrivedDate: true,
        promisedDate: true,
        delayReason: true,
        delayNote: true,
        buyerId: true,
        updatedAt: true,
      },
      orderBy: { updatedAt: 'desc' },
    }),
    prisma.issue.findMany({
      where: { workOrderNumber },
      select: {
        id: true,
        issueNo: true,
        category: true,
        source: true,
        title: true,
        description: true,
        status: true,
        delayDays: true,
        responsibleDeptId: true,
        reporterId: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.projectCoordination.findMany({ orderBy: { updatedAt: 'desc' } }),
    prisma.release.findMany({
      where: { workOrderNumber, status: 'ACTIVE' },
      select: {
        id: true,
        releaseNo: true,
        type: true,
        version: true,
        description: true,
        issuerId: true,
        bomFileId: true,
        changeConfirmedAt: true,
        changeConfirmNote: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.projectDeviceRecord.findMany({ where: { workOrderNumber }, orderBy: { createdAt: 'desc' } }),
    prisma.projectHistorySnapshot.count({ where: { workOrderNumber } }),
  ])

  const matchedCoords = coordinationCases.flatMap((c) => {
    const parsed = impactsSchema.safeParse(c.impacts)
    if (!parsed.success) return []
    const impact = parsed.data.find((imp) => imp.wo === workOrderNumber)
    if (!impact) return []
    return [{ caseRow: c, impact }]
  })

  const issueIds = issues.map((i) => i.id)
  const releaseIds = releases.map((r) => r.id)
  const explicitFileIds = [
    ...units.map((u) => u.receipt).filter((id): id is string => Boolean(id)),
    ...deviceRecords.map((r) => r.fileId).filter((id): id is string => Boolean(id)),
  ]

  const uploadOr = [
    ...(releaseIds.length ? [{ releaseId: { in: releaseIds } }] : []),
    ...(issueIds.length ? [{ issueId: { in: issueIds } }] : []),
    ...(explicitFileIds.length ? [{ id: { in: explicitFileIds } }] : []),
  ]
  const files = uploadOr.length
    ? await prisma.uploadFile.findMany({
        where: { OR: uploadOr },
        orderBy: { createdAt: 'desc' },
      })
    : []

  const deptIds = [
    ...issues.map((i) => i.responsibleDeptId),
    ...matchedCoords.map((m) => m.caseRow.departmentId),
  ].filter((id): id is string => Boolean(id))
  const qmsDepts = deptIds.length
    ? await prisma.qmsDepartment.findMany({ where: { id: { in: [...new Set(deptIds)] } }, select: { id: true, name: true } })
    : []
  const deptNameById = new Map(qmsDepts.map((d) => [d.id, d.name]))

  const userIds = [
    ext?.projectManagerId ?? null,
    ...changeLogs.map((l) => l.actorId),
    ...purchases.map((p) => p.buyerId),
    ...issues.map((i) => i.reporterId),
    ...matchedCoords.map((m) => m.caseRow.ownerId),
    ...releases.map((r) => r.issuerId),
    ...deviceRecords.map((r) => r.authorId),
    ...files.map((f) => f.uploaderId),
  ]
  const userNames = (await loadNames({ user: userIds })).user
  const userName = (id: string | null | undefined) => (id ? (userNames.get(id) ?? id) : null)

  const plan = planMap.get(workOrderNumber)
  const published = plan?.status === 'PUBLISHED'
  const parentIds = new Set((plan?.nodes ?? []).map((n) => n.parentId).filter((id): id is string => Boolean(id)))
  const archiveNodes: ArchiveNodeInput[] = (plan?.nodes ?? []).map((n) => {
    const fact = plan?.forecast.nodes.find((f) => f.id === n.id)
    return {
      id: n.id,
      name: n.name,
      dept: n.dept,
      summary: parentIds.has(n.id),
      start: n.startDate ? dateFieldDay(n.startDate) : null,
      baseline: n.baselineDate ? dateFieldDay(n.baselineDate) : null,
      planned: dateFieldDay(n.planDate),
      expected: published ? (fact?.expectedDay ?? null) : null,
      actual: fact?.actualDay ?? null,
      delayDays: published ? (fact?.delayDays ?? 0) : 0,
      source: published ? Boolean(fact?.source) : false,
      preds: fact?.preds ?? [],
    }
  })

  const summary = summarizeFulfillment({
    publishedDay: plan?.publishedAt ? dateFieldDay(plan.publishedAt) : null,
    effectiveDay,
    dueDay,
    expectedDay: published ? plan.forecast.expectedDelivery : null,
    today,
    quantity: order.quantity,
    units,
    nodes: published ? archiveNodes : [],
  })

  const archiveNodeById = new Map(archiveNodes.map((n) => [n.id, n]))
  const nodeById = new Map((plan?.nodes ?? []).map((n) => [n.id, n]))
  const delayedNodes = published
    ? archiveNodes
        .filter((n) => !n.summary)
        .map((n) => {
          const raw = nodeById.get(n.id)
          const lateDays = nodeDelayDays(n)
          return {
            id: n.id,
            name: n.name,
            dept: n.dept,
            deptLabel: BUSINESS_DEPT_NAME[n.dept as BusinessDeptCode] ?? n.dept,
            baselineDate: n.baseline,
            planDate: n.planned,
            actualDate: n.actual,
            expectedDate: n.expected,
            delayDays: lateDays,
            isSource: isSourceDelayedNode(n, archiveNodeById),
            rejectReason: raw?.rejectReason ?? null,
          }
        })
        .filter((n) => n.delayDays > 0)
        .sort((a, b) => Number(b.isSource) - Number(a.isSource) || b.delayDays - a.delayDays)
    : []

  const delayReasons: ArchiveDelayReasonItem[] = []
  for (const log of changeLogs) {
    const node = nodeById.get(log.nodeId)
    const oldDay = log.oldDate ? dateFieldDay(log.oldDate) : null
    const newDay = log.newDate ? dateFieldDay(log.newDate) : null
    const shift = oldDay && newDay ? dayDiff(oldDay, newDay) : null
    const kindLabel = PLAN_CHANGE_KIND[log.kind as keyof typeof PLAN_CHANGE_KIND] ?? log.kind
    delayReasons.push({
      source: 'PLAN_CHANGE',
      sourceLabel: DELAY_REASON_SOURCE_TEXT.PLAN_CHANGE,
      deptLabel: node ? (BUSINESS_DEPT_NAME[node.dept as BusinessDeptCode] ?? node.dept) : null,
      title: `${log.nodeName} · ${kindLabel}`,
      detail: [oldDay && newDay ? `${oldDay} → ${newDay}` : null, log.reason].filter(Boolean).join('：'),
      delayDays: shift && shift > 0 ? shift : null,
      statusLabel: null,
      date: dateFieldDay(log.createdAt),
      actorName: userName(log.actorId),
    })
  }

  for (const n of plan?.nodes ?? []) {
    if (!n.rejectReason) continue
    delayReasons.push({
      source: 'NODE_REJECT',
      sourceLabel: DELAY_REASON_SOURCE_TEXT.NODE_REJECT,
      deptLabel: BUSINESS_DEPT_NAME[n.dept as BusinessDeptCode] ?? n.dept,
      title: `${n.name}（部门退回）`,
      detail: n.rejectReason,
      delayDays: null,
      statusLabel: n.confirmStatus === 'REJECTED' ? '待调整' : '已重新接收',
      date: dateFieldDay(n.confirmedAt ?? n.updatedAt),
      actorName: userName(n.confirmedBy),
    })
  }

  for (const p of purchases) {
    const needDay = dateFieldDay(p.needDate)
    const compareDay = p.arrivedDate ? dateFieldDay(p.arrivedDate) : p.promisedDate ? dateFieldDay(p.promisedDate) : today
    const lateDays = Math.max(0, dayDiff(needDay, compareDay))
    if (!p.delayReason && !p.delayNote && lateDays <= 0) continue
    const reasonText = p.delayReason ? DELAY_REASON_TEXT[p.delayReason] : null
    delayReasons.push({
      source: 'PURCHASE_DELAY',
      sourceLabel: DELAY_REASON_SOURCE_TEXT.PURCHASE_DELAY,
      deptLabel: BUSINESS_DEPT_NAME.PURCHASE,
      title: [p.materialName, p.spec].filter(Boolean).join(' '),
      detail: [reasonText, p.delayNote, lateDays > 0 ? `需 ${needDay}，${p.arrivedDate ? `实到 ${compareDay}` : `预计/当前 ${compareDay}`}` : null].filter(Boolean).join(' · '),
      delayDays: lateDays > 0 ? lateDays : null,
      statusLabel: p.status === 'ARRIVED' ? '已到货' : '跟进中',
      date: dateFieldDay(p.arrivedDate ?? p.updatedAt),
      actorName: userName(p.buyerId),
    })
  }

  for (const issue of issues) {
    const categoryLabel = ISSUE_CATEGORY_TEXT[issue.category] ?? issue.category
    const statusLabel = ISSUE_STATUS_TEXT[issue.status] ?? issue.status
    delayReasons.push({
      source: 'ISSUE',
      sourceLabel: DELAY_REASON_SOURCE_TEXT.ISSUE,
      deptLabel: issue.responsibleDeptId ? (deptNameById.get(issue.responsibleDeptId) ?? null) : null,
      title: `${issue.issueNo} · ${issue.title || categoryLabel}`,
      detail: issue.description,
      delayDays: issue.delayDays && issue.delayDays > 0 ? issue.delayDays : null,
      statusLabel,
      date: dateFieldDay(issue.createdAt),
      actorName: userName(issue.reporterId),
    })
  }

  for (const { caseRow, impact } of matchedCoords) {
    const cat = COORDINATION_KIND[caseRow.category as keyof typeof COORDINATION_KIND] ?? caseRow.category
    const stateLabel = COORDINATION_STATE[caseRow.state as keyof typeof COORDINATION_STATE] ?? caseRow.state
    delayReasons.push({
      source: 'COORDINATION',
      sourceLabel: DELAY_REASON_SOURCE_TEXT.COORDINATION,
      deptLabel: deptNameById.get(caseRow.departmentId) ?? null,
      title: `${cat} · ${caseRow.title}`,
      detail: [
        `要求完成日 ${dateFieldDay(caseRow.deadline)}`,
        impact.units.length ? `涉及 ${impact.units.join('、')} 号设备` : null,
      ].filter(Boolean).join(' · '),
      delayDays: impact.days > 0 ? impact.days : null,
      statusLabel: stateLabel,
      date: dateFieldDay(caseRow.updatedAt),
      actorName: userName(caseRow.ownerId),
    })
  }

  delayReasons.sort((a, b) => b.date.localeCompare(a.date))

  const fileById = new Map(files.map((f) => [f.id, f]))
  const releaseById = new Map(releases.map((r) => [r.id, r]))
  const issueById = new Map(issues.map((i) => [i.id, i]))
  const materials: ArchiveMaterialItem[] = []

  for (const file of files) {
    if (file.releaseId) {
      const rel = releaseById.get(file.releaseId)
      if (!rel) continue
      const typeLabel = rel.bomFileId === file.id ? '技术 BOM 表' : (RELEASE_TYPE_TEXT[rel.type] ?? rel.type)
      const folder: ArchiveFolderKey = rel.type === 'PROCESS' ? 'PROCESS_QUALITY' : 'DESIGN'
      materials.push({
        folder,
        folderLabel: ARCHIVE_FOLDER_TEXT[folder],
        kind: 'RELEASE',
        kindLabel: ARCHIVE_MATERIAL_KIND_TEXT.RELEASE,
        category: typeLabel,
        title: `${rel.releaseNo}${rel.version ? ` (${rel.version})` : ''} · ${rel.description}`,
        fileId: file.id,
        fileName: file.storedName,
        mime: file.mime,
        size: file.size,
        uploaderName: userName(file.uploaderId),
        createdAt: dateFieldDay(file.createdAt),
      })
    } else if (file.issueId) {
      const iss = issueById.get(file.issueId)
      if (!iss) continue
      materials.push({
        folder: 'PROCESS_QUALITY',
        folderLabel: ARCHIVE_FOLDER_TEXT.PROCESS_QUALITY,
        kind: 'ISSUE_FILE',
        kindLabel: ARCHIVE_MATERIAL_KIND_TEXT.ISSUE_FILE,
        category: ISSUE_CATEGORY_TEXT[iss.category] ?? iss.category,
        title: `${iss.issueNo} · ${iss.title || iss.description.slice(0, 40)}`,
        fileId: file.id,
        fileName: file.storedName,
        mime: file.mime,
        size: file.size,
        uploaderName: userName(file.uploaderId),
        createdAt: dateFieldDay(file.createdAt),
      })
    }
  }

  for (const unit of units) {
    if (!unit.receipt) continue
    const file = fileById.get(unit.receipt)
    if (!file) continue
    materials.push({
      folder: 'ACCEPTANCE',
      folderLabel: ARCHIVE_FOLDER_TEXT.ACCEPTANCE,
      kind: 'ACCEPTANCE',
      kindLabel: ARCHIVE_MATERIAL_KIND_TEXT.ACCEPTANCE,
      category: '客户验收单',
      title: `${unit.ordinal} 号设备${unit.serial ? `（${unit.serial}）` : ''} · 验收日 ${unit.accepted ?? '—'}`,
      fileId: file.id,
      fileName: file.storedName,
      mime: file.mime,
      size: file.size,
      uploaderName: userName(file.uploaderId),
      createdAt: dateFieldDay(file.createdAt),
    })
  }

  for (const rec of deviceRecords) {
    if (!rec.fileId) continue
    const file = fileById.get(rec.fileId)
    if (!file) continue
    const recKind = DEVICE_RECORD_KIND[rec.kind as DeviceRecordKind] ?? rec.kind
    const folder: ArchiveFolderKey = rec.kind === 'ACCEPTANCE' ? 'ACCEPTANCE' : 'PROCESS_QUALITY'
    materials.push({
      folder,
      folderLabel: ARCHIVE_FOLDER_TEXT[folder],
      kind: 'DEVICE_RECORD',
      kindLabel: ARCHIVE_MATERIAL_KIND_TEXT.DEVICE_RECORD,
      category: recKind,
      title: `${rec.ordinal} 号设备 · ${rec.detail}`,
      fileId: file.id,
      fileName: file.storedName,
      mime: file.mime,
      size: file.size,
      uploaderName: userName(file.uploaderId),
      createdAt: dateFieldDay(file.createdAt),
    })
  }

  materials.sort((a, b) => b.createdAt.localeCompare(a.createdAt))

  const sections = await loadArchiveSections({
    workOrderNumber,
    quantity: order.quantity,
    today,
    ctx,
    units,
    purchases,
    releases,
    issues,
    openCoordCount: matchedCoords.filter((m) => m.caseRow.state !== 'CLOSED').length,
  })

  const designDoneCount = drawings.filter((d) => d.status === 'DONE').length
  const designDoneDate = drawings.length > 0 && designDoneCount === drawings.length
    ? drawings.map((d) => (d.drawnDate ? dateFieldDay(d.drawnDate) : null)).filter((d): d is string => Boolean(d)).sort().at(-1) ?? null
    : null
  const purchaseDoneDate = purchases.length > 0 && sections.procurement.arrivedLines === purchases.length
    ? purchases.map((p) => (p.arrivedDate ? dateFieldDay(p.arrivedDate) : null)).filter((d): d is string => Boolean(d)).sort().at(-1) ?? null
    : null
  const shippedCount = units.filter((u) => Boolean(u.departed)).length
  const acceptedCount = units.filter((u) => Boolean(u.accepted)).length
  const milestones = [
    { key: 'effective', label: '合同生效', done: Boolean(effectiveDay), date: effectiveDay, detail: effectiveDay ? '已生效' : '未记录' },
    { key: 'start', label: '项目启动', done: Boolean(summary.startedAt), date: summary.startedAt, detail: summary.startSource ? ARCHIVE_START_SOURCE_TEXT[summary.startSource] : '未启动' },
    { key: 'design', label: '设计完成', done: drawings.length > 0 && designDoneCount === drawings.length, date: designDoneDate, detail: drawings.length ? `${designDoneCount}/${drawings.length} 项` : '无任务' },
    { key: 'purchase', label: '采购到货', done: purchases.length > 0 && sections.procurement.arrivedLines === purchases.length, date: purchaseDoneDate, detail: purchases.length ? `${sections.procurement.arrivedLines}/${purchases.length} 项` : '无采购' },
    { key: 'shipped', label: '装车离厂', done: Boolean(summary.shippedAt), date: summary.shippedAt, detail: `${shippedCount}/${order.quantity} 台` },
    { key: 'accepted', label: '客户验收', done: Boolean(summary.completedAt), date: summary.completedAt, detail: `${acceptedCount}/${order.quantity} 台` },
  ]

  return {
    today,
    workOrderNumber: order.workOrderNumber,
    projectName: order.projectName,
    customerName: order.customerName,
    division: order.division,
    quantity: order.quantity,
    dueDate: dueDay,
    effectiveDate: effectiveDay,
    contract: profile?.contract ?? null,
    sales: profile?.sales ?? null,
    manager: userName(ext?.projectManagerId),
    focus: profile?.focus ?? null,
    version: profile?.version ?? 0,
    rights: ctx ? rights(ctx, workOrderNumber) : { manage: false, production: false, quality: false, ship: false, archive: false, revoke: false },
    units,
    planStatus: plan?.status ?? 'NONE',
    startSourceLabel: summary.startSource ? ARCHIVE_START_SOURCE_TEXT[summary.startSource] : null,
    milestones,
    summary,
    ...sections,
    delayedNodes,
    delayReasons,
    materials,
    counts: {
      releases: materials.filter((m) => m.kind === 'RELEASE').length,
      acceptanceReceipts: materials.filter((m) => m.kind === 'ACCEPTANCE').length,
      deviceFiles: materials.filter((m) => m.kind === 'DEVICE_RECORD').length,
      issueFiles: materials.filter((m) => m.kind === 'ISSUE_FILE').length,
      historySnapshots: historyCount,
    },
  }
}
