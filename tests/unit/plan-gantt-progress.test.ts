import { afterEach, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import * as status from '../../shared/status'
import * as plan from '../../shared/plan'
import { mountScript } from '../helpers/vue-script'

afterEach(() => vi.unstubAllGlobals())

it('counts child completion alongside directly attached tasks without hiding unfinished work', async () => {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  const parent = { id: 'parent', parentId: null, done: false, childCount: 3, taskCount: 0, doneCount: 0 }
  const children = [true, true, false].map((done, i) => ({ id: `child-${i}`, parentId: parent.id, done }))
  const view = await mountScript('app/components/PlanGantt.vue', { nodes: [parent, ...children], published: true, today: '2026-11-13', deliveryDate: null }, { '#shared/plan': plan, '#shared/status': status })
  try {
    expect(view.state.nodeProgress(parent)).toBe(67)
    expect(view.state.nodeProgress({ ...parent, taskCount: 1 })).toBe(50)
    expect(view.state.nodeProgress({ ...parent, taskCount: 1, doneCount: 1 })).toBe(75)
    expect(view.state.nodeProgress({ ...parent, childCount: 4 })).toBe(50)
    expect(view.state.nodeProgress({ ...parent, done: true })).toBe(100)
    expect(view.state.nodeProgress({ id: 'leaf', done: false, taskCount: 4, doneCount: 1 })).toBe(25)
    expect(view.state.nodeProgress({ id: 'empty', done: false })).toBe(0)
  } finally {
    view.unmount()
  }
})

it.each([
  { taskCount: 0, total: 2, pct: 50 },
  { taskCount: 2, total: 3, pct: 33 },
])('甘特图整单和阶段汇总按进度节点统计，父节点有 $taskCount 项有效任务', async ({ taskCount, total, pct }) => {
  vi.stubGlobal('ref', ref)
  vi.stubGlobal('computed', computed)
  const base = { phase: '生产', planDate: '2026-11-13', done: false, childCount: 0, taskCount: 0 }
  const nodes = [
    { ...base, id: 'parent', parentId: null, childCount: 2, taskCount },
    { ...base, id: 'cut', parentId: 'parent', done: true },
    { ...base, id: 'weld', parentId: 'parent' },
  ]
  const view = await mountScript('app/components/PlanGantt.vue', { nodes, published: true, today: '2026-11-13', deliveryDate: null }, { '#shared/plan': plan, '#shared/status': status })
  try {
    expect(view.state.progress).toMatchObject({ done: 1, total, pct })
    expect(view.state.rows[0]).toMatchObject({ kind: 'phase', done: 1, count: total })
    expect(view.state.rows).toHaveLength(nodes.length + 1)
  } finally {
    view.unmount()
  }
})
