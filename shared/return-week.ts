import { addDays, dateFieldDay } from './dates'
import { weekEndDay } from './workbench'

type OutsideItem = { quantity: number; returnedQty: number; promisedReturnDate: string | Date | null }
export function outstanding(row: OutsideItem) {
  return Math.max(0, row.quantity - row.returnedQty)
}
export function returnWeek(rows: OutsideItem[], today: string) {
  const sunday = weekEndDay(today)
  const byDate = new Map<string, number>()
  for (const row of rows) {
    if (!row.promisedReturnDate) continue
    const date =
      typeof row.promisedReturnDate === 'string' ? row.promisedReturnDate.slice(0, 10) : dateFieldDay(row.promisedReturnDate)
    byDate.set(date, (byDate.get(date) ?? 0) + outstanding(row))
  }
  return ['周一', '周二', '周三', '周四', '周五', '周六', '周日'].map((weekday, i) => {
    const date = addDays(sunday, i - 6)
    return { date, weekday, quantity: byDate.get(date) ?? 0 }
  })
}
