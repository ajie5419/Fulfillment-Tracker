import { describe, expect, it } from 'vitest'
import { completion, deliveryMatrix, type DeliveryPart } from '../../app/utils/delivery-matrix'
import { outstanding, returnWeek } from '../../shared/return-week'

const today = '2026-12-08'
function part(id: string, setLabel: string | null, quantity: number, done: number): DeliveryPart {
  return {
    id,
    workOrderNumber: 'WO',
    name: id,
    drawingNo: null,
    productName: '侧模',
    setLabel,
    quantity,
    drawing: null,
    steps: [
      {
        id: id + '-cut',
        seq: 1,
        processId: 'cut',
        name: '下料',
        mode: 'SELF',
        status: done === quantity ? 'DONE' : 'IN_PROGRESS',
        team: null,
        owner: null,
        start: null,
        due: '2026-12-07',
        promised: null,
        done,
      },
    ],
  }
}
describe('生产进度口径', () => {
  it('完整分套按套汇总，未分套时按节点件数加权', () => {
    const a = part('梁', '一套', 2, 2),
      b = part('板', '二套', 6, 0)
    const matrix = deliveryMatrix({ orders: [], parts: [a, b] }, '', today)
    expect(matrix).toMatchObject({ bySet: true, progress: 50, late: 1, sets: 2 })
    expect(matrix.groups[0]?.total).toBe(50)
    expect(completion(matrix.groups[0]?.cells.values() ?? [])).toBe(25)
    expect(deliveryMatrix({ orders: [], parts: [a, { ...b, setLabel: null }] }, '', today)).toMatchObject({
      bySet: false,
      progress: 25,
    })
  })
  it('识别重复工序，过滤执行方式后保留原序次，外协按承诺返回日计期', () => {
    const p = part('板', null, 2, 1)
    const first = p.steps[0]
    if (!first) throw Error('缺少测试工序')
    p.steps.push({ ...first, id: 'rework', seq: 2, mode: 'EXTERNAL_OUTSOURCE', promised: today, done: 0 })
    const out = deliveryMatrix({ orders: [], parts: [p] }, 'EXTERNAL_OUTSOURCE', today)
    expect(out.columns.map((c) => c.title)).toEqual(['下料（2）'])
    expect(out).toMatchObject({ late: 0, dueToday: 1, progress: 0 })
  })
  it('下图按有效任务占比计量，未编排工件不凭空生成节点', () => {
    const p = part('板', null, 4, 0)
    p.steps = []
    expect(deliveryMatrix({ orders: [], parts: [p] }, '', today).progress).toBeNull()
    p.drawing = { planned: 2, done: 1, due: today }
    expect(deliveryMatrix({ orders: [], parts: [p] }, '', today)).toMatchObject({
      progress: 50,
      dueToday: 1,
      columns: [{ title: '下图' }],
    })
  })
})
it('承诺返回周从周一到周日，只统计本周尚未返厂的件数', () => {
  const rows = ['2026-12-07', '2026-12-07', '2026-12-13', '2026-12-14', null].map((promisedReturnDate) => ({
    promisedReturnDate,
    quantity: 4,
    returnedQty: 1,
  }))
  const week = returnWeek(rows, today)
  expect(week.map((day) => day.quantity)).toEqual([6, 0, 0, 0, 0, 0, 3])
  expect(rows.reduce((n, r) => n + outstanding(r), 0)).toBe(15)
})
