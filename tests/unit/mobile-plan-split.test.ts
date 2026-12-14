// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import * as status from '../../shared/status'
import * as plan from '../../shared/plan'
import * as Vue from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import * as deadline from '../../shared/plan-split'
import * as deptFilter from '../../app/composables/useDeptPlanFilter'
import { loadComponent } from '../helpers/vue-component'

afterEach(() => vi.unstubAllGlobals())

it('requires a reason before sending a late split from the mobile department plan', async () => {
  const node = { id: 'n', name: '其他外购件', code: '1', tab: 'active', planDate: '2026-12-01', tasks: [], splitDeadline: '2020-01-01T00:00:00Z' }
  const data = Vue.ref({ groups: [], summary: { pending: 0, active: 0 }, deptOptions: [] })
  const send = vi.fn().mockResolvedValue({ id: 'new-task' })
  for (const key of ['ref', 'computed', 'reactive', 'watch', 'nextTick'] as const) vi.stubGlobal(key, Vue[key])
  for (const key of ['definePageMeta', 'showFailToast', 'showSuccessToast', 'refreshReminders']) vi.stubGlobal(key, vi.fn())
  vi.stubGlobal('useRoute', () => ({ query: {} }))
  vi.stubGlobal('useRouter', () => ({}))
  vi.stubGlobal('useApiFetch', async () => ({ data, pending: Vue.ref(false), refresh: vi.fn() }))
  vi.stubGlobal('useMaster', async () => ({ data: Vue.ref({ users: [] }) }))
  vi.stubGlobal('apiFetch', send)
  const component = loadComponent('app/pages/m/dept-plan.vue', {
    '#shared/plan-split': deadline, '#shared/plan': plan, '#shared/status': status, '~/utils/plan-status': { CONFIRM_TONE: {} },
    '~/composables/useDeptPlanFilter': deptFilter,
  })
  // Exercise the actual setup handlers without imposing a Vant popup environment.
  let state: Record<string, unknown> = {}
  const setup = component.setup!
  component.setup = async (props, context) => {
    const result = await setup(props, context)
    state = Vue.proxyRefs(result as Record<string, unknown>)
    return result
  }
  component.render = () => null
  const wrapper = mount({ setup: () => () => Vue.h(Vue.Suspense, null, { default: () => Vue.h(component) }) })
  await flushPromises()
  const form = state.taskForm as { name: string; ownerId: string; splitReason: string }
  const save = state.saveTask as () => Promise<void>
  const open = state.openTask as (value: typeof node) => void
  open(node)
  Object.assign(form, { name: '接近开关', ownerId: 'owner' })
  await save()
  expect(send).not.toHaveBeenCalled()
  form.splitReason = '设计变更'
  await save()
  expect(send).toHaveBeenCalledWith('/api/plan/nodes/n/tasks', expect.objectContaining({
    body: expect.objectContaining({ splitReason: '设计变更' }),
  }))
  wrapper.unmount()
})
