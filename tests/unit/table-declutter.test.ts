// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import * as Vue from 'vue'
import * as dates from '../../shared/dates'
import * as workbench from '../../shared/workbench'
import { loadComponent } from '../helpers/vue-component'

const cleanups: (() => void)[] = []

function req<T>(data: T) {
  return { data: Vue.ref(data), pending: Vue.ref(false), error: Vue.ref(null), refresh: vi.fn() }
}

const container = Vue.defineComponent({
  props: ['title', 'value', 'label'],
  setup: (props, { slots }) => () => Vue.h('div', [props.title, slots.default?.(), slots.title?.(), slots.extra?.()]),
})

const tableStub = Vue.defineComponent({
  props: ['columns', 'dataSource'],
  setup: (props, { slots }) => () => Vue.h('div', {
    class: 'table-stub',
    'data-cols': (props.columns as { key: string }[]).map((c) => c.key).join(','),
  }, (props.dataSource as Record<string, unknown>[]).map((record) =>
    Vue.h('div', { class: 'trow' }, (props.columns as { key: string }[]).map((column) =>
      Vue.h('div', { class: `cell-${column.key}` }, slots.bodyCell?.({ column, record })),
    )),
  )),
})

const buttonStub = Vue.defineComponent({
  props: ['type'],
  setup: (props, { slots }) => () => Vue.h('button', { 'data-btn-type': props.type ?? 'default' }, slots.default?.()),
})

const dropdownStub = Vue.defineComponent({
  setup: (_, { slots }) => () => Vue.h('div', { class: 'dropdown-stub' }, [slots.default?.(), slots.overlay?.()]),
})

beforeEach(() => {
  for (const name of ['ref', 'computed', 'reactive', 'watch', 'onMounted', 'onBeforeUnmount', 'nextTick'] as const) {
    vi.stubGlobal(name, Vue[name])
  }
  vi.stubGlobal('useRoute', () => ({ query: {} }))
  vi.stubGlobal('useRouter', () => ({ replace: vi.fn() }))
  vi.stubGlobal('useWorkOrders', async () => req([]))
  vi.stubGlobal('useMe', async () => req({ id: 'u1', isAdmin: true, roles: ['FINANCE'], can: {} }))
  vi.stubGlobal('useListLayout', () => Vue.ref('group'))
  vi.stubGlobal('canDoAny', () => false)
  vi.stubGlobal('dayText', (v: string | null | undefined) => (v ? String(v).slice(0, 10) : ''))
  vi.stubGlobal('moneyText', (v: number | null) => (v == null ? '—' : `${v.toFixed(2)}`))
  vi.stubGlobal('moneyWithUnit', (v: number | null) => (v == null ? '—' : `${v}元`))
  vi.stubGlobal('apiError', (e: Error) => e.message)
  vi.stubGlobal('LAYOUT_OPTIONS', [])
  vi.stubGlobal('DEFAULT_TABLE_PAGE_SIZE', 50)
  vi.stubGlobal('PAYMENT_STATUS_COLOR', { PENDING: 'orange', ON_HOLD: 'gold', PAID: 'green' })
  vi.stubGlobal('PAYMENT_STATUS_TEXT', { PENDING: '待付', ON_HOLD: '暂缓', PAID: '已付' })
})

afterEach(() => {
  cleanups.splice(0).forEach((fn) => fn())
  vi.unstubAllGlobals()
})

it('付款申请分组表精简为 5 列，隐藏长串内部编号且次要操作收进更多菜单', async () => {
  const row = {
    id: 'pay1',
    paymentNo: 'cmx766kci001ov2dgltj0uz3y',
    workOrderNumber: 'WO-100',
    workOrderDeleted: false,
    kind: 'PREPAY',
    kindText: '预付款',
    blocksDelivery: true,
    suppliers: ['工装外协厂（甲骨文测试）'],
    nearestNeedDate: '2026-12-07',
    amount: 1200,
    requestDate: '2026-12-03',
    requesterName: '张采购',
    status: 'PENDING',
    statusText: '待付',
    statusByName: null,
    statusAt: null,
    financeNote: null,
    note: '快换压紧器预付款',
    lines: [{ id: 'l1', materialName: '快换压紧器', spec: '总装用·两套共 4 件', progressText: '延误到货' }],
    permissions: { setStatus: true, delete: true },
  }
  vi.stubGlobal('useApiFetch', async (url: string) =>
    url === '/api/payments/stats' ? req({ pending: 1, blockingUnpaid: 1, onHold: 0, paid: 0 }) : req([row]),
  )
  const component = loadComponent('app/pages/payments.vue', { '#shared/workbench': workbench, '#shared/dates': dates })
  const wrapper = mount(Vue.defineComponent({ setup: () => () => Vue.h(Vue.Suspense, null, { default: () => Vue.h(component) }) }), {
    global: {
      plugins: [(app: Vue.App) => Object.assign(app.config.globalProperties, {
        PAYMENT_STATUS_COLOR: { PENDING: 'orange', ON_HOLD: 'gold', PAID: 'green' },
        PAYMENT_STATUS_TEXT: { PENDING: '待付', ON_HOLD: '暂缓', PAID: '已付' },
        LAYOUT_OPTIONS: [],
        DEFAULT_TABLE_PAGE_SIZE: 50,
        canDoAny: () => false,
        dayText: (v: string | null) => (v ? v.slice(0, 10) : ''),
        moneyText: (v: number | null) => (v == null ? '—' : v.toFixed(2)),
        moneyWithUnit: (v: number | null) => (v == null ? '—' : `${v}元`),
      })],
      stubs: {
        UiSectionCard: container,
        UiStatCard: container,
        UiFilterChips: true,
        UiWoGroupHead: true,
        UiRefreshButton: true,
        UiStatusTag: container,
        ATable: tableStub,
        AButton: buttonStub,
        ADropdown: dropdownStub,
        AMenu: container,
        AMenuItem: container,
        ATag: container,
        ASegmented: true,
        ASelect: true,
        ASpin: true,
        AEmpty: true,
        AResult: true,
        AModal: true,
        AInput: true,
        NuxtLink: container,
        PaymentCreateModal: true,
      },
    },
  })
  cleanups.push(() => wrapper.unmount())
  await flushPromises()

  expect(wrapper.get('.table-stub').attributes('data-cols')).toBe('lines,need,amount,status,actions')
  expect(wrapper.get('.cell-lines').text()).toContain('快换压紧器')
  expect(wrapper.get('.cell-lines').text()).toContain('工装外协厂（甲骨文测试）')
  expect(wrapper.get('.cell-lines').text()).not.toContain('cmx766kci001ov2dgltj0uz3y')

  const actionButtons = wrapper.get('.cell-actions').findAll('button')
  expect(actionButtons.map((b) => b.text())).toEqual(['标记已付', '···'])
  expect(actionButtons[0]!.attributes('data-btn-type')).toBe('default')
})

it('设计任务、齐套、生产调度与外协管理均已完成列精简与紧凑布局', () => {
  const drawings = readFileSync('app/pages/drawings.vue', 'utf8')
  expect(drawings).not.toContain("{ title: '所属节点', key: 'planNode'")
  expect(drawings).toContain('primaryDrawingAction(')

  const kitting = readFileSync('app/pages/kitting.vue', 'utf8')
  expect(kitting).not.toContain("{ title: '预警', key: 'alert'")
  expect(kitting).not.toContain("{ title: '总计划节点', key: 'planNode'")

  const production = readFileSync('app/pages/production.vue', 'utf8')
  expect(production).not.toContain("{ title: '数量', key: 'qty'")

  const outsource = readFileSync('app/pages/outsource.vue', 'utf8')
  expect(outsource).toContain('class="week-strip"')
  expect(outsource).not.toContain('<template #title>本周承诺返厂</template>')
})
