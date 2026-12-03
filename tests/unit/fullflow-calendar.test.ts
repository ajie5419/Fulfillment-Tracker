import { expect, it, vi } from 'vitest'
const db = vi.hoisted(() => ({ qmsWorkOrder: { findMany: vi.fn() } }))
const plans = vi.hoisted(() => ({ loadPlans: vi.fn() }))
vi.mock('../../server/utils/prisma', () => ({ prisma: db }))
vi.mock('../../server/services/plan/plan', () => plans)
import { getCalendar } from '../../server/services/calendar/calendar'
it('places scheduled work orders on contract delivery while preserving the plan and forecast dates', async () => {
  db.qmsWorkOrder.findMany.mockResolvedValue([{ workOrderNumber: 'WO', deliveryDate: new Date('2026-12-02'), quantity: 1, status: 'IN_PROGRESS' }])
  plans.loadPlans.mockResolvedValue(new Map([['WO', { nodes: [{ id: 'ship', name: '发运', planDate: new Date('2026-12-04') }], forecast: { lastNodeId: 'ship', nodes: [{ id: 'ship', done: false, expectedDay: '2026-12-06' }] }, tasks: [] }]]))
  const data = await getCalendar('month', '2026-12-01', new Date('2026-10-29'))
  expect(data.completions).toHaveLength(1)
  expect(data.completions[0]).toMatchObject({ planDay: '2026-12-04', displayDay: '2026-12-02', deliveryDay: '2026-12-02', expectedDay: '2026-12-06' })
})

it('keeps an overdue order in its contract week when the forecast moves to the following week', async () => {
  db.qmsWorkOrder.findMany.mockResolvedValue([{ workOrderNumber: 'WO', deliveryDate: new Date('2026-12-02'), quantity: 2, status: 'IN_PROGRESS' }])
  plans.loadPlans.mockResolvedValue(new Map([['WO', { nodes: [{ id: 'ship', name: '发运', planDate: new Date('2026-12-02') }], forecast: { lastNodeId: 'ship', nodes: [{ id: 'ship', done: false, expectedDay: '2026-12-08' }] }, tasks: [] }]]))
  const now = new Date('2026-12-04T04:00:00Z')
  const planned = await getCalendar('week', '2026-12-02', now)
  expect(planned.completions).toHaveLength(1)
  expect(planned.completions[0]).toMatchObject({ displayDay: '2026-12-02', planDay: '2026-12-02', state: 'OVERDUE' })
  expect(planned.summary.contractDue).toEqual({ orders: 1, units: 2 })
  expect(planned.summary.planned).toEqual({ orders: 1, units: 2 })
  expect(planned.summary.overdue).toEqual({ orders: 1, units: 2 })
  const displayed = await getCalendar('week', '2026-12-08', now)
  expect(displayed.completions).toEqual([])
  expect(displayed.summary.contractDue).toEqual({ orders: 0, units: 0 })
  expect(displayed.summary.planned).toEqual({ orders: 0, units: 0 })
  expect(displayed.summary.expected).toEqual({ orders: 1, units: 2 })
})

it('keeps unscheduled open and completed history in the contract month without inventing completion dates', async () => {
  db.qmsWorkOrder.findMany.mockResolvedValue([
    { workOrderNumber: 'OLD', deliveryDate: new Date('2026-11-10'), quantity: 5, status: 'IN_PROGRESS' },
    { workOrderNumber: 'DONE', deliveryDate: new Date('2026-11-15'), quantity: 3, status: 'COMPLETED' },
    { workOrderNumber: 'NEW', deliveryDate: new Date('2026-12-02'), quantity: 2, status: 'IN_PROGRESS' },
  ])
  plans.loadPlans.mockResolvedValue(new Map())
  for (const now of [new Date('2026-12-03'), new Date('2027-01-08')]) {
    const november = await getCalendar('month', '2026-11-01', now)
    expect(november.summary.contractDue).toEqual({ orders: 2, units: 8 })
    expect(november.summary.overdue).toEqual({ orders: 1, units: 5 })
    expect(november.summary.contractCompleted).toEqual({ orders: 1, units: 3 })
    expect(november.summary.actual).toEqual({ orders: 0, units: 0 })
    expect(november.completions).toContainEqual(expect.objectContaining({ workOrderNumber: 'DONE', state: 'DONE', actualDay: null }))
    const december = await getCalendar('month', '2026-12-01', now)
    expect(december.summary.contractDue).toEqual({ orders: 1, units: 2 })
    expect(december.completions.map((c) => c.workOrderNumber)).toEqual(['NEW'])
  }
})
