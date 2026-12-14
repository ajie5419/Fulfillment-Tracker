// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import * as Vue from 'vue'
import * as calendar from '../../shared/calendar'
import * as production from '../../shared/production'
import * as workbench from '../../shared/workbench'
import { useRequestState } from '../../app/composables/useRequestState'
import { loadComponent } from '../helpers/vue-component'

const cleanups: (() => void)[] = []

function req<T>(data: T) {
  return { data: Vue.ref(data), pending: Vue.ref(false), error: Vue.ref(null), refresh: vi.fn() }
}

const container = Vue.defineComponent({
  props: ['title', 'value', 'label', 'sub'],
  setup: (props, { slots }) => () => Vue.h('div', [
    props.title,
    props.label,
    props.sub,
    slots.default?.(),
    slots.title?.(),
    slots.extra?.(),
    slots.sub?.(),
    slots.value?.(),
  ]),
})

const filterChipsStub = Vue.defineComponent({
  props: ['items'],
  emits: ['clearAll'],
  setup: (props, { emit }) => () => Vue.h('div', { class: 'chips-stub' }, [
    ...(props.items ?? []).map((it: { key: string; text: string; clear: () => void }) =>
      Vue.h('button', { class: 'chip-item', 'data-key': it.key, onClick: it.clear }, it.text)),
    (props.items ?? []).length ? Vue.h('button', { class: 'chip-clear-all', onClick: () => emit('clearAll') }, '清空') : null,
  ]),
})

beforeEach(() => {
  for (const name of ['ref', 'computed', 'reactive', 'watch', 'onMounted', 'onBeforeUnmount', 'nextTick'] as const) {
    vi.stubGlobal(name, Vue[name])
  }
  vi.stubGlobal('definePageMeta', vi.fn())
  vi.stubGlobal('useRequestState', useRequestState)
  vi.stubGlobal('useWorkOrders', async () => req([]))
  vi.stubGlobal('useMe', async () => req({ id: 'u1', isAdmin: false, roles: [], can: {} }))
  vi.stubGlobal('useOneShotQuery', vi.fn())
  vi.stubGlobal('canDo', () => false)
  vi.stubGlobal('dayText', (v: string | null | undefined) => (v ? String(v).slice(0, 10) : ''))
  vi.stubGlobal('apiError', (e: Error) => e.message)
  vi.stubGlobal('DEFAULT_TABLE_PAGE_SIZE', 50)
})

afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn())
  vi.unstubAllGlobals()
})

it('齐套详情将需求日临近条件收进统一筛选标签并支持单独清除', async () => {
  const replace = vi.fn()
  vi.stubGlobal('useRoute', () => ({ query: { dueSoon: '1', incomplete: '1' } }))
  vi.stubGlobal('useRouter', () => ({ replace }))
  vi.stubGlobal('useApiFetch', async () => req({ rows: [], total: 0, stats: { all: 4, incomplete: 2, dueSoon: 1, windowDays: 5, yellowDays: 5, redDays: 2 }, canCreate: false }))
  const component = loadComponent('app/pages/kitting.vue', { '#shared/workbench': workbench })
  const wrapper = mount(Vue.defineComponent({ setup: () => () => Vue.h(Vue.Suspense, null, { default: () => Vue.h(component) }) }), {
    global: {
      plugins: [(app: Vue.App) => Object.assign(app.config.globalProperties, { apiError: (e: unknown) => (e instanceof Error ? e.message : ''), DEFAULT_TABLE_PAGE_SIZE: 50 })],
      stubs: {
        UiSectionCard: container,
        UiStatCard: container,
        UiFilterChips: filterChipsStub,
        AAlert: true,
        AResult: true,
        ASpin: true,
        ASelect: true,
        ACheckbox: true,
        AButton: true,
        ASpace: true,
        ATable: true,
        AEmpty: true,
        UiRefreshButton: true,
        UiHelpTip: true,
        UiRing: true,
        KittingNodeCard: true,
        KittingNodeModal: true,
        KittingShortageTable: true,
      },
    },
  })
  cleanups.push(() => wrapper.unmount())
  await flushPromises()

  expect(wrapper.findAll('.chip-item').map((n) => n.text())).toEqual(['需求日临近'])
  await wrapper.get('[data-key="dueSoon"]').trigger('click')
  await flushPromises()
  expect(wrapper.findAll('.chip-item')).toHaveLength(0)
})

it('项目日历保留合同交期口径并精简缺数量警告文案', async () => {
  vi.stubGlobal('useRoute', () => ({ query: {} }))
  vi.stubGlobal('useRouter', () => ({ replace: vi.fn() }))
  vi.stubGlobal('useApiFetch', async () => req({
    today: '2026-12-14',
    period: { start: '2026-12-01', end: '2026-12-31', label: '12月' },
    summary: { missingQuantity: 2 },
    trend: [
      { period: { start: '2026-12-01', end: '2026-12-31', label: '12月' }, summary: { contractDue: { units: 12, orders: 4 } } },
    ],
    completions: [],
  }))
  const alertStub = Vue.defineComponent({ props: ['message'], setup: (props) => () => Vue.h('div', { class: 'alert-msg' }, props.message) })
  const component = loadComponent('app/pages/calendar.vue', { '#shared/calendar': calendar })
  const wrapper = mount(Vue.defineComponent({ setup: () => () => Vue.h(Vue.Suspense, null, { default: () => Vue.h(component) }) }), {
    global: {
      plugins: [(app: Vue.App) => Object.assign(app.config.globalProperties, { apiError: (e: unknown) => (e instanceof Error ? e.message : '') })],
      stubs: {
        UiStatCard: container,
        ASpin: container,
        AAlert: alertStub,
        AButton: true,
        ASegmented: true,
        UiHelpTip: true,
        UiRefreshButton: true,
        CalendarGrid: true,
        CalendarWeekList: true,
      },
    },
  })
  cleanups.push(() => wrapper.unmount())
  await flushPromises()

  expect(wrapper.text()).toContain('合同交期 · 4 单')
  expect(wrapper.get('.alert-msg').text()).toBe('本月有 2 个工单在 QMS 中数量为 0（显示为 ?），请在 QMS 补全')
})

it('手机生产卡片将地点、日期和负责人合并为单行元信息，减少卡片高度', async () => {
  vi.stubGlobal('useRoute', () => ({ query: { seg: 'ready', mine: '0' } }))
  vi.stubGlobal('useRouter', () => ({ replace: vi.fn() }))
  vi.stubGlobal('useApiFetch', async () => req({
    rows: [{
      stepId: 's1', workOrderNumber: 'WO-10', partName: '主梁', processName: '下料',
      mode: 'SELF', supplierName: '结构班', quantity: 4, doneQty: 0, column: 'ready', status: 'PENDING',
      ownerId: 'u1', ownerName: '王师傅', leaderName: null, overdueDays: 0, startLateDays: 0,
      planStartDate: '2026-12-15', dueDate: '2026-12-18', promisedReturnDate: null, inspectionBatches: [],
    }],
    unroutedParts: 0,
  }))
  const component = loadComponent('app/pages/m/work.vue', { '#shared/production': production })
  const wrapper = mount(Vue.defineComponent({ setup: () => () => Vue.h(Vue.Suspense, null, { default: () => Vue.h(component) }) }), {
    global: {
      plugins: [(app: Vue.App) => Object.assign(app.config.globalProperties, { dayText: (v: string) => v.slice(0, 10) })],
      stubs: {
        MCard: container,
        VanTabs: container,
        VanTag: container,
        VanTab: true,
        VanNavBar: true,
        VanButton: true,
        VanLoading: true,
        VanEmpty: true,
        VanDialog: true,
        VanStepper: true,
        VanRadioGroup: true,
        VanRadio: true,
        VanField: true,
        VanProgress: true,
        OutsourceInspectionStatus: true,
      },
    },
  })
  cleanups.push(() => wrapper.unmount())
  await flushPromises()

  expect(wrapper.findAll('.m-meta')).toHaveLength(1)
  expect(wrapper.get('.m-meta').text()).toContain('王师傅')
  expect(wrapper.get('.m-meta').text()).toContain('结构班')
})

it('异常处理工具栏不再重复放部门下拉，手机齐套页签不含冗余只读字样', () => {
  const risks = readFileSync('app/pages/risks.vue', 'utf8')
  expect(risks).not.toContain('责任部门：全部')
  expect(risks).not.toContain('责任部门：本部门')

  const mKitting = readFileSync('app/pages/m/kitting.vue', 'utf8')
  expect(mKitting).not.toContain('全部节点（只读）')
})
