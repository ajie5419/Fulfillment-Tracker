// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, reactive, ref, watch } from 'vue'
import * as boardCharts from '../../shared/board-charts'
import * as departments from '../../shared/business-depts'
import * as directory from '../../shared/board-directory'
import { boardDetailQuery } from '../../shared/board-directory-query'
import { loadComponent } from '../helpers/vue-component'

afterEach(() => vi.unstubAllGlobals())

it('排行必须指定工单，明细拒绝未知状态、显示名代替部门编码及越界分页', () => {
  for (const input of [{ kind: 'UNFINISHED' }, { kind: 'UNKNOWN' }, { kind: 'SOURCE', dept: departments.BUSINESS_DEPT_NAME.TECH }, { kind: 'DONE', page: 0 }]) {
    expect(boardDetailQuery.safeParse(input).success).toBe(false)
  }
})

it.each([false, true])('明细按网址恢复条件，筛选时回到第一页，区分请求失败和空结果，手机端 %s', async mobile => {
  const route = reactive({ query: { q: '主机', p: '4', wo: 'W-A', tasks: 'SOURCE', taskPage: '2', taskOwner: 'u1', taskSort: 'asc' }, hash: '#orders' })
  const replace = vi.fn()
  const refresh = vi.fn()
  const status = ref('success')
  const error = ref<Error | null>(null)
  const data = ref({
    projects: [{ id: 'W-B', name: '乙' }], owners: [{ id: 'u1', name: '甲' }], page: 2, total: 13,
    rows: [{
      id: 'n', code: '1', name: '设计', projectName: '乙', workOrderNumber: 'W-B', status: 'SOURCE',
      link: '/plan?wo=W-B&node=n', deptText: departments.BUSINESS_DEPT_NAME.TECH, planDate: '2040-02-01',
      expectedDate: '2040-02-05', delayDays: 4, conflicts: [], records: [
        { id: 'd', kind: 'drawing', kindText: '设计', name: '出图', owner: { name: '甲' }, link: '/drawings?id=d', mobileLink: '/m/drawings?id=d' },
        { id: 's', kind: 'step', kindText: '工序', name: '加工', owner: null, link: '/parts?wo=W-B&part=p&step=s', mobileLink: null },
      ],
    }],
  })
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('watch', watch)
  vi.stubGlobal('useRoute', () => route)
  vi.stubGlobal('useRouter', () => ({ replace }))
  const fetchTasks = vi.fn((_url: string, _opts: { query: { value: unknown } }) => ({ data, status, error, refresh }))
  vi.stubGlobal('useApiFetch', fetchTasks)
  const component = loadComponent('app/components/BoardTaskDetails.vue', {
    '#shared/board-charts': boardCharts, '#shared/board-directory': directory, '#shared/business-depts': departments,
  })
  const wrapper = mount(component, {
    props: { kind: 'SOURCE', filters: { q: '主机', delivery: 'risk', mine: '1' }, mobile },
    global: { mocks: { apiError: (e: Error) => e.message }, stubs: {
      WoLink: true, NuxtLink: { props: ['to'], template: '<a :data-to="JSON.stringify(to)"><slot /></a>' },
      UiStatusTag: { template: '<span><slot /></span>' },
      UiListItem: { template: '<div><slot name="title"/><slot name="desc"/><slot name="meta"/></div>' },
    } },
  })
  const query = fetchTasks.mock.calls[0]?.[1].query
  expect(query?.value).toMatchObject({ kind: 'SOURCE', q: '主机', delivery: 'risk', mine: '1', page: 2, owner: 'u1', sort: 'asc' })
  expect(wrapper.get('.record a').attributes('data-to')).toBe(JSON.stringify(mobile ? '/m/drawings?id=d' : '/drawings?id=d'))
  const step = wrapper.get('.record:last-child a')
  expect(JSON.parse(step.attributes('data-to') ?? '')).toEqual(mobile
    ? { path: '/m/plan', query: { wo: 'W-B', node: 'n' } }
    : '/parts?wo=W-B&part=p&step=s')
  expect(wrapper.text()).toContain('晚 4 天')
  await wrapper.get('[aria-label="责任部门"]').setValue('TECH')
  expect(replace).toHaveBeenCalledWith({ query: { ...route.query, taskPage: undefined, taskDept: 'TECH', taskOwner: undefined }, hash: '#orders' })
  route.query.taskPage = '1'
  data.value = { ...data.value, page: 1, total: 0, rows: [] }
  await wrapper.vm.$nextTick()
  expect(query?.value).toMatchObject({ page: 1 })
  expect(wrapper.text()).toContain('暂无数据')
  error.value = new Error('offline')
  status.value = 'error'
  await wrapper.vm.$nextTick()
  expect(wrapper.text()).not.toContain('暂无数据')
  expect(wrapper.get('[role=alert]').text()).toContain('offline')
  await wrapper.get('[role=alert] button').trigger('click')
  expect(refresh).toHaveBeenCalledOnce()
  wrapper.unmount()
})
