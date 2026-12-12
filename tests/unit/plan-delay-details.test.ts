// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import { nextTick, reactive } from 'vue'
import * as plan from '../../shared/plan'
import * as status from '../../shared/status'
import { loadComponent } from '../helpers/vue-component'

const base = {
  childCount: 0, taskCount: 0, done: false, source: false, upstream: false,
  planDate: '2026-11-10', expectedDate: '2026-11-15', selfDelayDays: 2, delayDays: 5,
  deptText: '生产部', dateConflicts: [],
}
const nodes = [
  { ...base, id: 'group', code: '1', name: '纯汇总', upstream: true, childCount: 2 },
  { ...base, id: 'cut', code: '1.1', name: '下料', source: true, upstream: true, pushedBy: { code: '0', name: '采购' } },
  { ...base, id: 'weld', code: '1.2', name: '焊接', upstream: true, pushedBy: { code: '1.1', name: '下料' } },
  { ...base, id: 'review', code: '2', name: '总装', source: true, dateConflict: true, dateConflicts: [{ message: '缺少开始日期' }] },
  { ...base, id: 'done', code: '3', name: '已完成节点', done: true, dateConflict: true },
]

it.each([false, true])('延误明细与进度状态一一对应，手机端 %s', async mobile => {
  const component = loadComponent('app/components/PlanDelayDetails.vue', { '#shared/plan': plan, '#shared/status': status })
  const tag = { template: '<span><slot /></span>' }
  const currentNodes = reactive([...nodes])
  const wrapper = mount(component, {
    props: { nodes: currentNodes, mobile },
    global: { stubs: {
      UiStatusTag: tag, VanTag: tag, UiHelpTip: true,
      UiListItem: { template: '<div class="detail"><slot name="title" /><slot name="desc" /></div>' },
    } },
  })
  const choices = wrapper.findAll('.choices button')
  expect(choices.map(c => c.text().replace('▾', ''))).toEqual(['源头延误 1', '受上游影响 1', '日期待核实 1'])
  for (const [i, expected] of ['下料', '焊接', '总装'].entries()) {
    await choices[i]?.trigger('click')
    expect(wrapper.findAll('.detail')).toHaveLength(1)
    expect(wrapper.get('.detail').text()).toContain(expected)
    expect(wrapper.get('.detail').text()).toContain(['自身晚 2 天', '顺延 5 天', '缺少开始日期'][i])
    expect(wrapper.text()).not.toContain('纯汇总')
    expect(wrapper.text()).not.toContain('已完成节点')
  }
  await choices[2]?.trigger('click')
  expect(wrapper.find('.detail').exists()).toBe(false)
  currentNodes.splice(0)
  await nextTick()
  expect(wrapper.text()).toBe('')
  wrapper.unmount()
})

it('上游延误可独立引起计划风险，待核实节点不会被标为源头延误', () => {
  const row = { hasPlan: true, color: 'GREEN' as const, delayedPlanNodes: 0, upstreamNodes: 1, delayDays: -3 }
  expect(status.boardGroup(row)).toBe('RISK')
  const conflict = { dateConflict: true, source: true, upstream: true }
  expect(status.planNodeExecutionStatus(conflict, true)).toEqual({ text: '日期待核实', tone: 'risk' })
  expect(status.phaseExecutionStatus([conflict], true).text).toContain('日期待核实')
  expect(status.planNodeExecutionStatus({ ...conflict, done: true }, true).text).toBe('已完成')
})
