import { afterEach, expect, it, vi } from 'vitest'
import { computed, ref, watch } from 'vue'
import { mountScript } from '../helpers/vue-script'
import * as dates from '../../shared/dates'
import * as production from '../../shared/production'
import { STEP_MODE_TEXT } from '../../shared/flow'

afterEach(() => vi.unstubAllGlobals())

it('过期改挂节点可取消后保留草稿，再填写原因连同日期一并保存', async () => {
  const rejected = { statusCode: 422, data: { code: 'SPLIT_REASON_REQUIRED', message: '请填写追加原因' } }
  const fetch = vi.fn().mockRejectedValueOnce(rejected).mockRejectedValueOnce(rejected).mockResolvedValueOnce({})
  const prompt = vi.fn().mockReturnValueOnce(null).mockReturnValueOnce('  客户确认调整工期  ')
  const globals = { computed, ref, watch, apiFetch: fetch, window: { prompt }, MODE_TEXT: STEP_MODE_TEXT,
    dayText: (s: string | null) => s?.slice(0, 10) ?? '', useMaster: () => ({ data: ref({ users: [], suppliers: [] }) }),
    message: { success: vi.fn(), error: vi.fn() }, apiError: (e: Error) => e.message }
  for (const [key, value] of Object.entries(globals)) vi.stubGlobal(key, value)
  const step = { id: 's1', mode: 'SELF', status: 'PENDING', ownerId: 'u1', planNodeId: 'old', dueDate: '2026-12-10' }
  const editor = await mountScript('app/components/RouteSchedule.vue', {
    part: { steps: [step] }, plan: { published: true, nodes: [] }, canEdit: true, planError: false,
  }, { '#shared/dates': dates, '#shared/production': production })
  try {
    Object.assign(editor.state.draft, { planNodeId: 'new', dueDate: '2026-12-12' })
    await editor.state.save()
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(prompt).toHaveBeenCalledTimes(1)
    expect(editor.events).toEqual([])
    expect(editor.state.dirty).toBe(true)
    const body = { planNodeId: 'new', dueDate: '2026-12-12' }
    await editor.state.save()
    expect(fetch).toHaveBeenNthCalledWith(2, '/api/steps/s1', { method: 'PATCH', body })
    expect(fetch).toHaveBeenNthCalledWith(3, '/api/steps/s1', { method: 'PATCH', body: { ...body, splitReason: '客户确认调整工期' } })
    expect(editor.events).toEqual([['changed']])
  } finally { editor.unmount() }
})
