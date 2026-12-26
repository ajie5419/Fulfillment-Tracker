import type { Prisma, PlanNode } from '@prisma/client'
import { BUSINESS_DEPT_NAME } from '../../../shared/business-depts'
import { dateFieldDay, factoryDay } from '../../../shared/dates'
import { batchLabel, isUnitMilestone, UNIT_DATES, MILESTONES, MILESTONE_DEPT, type Milestone } from '../../../shared/batch-plan'
import { HANDOFF_TEXT, type HandoffAction } from '../../../shared/todo-actions'
import { countKit, isPartReady, kitPercent } from '../kitting/constants'
import { purchaseLink } from '../purchases/constants'
import { handoffFields, purchaseStep, type SupplyLine } from '../purchases/workbench'
import type { PlanData, TaskRow } from './types'

/** Use only explicit equipment batches, never infer membership from a name or
 * a serial prefix. Group shared rows once per batch, never duplicate purchases. */
export async function batchInputs(db: Prisma.TransactionClient, nodes: PlanNode[]) {
  const wo = [...new Set(nodes.filter(n => n.planBatch).map(n => n.workOrderNumber))]
  if (!wo.length) return null
  const workOrderNumber = { in: wo }
  const [supply, pending, parts, units, orders, issued] = await Promise.all([
    db.purchaseLine.findMany({ where: { workOrderNumber, status: { not: 'CANCELLED' } },
      select: { ...handoffFields, planNodeId: true, arrivedDate: true }, orderBy: [{ needDate: 'asc' }, { id: 'asc' }] }),
    db.purchasePlanItem.findMany({ where: { plan: { workOrderNumber, status: 'ISSUED' }, convertedLineId: null },
      select: { plan: { select: { workOrderNumber: true } }, planBatch: true, materialName: true, planId: true } }),
    db.part.findMany({ where: { workOrderNumber }, select: {
      id: true, name: true, workOrderNumber: true, status: true, statusSince: true,
      steps: { select: { status: true, planNodeId: true } },
      assemblyNodes: { select: { node: { select: { planNodeId: true } } } },
    } }),
    db.projectUnit.findMany({ where: { workOrderNumber, planBatch: { not: null } }, orderBy: { ordinal: 'asc' },
      select: { workOrderNumber: true, planBatch: true, ordinal: true, assembled: true, tested: true,
        inspected: true, departed: true, accepted: true, receipt: true, siteNote: true } }),
    db.qmsWorkOrder.findMany({ where: { workOrderNumber }, select: { workOrderNumber: true, quantity: true } }),
    db.purchasePlan.findMany({ where: { workOrderNumber, status: 'ISSUED' },
      select: { workOrderNumber: true, issuedAt: true, items: { select: { planBatch: true } } } }),
  ])
  return {
    issued: Map.groupBy(issued, p => p.workOrderNumber),
    supplies: Map.groupBy(supply, l => l.workOrderNumber), pending: Map.groupBy(pending, i => i.plan.workOrderNumber),
    parts: Map.groupBy(parts, p => p.workOrderNumber), units: Map.groupBy(units, u => u.workOrderNumber),
    quantities: new Map(orders.map(o => [o.workOrderNumber, o.quantity])),
  }
}

function latestArrival(lines: SupplyLine[]) {
  return lines.flatMap(l => l.status === 'OPEN' ? [dateFieldDay(l.forecastDate ?? l.promisedDate ?? l.needDate)] : []).sort().at(-1)
}

type Inputs = Awaited<ReturnType<typeof batchInputs>>
export type BatchProgress = ReturnType<typeof batchProgress>[number]
export function batchProgress(inputs: Inputs, nodes: PlanNode[], wo: string, names: Map<string, string>) {
  if (!inputs) return []
  const membership = new Map(nodes.map(n => [n.id, n.planBatch]))
  const batches = [...new Set(nodes.flatMap(n => n.planBatch ? [n.planBatch] : []))].sort((a,b) => a-b)
  return batches.map(batch => {
    const members = (inputs.units.get(wo) ?? []).filter(u => u.planBatch === batch && u.ordinal <= (inputs.quantities.get(wo) ?? 0))
    const lines = (inputs.supplies.get(wo) ?? []).filter(l => !l.planBatch || l.planBatch === batch)
    const pending = (inputs.pending.get(wo) ?? []).filter(i => !i.planBatch || i.planBatch === batch)
    const parts = (inputs.parts.get(wo) ?? []).filter(p => {
      const ids = [...p.steps.map(s => s.planNodeId), ...p.assemblyNodes.map(a => a.node.planNodeId)]
      const assigned = ids.flatMap(id => id && membership.get(id) ? [membership.get(id)] : [])
      // An unassigned in-house part is conservatively shared until production
      // links its operations or assembly list to the right batch.
      return !assigned.length || assigned.includes(batch)
    })
    const materials = countKit([], lines)
    const kit = countKit(parts, lines)
    const total = kit.total + pending.length
    const material = nodes.find(n => n.planBatch === batch && n.milestone === 'MATERIAL')
    const issued = (inputs.issued.get(wo) ?? []).filter(p => p.items.some(i => !i.planBatch || i.planBatch === batch))
    const issueDay = issued.flatMap(p => p.issuedAt ? [factoryDay(p.issuedAt)] : []).sort().at(-1) ?? null
    const issueRequired = nodes.some(n => n.planBatch === batch && n.milestone === 'ISSUE')
    const awaitingPlan = (issueRequired && !issued.length) || (!!material && !lines.length && !pending.length)
    const openLines = lines.filter(l => l.status === 'OPEN')
    const unpaid = new Set(openLines.flatMap(l => l.payments.flatMap(({ payment: p }) =>
      p.kind === 'DELIVERY_PAYMENT' && p.status !== 'PAID' ? [p.id] : []))).size
    const ready = !awaitingPlan && total > 0 && kit.ready === total && members.length > 0
    // A linked purchase already owns its own task. Only synthesize progress
    // for shared or pending demand that the node would otherwise miss.
    const external = lines.filter(l => l.planNodeId !== material?.id)
    const sharedSupply = countKit([], external)
    const purchasing = {
      total: sharedSupply.total + pending.length, ready: sharedSupply.ready, day: sharedSupply.readyDay ?? null,
      expected: latestArrival(external),
    }
    const missing = [
      ...(awaitingPlan ? [{ name: '采购计划', reason: '待下发物料明细', owner: BUSINESS_DEPT_NAME.TECH, link: '/purchase-plans?wo=' + encodeURIComponent(wo) }] : []),
      ...pending.map(i => ({ name: i.materialName, reason: HANDOFF_TEXT.BUY_ASSIGN, owner: BUSINESS_DEPT_NAME.PURCHASE + '负责人', link: '/purchase-plans/' + i.planId })),
      ...openLines.map(l => {
        const action = purchaseStep(l)
        const qty = l.qualifiedQty ? ' · 已合格 ' + l.qualifiedQty + '/' + l.quantity.toString() : ''
        const buyer = names.get(l.buyerId ?? '')
        const owner = action === 'PAY_CONFIRM' ? BUSINESS_DEPT_NAME.FINANCE + (buyer ? ' · 采购跟进 ' + buyer : '')
          : !action ? BUSINESS_DEPT_NAME.TECH : buyer ?? BUSINESS_DEPT_NAME.PURCHASE
        const expected = l.forecastDate ?? l.promisedDate
        const late = expected && expected > l.needDate ? ' · 要求 ' + dateFieldDay(l.needDate) + '，预计 ' + dateFieldDay(expected) : ''
        return { name: l.materialName, owner, reason: (action ? HANDOFF_TEXT[action] : '确认技术协议') + qty + late,
          link: action === 'PAY_CONFIRM' ? '/payments?wo=' + encodeURIComponent(wo) : purchaseLink(l.id) }
      }),
      ...parts.filter(p => !isPartReady(p)).map(p => ({ name: p.name, owner: BUSINESS_DEPT_NAME.PRODUCTION,
        reason: p.steps.length ? '工件未完成' : '待编排工序', link: '/parts?wo=' + encodeURIComponent(wo) })),
    ]
    const forecast = latestArrival(lines)
    return { batch, members, missing, purchasing, issueDay, issueCount: issued.length, unpaid, awaitingPlan, total, readyCount: kit.ready, percent: awaitingPlan ? null : kitPercent({ total, ready: kit.ready }),
      ready, readyDay: ready ? kit.readyDay ?? null : null, forecast, materials: materials.total + pending.length,
      received: materials.ready, arrivalDay: !pending.length ? materials.readyDay ?? null : null, partCount: parts.length,
      readyParts: parts.filter(isPartReady).length, pending: pending.length }
  })
}

/** Different units can be at different steps on the same day. Never hold an
 * already departed unit's site follow-up for the rest of its batch. */
export function batchSteps(data: PlanData, row: BatchProgress) {
  const nodes = data.nodes.filter(n => n.planBatch === row.batch)
  const grouped = new Map<HandoffAction, { action: HandoffAction; label: string; owner: string; units: number[]; due: string | null; link: string }>()
  const node = (kind: string) => nodes.find(n => n.milestone === kind)
  function add(action: HandoffAction, ordinal: number, milestone: Milestone, path = '/delivery') {
    const target = node(milestone)
    const link = path.startsWith('/plan?tab=schedule')
      ? `${path}&scheduleWo=${encodeURIComponent(data.workOrderNumber)}`
      : path === '/delivery'
        ? `/delivery/${encodeURIComponent(data.workOrderNumber)}?tab=acceptance`
        : `${path}?wo=${encodeURIComponent(data.workOrderNumber)}`
    const step = grouped.get(action) ?? { action, label: HANDOFF_TEXT[action], owner: BUSINESS_DEPT_NAME[MILESTONE_DEPT[milestone]], units: [] as number[],
      due: target ? dateFieldDay(target.planDate) : null, link }
    step.units.push(ordinal)
    grouped.set(action, step)
  }
  const build = data.forecast.nodes.find(n => n.id === node('ASSEMBLED')?.id)
  const blocked = build?.preds.some(id => !data.forecast.nodes.find(n => n.id === id)?.done)
  for (const u of row.members) {
    if (row.awaitingPlan && !u.assembled && !u.departed) add('BUY_ISSUE', u.ordinal, node('ISSUE') ? 'ISSUE' : 'MATERIAL', '/purchase-plans')
    if (u.accepted && u.receipt) continue
    if (u.departed) add(u.siteNote ? 'ACCEPT_BATCH' : 'SITE_FOLLOW', u.ordinal, 'ACCEPTED', '/delivery')
    else if (u.tested && node('INSPECTED') && !u.inspected) add('INSPECT_BATCH', u.ordinal, 'INSPECTED', '/plan?tab=schedule')
    else if (u.tested) add('SHIP_BATCH', u.ordinal, 'DEPARTED', '/plan?tab=schedule')
    else if (u.assembled) add('TEST_BATCH', u.ordinal, 'TESTED', '/plan?tab=schedule')
    else if (row.ready && !blocked) add('BUILD_BATCH', u.ordinal, 'ASSEMBLED', '/plan?tab=schedule')
    else if ((!row.total && !row.awaitingPlan) || row.readyParts < row.partCount) add('KIT_CHECK', u.ordinal, 'KIT', '/kitting')
  }
  return [...grouped.values()]
}

export function batchView(data: PlanData) {
  return (data.batches ?? []).map(row => {
    const { members, purchasing: _purchasing, ...rest } = row
    const delivery = data.nodes.find(n => n.planBatch === row.batch && n.milestone === 'DEPARTED')
    const forecast = data.forecast.nodes.find(n => n.id === delivery?.id)
    const published = data.status === 'PUBLISHED'
    const assembly = data.nodes.find(n => n.planBatch === row.batch && n.milestone === 'ASSEMBLED')
    const estimate = data.forecast.nodes.find(n => n.id === assembly?.id)
    const relevant = new Set(data.nodes.filter(n => !n.planBatch || n.planBatch === row.batch).map(n => n.id))
    const design = data.tasks.filter(t => relevant.has(t.nodeId) && t.kind === 'drawing' && !t.facts.excluded)
    const designPending = design.filter(t => !t.facts.done)
    const blockers = designPending.map(t => ({ name: t.name, reason: t.statusText, owner: t.owner?.name ?? BUSINESS_DEPT_NAME.TECH, link: t.link }))
    return {
      ...rest, design: design.length, designed: design.length - designPending.length, missing: [...blockers, ...rest.missing],
      assembly: assembly ? dateFieldDay(assembly.planDate) : null,
      estimatedAssembly: published && !data.forecast.dateConflicts.length ? estimate?.expectedDay ?? null : null, ordinals: members.map(u => u.ordinal),
      shipment: delivery ? dateFieldDay(delivery.planDate) : null,
      estimatedShipment: published && !data.forecast.dateConflicts.length ? forecast?.expectedDay ?? null : null,
      assembled: members.filter(u => u.assembled).length, tested: members.filter(u => u.tested).length,
      inspected: members.filter(u => u.inspected).length, inspectionRequired: data.nodes.some(n => n.planBatch === row.batch && n.milestone === 'INSPECTED'),
      shipped: members.filter(u => u.departed).length, accepted: members.filter(u => u.accepted && u.receipt).length,
      next: published ? batchSteps(data, row) : [],
    }
  })
}

export function progressTask(node: PlanNode, statusText: string, done: boolean, doneDay: string | null,
  path: string, estimate?: string): TaskRow {
  const id = 'progress-' + node.id
  return {
    id, nodeId: node.id, name: batchLabel(node.planBatch) + ' · ' + node.name, kind: 'progress',
    link: path + '?wo=' + encodeURIComponent(node.workOrderNumber), dateLabel: estimate ? '预计日' : '计划日', statusText,
    facts: { id, kind: 'progress', excluded: false, planDay: estimate ?? dateFieldDay(node.planDate), done, doneDay },
  }
}

/** Include unassigned issued demand. An empty list cannot satisfy readiness. */
export function batchTasks(nodes: PlanNode[], rows: BatchProgress[]): TaskRow[] {
  const tasks: TaskRow[] = []
  for (const n of nodes) {
    const r = rows.find(b => b.batch === n.planBatch)
    if (!r || !n.milestone) continue
    if (isUnitMilestone(n.milestone)) {
      const key = UNIT_DATES[n.milestone]
      const dates = r.members.flatMap(u => {
        const value = u[key]
        return value && (key !== 'accepted' || u.receipt) ? [value] : []
      }).sort()
      const done = dates.length > 0 && dates.length === r.members.length
      tasks.push(progressTask(n, MILESTONES[n.milestone] + ' ' + dates.length + '/' + r.members.length + ' 台',
        done, done ? dates.at(-1) ?? null : null, '/delivery'))
    }
    if (n.milestone === 'ISSUE') tasks.push(progressTask(n, r.issueCount ? '已下发 ' + r.issueCount + ' 份' : '待下发',
      r.issueCount > 0, r.issueDay, '/purchase-plans'))
    if (n.milestone === 'KIT') tasks.push(progressTask(n, r.awaitingPlan ? '待下发采购计划' : r.total ? '齐套 ' + r.readyCount + '/' + r.total : '待关联清单',
      r.ready, r.readyDay, '/kitting', r.forecast))
    if (n.milestone === 'MATERIAL' && (!r.materials || r.purchasing.total)) {
      const p = r.purchasing
      tasks.push(progressTask(n, r.awaitingPlan ? '待下发采购计划' : '待分配及共用物料到货 ' + p.ready + '/' + p.total,
        p.total > 0 && p.ready === p.total, p.day, r.pending || r.awaitingPlan ? '/purchase-plans' : '/purchases', p.expected))
    }
  }
  return tasks
}
