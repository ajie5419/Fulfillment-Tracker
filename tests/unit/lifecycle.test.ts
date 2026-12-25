import { expect, it } from 'vitest'
import { classify } from '../../shared/lifecycle'

const base = { status: 'OPEN', quantity: 4, shipped: 0, accepted: 0, published: false, executed: false }
it('keeps preparation separate from executed work without a published plan', () => {
  expect(classify(base).stage).toBe('WAITING')
  expect(classify({ ...base, status: 'IN_PROGRESS' })).toEqual({ stage: 'WAITING', needsPlan: false, difference: null })
  expect(classify({ ...base, status: 'IN_PROGRESS', executed: true })).toMatchObject({ stage: 'WORKING', needsPlan: true })
  expect(classify({ ...base, executed: true })).toMatchObject({ stage: 'WORKING', needsPlan: true, difference: null })
  expect(classify({ ...base, published: true })).toMatchObject({ stage: 'WORKING', needsPlan: false, difference: 'START' })
})
it('requires every contracted unit to depart and every receipt to finish fulfillment', () => {
  expect(classify({ ...base, shipped: 3, accepted: 3 }).stage).toBe('WORKING')
  expect(classify({ ...base, shipped: 4, accepted: 3 })).toMatchObject({ stage: 'SHIPPED', difference: 'FINISH' })
  expect(classify({ ...base, shipped: 4, accepted: 4, status: 'COMPLETED' })).toMatchObject({ stage: 'ACCEPTED', difference: null })
  expect(classify({ ...base, quantity: 0 }).stage).toBe('WAITING')
  expect(classify({ ...base, status: 'COMPLETED' })).toMatchObject({ stage: 'VERIFY', difference: 'CHECK' })
})
