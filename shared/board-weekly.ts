import { addDays, shanghaiDay, parseDay } from './dates'

export const WEEKLY_SECTIONS = ['projects', 'planned', 'completed', 'added', 'cleared', 'next', 'coordinate'] as const
export type WeeklySection = typeof WEEKLY_SECTIONS[number]
export const WEEKLY_LABEL = {
  projects: '项目履约', planned: '本周计划', completed: '本周实际完成',
  added: '新增延误预警', cleared: '消除延误预警', next: '下周待完成', coordinate: '待协调事项',
} satisfies Record<WeeklySection, string>

const DAYS_PER_WEEK = 7
/** 上海自然周，所有区间左闭右开。 */
export function reportWeek(now: Date) {
  const today = shanghaiDay(now)
  const dow = parseDay(today).getUTCDay()
  const start = addDays(today, 1 - (dow || DAYS_PER_WEEK))
  const next = addDays(start, DAYS_PER_WEEK)
  const after = addDays(next, DAYS_PER_WEEK)
  return { today, start, end: addDays(next, -1), next, nextEnd: addDays(after, -1) }
}
