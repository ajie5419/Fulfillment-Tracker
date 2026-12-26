// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { computed } from 'vue'
import { mount } from '@vue/test-utils'
import * as dates from '../../shared/dates'
import * as batchPlan from '../../shared/batch-plan'
import * as workbench from '../../shared/workbench'
import { loadComponent } from '../helpers/vue-component'

afterEach(() => vi.unstubAllGlobals())

it.each([true, false])('shows batch-specific owners, missing items and destinations (mobile=%s)', async mobile => {
  vi.stubGlobal('computed', computed)
  const panel = loadComponent('app/components/BatchProgressPanel.vue', {
    '#shared/batch-plan': batchPlan, '#shared/dates': dates, '#shared/workbench': workbench,
  })
  const row = {
    batch: 1, ordinals: [1,2], materials: 3, received: 2, partCount: 1, readyParts: 1, issueCount: 1,
    total: 4, percent: 75, ready: false, assembled: 0, tested: 0, shipped: 0, accepted: 0, unpaid: 1,
    shipment: '2027-01-30', estimatedShipment: '2027-02-03', assembly: '2027-01-15', estimatedAssembly: '2027-01-19',
    missing: [
      { name: 'motor', owner: 'Finance', reason: 'wait for payment', link: '/payments?wo=WO-1' },
      { name: 'pump', owner: 'Buyer', reason: 'dispatch', link: '/purchases?id=pump' },
    ], next: [],
  }
  const first = { ...row, batch: 2, ordinals: [3,4], estimatedShipment: row.shipment, percent: 100, received: 3,
    missing: [], ready: true, unpaid: 0, next: [{ action: 'BUILD_BATCH', label: '组装', owner: 'Production', units: [3,4], link: '/delivery?wo=WO-1' }] }
  const wrapper = mount(panel, { props: { rows: [row, first], mobile }, global: {
    components: { UiListItem: loadComponent('app/components/ui/ListItem.vue') },
    stubs: {
      UiSectionCard: { template: '<section><slot /></section>' }, UiStatusIcon: true,
      UiStatusTag: { template: '<span><slot /></span>' }, NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' },
    },
  } })
  const [a,b] = wrapper.findAll('.batch')
  expect(a?.text()).toContain('预计晚 4 天')
  expect(a?.text()).toContain('提货款待付 1 笔')
  expect(a?.text()).toContain('齐套 75%')
  expect(a?.get('a').text()).toContain('motor · Finance')
  expect(a?.get('a').attributes('href')).toBe('/payments?wo=WO-1')
  await a?.get('summary').trigger('click')
  expect(a?.get('details a').attributes('href')).toBe('/purchases?id=pump')
  expect(b?.text()).toContain('已齐套')
  expect(b?.text()).toContain('Production · 组装 · 3、4')
  expect(b?.text()).not.toContain('motor')
  expect(b?.get('a').attributes('href')).toBe((mobile ? '/m' : '') + '/delivery?wo=WO-1')
  expect(workbench.handoffLink('/kitting?wo=WO-1', mobile)).toBe((mobile ? '/m' : '') + '/kitting?wo=WO-1')
  expect(workbench.handoffLink('/delivery/WO-1?tab=acceptance', mobile)).toBe(mobile ? '/m/delivery?wo=WO-1' : '/delivery/WO-1?tab=acceptance')
  expect(workbench.handoffLink('/plan?tab=schedule&scheduleWo=WO-1', mobile)).toBe(mobile ? '/m/delivery?wo=WO-1' : '/plan?tab=schedule&scheduleWo=WO-1')
  wrapper.unmount()
})
