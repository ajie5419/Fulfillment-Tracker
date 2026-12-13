// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, reactive, ref, watch } from 'vue'
import * as follow from '../../shared/board-follow'
import * as directory from '../../shared/board-directory'
import { boardFollowQuery } from '../../shared/board-directory-query'
import { loadComponent } from '../helpers/vue-component'

afterEach(() => vi.unstubAllGlobals())

it('跟进接口仅接受已定义的原因和排序，使用目录分页规则', () => {
  for (const invalid of [{ kind: '未知' }, { sort: 'desc' }, { page: 0 }, { mine: ['1'] }]) {
    expect(boardFollowQuery.safeParse(invalid).success).toBe(false)
  }
  expect(boardFollowQuery.parse({})).toMatchObject({ sort: 'priority', pageSize: directory.DIRECTORY_PAGE_SIZE })
})

it.each([false, true])('跟进清单按网址恢复、切换原因、查看节点与异常，错误可重试，手机端 %s', async mobile => {
  const path = mobile ? '/m/board' : '/board'
  const route = reactive({ path, fullPath: path + '?view=follow&followPage=2', hash: '', query: {
    view: 'follow', p: '4', followPage: '2', followProject: 'A', followDept: 'TECH', followOwner: 'u', followMine: '1', followSort: 'date',
  } })
  const replace = vi.fn()
  const refresh = vi.fn()
  const status = ref('success')
  const error = ref<Error | null>(null)
  const node = { project: { id: 'A', name: '甲项目' }, id: 'n', title: '1.1 下料', target: 'node', kinds: ['DUE', 'UNSPLIT'], priority: 1,
    owners: [{ id: 'u', name: '张三' }], dept: { id: 'TECH', name: '技术' }, date: '2040-05-01' }
  const data = ref({
    page: 2, total: 14, all: 14, counts: { DUE: 4, UNSPLIT: 7, ISSUE: 3 }, today: '2040-05-01',
    projects: [node.project], owners: node.owners, departments: [node.dept],
    rows: [node, { ...node, id: 'i', target: 'issue', title: '超时异常', kinds: ['ISSUE'], priority: 0 }],
  })
  vi.stubGlobal('useRoute', () => route)
  vi.stubGlobal('useRouter', () => ({ replace }))
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('watch', watch)
  const fetchRows = vi.fn((_url: string, _opts: { query: { value: unknown } }) => ({ status, error, data, refresh }))
  vi.stubGlobal('useApiFetch', fetchRows)
  const modules = { '#shared/board-follow': follow, '#shared/board-directory': directory }
  const wrapper = mount(loadComponent('app/components/BoardFollowUp.vue', modules), {
    props: { mobile },
    global: {
      components: { BoardFollowContent: loadComponent('app/components/BoardFollowContent.vue', modules) },
      mocks: { apiError: (e: Error) => e.message },
      stubs: {
        NuxtLink: { props: ['to'], template: '<a :href="JSON.stringify(to)"><slot /></a>' },
        UiSectionCard: { template: '<section><slot name="extra"/><slot /></section>' },
        UiListItem: { template: '<article><slot name="title"/></article>' },
        MCard: { template: '<article><slot /></article>' },
        UiHelpTip: true, UiRefreshButton: true, WoLink: true,
      },
    },
  })
  const query = fetchRows.mock.calls[0]?.[1].query
  expect(query?.value).toMatchObject({ page: 2, sort: 'date', project: 'A', owner: 'u', dept: 'TECH', mine: '1' })
  expect(wrapper.get('.follow-content').text()).toContain('即将到期 · 未分解')
  const links = wrapper.findAll('article .headline a').map(a => JSON.parse(a.attributes('href') ?? ''))
  expect(links[0]).toEqual({ path: mobile ? '/m/plan' : '/plan', query: { wo: 'A', node: 'n' } })
  expect(links[1]).toMatchObject({ path: mobile ? '/m/issues' : '/risks', query: { id: 'i', returnTo: route.fullPath } })
  expect(JSON.parse(wrapper.get('a').attributes('href') ?? '').query).toEqual({ p: '4' })
  await wrapper.findAll('.reasons button').find(b => b.text().includes('即将到期'))?.trigger('click')
  expect(replace).toHaveBeenCalledWith({ query: { ...route.query, followPage: undefined, followKind: 'DUE' }, hash: '' })
  route.query.followPage = '1'
  data.value = { ...data.value, page: 1, rows: [], total: 0 }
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
