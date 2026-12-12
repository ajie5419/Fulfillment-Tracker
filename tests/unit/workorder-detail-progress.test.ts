import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RoleContext } from '../../server/services/auth/permissions'
import { forecastPlan } from '../../server/services/plan/forecast'
import type { NodeFacts } from '../../server/services/plan/estimate-types'
import { resetServiceDb, returns } from '../helpers/service-db'

const stubs = vi.hoisted(() => ({ getPlan: vi.fn() }))
vi.mock('../../server/utils/prisma', async () => ({ prisma: (await import('../helpers/service-db')).serviceDb }))
vi.mock('../../server/services/plan/plan', () => ({ getPlan: stubs.getPlan }))
vi.mock('../../server/services/alerts/reminders', () => ({ listAlerts: async () => [] }))
vi.mock('../../server/services/issues/issues', () => ({ listIssues: async () => [] }))
vi.mock('../../server/services/kitting/kitting', () => ({ NODE_LINKS: {}, loadKits: vi.fn() }))

import { getWorkOrderDetail } from '../../server/services/workorder/detail'

const now = new Date('2026-11-01T04:00:00Z')
const ctx: RoleContext = { userId: 'owner', isAdmin: true, roles: [], deptHeadOf: [], businessDept: null, pmOf: new Set() }
const completed: NodeFacts = { id: 'A', planDay: '2026-11-01', manualDoneDay: '2026-10-31', tasks: [] }
const pending: NodeFacts = { id: 'B', planDay: '2026-11-06', preds: ['A'], manualDoneDay: null, tasks: [] }

beforeEach(() => {
  resetServiceDb()
  returns('qmsWorkOrder.findUnique', { workOrderNumber: 'WO', deliveryDate: new Date('2026-11-20') })
  returns('workOrderPlan.findUnique', { createdAt: now, publishedAt: now })
  returns('assemblyNode.findMany', [])
  returns('workOrderExt.findUnique', null)
})

function detailFor(nodes: NodeFacts[], published = true) {
  const forecast = forecastPlan(nodes, '2026-11-20', '2026-11-01', new Set(), published)
  stubs.getPlan.mockResolvedValue({
    ...forecast,
    workOrder: { projectManagerName: '项目经理' },
    plan: { status: published ? 'PUBLISHED' : 'DRAFT' },
    canEdit: true,
    nodes: forecast.nodes.map((entry, seq) => ({
      ...entry, seq, name: entry.id, dept: 'PROJECT', deptText: '项目部',
      planDate: nodes[seq]?.planDay, childCount: entry.children.length,
      expectedDate: entry.expectedDay, actualDate: entry.actualDay, baselineDate: null,
      confirmText: null, alertLevel: null,
    })),
    unlinked: { drawing: 0, purchase: 0, step: 0, assembly: 0, total: 0 },
  })
  return getWorkOrderDetail('WO', ctx, ctx, undefined, now)
}

describe('工单详情节点进度', () => {
  it.each([null, '2026-11-02'])('后续开始日 %s 不影响已完成数，冲突仍独立返回', async (startDay) => {
    const detail = await detailFor([completed, { ...pending, startDay }])
    expect(detail?.progress).toMatchObject({ total: 2, done: 1, pct: 50, onTrack: startDay ? 1 : 0, review: startDay ? 0 : 1 })
    expect(detail?.nodes[0]).toMatchObject({ done: true, state: 'DONE', actualDate: '2026-10-31' })
    if (startDay) {
      expect(detail?.dateConflicts).toEqual([])
      expect(detail?.nodes[1]?.state).toBe('ON_TRACK')
    } else {
      expect(detail?.dateConflicts).toEqual([expect.objectContaining({ nodeId: 'B', code: 'MISSING_START' })])
      expect(detail?.nodes[1]?.state).toBe('REVIEW')
      expect(detail?.expectedDelivery).toBeNull()
    }
  })

  const parent: NodeFacts = { id: 'P', planDay: '2026-11-06', manualDoneDay: null, tasks: [] }
  const child = { ...completed, parent: parent.id }

  it('父节点仅挂已取消任务，自动完成后仍只统计末级节点，时间线保留父节点和记录', async () => {
    const cancelled = { kind: 'drawing' as const, id: 'D', excluded: true, done: false, doneDay: null, planDay: null }
    const detail = await detailFor([{ ...parent, tasks: [cancelled] }, child])
    expect(detail?.progress).toMatchObject({ total: 1, done: 1, pct: 100, onTrack: 0 })
    expect(detail?.nodes).toHaveLength(2)
    expect(detail?.nodes[0]).toMatchObject({ id: parent.id, state: 'DONE', tasks: [{ id: 'D', state: 'EXCLUDED' }] })
  })

  it('子节点拖期带动汇总行顺延时，仅统计实际执行节点的延误', async () => {
    const late = { ...child, planDay: '2026-10-30', manualDoneDay: null }
    const next = { ...pending, parent: parent.id, startDay: '2026-10-31' }
    const detail = await detailFor([parent, late, next])
    expect(detail?.nodes.map(n => n.state)).toEqual(['UPSTREAM', 'SOURCE', 'UPSTREAM'])
    expect(detail?.progress).toMatchObject({ total: 2, done: 0, onTrack: 0, source: 1, upstream: 1 })
    expect(detail?.sourceNodes).toBe(1)
    expect(detail?.stuck?.id).toBe(late.id)
    expect(detail?.lagByDept).toMatchObject([{ nodes: 1, days: 2 }])
  })

  it('同一节点既超期又有日期冲突时只归入待核实，整单仍保留预测风险', async () => {
    const detail = await detailFor([
      { ...completed, planDay: '2026-10-28', manualDoneDay: '2026-10-28' },
      { ...pending, planDay: '2026-10-30' },
    ])
    expect(detail?.progress).toMatchObject({ total: 2, done: 1, review: 1, source: 0, upstream: 0, onTrack: 0 })
    expect(detail?.sourceNodes).toBe(1)
    expect(detail?.dateConflicts).toMatchObject([{ nodeId: pending.id, code: 'MISSING_START' }])
  })

  it('草稿仅统计进度节点数量，不把未发布节点归为按计划', async () => {
    const detail = await detailFor([parent, child], false)
    expect(detail?.progress).toMatchObject({ total: 1, done: 0, pct: 0, onTrack: 0, source: 0, upstream: 0, review: 0 })
  })

  it('无节点时进度归零', async () => {
    const detail = await detailFor([])
    expect(detail?.progress).toMatchObject({ total: 0, done: 0, pct: 0, onTrack: 0, source: 0, upstream: 0, review: 0 })
  })
})
