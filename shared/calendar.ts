/**
 * 项目日历按 QMS 合同交期归日、归周、归月，台数取 QMS 工单数量。
 * 日期一律是工厂时区（北京时间）的 'YYYY-MM-DD'；周 = 周一到周日。
 * QMS 已完工或已发布总计划的末节点已完成，均计入合同交期所属期间的已完成台数。
 * 按实际完成日统计时，只使用已记录的完成日期。计划、预测和完工日期可与合同交期分属不同期间。
 */

export type CalendarView = 'week' | 'month'

export interface Period {
  view: CalendarView
  /** 第一天、最后一天（含） */
  start: string
  end: string
  /** 显示用："10月" / "10/19–10/25" */
  label: string
}

const DAY_MS = 86_400_000
const ms = (day: string) => Date.parse(`${day}T00:00:00.000Z`)
const fmt = (t: number) => new Date(t).toISOString().slice(0, 10)
const md = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`

export function addDay(day: string, n: number): string {
  return fmt(ms(day) + n * DAY_MS)
}

/** 某天所在的周（周一开始）或月 */
export function periodOf(view: CalendarView, day: string): Period {
  if (view === 'week') {
    const dow = (new Date(ms(day)).getUTCDay() + 6) % 7 // 周一 0 … 周日 6
    const start = addDay(day, -dow)
    const end = addDay(start, 6)
    return { view, start, end, label: `${md(start)}–${md(end)}` }
  }
  const y = Number(day.slice(0, 4))
  const m = Number(day.slice(5, 7))
  const start = `${day.slice(0, 7)}-01`
  const end = fmt(Date.UTC(y, m, 0)) // 下个月第 0 天 = 本月最后一天
  return { view, start, end, label: `${m}月` }
}

/** 往前 / 往后翻 n 期 */
export function shiftPeriod(p: Period, n: number): Period {
  if (p.view === 'week') return periodOf('week', addDay(p.start, n * 7))
  const y = Number(p.start.slice(0, 4))
  const m = Number(p.start.slice(5, 7)) - 1 + n
  return periodOf('month', fmt(Date.UTC(y, m, 1)))
}

export const inPeriod = (p: Pick<Period, 'start' | 'end'>, day: string | null | undefined): day is string => !!day && day >= p.start && day <= p.end

/** 月历格子：从本月第一天所在周的周一，到最后一天所在周的周日；周视图就是这 7 天 */
export function gridDays(p: Period): string[] {
  const first = periodOf('week', p.start).start
  const last = periodOf('week', p.end).end
  const out: string[] = []
  for (let d = first; d <= last; d = addDay(d, 1)) out.push(d)
  return out
}

/** 一个工单的完成情况（统计用的最小字段） */
export interface CompletionLike {
  /** QMS 工单数量（台）；QMS 没填时为 0 */
  quantity: number
  /** QMS 合同交期，决定日历归属 */
  deliveryDay: string
  /** 计划完成日 */
  planDay: string
  /** 计划完成日从哪来：PLAN = 已发布总计划的最后一个节点；DELIVERY = QMS 交期（没有已发布总计划；已发布但一个节点都没有的也算这类，按"没排"处理） */
  source: 'PLAN' | 'DELIVERY'
  done: boolean
  /** 实际完成日（只有 source = PLAN 且已完成、完成日落了库时有） */
  actualDay: string | null
  /** 预计完成日（有总计划、没完成时按总计划推算）；没有时按计划完成日 */
  expectedDay?: string | null
}

export interface Tally {
  /** 工单数 */
  orders: number
  /** 台数（QMS 数量之和） */
  units: number
}

export interface PeriodSummary {
  /** 合同交期在本期的全部有效工单 */
  contractDue: Tally
  /** 本期合同到期工单中目前已完成的部分 */
  contractCompleted: Tally
  /** 计划完成日在本期 */
  planned: Tally
  /** 实际完成日在本期（不管计划在哪一期） */
  actual: Tally
  /** 本期合同到期工单中已过交期且仍未完成的部分 */
  overdue: Tally
  /** 本期合同到期工单中没有已发布总计划末节点的部分 */
  noPlan: Tally
  /** 未完成且预计日在本期的工单，无预计日时取计划日 */
  expected: Tally
  /** 合同交期在本期、QMS 数量缺失的工单数 */
  missingQuantity: number
}

const units = (q: number) => Math.max(0, q)

export function summarize(items: readonly CompletionLike[], p: Pick<Period, 'start' | 'end'>, today: string): PeriodSummary {
  const t = (): Tally => ({ orders: 0, units: 0 })
  const s: PeriodSummary = { contractDue: t(), contractCompleted: t(), planned: t(), actual: t(), overdue: t(), noPlan: t(), expected: t(), missingQuantity: 0 }
  const add = (x: Tally, q: number) => {
    x.orders++
    x.units += units(q)
  }
  for (const c of items) {
    if (inPeriod(p, c.deliveryDay)) {
      add(s.contractDue, c.quantity)
      const state = completionState(c, today)
      if (state === 'DONE') add(s.contractCompleted, c.quantity)
      if (state === 'OVERDUE') add(s.overdue, c.quantity)
      if (c.quantity <= 0) s.missingQuantity++
      if (c.source === 'DELIVERY') add(s.noPlan, c.quantity)
    }
    if (inPeriod(p, c.planDay)) add(s.planned, c.quantity)
    if (c.done && inPeriod(p, c.actualDay)) add(s.actual, c.quantity)
    if (!c.done && inPeriod(p, c.expectedDay ?? c.planDay)) add(s.expected, c.quantity)
  }
  return s
}

/** 完成情况的状态（列表、日历格子里的标签） */
export type CompletionState = 'DONE' | 'OVERDUE' | 'PENDING' | 'NO_PLAN'
export const COMPLETION_STATE_TEXT: Readonly<Record<CompletionState, string>> = { DONE: '已完成', OVERDUE: '逾期未完成', PENDING: '未完成', NO_PLAN: '未排总计划' }

export function completionState(c: Pick<CompletionLike, 'source' | 'done' | 'deliveryDay'>, today: string): CompletionState {
  if (c.done) return 'DONE'
  if (c.deliveryDay < today) return 'OVERDUE'
  return c.source === 'DELIVERY' ? 'NO_PLAN' : 'PENDING'
}
