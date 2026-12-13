// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import * as Vue from 'vue'
import * as workbench from '../../shared/workbench'
import * as panorama from '../../shared/panorama'
import { loadComponent } from '../helpers/vue-component'

const wrappers: { unmount: () => void }[] = []
beforeEach(() => {
  for (const name of ['ref', 'computed', 'watch'] as const) vi.stubGlobal(name, Vue[name])
  vi.stubGlobal('definePageMeta', vi.fn())
})
afterEach(() => {
  wrappers.splice(0).forEach(wrapper => wrapper.unmount())
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const container = Vue.defineComponent({ setup: (_, { slots }) => () => Vue.h('div', slots.default?.()) })
function render(component: Vue.Component, stubs = {}) {
  const wrapper = mount(Vue.defineComponent({ setup: () => () => Vue.h(Vue.Suspense, null, { default: () => Vue.h(component) }) }), { global: { stubs } })
  wrappers.push(wrapper)
  return wrapper
}

describe('全景旧路由及手机总览导航', () => {
  it.each([false, true])('旧路由真实页面执行 replace 跳转而不漏参数 mobile=%s', async mobile => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(mobile ? 'iPhone Mobile' : 'Desktop')
    const route = { query: { manager: '', metric: 'abnormal', productLine: 'A / 中文', closed: '1' }, hash: '#list' }
    const navigate = vi.fn()
    vi.stubGlobal('useRoute', () => route)
    vi.stubGlobal('navigateTo', navigate)
    render(loadComponent('app/pages/panorama.vue', { '#shared/panorama': panorama }))
    await flushPromises()
    expect(navigate).toHaveBeenCalledWith({ path: mobile ? '/m/board' : '/board', query: { ...route.query, view: 'tracking' }, hash: '#list' }, { replace: true })
  })

  it.each(['orders', 'panorama', 'board'])('手机旧入口 %s 直接进入目录', async view => {
    vi.stubGlobal('useRoute', () => ({ query: { view } }))
    const directory = Vue.defineComponent({ props: { mobile: Boolean }, setup: p => () => Vue.h('p', p.mobile ? '手机工单目录' : '') })
    const wrapper = render(loadComponent('app/pages/m/board.vue'), { VanNavBar: container, BoardWeekly: true, BoardFollowJournal: true, BoardFollowUp: true, BoardOrderDirectory: directory })
    await flushPromises()
    expect(wrapper.text()).toContain('手机工单目录')
    expect(wrapper.text()).not.toMatch(/全盘统计|风险工单/)
  })

  it.each([false, true])('桌面旧链接回到目录，驾驶舱仍按权限展示 canOverview=%s', async canOverview => {
    const route = Vue.reactive({ query: { view: 'panorama', manager: '' }, hash: '' })
    const replace = vi.fn(async (location: any) => { Object.assign(route.query, location.query) })
    vi.stubGlobal('useRoute', () => route)
    vi.stubGlobal('useRouter', () => ({ replace }))
    vi.stubGlobal('useMe', async () => ({ data: Vue.ref({ can: { overview: canOverview } }) }))
    vi.stubGlobal('navigateTo', vi.fn())
    vi.stubGlobal('useApiFetch', async (url: string) => ({ data: Vue.ref(url === '/api/work-orders' ? [] : { rows: [], summary: {}, sourceByDept: [], syncErrors: [], syncConfigured: false }), refresh: vi.fn(), pending: Vue.ref(false), error: Vue.ref(null) }))
    const segmented = Vue.defineComponent({ props: ['options'], emits: ['change'], setup: (props, { emit }) => () => Vue.h('div', props.options.map((option: any) => Vue.h('button', { onClick: () => emit('change', option.value) }, option.label))) })
    const component = loadComponent('app/pages/board.vue', { '#shared/status': await import('../../shared/status'), '#shared/board-cockpit': await import('../../shared/board-cockpit') })
    const wrapper = render(component, { ASegmented: segmented, BoardSyncNotice: container, BoardWeekly: true, BoardFollowJournal: true, BoardFollowUp: true, BoardOrderDirectory: Vue.defineComponent({ setup: () => () => Vue.h('p', '工单目录') }), BoardCockpit: Vue.defineComponent({ setup: () => () => Vue.h('p', '管理区域') }), UiRefreshButton: container, AButton: container, AResult: container, AEmpty: container, ASwitch: container, ASelect: container, UiStatCard: container, UiColumnChart: container, UiSectionCard: container, WorkOrderCreate: container, UiHelpTip: container })
    await flushPromises()
    expect(wrapper.text()).not.toMatch(/全盘统计|风险工单|今天盯什么/)
    expect(wrapper.text()).toContain('工单目录')
  })

  it('手机异常下钻、切页签、打开抽屉均保留工单和返回条件，scope 仍交由原接口', async () => {
    const me = Vue.ref({ pmOf: [] as string[] })
    vi.stubGlobal('useMe', async () => ({ data: me }))
    const route = Vue.reactive({ query: { tab: 'all', workOrderNumber: 'WO-01', returnTo: '/m/board?view=orders&metric=abnormal', id: undefined as string | undefined } })
    const replace = vi.fn(async (location: any) => { Object.assign(route.query, location.query) })
    let requestQuery: Vue.ComputedRef<any> | undefined
    vi.stubGlobal('useRoute', () => route)
    vi.stubGlobal('useRouter', () => ({ replace }))
    vi.stubGlobal('useApiRequestFetch', () => vi.fn())
    vi.stubGlobal('useApiFetch', async (url: string, options: any) => {
      expect(url).toBe('/api/issues')
      requestQuery = options.query
      return { data: Vue.ref([]), pending: Vue.ref(false), error: Vue.ref(null), refresh: vi.fn() }
    })
    vi.stubGlobal('useAsyncData', async () => ({ data: Vue.ref(null), pending: Vue.ref(false), error: Vue.ref(null), refresh: vi.fn() }))
    const tabs = Vue.defineComponent({ emits: ['update:active'], setup: (_, { emit, slots }) => () => Vue.h('div', [Vue.h('button', { onClick: () => emit('update:active', 'responsible') }, '我负责'), slots.default?.()]) })
    const wrapper = render(loadComponent('app/pages/m/issues.vue', { '#shared/workbench': workbench, '#shared/mobile-todo': {} }), { VanNavBar: container, VanButton: container, VanTabs: tabs, VanTab: container, VanCell: container, VanEmpty: container, VanPopup: container, VanDialog: container, VanField: container })
    await flushPromises()
    expect(requestQuery!.value).toEqual({ mine: undefined, status: 'UNCLOSED', dept: '0', workOrderNumber: 'WO-01' })
    await wrapper.find('button').trigger('click')
    await flushPromises()
    expect(requestQuery!.value.mine).toBe('responsible')
    expect(replace).toHaveBeenLastCalledWith({ query: expect.objectContaining({ workOrderNumber: 'WO-01', returnTo: route.query.returnTo }) })
    route.query.workOrderNumber = 'WO-02'
    route.query.id = 'issue-2'
    await flushPromises()
    expect(requestQuery!.value.workOrderNumber).toBe('WO-02')
    Reflect.deleteProperty(route.query, 'tab')
    expect(requestQuery!.value.mine).toBe('todo')
    me.value.pmOf.push('WO-02')
    expect(requestQuery!.value.mine).toBeUndefined()
    expect(replace).toHaveBeenLastCalledWith({ query: expect.objectContaining({ workOrderNumber: 'WO-02', id: 'issue-2', returnTo: route.query.returnTo }) })
  })
})
