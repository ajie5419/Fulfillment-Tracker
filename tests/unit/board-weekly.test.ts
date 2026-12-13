// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { computed, reactive, ref, watch } from 'vue'
import { mount } from '@vue/test-utils'
import * as weekly from '../../shared/board-weekly'
import * as directory from '../../shared/board-directory'
import * as plan from '../../shared/plan'
import * as statusText from '../../shared/status'
import * as follow from '../../shared/board-follow'
import { weeklyQuery } from '../../shared/board-directory-query'
import { loadComponent } from '../helpers/vue-component'

afterEach(() => vi.unstubAllGlobals())

it('上海周一零点跨年切换，列表拒绝未知分类与非法页码', () => {
  expect(weekly.reportWeek(new Date('2024-12-29T15:59:59Z'))).toMatchObject({ start: '2024-12-23', end: '2024-12-29' })
  expect(weekly.reportWeek(new Date('2024-12-29T16:00:00Z'))).toMatchObject({
    start: '2024-12-30', end: '2025-01-05', next: '2025-01-06', nextEnd: '2025-01-12',
  })
  for (const input of [{ section: 'bad' }, { page: -1 }, { project: ['A'] }, { mine: 'yes' }]) {
    expect(weeklyQuery.safeParse(input).success).toBe(false)
  }
})

it.each([false, true])('周报继承筛选，切换明细重置页码，异常可重试，手机端 %s', async mobile => {
  const route = reactive({ path: mobile ? '/m/board' : '/board', hash: '', query: {
    view: 'weekly', p: '4', weekPage: '2', weekProject: 'WO', weekManager: 'pm', weekDept: 'TECH', weekQ: '气缸', weekMine: '1',
  } })
  const replace = vi.fn()
  const refresh = vi.fn()
  const status = ref('success')
  const error = ref<Error | null>(null)
  const data = ref({
    page: 2, total: 18, section: 'projects', week: weekly.reportWeek(new Date()),
    summary: { projects: 18, percent: 45, total: 20, done: 9, planned: 3, met: 1, draft: 0 },
    projectRows: [], coordination: [], details: [], projects: [], managers: [], departments: [],
  })
  const fetch = vi.fn((_url: string, _opts: { query: { value: unknown } }) => ({ data, status, error, refresh }))
  for (const [key, value] of Object.entries({ computed, watch, useRoute: () => route, useRouter: () => ({ replace }), useApiFetch: fetch })) vi.stubGlobal(key, value)
  const wrapper = mount(loadComponent('app/components/BoardWeekly.vue', {
    '#components': { MCard: {}, UiListItem: {} }, '#shared/board-weekly': weekly,
    '#shared/board-directory': directory, '#shared/plan': plan, '#shared/status': statusText, '#shared/board-follow': follow,
  }), { props: { mobile }, global: { mocks: { apiError: (e: Error) => e.message }, stubs: {
    UiSectionCard: { template: '<section><slot name="extra" /><slot /></section>' },
    UiStatCard: { props: ['label', 'value'], template: '<button>{{label}} {{value}}</button>' },
    NuxtLink: { props: ['to'], template: '<a :href="JSON.stringify(to)"><slot /></a>' },
    UiRefreshButton: true, UiHelpTip: true, BoardFollowContent: true,
  } } })
  expect(fetch.mock.calls[0]?.[1].query.value).toMatchObject({ q: '气缸', project: 'WO', manager: 'pm', dept: 'TECH', page: 2, mine: '1' })
  expect(wrapper.text()).toContain('整体完成率 45%')
  expect(JSON.parse(wrapper.get('a').attributes('href') ?? '').query).toEqual({ p: '4' })
  await wrapper.findAll('.stats button').find(b => b.text().includes('本周计划'))?.trigger('click')
  expect(replace).toHaveBeenCalledWith({ query: { ...route.query, weekPage: undefined, weekSection: 'planned' }, hash: '' })
  route.query.weekPage = '1'
  data.value = { ...data.value, page: 1, total: 0, summary: { ...data.value.summary, projects: 0 } }
  await wrapper.vm.$nextTick()
  expect(wrapper.text()).toContain('暂无数据')
  status.value = 'error'
  error.value = new Error('offline')
  await wrapper.vm.$nextTick()
  expect(wrapper.text()).not.toContain('暂无数据')
  await wrapper.get('[role=alert] button').trigger('click')
  expect(refresh).toHaveBeenCalledOnce()
  wrapper.unmount()
})
