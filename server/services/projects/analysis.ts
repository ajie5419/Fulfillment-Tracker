import { z } from 'zod'
import { departmentLabel } from '../../../shared/business-depts'
import { addDays } from '../../../shared/dates'
import { reportRange } from '../../../shared/project-center'
import type { ledger } from './ledger'

type Board = Awaited<ReturnType<typeof ledger>>
type Query = { day: string; mode: 'week' | 'month' }
type Range = ReturnType<typeof reportRange>
export type AnalysisIssue = { category: string; opened: string; closed: string | null }
const TREND_MONTHS = 6

export const dashboard = z.object({
  cards: z.array(z.object({ label: z.string(), value: z.string(), sub: z.string() })),
  trend: z.array(z.object({ key: z.string(), label: z.string(), value: z.number() })),
  tables: z.array(
    z.object({
      title: z.string(),
      columns: z.array(z.string()),
      rows: z.array(z.array(z.union([z.string(), z.number()]))),
    }),
  ),
})
export type AnalysisDashboard = z.infer<typeof dashboard>

function rate(done: number, planned: number) {
  return planned ? ((done * 100) / planned).toFixed(1) + '%' : '—'
}
function within(range: Range, date?: string | null) {
  return !!date && date >= range.start && date <= range.end
}
function group<T>(items: T[], key: (item: T) => string) {
  const result = new Map<string, T[]>()
  for (const item of items) {
    const name = key(item)
    const bucket = result.get(name)
    if (bucket) bucket.push(item)
    else result.set(name, [item])
  }
  return Array.from(result)
}

/** Hours and task counts must not weight an order's delivery rate. A partial delivery has no final departure. */
export function analyze(
  { rows, today, deptTimeliness }: Pick<Board, 'rows' | 'today'> & Partial<Pick<Board, 'deptTimeliness'>>,
  query: Query,
  issues: AnalysisIssue[],
): AnalysisDashboard {
  const range = reportRange(query.day, query.mode)
  const cutoff = range.end < today ? range.end : today
  const current = { start: range.start, end: cutoff }
  const previous = reportRange(addDays(range.start, -1), query.mode)
  const units = rows.flatMap((r) => r.units)
  const assemblyEnds = new Map(
    [...new Set(units.map((u) => u.assemblyMonth))].map((key) => [key, key ? reportRange(key + '-01', 'month').end : null]),
  )
  const projects = rows.map((r) => ({
    ...r,
    sent: r.quantity > 0 && r.quantity === r.shipped ? (r.units.map((u) => u.departed).sort().at(-1) ?? null) : null,
    built: r.quantity > 0 && r.quantity === r.assembled ? (r.units.map((u) => u.assembled).sort().at(-1) ?? null) : null,
  }))
  function totals(period: Range) {
    const during = (date?: string | null) => within(period, date)
    const due = projects.filter((r) => during(r.due))
    const punctual = due.filter((r) => r.sent && r.sent <= r.due).length
    const planned = units.filter((u) => during(u.acceptancePlan))
    const accepted = planned.filter((u) => !!u.accepted && !!u.acceptancePlan && u.accepted <= u.acceptancePlan).length
    const load = units.filter((u) => during(assemblyEnds.get(u.assemblyMonth)))
    const assembled = load.filter((u) => !!u.assembled && !!u.assemblyMonth && u.assembled.slice(0, 7) <= u.assemblyMonth).length
    return {
      counts: {
        新增项目: projects.filter((r) => during(r.effective)).length,
        整单组装完成: projects.filter((r) => during(r.built)).length,
        整单离厂: projects.filter((r) => during(r.sent)).length,
        整单验收完成: projects.filter((r) => during(r.completed)).length,
        组装台数: units.filter((u) => during(u.assembled)).length,
        离厂台数: units.filter((u) => during(u.departed)).length,
        验收台数: units.filter((u) => during(u.accepted)).length,
      },
      punctual,
      due: due.length,
      accepted,
      planned: planned.length,
      assembled,
      load: load.length,
    }
  }
  const now = totals(current)
  const prior = totals(previous)
  const annual = totals({ start: cutoff.slice(0, 4) + '-01-01', end: cutoff })
  const tables: AnalysisDashboard['tables'] = []
  tables.push({
    title: '环比与年度累计',
    columns: ['指标', '上期全期', '本期截至 ' + cutoff, '增减', '本年累计'],
    rows: (Object.keys(now.counts) as Array<keyof typeof now.counts>).map((key) => [
      key,
      prior.counts[key],
      now.counts[key],
      now.counts[key] - prior.counts[key],
      annual.counts[key],
    ]),
  })

  const nextMonth = reportRange(addDays(reportRange(cutoff, 'month').end, 1), 'month').start.slice(0, 7)
  const nextMonthAssembly = units.filter((u) => u.assemblyMonth === nextMonth).length
  const cards = [
    { label: '合同按期交付率', value: rate(now.punctual, now.due), sub: `${now.punctual} / ${now.due} 项` },
    { label: '排产按期达成率', value: rate(now.assembled, now.load), sub: `${now.assembled} / ${now.load} 台` },
    { label: '验收按期达成率', value: rate(now.accepted, now.planned), sub: `${now.accepted} / ${now.planned} 台` },
    { label: `下月(${nextMonth})组装预测`, value: `${nextMonthAssembly} 台`, sub: `待验收积压 ${units.filter((u) => u.departed && !u.accepted).length} 台` },
  ]

  const months = []
  let month = reportRange(cutoff, 'month')
  for (let i = 0; i < TREND_MONTHS; i++) {
    const end = month.end < cutoff ? month.end : cutoff
    const t = totals({ start: month.start, end })
    const backlog = units.filter((u) => u.departed && u.departed <= end && (!u.accepted || u.accepted > end)).length
    months.unshift({ key: month.start.slice(0, 7), label: month.start.slice(5, 7) + '月', value: backlog, t })
    month = reportRange(addDays(month.start, -1), 'month')
  }
  tables.push({
    title: '近六月履约趋势',
    columns: ['月份', '新增项目', '验收完成项目', '交付按期率', '排产按期率', '验收按期率', '已离厂待验收台数'],
    rows: months.map(({ key, value, t }) => [
      key,
      t.counts.新增项目,
      t.counts.整单验收完成,
      rate(t.punctual, t.due),
      rate(t.assembled, t.load),
      rate(t.accepted, t.planned),
      value,
    ]),
  })
  tables.push({
    title: '事业部履约现状',
    columns: ['事业部', '可见项目', '需协调', '交付延期', '待核实', '本期验收完成'],
    rows: group(projects, (r) => r.division || '未指定').map(([name, list]) => [
      name,
      list.length,
      list.filter((r) => r.status === 'RISK').length,
      list.filter((r) => r.delayed).length,
      list.filter((r) => r.status === 'UNVERIFIED').length,
      list.filter((r) => within(current, r.completed)).length,
    ]),
  })
  const nodes = rows.flatMap((r) => r.nodes).filter((n) => !n.summary && within(current, n.planned))
  tables.push({
    title: '部门计划执行',
    columns: ['部门', '到期节点', '按期完成', '按期率'],
    rows: group(nodes, (n) => n.dept).map(([dept, list]) => {
      const done = list.filter((n) => n.actual && n.actual <= n.planned).length
      return [departmentLabel(dept) || '未指定', list.length, done, rate(done, list.length)]
    }),
  })
  if (deptTimeliness?.length) {
    tables.push({
      title: '各部门数据更新及时率',
      columns: ['部门', '到期任务', '按期更新', '长期未更新', '及时率'],
      rows: deptTimeliness.map((d) => [d.label, d.totalDue, d.updatedOnTime, d.staleCount, d.rate.toFixed(1) + '%']),
    })
  }
  // The issue workflow terminates at CLOSED. Count each distinct issue once, regardless of its number of logs.
  const active = issues.filter((i) => i.opened <= cutoff && (!i.closed || i.closed >= range.start))
  const reasons = group(active, (i) => i.category)
    .map(([name, list]) => {
      const opened = list.filter((i) => within(current, i.opened)).length
      const closed = list.filter((i) => within(current, i.closed)).length
      return { name, initial: list.length - opened, opened, closed, remaining: list.length - closed, ratio: rate(closed, list.length) }
    })
    .sort((a, b) => b.remaining - a.remaining || b.opened - a.opened)
  tables.push({
    title: '卡滞原因排名',
    columns: ['类别', '期初', '新增', '关闭', '期末未关闭', '解决率'],
    rows: reasons.map((r) => [r.name, r.initial, r.opened, r.closed, r.remaining, r.ratio]),
  })
  return { cards, tables, trend: months.map(({ key, label, value }) => ({ key, label, value })) }
}
