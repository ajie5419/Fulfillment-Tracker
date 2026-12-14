// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import * as schedule from '../../shared/plan-schedule'
import * as status from '../../shared/status'
import * as plan from '../../shared/plan'
import * as Vue from 'vue'
import * as deptFilter from '../../app/composables/useDeptPlanFilter'
import * as split from '../../shared/plan-split'
import { loadComponent } from '../helpers/vue-component'

afterEach(() => vi.unstubAllGlobals())

function departmentPlan(assigned = false) {
  const node = (id: string, tab: string, unsplit: boolean) => ({
    id, name: id, code: id, tab, unsplit, done: tab === 'done', tasks: [], taskCount: unsplit ? 0 : 1,
    dateConflicts: [{ nodeId: id, nodeName: id, code: 'MISSING_START', message: '缺少开始日期', blocksPublish: false }],
    preds: [], affects: [], canSplit: true, planDate: '2026-12-10',
  })
  const cancelled = { id: 'old', kind: 'drawing', excluded: true, statusText: '已取消' }
  return {
    dept: 'TECH', deptOptions: [{ value: 'TECH', label: '技术部' }], focusNodeId: null as string | null,
    summary: { active: 3, unsplit: assigned ? 0 : 1, pending: 1, returned: 1, done: 1, overdueTasks: 0, dueSoonTasks: 0 },
    groups: [
      { workOrder: { workOrderNumber: 'WO-A' }, nodes: [
        { ...node('A', 'active', !assigned), tasks: [cancelled] },
        node('B', 'active', false), node('C', 'pending', true), node('D', 'returned', true),
      ] },
      { workOrder: { workOrderNumber: 'WO-B' }, nodes: [node('E', 'active', false), node('F', 'done', false)] },
    ],
  }
}

async function renderPage(mobile: boolean) {
  const data = Vue.ref(departmentPlan())
  const error = Vue.ref<Error>()
  const refresh = vi.fn(() => { error.value = undefined })
  for (const key of ['ref', 'computed', 'reactive', 'watch', 'nextTick'] as const) vi.stubGlobal(key, Vue[key])
  for (const key of ['definePageMeta', 'useHead', 'shortRangeText']) vi.stubGlobal(key, vi.fn())
  vi.stubGlobal('useRoute', () => ({ query: {} }))
  vi.stubGlobal('useRouter', () => ({}))
  vi.stubGlobal('useApiFetch', async () => ({ data, error, pending: Vue.ref(false), refresh }))
  vi.stubGlobal('useMaster', async () => ({ data: Vue.ref({ users: [] }) }))
  const page = loadComponent(mobile ? 'app/pages/m/dept-plan.vue' : 'app/pages/dept-plan.vue', {
    '#shared/plan-split': split, '#shared/mobile-todo': { factoryDay: () => '2026-12-01' },
    '#shared/plan': plan, '#shared/status': status, '~/utils/plan-status': { CONFIRM_TONE: {} }, '~/composables/useDeptPlanFilter': deptFilter,
  })
  const container = { props: ['title', 'description'], template: '<div>{{ title }}{{ description }}<slot name="extra" /><slot /></div>' }
  const button = { template: '<button><slot /></button>' }
  const wrapper = mount({ setup: () => () => Vue.h(Vue.Suspense, null, { default: () => Vue.h(page) }) }, {
    global: { mocks: { apiError: (e: Error) => e.message }, stubs: {
      UiStatCard: loadComponent('app/components/ui/StatCard.vue', { '#components': {} }),
      UiSectionCard: container, UiHelpTip: true, UiRefreshButton: true, UiAlertMark: true, UiStatusTag: true,
      NuxtLink: container, PlanNodeWork: true, PlanDateConflicts: loadComponent('app/components/PlanDateConflicts.vue', { '#shared/plan-schedule': schedule }), MCard: container,
      ASpin: container, AEmpty: container, AResult: container, ASpace: container, ASelect: true, AButton: button,
      ASegmented: { props: ['options'], template: '<div><button v-for="item in options" @click="$emit(\'update:value\', item.value)">{{ item.label }}</button></div>' },
      AModal: true, ATextarea: true, AForm: true, AFormItem: true, ADatePicker: true, ATag: true,
      VanNavBar: true, VanTabs: { template: '<button @click="$emit(\'update:active\', \'active\')">执行中</button>' },
      VanTab: true, VanTag: true, VanLoading: true, VanEmpty: container, VanButton: button, VanPopup: true,
      VanDialog: true, VanField: true, VanCell: true, VanCellGroup: true, VanDatePicker: true, VanPicker: true,
    } },
  })
  await flushPromises()
  const click = (label: string) => {
    const element = wrapper.findAll('button,[role="button"]').find(b => b.text().startsWith(label))
    if (!element) throw new Error('找不到按钮 ' + label)
    return element.trigger('click')
  }
  const visibleIds = () => wrapper.findAll('[id*="node-"]').map(el => el.attributes('id')?.split('node-')[1])
  return { data, wrapper, click, visibleIds, error, refresh }
}

it.each([false, true])('日期问题仅汇总可见节点，切换筛选后仍能定位，手机端 %s', async mobile => {
  const { wrapper, click, visibleIds } = await renderPage(mobile)
  expect(wrapper.get('summary').text()).toContain('1 个节点')
  if (!mobile) expect(wrapper.findAll('.ft-stat')).toHaveLength(3)
  await click('执行中')
  expect(wrapper.findAll('.date-conflicts')).toHaveLength(1)
  expect(wrapper.get('summary').text()).toContain('3 个节点')
  await click(mobile ? '只看未分解' : '已接收未分解')
  expect(visibleIds()).toEqual(['A'])
  expect(wrapper.get('summary').text()).toContain('1 个节点')
  await wrapper.get('summary').trigger('click')
  await click('WO-A · A')
  expect(wrapper.get(mobile ? '#m-node-A' : '#node-A').classes()).toContain('focus')
  wrapper.unmount()
})

it.each([false, true])('已接收未分解可独立筛选、刷新、清空并返回全部执行中，手机端 %s', async mobile => {
  const { wrapper, click, data, visibleIds } = await renderPage(mobile)
  expect(visibleIds()).toEqual(['C'])
  await click('执行中')
  expect(visibleIds()).toEqual(['A', 'B', 'E'])
  const label = mobile ? '只看未分解' : '已接收未分解'
  if (!mobile) expect(wrapper.findAll('.ft-stat.active')).toHaveLength(0)
  await click(label)
  expect(visibleIds()).toEqual(['A'])
  expect(wrapper.text()).not.toContain('WO-B')
  expect(wrapper.text()).toContain('待分解任务')
  if (!mobile) {
    expect(wrapper.get('.ft-stat.active').text()).toContain('已接收未分解')
    expect(wrapper.get('.split-btn').text()).toContain('分解任务')
  }
  data.value = departmentPlan(true)
  await Vue.nextTick()
  expect(visibleIds()).toEqual([])
  expect(wrapper.text()).toContain('没有已接收未分解的节点')
  await click(mobile ? '查看全部执行中' : '执行中')
  expect(visibleIds()).toEqual(['A', 'B', 'E'])
  wrapper.unmount()
})

it('卡片从待接收直接进入筛选，重复点击恢复执行中，提醒定位优先于筛选', async () => {
  const { wrapper, click, data, visibleIds } = await renderPage(false)
  await click('已接收未分解')
  expect(visibleIds()).toEqual(['A'])
  await click('已接收未分解')
  expect(visibleIds()).toEqual(['A', 'B', 'E'])
  await click('已接收未分解')
  data.value = { ...departmentPlan(), focusNodeId: 'D' }
  await Vue.nextTick()
  expect(visibleIds()).toEqual(['D'])
  expect(wrapper.text()).not.toContain('待分解任务')
  wrapper.unmount()
})

it('手机端加载失败显示错误和重试，不显示空列表', async () => {
  const { wrapper, click, data, error, refresh } = await renderPage(true)
  error.value = new Error('网络故障')
  data.value.groups = []
  await Vue.nextTick()
  expect(wrapper.text()).toContain('网络故障')
  expect(wrapper.text()).not.toContain('没有待接收的节点')
  await click('重试')
  expect(refresh).toHaveBeenCalledOnce()
  wrapper.unmount()
})
