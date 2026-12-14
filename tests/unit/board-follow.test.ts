// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { computed, reactive, ref, watch } from 'vue'
import * as records from '../../shared/follow-record'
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
    rows: [node, { ...node, id: 'i', target: 'issue', title: '超时异常', kinds: ['ISSUE'], delay: 2, priority: 0 }],
  })
  vi.stubGlobal('useRoute', () => route)
  vi.stubGlobal('useRouter', () => ({ replace }))
  vi.stubGlobal('computed', computed)
  vi.stubGlobal('watch', watch)
  const fetchRows = vi.fn((_url: string, _opts: { query: { value: unknown } }) => ({ status, error, data, refresh }))
  vi.stubGlobal('useApiFetch', fetchRows)
  const modules = { '#shared/follow-record': records, '#shared/board-follow': follow, '#shared/board-directory': directory }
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
        UiFilterButton: { props: ['count'], template: '<aside><button @click="$emit(\'clear\')">{{ count }}</button><slot /></aside>' },
        UiFilterChips: loadComponent('app/components/ui/FilterChips.vue'),
        AButton: { template: '<button><slot /></button>' },
        BoardFollowEditor: true, UiHelpTip: true, UiRefreshButton: true, WoLink: true,
      },
    },
  })
  const query = fetchRows.mock.calls[0]?.[1].query
  expect(query?.value).toMatchObject({ page: 2, sort: 'date', project: 'A', owner: 'u', dept: 'TECH', mine: '1' })
  expect(wrapper.text()).not.toContain('跟进台账')
  expect(wrapper.findAll('.ft-toolbar > select')).toHaveLength(1)
  expect(wrapper.findAll('aside select')).toHaveLength(3)
  expect(wrapper.findAll('aside .reasons button')).toHaveLength(follow.FOLLOW_KINDS.length + 1)
  expect(wrapper.findAll('.ft-chips .chip')).toHaveLength(5)
  await wrapper.get('[aria-label="去掉条件：部门 · 技术"]').trigger('click')
  expect(replace).toHaveBeenLastCalledWith({ query: { ...route.query, followPage: undefined, followDept: undefined, followOwner: undefined }, hash: '' })
  await wrapper.get('aside button').trigger('click')
  expect(replace).toHaveBeenLastCalledWith({ query: { view: 'follow', p: '4' }, hash: '' })
  expect(wrapper.get('.follow-content').text()).toContain('即将到期 · 未分解')
  expect(wrapper.findAll('.follow-content')[1]?.text().match(/超期异常/g)).toHaveLength(1)
  const links = wrapper.findAll('article .headline a').map(a => JSON.parse(a.attributes('href') ?? ''))
  expect(links[0]).toEqual({ path: mobile ? '/m/plan' : '/plan', query: { wo: 'A', node: 'n' } })
  expect(links[1]).toMatchObject({ path: mobile ? '/m/issues' : '/risks', query: { id: 'i', returnTo: route.fullPath } })
  expect(JSON.parse(wrapper.findAll('a').find(a => a.text() === '返回目录')?.attributes('href') ?? '').query).toEqual({ p: '4' })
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

it('跟进记录拒绝无效日期、空白、超长内容及无结果关闭', () => {
  const input = { workOrderNumber: 'WO', target: 'order', targetId: 'WO', version: 1, communication: '确认进度',
    measures: '', result: '', action: 'save', promisedDay: '2040-02-29', nextDay: null }
  expect(records.followWrite.safeParse(input).success).toBe(true)
  for (const patch of [{ communication: '   ' }, { measures: '长'.repeat(records.FOLLOW_NOTE_LIMIT + 1) },
    { promisedDay: '2041-02-29' }, { action: 'close', result: ' ' }, { action: 'close', result: '完成', nextDay: '2040-03-01' },
    { action: 'delete' }, { actorId: 'other' }, { version: -1 }]) {
    expect(records.followWrite.safeParse({ ...input, ...patch }).success).toBe(false)
  }
})

it('仅填备注和可选提醒，失败时保留输入且可重试', async () => {
  const post = vi.fn().mockRejectedValueOnce(new Error('网络故障')).mockResolvedValueOnce({ id: 'record' })
  vi.stubGlobal('apiFetch', post)
  vi.stubGlobal('apiError', (e: Error) => e.message)
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('reactive', reactive)
  const wrapper = mount(loadComponent('app/components/BoardFollowEditor.vue', { '#shared/follow-record': records }), {
    props: { subject: { target: 'node', targetId: 'n', workOrderNumber: 'WO', version: 2 }, next: '2041-01-01' },
  })
  await wrapper.get('button').trigger('click')
  expect(wrapper.findAll('textarea')).toHaveLength(1)
  expect(wrapper.findAll('input')).toHaveLength(1)
  expect(wrapper.text()).not.toContain('处理结果')
  await wrapper.get('form').trigger('submit')
  expect(wrapper.get('[role=alert]').text()).toContain('备注')
  expect(post).not.toHaveBeenCalled()
  await wrapper.findAll('textarea').at(-1)?.setValue('问题已解决')
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(wrapper.get('[role=alert]').text()).toContain('网络故障')
  expect(wrapper.emitted('saved')).toBeUndefined()
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(post).toHaveBeenLastCalledWith('/api/board-records', { method: 'POST', body: expect.objectContaining({
    version: 2, action: 'save', communication: '问题已解决', nextDay: '2041-01-01',
  }) })
  expect(wrapper.emitted('saved')).toEqual([['record']])
  await wrapper.get('button').trigger('click')
  await wrapper.get('textarea').setValue('供应商延期')
  await wrapper.findAll('button').find(b => b.text() === '转为异常')?.trigger('click')
  expect(wrapper.find('input[type=date]').exists()).toBe(false)
  await wrapper.get('form').trigger('submit')
  expect(wrapper.get('[role=alert]').text()).toContain('分类')
  await wrapper.get('select').setValue('MATERIAL_MGMT')
  await wrapper.get('form').trigger('submit')
  await flushPromises()
  expect(post).toHaveBeenLastCalledWith('/api/board-records', { method: 'POST', body: expect.objectContaining({
    action: 'convert', communication: '供应商延期', category: 'MATERIAL_MGMT', nextDay: null,
  }) })
  await wrapper.findAll('button').find(b => b.text() === '转为异常')?.trigger('click')
  expect(wrapper.find('select').exists()).toBe(true)
  expect(records.followWrite.safeParse({ ...post.mock.calls.at(-1)?.[1].body, target: 'issue' }).success).toBe(false)
  wrapper.unmount()
})
