import { describe, expect, it } from 'vitest'
import { forecastPlan } from '../../server/services/plan/forecast'
import { purchaseFacts } from '../../server/services/plan/task-estimates'
import { parseDay } from '../../shared/dates'
import type { NodeFacts } from '../../server/services/plan/estimate-types'

describe('parallel production batches', () => {
  it('propagates a forecast only to the correct batch and measures final shipment before acceptance', () => {
    const node = (id: string, planBatch: number, milestone: string, planDay: string): NodeFacts =>
      ({ id, planBatch, milestone, planDay, startDay: planDay, manualDoneDay: null, tasks: [] })
    const material = node('mat1', 1, 'MATERIAL', '2027-01-10')
    material.tasks.push(purchaseFacts({ id: 'pump', needDate: parseDay('2027-01-10'), promisedDate: parseDay('2027-01-09'),
      forecastDate: parseDay('2027-01-15'), status: 'OPEN', arrivedDate: null }))
    const result = forecastPlan([material, node('mat2', 2, 'MATERIAL', '2027-01-11'),
      node('out1', 1, 'DEPARTED', '2027-01-11'), node('out2', 2, 'DEPARTED', '2027-01-12'),
      node('accept2', 2, 'ACCEPTED', '2027-02-05')], '2027-01-12', '2027-01-01')
    expect(result.nodes.find(n => n.id === 'out1')?.expectedDay).toBe('2027-01-16')
    expect(result.nodes.find(n => n.id === 'out2')?.expectedDay).toBe('2027-01-12')
    expect(result.nodes.find(n => n.id === 'out1')?.slackDays).toBe(-4)
    expect(result.nodes.find(n => n.id === 'out2')?.slackDays).toBe(0)
    expect(result.nodes.find(n => n.id === 'accept2')?.slackDays).toBeNull()
    expect(result.expectedDelivery).toBe('2027-01-16')
  })
})
