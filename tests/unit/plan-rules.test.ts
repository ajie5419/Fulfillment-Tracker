/** 项目部总计划（R14）：部门任务预计日、节点顺延、自动完成、预计交期、W9 判定的纯函数 */
import { describe, expect, it } from 'vitest'
import {
  type NodeFacts,
  type TaskFacts,
  addDays,
  assemblyFacts,
  autoDone,
  drawingFacts,
  estimateNodes,
  estimateTask,
  forecastPlan,
  isCritical,
  isPlanNodeAlert,
  judgeSplit,
  judgeW9,
  judgeW9Plan,
  lateWarning,
  linkFloat,
  planLink,
  planTaskFacts,
  purchaseFacts,
  childrenOf,
  downstreamOf,
  lastTopNode,
  outlineCodes,
  planNodeAlertLink,
  resolvePreds,
  stepFacts,
  topoOrder,
  treeOrder,
  waitsOn,
  w9PlanSummary,
  w9Summary,
} from '../../server/services/plan/constants'

const TODAY = '2026-10-19'
const d = (s: string) => new Date(`${s}T00:00:00.000Z`)
const task = (over: Partial<TaskFacts> = {}): TaskFacts => ({ kind: 'drawing', id: 'T', excluded: false, done: false, doneDay: null, planDay: '2026-10-25', ...over })
const node = (id: string, planDay: string, tasks: TaskFacts[] = [], manualDoneDay: string | null = null): NodeFacts => ({ id, planDay, manualDoneDay, tasks })
const T9 = { remindHours: null, yellowDays: 1, redDays: 3 }

describe('addDays / planLink', () => {
  it('跨月、负数', () => {
    expect(addDays('2026-10-30', 3)).toBe('2026-11-02')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
  })
  it('提醒跳转地址 /plan?wo=…&node=…', () => {
    expect(planLink('WO 1', 'n1')).toBe('/plan?wo=WO%201&node=n1')
    expect(planLink('WO-1')).toBe('/plan?wo=WO-1')
  })
})

describe('部门任务预计日 estimateTask', () => {
  it('没完成、日期未到：预计 = 自己的日期；晚于节点日标出', () => {
    expect(estimateTask(task({ planDay: '2026-10-25' }), '2026-10-24', TODAY)).toEqual({ expectedDay: '2026-10-25', overdue: false, lateForNode: true })
    expect(estimateTask(task({ planDay: '2026-10-25' }), '2026-10-25', TODAY).lateForNode).toBe(false)
  })
  it('没完成、日期已过：按今天算，逾期', () => {
    expect(estimateTask(task({ planDay: '2026-10-10' }), '2026-10-30', TODAY)).toEqual({ expectedDay: TODAY, overdue: true, lateForNode: false })
  })
  it('已完成：预计 = 完成日（不知道按今天），不算逾期', () => {
    expect(estimateTask(task({ done: true, doneDay: '2026-10-12', planDay: '2026-10-10' }), '2026-10-30', TODAY)).toMatchObject({ expectedDay: '2026-10-12', overdue: false })
    expect(estimateTask(task({ done: true, doneDay: null }), '2026-10-30', TODAY).expectedDay).toBe(TODAY)
  })
  it('已取消不计；没有日期的不影响', () => {
    expect(estimateTask(task({ excluded: true, planDay: '2026-12-01' }), '2026-10-30', TODAY)).toEqual({ expectedDay: null, overdue: false, lateForNode: false })
    expect(estimateTask(task({ planDay: null }), '2026-10-30', TODAY).expectedDay).toBeNull()
  })
})

describe('各类记录换算 *Facts', () => {
  it('设计：设计完成等客户确认的看客户确认计划日；完成日取客户确认日', () => {
    const base = { id: 'D', status: 'CUSTOMER_PENDING' as const, planDate: d('2026-10-10'), drawnDate: d('2026-10-09'), needsCustomerConfirm: true, customerPlanDate: d('2026-10-20'), customerConfirmedDate: null }
    expect(drawingFacts(base)).toMatchObject({ done: true, planDay: '2026-10-20' })
    expect(drawingFacts({ ...base, status: 'DONE', customerConfirmedDate: d('2026-10-18') })).toMatchObject({ done: true, doneDay: '2026-10-18' })
    expect(drawingFacts({ ...base, status: 'CANCELLED' }).excluded).toBe(true)
    expect(drawingFacts({ ...base, status: 'PENDING', drawnDate: null }).planDay).toBe('2026-10-10')
  })
  it('采购：有承诺日看承诺日，否则需求日；到货算完成', () => {
    const base = { id: 'P', status: 'OPEN' as const, needDate: d('2026-10-20'), promisedDate: null, arrivedDate: null }
    expect(purchaseFacts(base).planDay).toBe('2026-10-20')
    expect(purchaseFacts({ ...base, promisedDate: d('2026-10-25') }).planDay).toBe('2026-10-25')
    expect(purchaseFacts({ ...base, status: 'ARRIVED', arrivedDate: d('2026-10-18') })).toMatchObject({ done: true, doneDay: '2026-10-18' })
  })
  it('工序：厂外外协有承诺返回日看承诺日；完成日按工厂时区', () => {
    const base = { id: 'S', status: 'OUT' as const, mode: 'EXTERNAL_OUTSOURCE' as const, dueDate: d('2026-10-20'), promisedReturnDate: d('2026-10-23'), finishedAt: null }
    expect(stepFacts(base, () => 'x').planDay).toBe('2026-10-23')
    expect(stepFacts({ ...base, mode: 'SELF', status: 'PENDING' }, () => 'x').planDay).toBe('2026-10-20')
    expect(stepFacts({ ...base, status: 'DONE', finishedAt: new Date('2026-10-18T20:00:00Z') }, () => '2026-10-19')).toMatchObject({ done: true, doneDay: '2026-10-19' })
  })
  it('装配节点：齐套算完成，完成日取记录的齐套日（不随今天变，晚于需求日也照实）；没有齐套日为 null；清单为空不算完成', () => {
    expect(assemblyFacts({ id: 'A', needDate: d('2026-10-25') }, { total: 2, ready: 2, readyDay: '2026-10-12' }, TODAY)).toMatchObject({ done: true, doneDay: '2026-10-12' })
    expect(assemblyFacts({ id: 'A', needDate: d('2026-10-10') }, { total: 2, ready: 2, readyDay: '2026-10-15' }, TODAY).doneDay).toBe('2026-10-15')
    expect(assemblyFacts({ id: 'A', needDate: d('2026-10-25') }, { total: 2, ready: 2 }, TODAY)).toMatchObject({ done: true, doneDay: null })
    expect(assemblyFacts({ id: 'A', needDate: d('2026-10-25') }, { total: 0, ready: 0 }, TODAY).done).toBe(false)
  })
})

describe('自动完成 autoDone', () => {
  it('计入的任务 ≥ 1 且全部完成 → 完成，完成日取最晚', () => {
    expect(autoDone([task({ done: true, doneDay: '2026-10-10' }), task({ done: true, doneDay: '2026-10-15' }), task({ excluded: true })], TODAY)).toEqual({ done: true, day: '2026-10-15' })
  })
  it('有没完成的、没有任务、只有已取消的 → 不算完成', () => {
    expect(autoDone([task({ done: true, doneDay: '2026-10-10' }), task()], TODAY).done).toBe(false)
    expect(autoDone([], TODAY).done).toBe(false)
    expect(autoDone([task({ excluded: true, done: true })], TODAY).done).toBe(false)
  })
})

describe('节点预计日与顺延 estimateNodes', () => {
  it('没有任务、计划日未到：预计 = 计划日，不晚', () => {
    const [n] = estimateNodes([node('A', '2026-10-25')], TODAY)
    expect(n).toMatchObject({ expectedDay: '2026-10-25', delayDays: 0, driver: 'self', done: false })
  })
  it('计划日已过还没完成：最早今天', () => {
    const [n] = estimateNodes([node('A', '2026-10-15')], TODAY)
    expect(n).toMatchObject({ expectedDay: TODAY, delayDays: 4, driver: 'today' })
  })
  it('挂靠任务晚于节点日：节点被推后，计数正确', () => {
    const [n] = estimateNodes([node('A', '2026-10-25', [task({ planDay: '2026-10-28' }), task({ planDay: '2026-10-10' }), task({ done: true, doneDay: '2026-10-01' })])], TODAY)
    expect(n).toMatchObject({ expectedDay: '2026-10-28', delayDays: 3, driver: 'task', taskCount: 3, doneCount: 1, overdueCount: 1, lateCount: 1 })
  })
  it('前序节点晚了，后续节点按原间隔顺延', () => {
    const est = estimateNodes(
      [node('A', '2026-10-25', [task({ planDay: '2026-10-29' })]), node('B', '2026-11-05'), node('C', '2026-11-20', [task({ planDay: '2026-11-30' })])],
      TODAY,
    )
    expect(est.map((n) => [n.expectedDay, n.delayDays, n.driver])).toEqual([
      ['2026-10-29', 4, 'task'],
      ['2026-11-09', 4, 'prev'],
      ['2026-11-30', 10, 'task'],
    ])
  })
  it('计划原本倒挂时，后续预计完成不能早于前置完成次日', () => {
    const est = estimateNodes([node('A', '2026-10-25', [task({ planDay: '2026-10-27' })]), node('B', '2026-10-20')], TODAY)
    expect(est[1]).toMatchObject({ expectedDay: '2026-10-28', expectedStartDay: null, delayDays: 8, driver: 'prev' })
  })
  it('有任务时忽略历史手动完成：预计 = 自动完成日，后续按实际顺延', () => {
    const est = estimateNodes(
      [node('A', '2026-10-10', [task({ done: true, doneDay: '2026-10-08' })], '2026-10-12'), node('B', '2026-10-30')],
      TODAY,
    )
    expect(est[0]).toMatchObject({ done: true, doneBy: 'AUTO', actualDay: '2026-10-08', expectedDay: '2026-10-08', delayDays: -2, driver: 'actual' })
    expect(est[1]).toMatchObject({ expectedDay: '2026-10-30', delayDays: 0 })
    const auto = estimateNodes([node('A', '2026-10-10', [task({ done: true, doneDay: '2026-10-08' })])], TODAY)[0]
    expect(auto).toMatchObject({ done: true, doneBy: 'AUTO', actualDay: '2026-10-08', delayDays: -2 })
  })
  it('新增或撤销有效任务的完成恢复执行中，空节点仍可手动完成', () => {
    for (const tasks of [[task()], [task({ done: true }), task()], [task({ excluded: true }), task()]]) {
      expect(estimateNodes([node('A', '2026-10-25', tasks, '2026-10-12')], TODAY)[0]).toMatchObject({ done: false, doneBy: null, actualDay: null })
    }
    expect(estimateNodes([node('A', '2026-10-25', [], '2026-10-12')], TODAY)[0]).toMatchObject({ done: true, doneBy: 'MANUAL' })
    const parent = node('P', '2026-10-25', [], '2026-10-12')
    const child = { ...node('C', '2026-10-25'), parent: 'P' }
    expect(estimateNodes([parent, child], TODAY)[0]).toMatchObject({ done: false })
    expect(estimateNodes([parent, { ...child, manualDoneDay: '2026-10-15' }], TODAY)[0]).toMatchObject({ done: true, doneBy: 'AUTO', actualDay: '2026-10-15' })
  })
  it.each(['drawing', 'purchase'] as const)('仅取消的 %s 不自动完成，有历史手动完成时恢复原完成日', (kind) => {
    const cancelled = [task({ kind, excluded: true, doneDay: '2026-10-18' })]
    expect(estimateNodes([node('A', '2026-10-25', cancelled)], TODAY)[0]).toMatchObject({ done: false, doneBy: null, actualDay: null, taskCount: 0 })
    expect(estimateNodes([node('A', '2026-10-25', cancelled, '2026-10-12')], TODAY)[0]).toMatchObject({ done: true, doneBy: 'MANUAL', actualDay: '2026-10-12', expectedDay: '2026-10-12', taskCount: 0 })
    const active = task({ kind, id: 'active', done: true, doneDay: '2026-10-15' })
    expect(estimateNodes([node('A', '2026-10-25', [...cancelled, active], '2026-10-12')], TODAY)[0]).toMatchObject({ done: true, doneBy: 'AUTO', actualDay: '2026-10-15', taskCount: 1, doneCount: 1 })
    const parent = node('P', '2026-10-25', cancelled, '2026-10-12')
    const child = { ...node('C', '2026-10-25'), parent: 'P' }
    expect(estimateNodes([parent, child], TODAY)[0]).toMatchObject({ done: false, doneBy: null, actualDay: null })
    expect(estimateNodes([parent, { ...child, manualDoneDay: '2026-10-15' }], TODAY)[0]).toMatchObject({ done: true, doneBy: 'AUTO', actualDay: '2026-10-15' })
  })
})

describe('预计交期 forecastPlan', () => {
  it('最后一个节点的预计日；与 QMS 交期比得出拖期；延误节点数', () => {
    const f = forecastPlan([node('A', '2026-10-25', [task({ planDay: '2026-10-29' })]), node('B', '2026-11-30')], '2026-11-30', TODAY)
    expect(f).toMatchObject({ expectedDelivery: null, deliveryDelayDays: null, delayedNodes: 2, sourceNodes: 1 })
    expect(f.dateConflicts).toContainEqual(expect.objectContaining({ code: 'MISSING_START', nodeId: 'B', blocksPublish: true }))
  })
  it('不拖期为 0 或负；没有节点为 null', () => {
    expect(forecastPlan([node('A', '2026-11-20')], '2026-11-30', TODAY)).toMatchObject({ expectedDelivery: '2026-11-20', deliveryDelayDays: -10, delayedNodes: 0 })
    expect(forecastPlan([], '2026-11-30', TODAY)).toMatchObject({ expectedDelivery: null, deliveryDelayDays: null, delayedNodes: 0 })
  })
})

describe('源头节点 source / upstream', () => {
  it('自身延误的是源头；只因上游顺延的不是（标受上游影响）；自身也晚但更晚是上游推的：两者都标', () => {
    const est = estimateNodes(
      [
        node('A', '2026-10-25', [task({ planDay: '2026-10-29' })]), // 自身晚 4
        node('B', '2026-11-05'), // 只因顺延晚 4
        node('C', '2026-11-20', [task({ planDay: '2026-11-22' })]), // 自身晚 2，顺延晚 4
      ],
      TODAY,
    )
    expect(est.map((n) => [n.source, n.upstream, n.selfDelayDays, n.delayDays, n.selfDriver])).toEqual([
      [true, false, 4, 4, 'task'],
      [false, true, 0, 4, 'self'],
      [true, true, 2, 4, 'task'],
    ])
    expect(forecastPlan([node('A', '2026-10-25', [task({ planDay: '2026-10-29' })]), node('B', '2026-11-05')], '2026-11-30', TODAY)).toMatchObject({ delayedNodes: 2, sourceNodes: 1 })
  })
  it('计划日已过仍未完成：上游没推后时算自身延误（源头）；上游已经推过计划日时算受上游影响', () => {
    const [a] = estimateNodes([node('A', '2026-10-15')], TODAY)
    expect(a).toMatchObject({ source: true, selfDelayDays: 4, selfDriver: 'today' })
    const est = estimateNodes([node('A', '2026-10-10', [task({ planDay: '2026-10-25' })]), node('B', '2026-10-16')], TODAY)
    // B 计划日已过，但 A 预计 10-25，顺延到 10-31：B 不是源头
    expect(est[1]).toMatchObject({ source: false, upstream: true, expectedDay: '2026-10-31', selfDelayDays: 0 })
  })
  it('已完成的节点不是源头也不受上游影响', () => {
    const [a] = estimateNodes([node('A', '2026-10-10', [], '2026-10-14')], TODAY)
    expect(a).toMatchObject({ done: true, source: false, upstream: false, selfDelayDays: 4 })
  })
})

describe('W9 judgeW9 / judgeW9Plan / 摘要 / lateWarning', () => {
  it('节点级只报源头，按自身延误天数：1 天黄、3 天红', () => {
    expect(judgeW9({ source: true, selfDelayDays: 1 }, T9)).toBe('YELLOW')
    expect(judgeW9({ source: true, selfDelayDays: 2 }, T9)).toBe('YELLOW')
    expect(judgeW9({ source: true, selfDelayDays: 3 }, T9)).toBe('RED')
    expect(judgeW9({ source: false, selfDelayDays: 0 }, T9)).toBeNull()
    expect(judgeW9({ source: false, selfDelayDays: 5 }, T9)).toBeNull() // 已完成
  })
  it('黄阈值调大后晚 1 天不报', () => {
    expect(judgeW9({ source: true, selfDelayDays: 1 }, { remindHours: null, yellowDays: 2, redDays: 5 })).toBeNull()
  })
  it('工单级：预计交期晚于合同交期才报，红', () => {
    expect(judgeW9Plan(1)).toBe('RED')
    expect(judgeW9Plan(0)).toBeNull()
    expect(judgeW9Plan(-3)).toBeNull()
    expect(judgeW9Plan(null)).toBeNull()
  })
  it('摘要', () => {
    expect(w9Summary({ selfExpectedDay: '2026-11-06', selfDelayDays: 1, selfDriver: 'task', expectedDay: '2026-11-06', delayDays: 1 }, '2026-11-05')).toBe('计划 2026-11-05，预计 2026-11-06 完成，晚 1 天（部门任务延误）')
    expect(w9Summary({ selfExpectedDay: '2026-11-07', selfDelayDays: 2, selfDriver: 'task', expectedDay: '2026-11-09', delayDays: 4 }, '2026-11-05')).toBe(
      '计划 2026-11-05，预计 2026-11-07 完成，晚 2 天（部门任务延误）；加上游顺延预计 2026-11-09',
    )
    expect(w9PlanSummary('2026-11-30', { expectedDelivery: '2026-12-04', deliveryDelayDays: 4 }, ['设计出图', '关键物料到货'])).toBe(
      '合同交期 2026-11-30，按总计划预计 2026-12-04 交付，拖期 4 天；源头延误节点：设计出图、关键物料到货',
    )
  })
  it('部门日期晚于节点日才提示', () => {
    expect(lateWarning('需求日', '2026-10-27', { name: '装配', planDay: '2026-10-25' })).toContain('晚 2 天')
    expect(lateWarning('需求日', '2026-10-25', { name: '装配', planDay: '2026-10-25' })).toBeNull()
    expect(lateWarning('需求日', '2026-10-27', null)).toBeNull()
    expect(lateWarning('需求日', null, { name: '装配', planDay: '2026-10-25' })).toBeNull()
  })
})

describe('部门计划二次分解：其他任务 planTaskFacts / 未分解 judgeSplit', () => {
  it('其他任务：填了完成日 = 完成；看计划完成日；不会被排除', () => {
    expect(planTaskFacts({ id: 'K', planDate: d('2026-10-25'), doneDate: null })).toEqual({ kind: 'task', id: 'K', excluded: false, done: false, doneDay: null, planDay: '2026-10-25' })
    expect(planTaskFacts({ id: 'K', planDate: d('2026-10-25'), doneDate: d('2026-10-20') })).toMatchObject({ done: true, doneDay: '2026-10-20' })
  })

  it('其他任务和其他记录一样计入节点预计日、自动完成', () => {
    const late = planTaskFacts({ id: 'K', planDate: d('2026-10-28'), doneDate: null })
    const [n] = estimateNodes([node('N', '2026-10-25', [late])], TODAY)
    expect(n).toMatchObject({ expectedDay: '2026-10-28', driver: 'task', source: true, taskCount: 1 })
    const done = planTaskFacts({ id: 'K', planDate: d('2026-10-28'), doneDate: d('2026-10-18') })
    expect(estimateNodes([node('N', '2026-10-25', [done])], TODAY)[0]).toMatchObject({ done: true, doneBy: 'AUTO', actualDay: '2026-10-18' })
  })

  it('未分解：没完成、没有部门任务、发布后过了提醒小时数才提醒；提醒小时数为空不报', () => {
    const H = 3_600_000
    const leaf = { done: false, taskCount: 0, children: [] }
    expect(judgeSplit(leaf, 72 * H, 72)).toBe('REMIND')
    expect(judgeSplit(leaf, 71 * H, 72)).toBeNull()
    expect(judgeSplit({ ...leaf, taskCount: 1 }, 100 * H, 72)).toBeNull()
    expect(judgeSplit({ ...leaf, done: true }, 100 * H, 72)).toBeNull()
    expect(judgeSplit({ ...leaf, children: ['child'] }, 100 * H, 72)).toBeNull()
    expect(judgeSplit(leaf, 100 * H, null)).toBeNull()
  })

  it('以节点为对象的 W9 预警类型只有一份清单', () => {
    expect(['planNode', 'planConfirm', 'planSplit'].every(isPlanNodeAlert)).toBe(true)
    expect(isPlanNodeAlert('plan')).toBe(false)
  })
})

// ───── 前置节点（10-22，按项目部在用的《机场行李车项目计划》：多条线并行）─────
describe('前置节点 resolvePreds / topoOrder', () => {
  it('不填 = 上一个节点；[] = 没有前置；去掉自己和不存在的 ID', () => {
    const m = resolvePreds([
      { id: 'A', preds: null },
      { id: 'B', preds: null },
      { id: 'C', preds: [] },
      { id: 'D', preds: ['A', 'D', 'X', 'A'] },
    ])
    expect(Object.fromEntries(m)).toEqual({ A: [], B: ['A'], C: [], D: ['A'] })
  })
  it('拓扑顺序前置在前；成环返回 null（含默认的"上一个"）', () => {
    const ids = ['A', 'B', 'C']
    expect(topoOrder(ids, new Map([['A', ['C']], ['B', []], ['C', ['B']]]))).toEqual(['B', 'C', 'A'])
    // A 自定前置 = C，B、C 默认等上一个 → A→B→C→A 成环
    expect(topoOrder(ids, resolvePreds([{ id: 'A', preds: ['C'] }, { id: 'B' }, { id: 'C' }]))).toBeNull()
  })
  it('连接余量：有开始日时 = 前置计划完成日到开始日前一天之间的天数，没有开始日为 0', () => {
    expect(linkFloat('2026-10-10', '2026-10-15')).toBe(4)
    expect(linkFloat('2026-10-14', '2026-10-15')).toBe(0)
    expect(linkFloat('2026-10-20', '2026-10-15')).toBe(0) // 计划本来就重叠
    expect(linkFloat('2026-10-10', null)).toBeNull()
  })
})

describe('机场行李车计划：只沿前置节点顺延、余量、关键节点', () => {
  // 18 个节点（seq, 名称, 交期前天数, 工期, 前置），交期 2026-10-31，与迁移里内置的"特种车辆"模板一致
  const PLAN: [string, number, number, number[]][] = [
    ['开工通知', 99, 1, []], ['结构图纸', 46, 53, [1]], ['原材料采购计划', 54, 45, [1]], ['主要外购件采购计划', 81, 18, [1]],
    ['其他外购件采购计划', 74, 25, [1]], ['电器件采购计划', 81, 18, [1]], ['液压件采购计划', 81, 18, [1]], ['原材料采购及复验', 31, 23, [3]],
    ['车桥、轮辋、轮胎', 18, 63, [4]], ['油缸', 21, 60, [4]], ['标准件', 21, 53, [5]], ['电气件', 21, 60, [6]], ['液压件', 21, 60, [7]],
    ['车架', 19, 12, [2, 8]], ['表面处理喷漆', 17, 2, [14]], ['装配', 9, 8, [9, 10, 11, 12, 13, 15]], ['调试', 1, 8, [16]], ['发货', 0, 1, [17]],
  ]
  const DELIVERY = '2026-10-31'
  /** doneUpTo：前几个节点按计划完成；late：第 seq 个节点挂一条预计到某天的任务 */
  const build = (doneUpTo: number, late: Record<number, string> = {}, linear = false): NodeFacts[] =>
    PLAN.map(([, days, dur, preds], i) => {
      const planDay = addDays(DELIVERY, -days)
      return {
        id: String(i + 1),
        planDay,
        startDay: linear ? null : addDays(planDay, -(dur - 1)),
        preds: linear ? null : preds.map(String),
        manualDoneDay: i < doneUpTo ? planDay : null,
        tasks: late[i + 1] ? [task({ kind: 'task', id: `t${i + 1}`, planDay: late[i + 1] })] : [],
      }
    })
  const late = (f: ReturnType<typeof forecastPlan>) => f.nodes.filter((n) => n.delayDays > 0 && !n.done).map((n) => n.id)

  it('8/12 三份清单晚 1 天：旧的一条主线把后面 15 个节点全推晚、交期拖 1 天；按前置只影响对应的采购线，交期不变', () => {
    // 8/12：开工通知完成；8/11 到期的三份清单（主要外购件、电器件、液压件）都还没完成
    const old = forecastPlan(build(1, {}, true), DELIVERY, '2026-08-12')
    expect(old.deliveryDelayDays).toBeNull()
    expect(old.dateConflicts.some((conflict) => conflict.code === 'MISSING_START')).toBe(true)
    expect(late(old)).toEqual(['3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18'])
    const f = forecastPlan(build(1), DELIVERY, '2026-08-12')
    expect(f.deliveryDelayDays).toBe(0)
    // 只有三份清单自己和它们各自的采购线晚 1 天；车架、装配、发货不受影响
    expect(late(f)).toEqual(['4', '6', '7', '9', '10', '12', '13'])
    expect(f.sourceNodes).toBe(3)
    const e = f.nodes.find((n) => n.id === '9')!
    expect(e).toMatchObject({ driver: 'prev', pushedBy: '4', upstream: true, source: false })
    // 车桥晚 1 天进装配前正好用掉 1 天空档：关键；油缸到装配还有 3 天余量
    expect(e.slackDays).toBe(0)
    expect(f.nodes.find((n) => n.id === '10')!.slackDays).toBe(3)
  })

  it('9/20 油缸预计晚 3 天：在到装配的 4 天空档内，不影响交期，余量剩 1 天', () => {
    const f = forecastPlan(build(7, { 10: '2026-10-13' }), DELIVERY, '2026-09-20')
    expect(f.deliveryDelayDays).toBe(0)
    expect(late(f)).toEqual(['10'])
    expect(f.nodes.find((n) => n.id === '10')!.slackDays).toBe(1)
  })

  it('9/20 油缸预计晚 6 天：超出空档 2 天，装配、调试、发货顺延 2 天，余量 -2', () => {
    const f = forecastPlan(build(7, { 10: '2026-10-16' }), DELIVERY, '2026-09-20')
    expect(f.deliveryDelayDays).toBe(2)
    expect(late(f)).toEqual(['10', '16', '17', '18'])
    expect(f.nodes.find((n) => n.id === '16')).toMatchObject({ pushedBy: '10', delayDays: 2 })
    expect(isCritical(f.nodes.find((n) => n.id === '10')!)).toBe(true)
    expect(f.nodes.find((n) => n.id === '10')!.slackDays).toBe(-2)
  })

  it('原材料复验晚 4 天：车架（前置 = 结构图纸 + 原材料）及后面全部顺延 4 天；并行的采购线不受影响', () => {
    const f = forecastPlan(build(7, { 8: '2026-10-04' }), DELIVERY, '2026-09-20')
    expect(f.deliveryDelayDays).toBe(4)
    expect(late(f)).toEqual(['8', '14', '15', '16', '17', '18'])
    expect(f.sourceNodes).toBe(1)
  })

  it('按时进行时：关键路径余量 0，不在关键路径上的有余量；已完成的不算余量', () => {
    const f = forecastPlan(build(1), DELIVERY, '2026-07-25')
    const slack = Object.fromEntries(f.nodes.map((n) => [n.id, n.slackDays]))
    expect(slack['1']).toBeNull() // 已完成
    expect(slack['18']).toBe(0)
    expect(slack['14']).toBe(0) // 车架
    expect(slack['10']).toBe(4) // 油缸 10-10 完成，装配 10-15 开始
    expect(slack['13']).toBe(4)
  })

  it('不传交期时不算余量；没有后续节点的（漏连）余量为 null', () => {
    expect(estimateNodes(build(0), '2026-07-20').every((n) => n.slackDays === null)).toBe(true)
    const nodes = build(0)
    nodes[15]!.preds = ['9', '10', '11', '12', '15'] // 装配漏连液压件（#13）
    const est = estimateNodes(nodes, '2026-07-20', DELIVERY)
    expect(est.find((n) => n.id === '13')!.slackDays).toBeNull()
  })
})

// ───── 子节点（10-22，zhao：悬挂要挂在下料组焊下面）─────
describe('子节点：上级等子节点、子节点默认没有前置', () => {
  // A 原材料 → P 下料组焊（子节点 C1 车架、C2 悬挂）→ B 机加；子节点顺序号比 B 大（后加的）
  const A: NodeFacts = node('A', '2026-11-01')
  const P: NodeFacts = node('P', '2026-11-20')
  const B: NodeFacts = node('B', '2026-11-30')
  const C1: NodeFacts = { ...node('C1', '2026-11-15'), parent: 'P' }
  const C2: NodeFacts = { ...node('C2', '2026-11-18'), parent: 'P' }
  const input = [A, P, B, C1, C2]

  it('按层级排：子节点紧跟上级；只认一层；最后一个一级节点', () => {
    expect(treeOrder(input).map((n) => n.id)).toEqual(['A', 'P', 'C1', 'C2', 'B'])
    expect(childrenOf(input).get('P')).toEqual(['C1', 'C2'])
    // 孙节点当一级节点处理
    const G = { ...node('G', '2026-11-10'), parent: 'C1' }
    expect(childrenOf([...input, G]).get('C1')).toEqual([])
    expect(lastTopNode(input)?.id).toBe('B')
    expect(lastTopNode([A, P, C1])?.id).toBe('P')
  })

  it('默认前置：一级节点等上一个一级节点（不接到子节点上），子节点没有前置（10-23）；子节点选上级当前置的丢掉', () => {
    const preds = resolvePreds(treeOrder(input))
    expect(preds.get('P')).toEqual(['A'])
    expect(preds.get('C1')).toEqual([])
    expect(preds.get('C2')).toEqual([])
    expect(preds.get('B')).toEqual(['P'])
    expect(resolvePreds(treeOrder([A, P, { ...C1, preds: ['P', 'A'] }])).get('C1')).toEqual(['A'])
  })

  it('子节点晚了：子节点是源头，上级被推后（受子节点影响，不算源头），后面的一级节点跟着晚', () => {
    const late = { ...C2, tasks: [task({ planDay: '2026-11-25' })] }
    const est = new Map(estimateNodes([A, P, B, C1, late], TODAY).map((e) => [e.id, e]))
    expect(est.get('C2')).toMatchObject({ source: true, selfDelayDays: 7, expectedDay: '2026-11-25' })
    expect(est.get('P')).toMatchObject({ source: false, upstream: true, pushedBy: 'C2', expectedDay: '2026-11-25', delayDays: 5, children: ['C1', 'C2'] })
    expect(est.get('B')).toMatchObject({ upstream: true, pushedBy: 'P', expectedDay: '2026-12-05', delayDays: 5 })
    expect(est.get('C1')).toMatchObject({ delayDays: 0, upstream: false })
    // 输出顺序同输入
    expect(estimateNodes([A, P, B, C1, late], TODAY).map((e) => e.id)).toEqual(['A', 'P', 'B', 'C1', 'C2'])
  })

  it('子节点都完成上级才自动完成（完成日取最晚），只完成一个不算', () => {
    const one = estimateNodes([A, P, B, { ...C1, manualDoneDay: '2026-10-15' }, C2], TODAY).find((e) => e.id === 'P')!
    expect(one.done).toBe(false)
    const all = estimateNodes([A, P, B, { ...C1, manualDoneDay: '2026-10-15' }, { ...C2, manualDoneDay: '2026-10-17' }], TODAY).find((e) => e.id === 'P')!
    expect(all).toMatchObject({ done: true, doneBy: 'AUTO', actualDay: '2026-10-17' })
  })

  it('预计交期看最后一个一级节点；余量沿子节点 → 上级 → 后续往回算', () => {
    const f = forecastPlan(input.map((n) => n.id === 'B' ? { ...n, startDay: '2026-11-21' } : n), '2026-12-05', TODAY)
    expect(f.lastNodeId).toBe('B')
    expect(f.expectedDelivery).toBe('2026-11-30')
    const slack = new Map(f.nodes.map((e) => [e.id, e.slackDays]))
    expect(slack.get('B')).toBe(5)
    expect(slack.get('P')).toBe(5)
    expect(slack.get('C2')).toBe(7) // 晚到上级计划日 11-20 之前不影响上级
    expect(slack.get('C1')).toBe(10)
  })
})

// ───── 父任务 = 汇总行（10-23，zhao：原材料来晚了，就影响下料和组对焊接，但不影响其他的）─────
describe('父任务是汇总行：只看子任务，延误只沿子任务的前置传', () => {
  // S 采购（M 原材料、Y 油缸、L 轮胎）→ W 下料组焊（F 车架、X 悬挂，都等原材料）；Z 装配等油缸、轮胎、下料组焊
  const S: NodeFacts = node('S', '2026-11-10')
  const M: NodeFacts = { ...node('M', '2026-11-01'), parent: 'S' }
  const Y: NodeFacts = { ...node('Y', '2026-11-05'), parent: 'S' }
  const L: NodeFacts = { ...node('L', '2026-11-10'), parent: 'S' }
  const W: NodeFacts = node('W', '2026-11-20') // 默认前置 = 上一个一级节点 S（整个采购）
  const F: NodeFacts = { ...node('F', '2026-11-15'), parent: 'W', preds: ['M'] }
  const X: NodeFacts = { ...node('X', '2026-11-20'), parent: 'W', preds: ['M'] }
  const Z: NodeFacts = { ...node('Z', '2026-11-30'), preds: ['Y', 'L', 'W'] }
  const late = (n: NodeFacts, day: string): NodeFacts => ({ ...n, tasks: [task({ planDay: day })] })
  const run = (list: NodeFacts[]) => new Map(estimateNodes(list, TODAY).map((e) => [e.id, e]))

  it('原材料晚 5 天：车架、悬挂、下料组焊跟着晚；油缸、轮胎不受影响', () => {
    const est = run([S, late(M, '2026-11-06'), Y, L, W, F, X, Z])
    expect(est.get('F')).toMatchObject({ delayDays: 5, pushedBy: 'M' })
    expect(est.get('X')).toMatchObject({ delayDays: 5, pushedBy: 'M' })
    expect(est.get('W')).toMatchObject({ delayDays: 5, source: false })
    expect(est.get('Y')!.delayDays).toBe(0)
    expect(est.get('L')!.delayDays).toBe(0)
    expect(est.get('S')!.delayDays).toBe(0) // 采购汇总 = 最晚的子任务（轮胎 11-10），原材料晚到 11-06 不拖采购
  })

  it('轮胎晚 5 天：采购汇总晚，装配晚；下料组焊（只等原材料）不受影响', () => {
    const est = run([S, M, Y, late(L, '2026-11-15'), W, F, X, Z])
    expect(est.get('S')!.delayDays).toBe(5)
    expect(est.get('W')!.delayDays).toBe(0)
    expect(est.get('F')!.delayDays).toBe(0)
    expect(est.get('Z')).toMatchObject({ delayDays: 5, pushedBy: 'L' })
  })

  it('上级自己的前置不推它，也不往下传：采购晚了，只等原材料的下料组焊不受影响（以前默认等整个采购）', () => {
    const est = run([late(S, '2026-11-15'), M, Y, L, W, F, X, Z])
    expect(est.get('W')!.delayDays).toBe(0)
    const noLink = run([late(M, '2026-11-06'), S, Y, L, W, { ...F, preds: null }, X, Z].map((n) => (n.id === 'M' ? { ...n, parent: 'S' } : n)))
    expect(noLink.get('F')!.delayDays).toBe(0) // 车架没设前置：不受原材料影响
    expect(noLink.get('X')!.delayDays).toBe(5)
  })
})

describe('影响范围 downstreamOf（10-23）', () => {
  it('沿前置、子节点 → 汇总行往后一路列；汇总行自己的前置不算；不在链上的不列', () => {
    const S: NodeFacts = node('S', '2026-11-10')
    const M: NodeFacts = { ...node('M', '2026-11-01'), parent: 'S' }
    const L: NodeFacts = { ...node('L', '2026-11-10'), parent: 'S' }
    const W: NodeFacts = node('W', '2026-11-20')
    const G: NodeFacts = { ...node('G', '2026-11-10'), parent: 'W', preds: [] } // 工艺：不等原材料
    const F: NodeFacts = { ...node('F', '2026-11-15'), parent: 'W', preds: ['M'] } // 下料：等原材料
    const Z: NodeFacts = { ...node('Z', '2026-11-30'), preds: ['L', 'W'] }
    const d = downstreamOf(estimateNodes([S, M, L, W, G, F, Z], TODAY))
    expect(d.get('M')).toEqual(['S', 'W', 'F', 'Z'])
    expect(d.get('G')).toEqual(['W', 'Z'])
    expect(d.get('L')).toEqual(['S', 'Z'])
    expect(d.get('S')).toEqual([]) // 采购汇总晚了 = 某个子节点晚了，各自的影响看子节点；W 的默认前置 S 不推 W
    expect(d.get('Z')).toEqual([])
  })
})

describe('查环 / 排序和推后用同一套边（10-23 评审）', () => {
  it('汇总行自己的前置不算边：S 默认等 A，A 再等 S（= 等 S 的子节点）不成环，A 照常被子节点推后', () => {
    const A: NodeFacts = { ...node('A', '2026-11-30'), preds: ['S'] }
    const S: NodeFacts = { ...node('S', '2026-11-10'), preds: ['A'] }
    const C: NodeFacts = { ...node('C', '2026-11-10'), parent: 'S', tasks: [task({ planDay: '2026-11-13' })] }
    const nodes = treeOrder([A, S, C])
    expect(topoOrder(nodes.map((n) => n.id), waitsOn(resolvePreds(nodes), childrenOf(nodes)))).not.toBeNull()
    const est = new Map(estimateNodes([A, S, C], TODAY).map((e) => [e.id, e]))
    expect(est.get('A')).toMatchObject({ delayDays: 3, pushedBy: 'S' })
  })
})

describe('大纲编号 outlineCodes（10-23：阶段 = 1 级、节点 = 2 级、子节点 = 3 级）', () => {
  const n = (id: string, phase: string | null, parentId: string | null = null) => ({ id, phase, parentId })
  it('有阶段：阶段.节点.子节点；同名阶段不连续时算新的一组', () => {
    const codes = outlineCodes([n('a', '开工'), n('b', '设计'), n('c', '设计'), n('d', '生产'), n('d1', '生产', 'd'), n('d2', '生产', 'd'), n('e', '设计')])
    expect(Object.fromEntries(codes)).toEqual({ a: '1.1', b: '2.1', c: '2.2', d: '3.1', d1: '3.1.1', d2: '3.1.2', e: '4.1' })
  })
  it('部分节点没阶段：没阶段的连续节点也算一组', () => {
    const codes = outlineCodes([n('a', null), n('b', null), n('c', '采购')])
    expect(Object.fromEntries(codes)).toEqual({ a: '1.1', b: '1.2', c: '2.1' })
  })
  it('全部没阶段：节点.子节点', () => {
    const codes = outlineCodes([n('a', null), n('b', null), n('b1', null, 'b'), n('c', null)])
    expect(Object.fromEntries(codes)).toEqual({ a: '1', b: '2', b1: '2.1', c: '3' })
  })
})

describe('节点预警跳哪 planNodeAlertLink', () => {
  it('超时未接收、未分解 → 部门计划页（电脑 / 手机）；延误 → 项目计划页', () => {
    expect(planNodeAlertLink('planConfirm', 'WO 1', 'n1')).toEqual({ pc: '/dept-plan?node=n1', mobile: '/m/dept-plan?node=n1' })
    expect(planNodeAlertLink('planSplit', 'WO 1', 'n1')).toEqual({ pc: '/dept-plan?node=n1', mobile: '/m/dept-plan?node=n1' })
    expect(planNodeAlertLink('planNode', 'WO 1', 'n1')).toEqual({ pc: '/plan?wo=WO%201&node=n1', mobile: null })
  })
})
