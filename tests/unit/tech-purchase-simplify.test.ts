// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import * as Vue from 'vue'
import * as drawing from '../../shared/drawing'
import * as mobileTodo from '../../shared/mobile-todo'
import * as purchases from '../../shared/purchases'
import * as workbench from '../../shared/workbench'
import { DRAWING_STATUS_TYPE } from '../../app/composables/useDrawings'
import { useRequestState } from '../../app/composables/useRequestState'
import { loadComponent } from '../helpers/vue-component'

const cleanups: (() => void)[] = []

function req<T>(data: T) {
  return { data: Vue.ref(data), pending: Vue.ref(false), error: Vue.ref(null), refresh: vi.fn() }
}

const container = Vue.defineComponent({
  props: ['title', 'value', 'label', 'count', 'items'],
  setup: (props, { slots }) => () => Vue.h('div', [
    props.title,
    props.value,
    props.label,
    slots.default?.(),
    slots.title?.(),
    slots.extra?.(),
    slots.sub?.(),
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

const filterBtnStub = Vue.defineComponent({
  props: ['count'],
  emits: ['clear'],
  setup: (props, { slots, emit }) => () => Vue.h('div', { class: 'filter-btn-stub', 'data-count': String(props.count ?? 0) }, [
    slots.default?.(),
    Vue.h('button', { class: 'filter-clear', onClick: () => emit('clear') }, '清空筛选'),
  ]),
})

const cellStub = Vue.defineComponent({
  props: ['title', 'value', 'label'],
  setup: (props) => () => Vue.h('div', { class: 'cell-stub', 'data-title': props.title }, `${props.title}:${props.value ?? ''}`),
})

beforeEach(() => {
  for (const name of ['ref', 'computed', 'reactive', 'watch', 'onMounted', 'onBeforeUnmount', 'nextTick'] as const) {
    vi.stubGlobal(name, Vue[name])
  }
  vi.stubGlobal('definePageMeta', vi.fn())
  vi.stubGlobal('useRequestState', useRequestState)
  vi.stubGlobal('useApiRequestFetch', () => vi.fn())
  vi.stubGlobal('useWorkOrders', async () => req([]))
  vi.stubGlobal('useMaster', async () => req({ users: [{ id: 'u1', name: '张工', department: '技术部', businessDept: 'TECH' }] }))
  vi.stubGlobal('useMe', async () => req({ id: 'u1', isAdmin: false, roles: [], can: {} }))
  vi.stubGlobal('useListLayout', () => Vue.ref('board'))
  vi.stubGlobal('canDo', () => false)
  vi.stubGlobal('canDoAny', () => false)
  vi.stubGlobal('dayAfter', () => '2026-12-14')
  vi.stubGlobal('dayText', (v: string | null | undefined) => (v ? String(v).slice(0, 10) : ''))
  vi.stubGlobal('shortDayText', (v: string | null | undefined) => (v ? String(v).slice(5, 10) : ''))
  vi.stubGlobal('timeText', (v: string | null | undefined) => (v ? String(v).slice(0, 16) : ''))
  vi.stubGlobal('qtyText', (r: { quantity?: number; unit?: string | null }) => `${r.quantity ?? 1}${r.unit ?? ''}`)
  vi.stubGlobal('moneyWithUnit', (v: number | null) => (v == null ? '—' : `${v}元`))
  vi.stubGlobal('partsText', (parts: string[]) => parts.join('、'))
  vi.stubGlobal('apiError', (e: Error) => e.message)
  vi.stubGlobal('SPOTLIGHT_MAX_ITEMS', 4)
  vi.stubGlobal('FILTER_DEBOUNCE_MS', 300)
  vi.stubGlobal('DEFAULT_TABLE_PAGE_SIZE', 50)
  vi.stubGlobal('RELEASE_TYPE_TEXT', { DRAWING: '图纸', CHANGE: '设计变更', PROCESS: '工艺文件' })
  vi.stubGlobal('PURCHASE_PROGRESS_TYPE', { 进行中: 'primary', 已到货: 'success' })
  vi.stubGlobal('RECEIPT_STATUS_TEXT', { PENDING: '待签收', SIGNED: '已签收', REJECTED: '已拒收' })
  vi.stubGlobal('DELAY_REASON_OPTIONS', [])
})

afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn())
  vi.unstubAllGlobals()
})

it('设计任务将技术分组、类型、负责人收进筛选面板，并支持通过已选标签单独清除', async () => {
  const replace = vi.fn()
  vi.stubGlobal('useRoute', () => ({ query: { techGroup: 'CRANE', typeFilter: 'DRAWING', owner: 'u1' } }))
  vi.stubGlobal('useRouter', () => ({ replace }))
  vi.stubGlobal('useAsyncData', async () => req({ rows: [], total: 0, stats: { pending: 1, drawn: 0, customerPending: 0, done: 0, cancelled: 0, dueThisWeek: 0, overdue: 0 } }))
  vi.stubGlobal('useApiFetch', async () => req({ week: { monday: '2026-12-14', sunday: '2026-12-20' }, rows: [] }))
  const component = loadComponent('app/pages/drawings.vue', { '#shared/workbench': workbench, '#shared/drawing': drawing })
  const wrapper = mount(Vue.defineComponent({ setup: () => () => Vue.h(Vue.Suspense, null, { default: () => Vue.h(component) }) }), {
    global: {
      plugins: [(app: Vue.App) => Object.assign(app.config.globalProperties, { apiError: (e: unknown) => (e instanceof Error ? e.message : ''), canDo: () => false })],
      stubs: {
        UiSectionCard: container,
        UiStatCard: container,
        UiFilterButton: filterBtnStub,
        UiFilterChips: filterChipsStub,
        ATabs: container,
        ATabPane: container,
        AAlert: true,
        AResult: true,
        ASpin: true,
        ASelect: true,
        ASegmented: true,
        AInputSearch: true,
        AButton: true,
        ASpace: true,
        ATable: true,
        AEmpty: true,
        AModal: true,
        AForm: true,
        AFormItem: true,
        ATextarea: true,
        UiRefreshButton: true,
        UiHelpTip: true,
        UiDatePicker: true,
        DrawingKanbanBoard: true,
        DrawingEditModal: true,
        ReleaseCreateModal: true,
      },
    },
  })
  cleanups.push(() => wrapper.unmount())
  await flushPromises()

  expect(wrapper.get('.filter-btn-stub').attributes('data-count')).toBe('3')
  expect(wrapper.findAll('.chip-item').map((n) => n.text())).toEqual(['分组：起重机技术', '类型：图纸设计', '负责人：张工'])

  await wrapper.get('[data-key="ownerId"]').trigger('click')
  await flushPromises()
  expect(wrapper.get('.filter-btn-stub').attributes('data-count')).toBe('2')
  expect(wrapper.findAll('.chip-item').map((n) => n.text())).toEqual(['分组：起重机技术', '类型：图纸设计'])
})

it('发放签收将类型与进度收进筛选面板，并支持通过已选标签单独清除', async () => {
  const replace = vi.fn()
  vi.stubGlobal('useRoute', () => ({ query: { type: 'CHANGE', progress: 'REJECTED' } }))
  vi.stubGlobal('useRouter', () => ({ replace }))
  vi.stubGlobal('useApiFetch', async (url: string) => (url === '/api/releases/stats' ? req({ all: 5, pending: 2, rejected: 1, minePending: 1 }) : req([])))
  const component = loadComponent('app/pages/releases.vue', { '#shared/workbench': workbench })
  const wrapper = mount(Vue.defineComponent({ setup: () => () => Vue.h(Vue.Suspense, null, { default: () => Vue.h(component) }) }), {
    global: {
      plugins: [(app: Vue.App) => Object.assign(app.config.globalProperties, { apiError: (e: unknown) => (e instanceof Error ? e.message : ''), canDo: () => false })],
      stubs: {
        UiSectionCard: container,
        UiStatCard: container,
        UiFilterButton: filterBtnStub,
        UiFilterChips: filterChipsStub,
        AAlert: true,
        AResult: true,
        ASpin: true,
        ASelect: true,
        ASegmented: true,
        AButton: true,
        AEmpty: true,
        UiRefreshButton: true,
        ReleaseCreateModal: true,
        ReleaseDrawer: true,
      },
    },
  })
  cleanups.push(() => wrapper.unmount())
  await flushPromises()

  expect(wrapper.get('.filter-btn-stub').attributes('data-count')).toBe('2')
  expect(wrapper.findAll('.chip-item').map((n) => n.text())).toEqual(['类型：设计变更', '进度：有拒收'])

  await wrapper.get('[data-key="type"]').trigger('click')
  await flushPromises()
  expect(wrapper.get('.filter-btn-stub').attributes('data-count')).toBe('1')
  expect(wrapper.findAll('.chip-item').map((n) => n.text())).toEqual(['进度：有拒收'])
})

it('手机设计任务无关联工件时不重复显示“未关联工件”文案', async () => {
  const row = {
    id: 'd1', workOrderNumber: 'WO-1', componentName: '电气原理图', status: 'PENDING', planDate: '2026-12-20',
    drawnDate: null, parts: [], overdue: false,
    presentation: drawing.drawingPresentation({
      status: 'PENDING', planDate: '2026-12-20', drawnDate: null, released: false,
      needsCustomerConfirm: false, customerPlanDate: null, customerConfirmedDate: null, alertLevel: null,
    }, '2026-12-14'),
    permissions: { markDrawn: true, undoDrawn: false, confirm: false, release: false },
  }
  vi.stubGlobal('useRoute', () => ({ query: {} }))
  vi.stubGlobal('useRouter', () => ({ replace: vi.fn() }))
  vi.stubGlobal('useApiFetch', async () => req({ rows: [row], total: 1, stats: { pending: 1, drawn: 0, customerPending: 0, overdue: 0, dueThisWeek: 1 } }))
  const component = loadComponent('app/pages/m/drawings.vue', { '#shared/mobile-todo': mobileTodo })
  const wrapper = mount(Vue.defineComponent({ setup: () => () => Vue.h(Vue.Suspense, null, { default: () => Vue.h(component) }) }), {
    global: {
      plugins: [(app: Vue.App) => Object.assign(app.config.globalProperties, { DRAWING_STATUS_TYPE, dayText: (v: string) => v.slice(0, 10), partsText: (parts: string[]) => parts.join('、') })],
      stubs: { MCard: container, VanTabs: container, VanTag: container, VanTab: true, VanNavBar: true, VanButton: true, VanLoading: true, VanEmpty: true, UiStatusIcon: true },
    },
  })
  cleanups.push(() => wrapper.unmount())
  await flushPromises()

  expect(wrapper.text()).toContain('文档 / 原理图')
  expect(wrapper.text()).not.toContain('未关联工件')
})

it('手机到货详情明细区不重复顶部摘要中的需求日、承诺日和进度', async () => {
  vi.stubGlobal('useRoute', () => ({ query: { id: 'p1' } }))
  vi.stubGlobal('fetchPurchase', async () => ({
    id: 'p1', workOrderNumber: 'WO-9', projectName: '示例项目', customerName: '示例客户',
    materialName: '液压阀组', spec: 'DN25', quantity: 2, unit: '套', supplierName: '华液',
    needDate: '2026-12-20', promisedDate: '2026-12-18', arrivedDate: null, status: 'OPEN',
    progressText: '进行中', lateDays: 0, blockedByPayment: false, delayReason: null, delayReasonText: null,
    delayNote: null, ownerText: '李采购', partName: null, payments: [], arrivalSource: null, arrivedByName: null,
  }))
  const component = loadComponent('app/pages/m/arrival.vue', { '#shared/purchases': purchases })
  const wrapper = mount(Vue.defineComponent({ setup: () => () => Vue.h(Vue.Suspense, null, { default: () => Vue.h(component) }) }), {
    global: {
      plugins: [(app: Vue.App) => Object.assign(app.config.globalProperties, {
        PURCHASE_PROGRESS_TYPE: { 进行中: 'primary' },
        DELAY_REASON_OPTIONS: [],
        canDo: () => true,
        dayText: (v: string) => v.slice(0, 10),
        qtyText: (r: { quantity: number; unit: string }) => `${r.quantity}${r.unit}`,
        moneyWithUnit: (v: number) => `${v}元`,
      })],
      stubs: {
        VanCellGroup: container,
        VanCell: cellStub,
        VanTag: container,
        VanNavBar: true,
        VanLoading: true,
        VanEmpty: true,
        VanButton: true,
        VanDialog: true,
        VanField: true,
        VanRadioGroup: true,
        VanRadio: true,
        UiStatusIcon: true,
      },
    },
  })
  cleanups.push(() => wrapper.unmount())
  await flushPromises()

  const titles = wrapper.findAll('.cell-stub').map((n) => n.attributes('data-title'))
  expect(titles).toEqual(['规格型号', '数量', '供应商', '项目 / 客户', '采购负责人'])
  expect(titles).not.toContain('需求日')
  expect(titles).not.toContain('承诺到货日')
  expect(titles).not.toContain('进度')
})

it('手机签收详情明细区不重复顶部签收进度且无版本号时不占行', async () => {
  vi.stubGlobal('useRoute', () => ({ query: { id: 'r1' } }))
  vi.stubGlobal('fetchRelease', async () => ({
    id: 'r1', releaseNo: 'REL-001', type: 'DRAWING', typeText: '图纸', version: null,
    workOrderNumber: 'WO-9', projectName: '示例项目', customerName: null,
    description: '主梁图纸发放', issuerName: '张工', createdAt: '2026-12-14T08:00:00Z',
    status: 'ACTIVE', counts: { SIGNED: 1, PENDING: 1, REJECTED: 0 },
    receipts: [{ id: 'rc1' }, { id: 'rc2' }], myReceipt: null,
    bomFile: null, parts: [], attachments: [], change: null,
    permissions: { sign: false, confirmChange: false },
  }))
  const component = loadComponent('app/pages/m/release.vue', {})
  const wrapper = mount(Vue.defineComponent({ setup: () => () => Vue.h(Vue.Suspense, null, { default: () => Vue.h(component) }) }), {
    global: {
      plugins: [(app: Vue.App) => Object.assign(app.config.globalProperties, {
        RECEIPT_STATUS_TEXT: { PENDING: '待签收', SIGNED: '已签收', REJECTED: '已拒收' },
        timeText: (v: string) => v.slice(0, 16),
        partsText: (parts: string[]) => parts.join('、'),
        sizeText: (n: number) => `${n}B`,
        isImage: () => false,
      })],
      stubs: {
        VanCellGroup: container,
        VanCell: cellStub,
        VanTag: container,
        VanProgress: true,
        VanNavBar: true,
        VanLoading: true,
        VanEmpty: true,
        VanButton: true,
        VanDialog: true,
        VanField: true,
        VanImage: true,
        UiStatusIcon: true,
      },
    },
  })
  cleanups.push(() => wrapper.unmount())
  await flushPromises()

  const titles = wrapper.findAll('.cell-stub').map((n) => n.attributes('data-title'))
  expect(titles).toEqual(['工单', '发放人'])
  expect(titles).not.toContain('版本号')
  expect(titles).not.toContain('签收进度')
})
