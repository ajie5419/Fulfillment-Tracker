// @vitest-environment jsdom
import * as dates from '../../shared/dates'
import * as purchases from '../../shared/purchases'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import * as Vue from 'vue'
import * as workbench from '../../shared/workbench'
import * as drawing from '../../shared/drawing'
import * as mobileTodo from '../../shared/mobile-todo'
import { useRequestState } from '../../app/composables/useRequestState'
import { loadComponent } from '../helpers/vue-component'

const cleanups: (() => void)[] = []
const requests = new Map<string, ReturnType<typeof request>>()
function request(data: unknown, failed = false) {
  const result = { data: Vue.ref(data), pending: Vue.ref(false), error: Vue.ref<unknown>(failed ? new Error('offline') : null), refresh: vi.fn() }
  result.refresh.mockImplementation(async () => { result.error.value = null })
  return result
}
beforeEach(() => {
  requests.clear()
  for (const name of ['ref', 'computed', 'reactive', 'watch', 'onMounted', 'onBeforeUnmount', 'nextTick'] as const) vi.stubGlobal(name, Vue[name])
  vi.stubGlobal('useRequestState', useRequestState)
  vi.stubGlobal('useRoute', () => ({ query: {} }))
  vi.stubGlobal('useRouter', () => ({ replace: vi.fn() }))
  vi.stubGlobal('useApiRequestFetch', () => vi.fn())
  vi.stubGlobal('useApiFetch', async (url: string) => requests.get(url))
  vi.stubGlobal('useAsyncData', async () => requests.get('/api/drawings'))
  vi.stubGlobal('useWorkOrders', async () => request([]))
  vi.stubGlobal('useMaster', async () => request({ users: [] }))
  vi.stubGlobal('useMe', async () => request(null))
  vi.stubGlobal('useListLayout', () => Vue.ref('group'))
  vi.stubGlobal('definePageMeta', vi.fn())
  vi.stubGlobal('canDo', () => false)
  vi.stubGlobal('dayAfter', () => '2026-11-01')
  vi.stubGlobal('dayText', (v: string | null | undefined) => v ? String(v).slice(0, 10) : '')
  vi.stubGlobal('shortDayText', (v: string | null | undefined) => v ? String(v).slice(5, 10) : '')
  vi.stubGlobal('shortRangeText', (s: string | null | undefined, e: string | null | undefined) => e ? String(e).slice(5, 10) : '')
  vi.stubGlobal('SPOTLIGHT_MAX_ITEMS', 4)
  vi.stubGlobal('FILTER_DEBOUNCE_MS', 300)
  vi.stubGlobal('DEFAULT_TABLE_PAGE_SIZE', 50)
  vi.stubGlobal('apiError', (e: Error) => e.message)
  vi.stubGlobal('LAYOUT_OPTIONS', [])
  vi.stubGlobal('DRAWING_LAYOUT_OPTIONS', [])
  vi.stubGlobal('RELEASE_TYPE_TEXT', {})
})
afterEach(() => { cleanups.splice(0).forEach(fn => fn()); vi.unstubAllGlobals() })

const container = Vue.defineComponent({
  props: ['title', 'subTitle', 'description', 'message'],
  setup: (props, { slots }) => () => Vue.h('div', [props.title, props.subTitle, props.message, props.description, slots.default?.(), slots.extra?.(), slots.action?.()]),
})
const button = Vue.defineComponent({ setup: (_, { slots }) => () => Vue.h('button', slots.default?.()) })
const stat = Vue.defineComponent({ props: ['value'], setup: (props, { slots }) => () => Vue.h('div', { class: 'stat' }, [String(props.value ?? ''), slots.value?.(), slots.sub?.()]) })
async function page(file: string) {
  const component = loadComponent(file, { '#shared/workbench': workbench, '#shared/drawing': drawing, '#shared/mobile-todo': mobileTodo })
  const wrapper = mount(Vue.defineComponent({ setup: () => () => Vue.h(Vue.Suspense, null, { default: () => Vue.h(component) }) }), {
    global: { plugins: [(app: Vue.App) => Object.assign(app.config.globalProperties, { apiError: (e: unknown) => e instanceof Error ? e.message : '', canDo: () => false, LAYOUT_OPTIONS: [], DRAWING_LAYOUT_OPTIONS: [], SPOTLIGHT_MAX_ITEMS: 4, FILTER_DEBOUNCE_MS: 300, DEFAULT_TABLE_PAGE_SIZE: 50 })], stubs: Object.fromEntries([
      ...['ACard', 'AResult', 'AAlert', 'ATabs', 'ATabPane', 'AEmpty', 'VanEmpty', 'VanTabs', 'MCard', 'UiSectionCard'].map(name => [name, container]),
      ['AButton', button], ['VanButton', button], ['UiStatCard', stat],
      ...['ASpin', 'VanLoading', 'ASelect', 'ASegmented', 'ACheckbox', 'ATable', 'UiHelpTip', 'UiRefreshButton', 'UiRing', 'UiFilterButton', 'UiFilterChips', 'VanTab', 'VanNavBar', 'DrawingEditModal', 'DrawingKanbanBoard', 'ReleaseCreateModal', 'ReleaseDrawer', 'KittingNodeModal', 'AModal', 'AInputSearch', 'ATag', 'ASpace', 'KittingNodeCard', 'KittingShortageTable', 'WoLink', 'PlanNodeCell', 'VanTag', 'UiStatusIcon', 'UiWoGroupHead', 'UiStatusTag', 'UiDatePicker', 'UiUserChip', 'UiAlertMark', 'UiSpotlightGrid', 'AFormItem', 'AForm', 'AProgress', 'NuxtLink', 'AMenuItem', 'AMenu', 'ADropdown'].map(name => [name, true]),
    ]) },
  })
  cleanups.push(() => wrapper.unmount())
  await flushPromises()
  return wrapper
}

it.each([['RESOLVE_ISSUE', '处理异常'], ['VERIFY_ISSUE', '确认异常'], ['ACCEPT_ISSUE', '受理异常']])('手机异常待办 %s 直达手机详情，不提供普通转交', async (action, actionText) => {
  const navigate = vi.fn()
  vi.stubGlobal('navigateTo', navigate)
  vi.stubGlobal('useTodos', async () => request([{ id: '1', title: '缺料', workOrderNumber: 'WO1', refType: 'issue', refId: 'i1', link: '/risks?id=i1', action, actionText }]))
  vi.stubGlobal('useReminders', async () => request({ items: [], unread: 0, pinned: [] }))
  vi.stubGlobal('groupReminders', () => [])
  vi.stubGlobal('logout', vi.fn())
  const wrapper = await page('app/pages/m/index.vue')
  expect(wrapper.text()).not.toContain('转交')
  await wrapper.findAll('button').find(b => b.text() === actionText)!.trigger('click')
  expect(navigate).toHaveBeenCalledWith({ path: '/m/issues', query: { id: 'i1', tab: 'todo' } })
})

it('手机工作台：待办失败不冒充空列表，可原地重试，加载时隐藏统计，成功空列表保留 0', async () => {
  const todos = request([], true)
  vi.stubGlobal('useTodos', async () => todos)
  vi.stubGlobal('useReminders', async () => request({ items: [], unread: 0, pinned: [] }))
  vi.stubGlobal('groupReminders', () => [])
  vi.stubGlobal('logout', vi.fn())
  const wrapper = await page('app/pages/m/index.vue')
  const numbers = () => wrapper.findAll('.stat-num').map(node => node.text())
  expect(wrapper.text()).toContain('待办加载失败，请重试')
  expect(wrapper.text()).not.toContain('暂时没有待办')
  expect(numbers()).toEqual(['—', '—', '—'])
  todos.refresh.mockImplementation(async () => {
    todos.pending.value = true
    await Vue.nextTick()
  })
  await wrapper.findAll('button').find(b => b.text() === '重试')!.trigger('click')
  expect(todos.refresh).toHaveBeenCalledTimes(1)
  expect(wrapper.text()).not.toContain('待办加载失败，请重试')
  expect(wrapper.text()).not.toContain('暂时没有待办')
  expect(numbers()).toEqual(['—', '—', '—'])
  todos.error.value = null
  todos.pending.value = false
  await flushPromises()
  expect(wrapper.text()).toContain('暂时没有待办')
  expect(numbers()).toEqual(['0', '0', '0'])
})

const cases = [
  ['releases.vue', '/api/releases', [], '还没有发放单'],
  ['kitting.vue', '/api/kitting', { rows: [], total: 0, stats: null }, '还没有装配节点'],
  ['m/releases.vue', '/api/receipts', [], '没有待签收的发放单'],
  ['m/drawings.vue', '/api/drawings', { rows: [], total: 0, stats: null }, '没有设计中的任务'],
  ['drawings.vue', '/api/drawings/load', { week: { monday: '', sunday: '' }, rows: [] }, '没有未完成的设计任务'],
] as const

it('mobile workbench omits daily summaries while retaining sync failure notices', async () => {
  vi.stubGlobal('useTodos', async () => request([]))
  vi.stubGlobal('useReminders', async () => request({
    items: [], unread: 1,
    digest: { id: 'digest', title: '每日汇总测试内容', level: 'RED', readAt: null, lines: ['汇总明细'] },
    pinned: [{ id: 'sync', title: '同步故障测试内容', level: 'RED', lines: ['同步失败明细'] }],
  }))
  vi.stubGlobal('groupReminders', () => [])
  vi.stubGlobal('logout', vi.fn())
  const wrapper = await page('app/pages/m/index.vue')
  expect(wrapper.text()).not.toContain('每日汇总')
  expect(wrapper.text()).not.toContain('汇总明细')
  expect(wrapper.text()).toContain('同步故障测试内容')
  expect(wrapper.text()).toContain('同步失败明细')
})

it.each(cases)('%s：默认空值失败显示错误，点击重试调用原生 refresh', async (file, url, data, empty) => {
  requests.set('/api/releases/stats', request(null))
  requests.set('/api/drawings', request({ rows: [], total: 0, stats: null }))
  requests.set('/api/drawings/load', request({ week: { monday: '', sunday: '' }, rows: [] }))
  const failed = request(data, true)
  requests.set(url, failed)
  const wrapper = await page(`app/pages/${file}`)
  expect(wrapper.text()).toContain('offline')
  if (file !== 'drawings.vue') expect(wrapper.text()).not.toContain(empty)
  const retry = wrapper.findAll('button').find(b => b.text() === '重试')!
  await retry.trigger('click')
  expect(failed.refresh).toHaveBeenCalledTimes(1)
  expect(wrapper.text()).not.toContain('offline')
})

it('发放统计失败时隐藏旧数字并提供独立重试', async () => {
  requests.set('/api/releases', request([]))
  const stats = request({ all: 23, pending: 12, rejected: 3, minePending: 8 }, true)
  requests.set('/api/releases/stats', stats)
  const wrapper = await page('app/pages/releases.vue')
  expect(wrapper.findAll('.stat').map(s => s.text())).toEqual(['—', '—', '—', '—'])
  await wrapper.findAll('button').find(b => b.text() === '重试')!.trigger('click')
  expect(stats.refresh).toHaveBeenCalledTimes(1)
  expect(wrapper.findAll('.stat')[0]!.text()).toBe('23')
})

it('四态跟随原生请求结果，失败和加载中的统计使用占位符，成功的 0 保留', () => {
  const pending = Vue.ref(true), error = Vue.ref<unknown>(null), rows = Vue.ref<unknown[]>([])
  const { state, displayStat } = useRequestState({ pending, error }, () => !rows.value.length)
  expect(state.value).toBe('loading')
  expect(displayStat(0)).toBe('—')
  pending.value = false
  error.value = new Error('offline')
  expect(state.value).toBe('error')
  expect(displayStat(0)).toBe('—')
  error.value = null
  expect(state.value).toBe('empty')
  rows.value = [{ id: 'loaded' }]
  expect(state.value).toBe('success')
  expect(displayStat(0)).toBe(0)
  expect(displayStat(null)).toBe('—')
})

it('工作台只显示一次工单号，展开说明不会打开设计任务，提醒失败可单独重试', async () => {
  const navigate = vi.fn()
  const reminders = request({ items: [], unread: 0, pinned: [] }, true)
  vi.stubGlobal('navigateTo', navigate)
  vi.stubGlobal('useTodos', async () => request([{
    id: 'd', refType: 'drawing', refId: 'a/b', workOrderNumber: 'WO1',
    title: '完成设计任务：WO1 · 主梁总图', actionText: '完成设计任务', suggestion: '核对图号',
  }]))
  vi.stubGlobal('useReminders', async () => reminders)
  vi.stubGlobal('groupReminders', () => [])
  vi.stubGlobal('logout', vi.fn())
  const wrapper = await page('app/pages/m/index.vue')
  expect(wrapper.text().match(/WO1/g)).toHaveLength(1)
  expect(wrapper.get('.todo-title').text()).toBe('主梁总图')
  expect(wrapper.get('details').attributes('open')).toBeUndefined()
  await wrapper.get('summary').trigger('click')
  expect(navigate).not.toHaveBeenCalled()
  expect(wrapper.text()).toContain('提醒加载失败')
  await wrapper.findAll('button').find(b => b.text() === '重试')!.trigger('click')
  expect(reminders.refresh).toHaveBeenCalledOnce()
  await wrapper.findAll('button').find(b => b.text() === '查看任务')!.trigger('click')
  expect(navigate).toHaveBeenCalledWith('/m/drawings?id=a%2Fb')
})

it('电脑采购行按实际超期基准提示，承诺早于需求也不会把逾期显示为提前', async () => {
  const component = loadComponent('app/components/PurchaseRowItem.vue', { '#shared/purchases': purchases, '#shared/dates': dates })
  const row = Vue.reactive({
    needDate: '2026-12-12', promisedDate: '2026-12-09', lateDays: 5, status: 'OPEN', progressText: '缺料',
    payments: [], blockedByPayment: true, materialName: 'Q355B',
  })
  const wrapper = mount(component, {
    props: { row, checked: false, canEdit: true, canSelect: true, canTechConfirm: false, busy: false, techUsers: [] },
    global: {
      mocks: { qtyText: () => '1 吨' },
      stubs: { ACheckbox: true, UiAlertMark: true, PurchaseStagePopover: true, ATag: container, AButton: button, ADropdown: true, AMenu: true, AMenuItem: true },
    },
  })
  cleanups.push(() => wrapper.unmount())
  expect(wrapper.get('.pur-var.late').text()).toBe('超承诺日 5 天')
  expect(wrapper.text()).toContain('卡付款')
  expect(wrapper.text()).not.toContain('提前')
  Object.assign(row, { promisedDate: null, lateDays: 2 })
  await Vue.nextTick()
  expect(wrapper.get('.pur-var.late').text()).toBe('超需求日 2 天')
  Object.assign(row, { lateDays: 0, promisedDate: '2026-12-15' })
  await Vue.nextTick()
  expect(wrapper.get('.pur-var.risk').text()).toBe('预计晚于需求 3 天')
  Object.assign(row, { qmsManaged: true, manualReconciliation: true, qmsInspectionId: 'original', stage: 'ARRIVED_UNINSPECTED' })
  await Vue.nextTick()
  const recovery = wrapper.get('.pur-ops button')
  expect(recovery.text()).toBe('重新确认入库')
  await recovery.trigger('click')
  expect(wrapper.emitted('arrive')).toHaveLength(1)
})
