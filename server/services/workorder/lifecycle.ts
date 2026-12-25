import { prisma } from '../../utils/prisma'
import { classify, LIFE_FILTERS, type LifeFilter } from '../../../shared/lifecycle'

/** Load only evidence of actual execution. A BOM, pending drawing or unissued purchase is preparation. */
export async function lifecycleIndex(scope?: string[]) {
  const where = scope ? { workOrderNumber: { in: scope } } : {}
  const select = { workOrderNumber: true }
  const [orders, plans, drawings, purchases, parts, units, jobs] = await Promise.all([
    prisma.qmsWorkOrder.findMany({ where: { ...where, isDeleted: false, status: { not: 'CANCELLED' } }, select: { ...select, status: true, quantity: true } }),
    prisma.workOrderPlan.findMany({ where: { ...where, status: 'PUBLISHED' }, select }),
    prisma.drawingTask.findMany({ where: { ...where, status: { notIn: ['PENDING','CANCELLED'] } }, select, distinct: ['workOrderNumber'] }),
    prisma.purchaseLine.findMany({ where: { ...where, status: { not: 'CANCELLED' }, OR: [{ status: 'ARRIVED' }, { stage: { notIn: ['PLAN_RECEIVED','CONTRACT_REVIEW','TECH_ALIGNMENT'] } }] }, select, distinct: ['workOrderNumber'] }),
    prisma.part.findMany({ where: { ...where, OR: [{ status: 'DONE' }, { steps: { some: { status: { not: 'PENDING' } } } }] }, select, distinct: ['workOrderNumber'] }),
    prisma.projectUnit.findMany({ where, select: { ...select, ordinal: true, assemblyMonth: true, shipmentPlan: true, acceptancePlan: true, assembled: true, tested: true, departed: true, accepted: true, receipt: true } }),
    prisma.lifecycleSync.findMany({ where: { ...where, pending: true }, select }),
  ])
  const published = new Set(plans.map(r => r.workOrderNumber))
  const executed = new Set([...drawings, ...purchases, ...parts].map(r => r.workOrderNumber))
  const pending = new Set(jobs.map(r => r.workOrderNumber))
  const counts = new Map(orders.map(o => [o.workOrderNumber, { quantity: o.quantity, shipped: 0, accepted: 0 }]))
  for (const u of units) {
    const c = counts.get(u.workOrderNumber)
    if (!c || u.ordinal < 1 || u.ordinal > c.quantity) continue
    if (u.assemblyMonth || u.shipmentPlan || u.acceptancePlan || u.assembled || u.tested) executed.add(u.workOrderNumber)
    if (u.departed) c.shipped++
    if (u.departed && u.accepted && u.receipt) c.accepted++
  }
  return new Map(orders.map(o => {
    const wo = o.workOrderNumber
    const c = counts.get(wo) ?? { quantity: o.quantity, shipped: 0, accepted: 0 }
    return [wo, { ...c, pending: pending.has(wo), ...classify({ ...c, status: o.status, published: published.has(wo), executed: executed.has(wo) }) }]
  }))
}
export type LifeRow = Awaited<ReturnType<typeof lifecycleIndex>> extends Map<string, infer V> ? V : never
export function matchesLife(row: LifeRow, filter: LifeFilter) {
  return filter === 'ALL' || filter === row.stage || (filter === 'DIFF' && (row.pending || !!row.difference))
}
export function lifeTotals(index: Map<string, LifeRow>) {
  return LIFE_FILTERS.map(key => {
    let projects = 0, units = 0
    for (const row of index.values()) if (matchesLife(row, key)) {
      projects++
      units += row.quantity
    }
    return { key, projects, units }
  })
}
