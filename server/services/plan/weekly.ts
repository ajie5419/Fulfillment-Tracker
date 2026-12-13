import type { WeeklyQuery } from '../../../shared/board-directory-query'
import { reportWeek } from '../../../shared/board-weekly'
import { dateFieldDay, shanghaiDay, shanghaiDayStart } from '../../../shared/dates'
import { planProgressPercent, type PlanListStatus } from '../../../shared/plan'
import { nodeState } from '../../../shared/status'
import { BUSINESS_DEPT_NAME } from '../../../shared/business-depts'
import { prisma } from '../../utils/prisma'
import type { RoleContext } from '../auth/permissions'
import { canReadRiskTarget, resolveRiskScope } from '../auth/risk-scope'
import { loadNames } from '../flow/names'
import { attachFollowRecords, collectBoardFollow } from './board-follow'
import { outlineCodes, PLAN_REF } from './constants'

interface Item {
  wo: string
  node: string | null
  title: string
  dept: string | null
  plan: string
  actual: string | null
  expected: string | null
}

function totals() {
  return { total: 0, done: 0, draft: 0, planned: 0, met: 0, completed: 0, next: 0, added: 0, cleared: 0, coordinate: 0 }
}

/** 本周变化取 W9 实际预警周期。节点、工单是两类不同的预警，同期触发和消除分别计入。 */
async function delayEvents(ctx: RoleContext, orders: Map<string, Item>, nodes: Map<string, Item>, start: string, now: Date) {
  const scope = await resolveRiskScope(ctx)
  const visible = (item: Item) => canReadRiskTarget(scope, {
    workOrderNumber: item.wo, ownerIds: [], departmentKeys: item.dept ? [item.dept] : [],
  }, new Map())
  const orderIds = [...orders.values()].filter(visible).map(item => item.wo)
  const nodeIds = [...nodes.values()].filter(visible).map(item => item.node)
    .filter((id): id is string => !!id)
  if (!orderIds.length && !nodeIds.length) return []
  const range = { gte: new Date(shanghaiDayStart(start)), lte: now }
  const alerts = await prisma.alert.findMany({
    where: { rule: 'W9', AND: [
      { OR: [{ refType: 'plan', refId: { in: orderIds } }, { refType: PLAN_REF, refId: { in: nodeIds } }] },
      { OR: [{ firstAt: range }, { status: 'CLEARED', updatedAt: range }] },
    ] },
    select: { id: true, refType: true, refId: true, firstAt: true, status: true, updatedAt: true },
    orderBy: { id: 'asc' },
  })
  const events = []
  for (const a of alerts) {
    const item = (a.refType === PLAN_REF ? nodes : orders).get(a.refId)
    if (!item) continue
    if (a.firstAt >= range.gte && a.firstAt <= now) events.push({ item, kind: 'added' as const, day: shanghaiDay(a.firstAt), id: a.id })
    if (a.status === 'CLEARED' && a.updatedAt >= range.gte && a.updatedAt <= now) {
      events.push({ item, kind: 'cleared' as const, day: shanghaiDay(a.updatedAt), id: a.id })
    }
  }
  return events
}

export async function boardWeekly(scope: string[] | undefined, ctx: RoleContext, query: WeeklyQuery, now = new Date()) {
  const week = reportWeek(now)
  const { section, page, pageSize, dept, project, manager } = query
  const departments = new Map<string, string>()
  const delivery = new Map<string, { contract: string; expected: string | null; status: PlanListStatus; late: boolean; review: boolean }>()
  const orders = new Map<string, Item>()
  const nodes = new Map<string, Item>()
  const details: { item: Item; day: string; id: string }[] = []
  const stats = new Map<string, ReturnType<typeof totals>>()
  const { projects, rows } = await collectBoardFollow(scope, ctx, query, now, ({ w, plan, stats: planStats }) => {
    const wo = w.workOrderNumber
    const count = totals()
    stats.set(wo, count)
    const { published, metrics } = planStats
    delivery.set(wo, { contract: dateFieldDay(w.deliveryDate), expected: metrics.expectedDelivery,
      status: metrics.status, late: metrics.late, review: metrics.review })
    if (!plan) return
    if (published && !dept) orders.set(wo, { wo, title: '预计交期', node: null, dept: null,
      plan: dateFieldDay(w.deliveryDate), expected: metrics.expectedDelivery, actual: null })
    const codes = outlineCodes(plan.nodes)
    const counted = new Set(planStats.counted.map(n => n.estimate.id))
    const estimates = new Map(plan.forecast.nodes.map(e => [e.id, e]))
    for (const n of plan.nodes) {
      const e = estimates.get(n.id)
      if (!e) continue
      departments.set(n.dept, BUSINESS_DEPT_NAME[n.dept])
      if (dept && dept !== n.dept) continue
      const day = dateFieldDay(n.planDate)
      const item = { wo, node: n.id, dept: n.dept, title: [codes.get(n.id), n.name].join(' '),
        plan: day, actual: e.actualDay, expected: e.done || e.dateConflict ? null : e.expectedDay }
      if (published) nodes.set(n.id, item)
      if (!counted.has(n.id)) continue
      count.total++
      if (!published) { count.draft++; continue }
      const done = nodeState(e) === 'DONE'
      if (done) count.done++
      const completed = done && e.actualDay && e.actualDay <= week.today ? e.actualDay : null
      if (day >= week.start && day <= week.end) {
        count.planned++
        if (completed) count.met++
        if (section === 'planned') details.push({ item, day, id: n.id })
      }
      if (completed && completed >= week.start) {
        count.completed++
        if (section === 'completed') details.push({ item, day: completed, id: n.id })
      }
      if (!done && day >= week.next && day <= week.nextEnd) {
        count.next++
        if (section === 'next') details.push({ item, day, id: n.id })
      }
    }
  })

  // 保持部门选项覆盖整个目录，未参与预测的工单只需查询部门编码。
  if (projects.size > stats.size) {
    const other = [...projects.keys()].filter(wo => !stats.has(wo))
    const groups = await prisma.planNode.groupBy({ by: ['dept'], where: { workOrderNumber: { in: other } } })
    for (const { dept } of groups) departments.set(dept, BUSINESS_DEPT_NAME[dept])
  }
  const exts = projects.size ? await prisma.workOrderExt.findMany({
    where: { workOrderNumber: { in: [...projects.keys()] } }, select: { workOrderNumber: true, projectManagerId: true },
  }) : []
  const pm = new Map(exts.map(e => [e.workOrderNumber, e.projectManagerId]))
  const names = await loadNames({ user: [...pm.values()] })
  const managers = new Map<string, string>()
  for (const id of pm.values()) if (id) managers.set(id, names.user.get(id) ?? id)
  const matches = (wo: string) => (!project || project === wo) && (!manager || manager === pm.get(wo))
  const coordination = rows.filter(r => {
    if (r.dept) departments.set(r.dept.id, r.dept.name)
    if (!matches(r.project.id) || (dept && r.dept?.id !== dept) || !r.kinds.some(k => k !== 'DUE')) return false
    const count = stats.get(r.project.id)
    if (count) count.coordinate++
    return true
  }).sort((a, b) => a.priority - b.priority || b.delay - a.delay || (a.date ?? '').localeCompare(b.date ?? '') || a.id.localeCompare(b.id))
  for (const event of await delayEvents(ctx, orders, nodes, week.start, now)) {
    const count = stats.get(event.item.wo)
    if (count) count[event.kind]++
    if (section === event.kind) details.push(event)
  }

  const sum = totals()
  const projectRows = []
  for (const [wo, count] of stats) {
    if (!matches(wo) || (dept && !count.total && !count.coordinate && !count.added && !count.cleared)) continue
    for (const key of Object.keys(sum) as (keyof typeof sum)[]) sum[key] += count[key]
    const id = pm.get(wo)
    projectRows.push({ wo, delivery: delivery.get(wo), name: projects.get(wo)?.name ?? wo, manager: id ? managers.get(id) : null,
      ...count, percent: planProgressPercent(count.done, count.total) })
  }
  const offset = (page - 1) * pageSize
  const selected = details.filter(r => matches(r.item.wo)).sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id))
  return {
    week, page, pageSize, section, total: section === 'projects' ? projectRows.length : sum[section],
    summary: { ...sum, projects: projectRows.length, percent: planProgressPercent(sum.done, sum.total) },
    managers: [...managers].map(([id, name]) => ({ id, name })),
    departments: [...departments].map(([id, name]) => ({ id, name })),
    projects: [...projects.values()],
    projectRows: section === 'projects' ? projectRows.slice(offset, offset + pageSize) : [],
    details: selected.slice(offset, offset + pageSize).map(({ item, day, id }) => ({
      ...item, id, day, project: projects.get(item.wo)?.name, department: item.dept ? departments.get(item.dept) : null,
    })),
    coordination: section === 'coordinate' ? await attachFollowRecords(coordination.slice(offset, offset + pageSize), ctx) : [],
  }
}
