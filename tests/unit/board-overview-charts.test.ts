// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import * as Vue from 'vue'
import * as boardCharts from '../../shared/board-charts'
import * as lifecycle from '../../shared/lifecycle'
import * as boardDirectory from '../../shared/board-directory'
import * as plan from '../../shared/plan'
import { loadComponent } from '../helpers/vue-component'

const NuxtLinkStub = Vue.defineComponent({
  props: { to: { type: [String, Object], required: false } },
  setup(props, { slots, attrs }) {
    return () => Vue.h('a', { ...attrs, href: typeof props.to === 'string' ? props.to : JSON.stringify(props.to) }, slots.default?.())
  },
})

const SectionCardStub = Vue.defineComponent({
  props: ['title', 'padding'],
  setup(props, { slots }) {
    return () => Vue.h('section', { class: 'section-card' }, [
      Vue.h('header', [slots.title ? slots.title() : props.title, slots.extra?.()]),
      Vue.h('div', slots.default?.()),
    ])
  },
})

const wrappers: { unmount: () => void }[] = []

beforeEach(() => {
  for (const key of ['ref', 'computed', 'reactive', 'watch', 'onBeforeUnmount', 'nextTick'] as const) {
    vi.stubGlobal(key, Vue[key])
  }
})

afterEach(() => {
  wrappers.splice(0).forEach((w) => w.unmount())
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function makeNode(overrides: Partial<boardCharts.ProgressNodeSample> = {}): boardCharts.ProgressNodeSample {
  return { childCount: 0, taskCount: 0, done: false, source: false, upstream: false, ...overrides }
}

describe('项目总览图表统计口径（shared/board-charts）', () => {
  it('按未完成任务数从高到低排列项目，并按任务状态精确统计数量和占比', () => {
    // 乙项目在输入顺序中排在前面，但未完成数 3 < 甲项目 8；总计 20 项任务中 9 项已完成（45%）
    const charts = boardCharts.buildBoardCharts([
      {
        workOrderNumber: 'WO-B',
        projectName: '乙项目',
        published: true,
        page: 1,
        nodes: [
          ...Array.from({ length: 7 }, () => makeNode({ done: true })),
          ...Array.from({ length: 3 }, () => makeNode({ done: false })),
        ],
      },
      {
        workOrderNumber: 'WO-A',
        projectName: '甲项目',
        published: true,
        page: 2,
        nodes: [
          // 父汇总节点（有子节点且无直接挂靠任务），应与 BoardOrderPlan 现有卡片一致不计入
          makeNode({ childCount: 2, taskCount: 0, done: false }),
          ...Array.from({ length: 2 }, () => makeNode({ done: true })),
          ...Array.from({ length: 5 }, () => makeNode({ done: false })),
          ...Array.from({ length: 2 }, () => makeNode({ done: false, source: true })),
          makeNode({ done: false, upstream: true }),
        ],
      },
    ])

    expect(charts.unfinishedProjects.map((p) => [p.projectName, p.unfinished])).toEqual([
      ['甲项目', 8],
      ['乙项目', 3],
    ])
    expect(charts.totalTasks).toBe(20)
    expect(charts.doneTasks).toBe(9)
    expect(charts.unfinishedTasks).toBe(11)
    expect(charts.statusBreakdown).toEqual([
      { status: 'DONE', label: '已完成', tone: 'done', count: 9 },
      { status: 'ON_TRACK', label: '按计划', tone: 'primary', count: 8 },
      { status: 'SOURCE', label: '源头延误', tone: 'late', count: 2 },
      { status: 'UPSTREAM', label: '受上游影响', tone: 'upstream', count: 1 },
    ])
    const doneRow = charts.statusBreakdown[0]!
    expect(boardCharts.formatTaskStatusShare(doneRow.label, doneRow.count, charts.totalTasks)).toBe('已完成 9 项，占 45%')
  })

  it('直接挂靠任务的父节点计入统计，草稿节点归为草稿且不伪造完成', () => {
    const charts = boardCharts.buildBoardCharts([
      {
        workOrderNumber: 'WO-DRAFT',
        projectName: '草稿项目',
        published: false,
        page: 1,
        nodes: [
          makeNode({ childCount: 1, taskCount: 1, done: false }),
          makeNode({ childCount: 0, taskCount: 0, done: false }),
        ],
      },
    ])
    expect(charts.totalTasks).toBe(2)
    expect(charts.doneTasks).toBe(0)
    expect(charts.unfinishedProjects[0]?.unfinished).toBe(2)
    expect(charts.statusBreakdown).toEqual([
      { status: 'DONE', label: '已完成', tone: 'done', count: 0 },
      { status: 'DRAFT', label: '草稿', tone: 'none', count: 2 },
    ])
  })

  it('筛选结果为空时返回空统计集合', () => {
    expect(boardCharts.buildBoardCharts([])).toEqual({
      unfinishedProjects: [],
      unfinishedProjectCount: 0,
      totalTasks: 0,
      doneTasks: 0,
      unfinishedTasks: 0,
      statusBreakdown: [],
    })
  })
})

describe('BoardOverviewCharts 与项目总览筛选联动', () => {
  function mountCharts(props: Record<string, unknown>) {
    const ColumnChart = loadComponent('app/components/ui/ColumnChart.vue', { '#components': { NuxtLink: NuxtLinkStub } })
    const Donut = loadComponent('app/components/ui/Donut.vue', {
      '#components': { NuxtLink: NuxtLinkStub },
      '#shared/board-charts': boardCharts,
    })
    const OverviewCharts = loadComponent('app/components/BoardOverviewCharts.vue', {
      '#shared/board-charts': boardCharts,
    })
    const wrapper = mount(OverviewCharts, {
      props,
      global: {
        components: { UiColumnChart: ColumnChart, UiDonut: Donut },
        stubs: { UiSectionCard: SectionCardStub, UiHelpTip: true },
      },
    })
    wrappers.push(wrapper)
    return wrapper
  }

  it('渲染柱状图排序与数量、饼图“已完成 9 项，占 45%”', () => {
    const charts = boardCharts.buildBoardCharts([
      {
        workOrderNumber: 'WO-B',
        projectName: '乙项目',
        published: true,
        page: 1,
        nodes: [
          ...Array.from({ length: 7 }, () => makeNode({ done: true })),
          ...Array.from({ length: 3 }, () => makeNode({ done: false })),
        ],
      },
      {
        workOrderNumber: 'WO-A',
        projectName: '甲项目',
        published: true,
        page: 1,
        nodes: [
          ...Array.from({ length: 2 }, () => makeNode({ done: true })),
          ...Array.from({ length: 8 }, () => makeNode({ done: false })),
        ],
      },
    ])
    const wrapper = mountCharts({ charts, ready: true, error: null })
    const colLabels = wrapper.findAll('.ft-col-chart .label').map((n) => n.text())
    const colNums = wrapper.findAll('.ft-col-chart .num').map((n) => n.text())
    expect(colLabels).toEqual(['甲项目', '乙项目'])
    expect(colNums).toEqual(['8', '3'])

    const legendTexts = wrapper.findAll('.ft-donut .legend .item').map((n) => n.text().replace(/\s+/g, ' ').trim())
    expect(legendTexts[0]).toBe('已完成 9 项，占 45%')
    expect(legendTexts[1]).toBe('按计划 11 项，占 55%')
  })

  it('筛选结果为空时两张图均显示“暂无数据”，请求失败时显示错误而非空状态', async () => {
    const emptyWrapper = mountCharts({ charts: boardCharts.buildBoardCharts([]), ready: true, error: null })
    expect(emptyWrapper.findAll('.chart-state').map((n) => n.text())).toEqual(['暂无数据', '暂无数据'])

    const errWrapper = mountCharts({ charts: null, ready: false, error: new Error('offline') })
    expect(errWrapper.text()).toContain('图表加载失败')
    expect(errWrapper.text()).not.toContain('暂无数据')
    await errWrapper.find('.retry-btn').trigger('click')
    expect(errWrapper.emitted('retry')).toHaveLength(1)
  })

  it('页面筛选条件变化时两张图随接口结果同步更新，空筛选展示“暂无数据”', async () => {
    const route = Vue.reactive<{ path: string; query: Record<string, string | undefined>; hash: string }>({
      path: '/board',
      query: {},
      hash: '',
    })
    const router = {
      replace: vi.fn(async (loc: { query: Record<string, string | undefined> }) => {
        for (const key of Object.keys(route.query)) delete route.query[key]
        for (const [k, v] of Object.entries(loc.query)) if (v !== undefined) route.query[k] = v
      }),
      push: vi.fn(),
    }
    const allCharts = boardCharts.buildBoardCharts([
      {
        workOrderNumber: 'WO-B',
        projectName: '乙项目',
        published: true,
        page: 1,
        nodes: [
          ...Array.from({ length: 7 }, () => makeNode({ done: true })),
          ...Array.from({ length: 3 }, () => makeNode({ done: false })),
        ],
      },
      {
        workOrderNumber: 'WO-A',
        projectName: '甲项目',
        published: true,
        page: 1,
        nodes: [
          ...Array.from({ length: 2 }, () => makeNode({ done: true })),
          ...Array.from({ length: 8 }, () => makeNode({ done: false })),
        ],
      },
    ])
    const lateCharts = boardCharts.buildBoardCharts([
      {
        workOrderNumber: 'WO-A',
        projectName: '甲项目',
        published: true,
        page: 1,
        nodes: [
          makeNode({ done: true }),
          makeNode({ done: false, source: true }),
          makeNode({ done: false, source: true }),
          makeNode({ done: false, source: true }),
        ],
      },
    ])
    const emptyCharts = boardCharts.buildBoardCharts([])

    vi.stubGlobal('useRoute', () => route)
    vi.stubGlobal('useRouter', () => router)
    vi.stubGlobal('apiError', (e: Error) => e.message)
    vi.stubGlobal('useApiFetch', (_url: string, opts: { query: Vue.ComputedRef<{ page: number; delivery: string; mine: string; q: string }> }) => {
      const data = Vue.computed(() => {
        const q = opts.query.value
        if (q.mine === '1') return { rows: [], page: 1, pageSize: 12, total: 0, available: 2, charts: emptyCharts }
        if (q.delivery === 'late') {
          return {
            rows: [{ workOrderNumber: 'WO-A', projectName: '甲项目', customerName: '客户A', delayDays: 3, expectedDelivery: '2026-12-20', status: 'PUBLISHED', review: false, dueSoon: false }],
            page: 1,
            pageSize: 12,
            total: 1,
            available: 2,
            charts: lateCharts,
          }
        }
        return {
          rows: [
            { workOrderNumber: 'WO-B', projectName: '乙项目', customerName: '客户B', delayDays: 0, expectedDelivery: '2026-12-15', status: 'PUBLISHED', review: false, dueSoon: false },
            { workOrderNumber: 'WO-A', projectName: '甲项目', customerName: '客户A', delayDays: 3, expectedDelivery: '2026-12-20', status: 'PUBLISHED', review: false, dueSoon: false },
          ],
          page: 1,
          pageSize: 12,
          total: 2,
          available: 2,
          totals: [{ key: 'WORKING', projects: 2, units: 5 }, { key: 'ALL', projects: 10, units: 14 }],
          focus: { workOrderNumber: 'WO-A', projectName: '甲项目', late: true, delayDays: 3, page: 1 },
          riskCount: 1,
          charts: allCharts,
        }
      })
      return { data, status: Vue.ref('success'), error: Vue.ref(null), refresh: vi.fn() }
    })

    const ColumnChart = loadComponent('app/components/ui/ColumnChart.vue', { '#components': { NuxtLink: NuxtLinkStub } })
    const Donut = loadComponent('app/components/ui/Donut.vue', { '#components': { NuxtLink: NuxtLinkStub }, '#shared/board-charts': boardCharts })
    const OverviewCharts = loadComponent('app/components/BoardOverviewCharts.vue', { '#shared/board-charts': boardCharts })
    const UiStatCard = loadComponent('app/components/ui/StatCard.vue', { '#components': { NuxtLink: NuxtLinkStub } })
    const Directory = loadComponent('app/components/BoardOrderDirectory.vue', {
      '#shared/board-directory': boardDirectory,
      '#shared/lifecycle': lifecycle,
      '#shared/board-charts': boardCharts,
      '#shared/plan': plan,
    })

    const wrapper = mount(Directory, {
      global: {
        components: {
          UiStatCard,
          BoardOverviewCharts: OverviewCharts,
          UiColumnChart: ColumnChart,
          UiDonut: Donut,
        },
        stubs: {
          UiSectionCard: SectionCardStub,
          UiHelpTip: true,
          UiRefreshButton: true,
          NuxtLink: NuxtLinkStub, BoardOrderPlan: true, BoardTaskDetails: true, VanPopup: true, VanNavBar: true, ADrawer: true,
        },
      },
    })
    wrappers.push(wrapper)
    await flushPromises()

    expect(wrapper.findAll('.ft-col-chart .label').map((n) => n.text())).toEqual(['甲项目', '乙项目'])
    expect(wrapper.find('.ft-donut .legend').text().replace(/\s+/g, ' ')).toContain('已完成 9 项，占 45%')

    expect(wrapper.get('.life-tabs').text()).toContain('合同 5 台')
    await wrapper.findAll('.life-tabs [role="button"]').at(1)?.trigger('click')
    expect(route.query.life).toBe('ALL')
    await router.replace({ query: {} })
    expect(wrapper.get('.risk-project').text()).toContain('预计拖期 3 天')
    await wrapper.get('.risk-project').trigger('click')
    expect(route.query.wo).toBe('WO-A')

    // 切换交期筛选 → 预计拖期
    await wrapper.find('select[aria-label="交期筛选"]').setValue('late')
    await flushPromises()
    expect(wrapper.findAll('.ft-col-chart .label').map((n) => n.text())).toEqual(['甲项目'])
    expect(wrapper.findAll('.ft-col-chart .num').map((n) => n.text())).toEqual(['3'])
    expect(wrapper.find('.ft-donut .legend').text().replace(/\s+/g, ' ')).toContain('已完成 1 项，占 25%')

    // 跨页时打开明细不改原目录的页码或选中工单，状态图的弧线和图例指向同一范围。
    route.query.wo = 'WO-A'
    await Vue.nextTick()
    const bar = JSON.parse(wrapper.get('.ft-col-chart a.col').attributes('href') ?? '')
    expect(bar.query).toEqual({ delivery: 'late', wo: 'WO-A', tasks: 'UNFINISHED', taskWo: 'WO-A' })
    const legend = JSON.parse(wrapper.get('.ft-donut a.item:last-child').attributes('href') ?? '')
    expect(legend.query).toEqual({ delivery: 'late', wo: 'WO-A', tasks: 'SOURCE' })
    const navigate = vi.fn()
    vi.stubGlobal('navigateTo', navigate)
    await wrapper.get('.ft-donut circle.seg:last-of-type').trigger('click')
    expect(navigate).toHaveBeenCalledWith(legend)

    // 勾选“我负责的” → 筛选结果为空，两张图均显示“暂无数据”
    await wrapper.find('input[type="checkbox"]').setValue(true)
    await flushPromises()
    expect(wrapper.find('.risk-project').exists()).toBe(false)
    expect(wrapper.findAll('.chart-state').map((n) => n.text())).toEqual(['暂无数据', '暂无数据'])
  })
})
