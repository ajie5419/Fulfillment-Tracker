import { computed, ref } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import * as project from '../../shared/project-center'
import { mountScript } from '../helpers/vue-script'

afterEach(() => { vi.unstubAllGlobals() })

it('recovers a failed load and assigns separate batches using the latest project version', async () => {
  const request = vi.fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ quantity: 4, version: 0, units: [] })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ quantity: 4, version: 1, units: [{ ordinal: 1, planBatch: 1 }, { ordinal: 2, planBatch: 1 }] })
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ quantity: 4, version: 2, units: [] })
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('apiFetch', request)
  vi.stubGlobal('apiError', (e: Error) => e.message)
  vi.stubGlobal('message', { success: vi.fn(), error: vi.fn() })
  const { state, unmount } = await mountScript('app/components/PlanEquipmentBatches.vue', { wo: 'WO-4' }, { '#shared/project-center': project })
  await state.load()
  expect(state.error).toBe('offline')
  await state.load()
  expect(state.error).toBe('')
  expect(state.rows).toHaveLength(4)
  state.selected = [1, 2]
  await state.save()
  expect(state.selected).toEqual([])
  expect(state.rows[1].unit.planBatch).toBe(1)
  state.selected = [3, 4]
  state.batch = 2
  await state.save()
  expect(request.mock.calls.filter(([, opts]) => opts.method === 'POST').map(([, opts]) => opts.body)).toEqual([
    { workOrderNumber: 'WO-4', version: 0, action: { type: 'PLAN_BATCH', units: [1, 2], planBatch: 1 } },
    { workOrderNumber: 'WO-4', version: 1, action: { type: 'PLAN_BATCH', units: [3, 4], planBatch: 2 } },
  ])
  unmount()
})
