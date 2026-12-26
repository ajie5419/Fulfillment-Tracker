/** 节点自动完成、前置顺延与余量；纯函数，不访问数据库。 */
import { addDays, dayDiff, nextFactoryWorkDay } from '../../../shared/dates'
import type { TaskFacts, NodeFacts, NodeEstimate } from './estimate-types'
import { estimateTask } from './task-estimates'
import { treeOrder, resolvePreds, childrenOf, topoOrder, waitsOn, pushersOf, lastTopNode, shipmentNodes } from './graph'

const maxDay = (a: string, b: string) => (a >= b ? a : b)

/** 节点是否自动完成：计入的挂靠任务 ≥ 1 且全部完成；完成日 = 最晚的完成日（不知道的按今天） */
export function autoDone(tasks: TaskFacts[], today: string): { done: boolean; day: string | null } {
  const counted = tasks.filter((t) => !t.excluded)
  if (!counted.length || !counted.every((t) => t.done)) return { done: false, day: null }
  return { done: true, day: counted.map((t) => t.doneDay ?? today).reduce(maxDay) }
}

/**
 * 算每个节点的预计日（nodes 按顺序号排好；输出顺序同输入）。
 * 只沿前置节点往后推：前置节点 p 晚了 d 天（预计 - 计划），扣掉连接余量后还晚的天数加到本节点计划日上；多个前置取最晚。
 * 没有自定前置的一级节点默认前置 = 上一个一级节点（和 R14 的一条主线一致）；子节点默认没有前置。
 * 有子节点的节点是汇总行（10-23 zhao：子任务是父任务的细分）：只被子节点推后（不早于最晚的子节点预计日，算"受上游影响"），
 * 自己的前置只当子节点的默认前置、不直接推它——这样原材料晚了只影响等原材料的下料、组焊，不会经"采购"汇总殃及别的；
 * 挂靠任务和子节点都完成才自动完成。
 * deliveryDay 给了时再从最后一个一级节点往前算余量（slackDays）。
 */
export function estimateNodes(input: NodeFacts[], today: string, deliveryDay?: string, offDays: ReadonlySet<string> = new Set()): NodeEstimate[] {
  const nodes = treeOrder(input)
  const ids = nodes.map((n) => n.id)
  let preds = resolvePreds(nodes)
  let kids = childrenOf(nodes)
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const order = topoOrder(ids, waitsOn(preds, kids))
  // 兜底：有环时退回一条主线（不分上下级）
  if (!order) {
    preds = new Map(nodes.map((n, i) => {
      const previous = nodes[i - 1]
      return [n.id, previous ? [previous.id] : []]
    }))
    kids = new Map(ids.map((id) => [id, []]))
  }
  const parentOf = new Map<string, string>()
  for (const [p, cs] of kids) for (const c of cs) parentOf.set(c, p)
  const est = new Map<string, NodeEstimate>()
  /** 前置 p 把 n 推到哪天（扣掉连接余量；可能早于 n 的计划日 = 不推）；p 是 n 的子节点时就是 p 的预计日 */
  const pushOf = (p: NodeEstimate, n: NodeFacts) => {
    if (parentOf.get(p.id) === n.id) return p.expectedDay
    const earliest = nextFactoryWorkDay(p.expectedDay, offDays)
    const predNode = byId.get(p.id)
    if (!n.startDay) return maxDay(addDays(n.planDay, dayDiff(predNode?.planDay ?? p.expectedDay, p.expectedDay)), earliest)
    return addDays(earliest, Math.max(0, dayDiff(n.startDay, n.planDay)))
  }
  /** 能推后节点的：有子任务的父任务是汇总行，只看子任务（自己的前置只当子任务的默认前置，不直接推它）；其余看前置 */
  const pushers = (id: string) => pushersOf({ children: kids.get(id) ?? [], preds: preds.get(id) ?? [] })
  for (const id of order ?? ids) {
    const n = byId.get(id)
    if (!n) continue
    const tasks = n.tasks.map((t) => ({ ...t, ...estimateTask(t, n.planDay, today) }))
    const counted = tasks.filter((t) => !t.excluded)
    const myKids = (kids.get(id) ?? []).flatMap((c) => {
      const ce = est.get(c)
      return ce ? [ce] : []
    })
    // 子节点当作挂靠任务一起算自动完成（完成日 = 子节点实际完成日）
    const auto = autoDone(
      [...n.tasks, ...myKids.map((c): TaskFacts => ({ kind: 'task', id: c.id, excluded: false, done: c.done, doneDay: c.actualDay, planDay: null }))],
      today,
    )
    // Active child work owns completion; cancelled tasks no longer suppress a
    // historical manual completion date when no effective work remains.
    const manualDay = counted.length || myKids.length ? null : n.manualDoneDay
    const doneBy = manualDay ? 'MANUAL' : auto.done ? 'AUTO' : null
    const actualDay = manualDay ?? auto.day
    const myPreds = preds.get(id) ?? []
    let expectedDay: string
    let driver: NodeEstimate['driver']
    let selfExpectedDay: string
    let selfDriver: NodeEstimate['selfDriver']
    let upstream = false
    let pushedBy: string | null = null
    if (actualDay) {
      expectedDay = selfExpectedDay = actualDay
      driver = selfDriver = 'actual'
    } else {
      // 自身：计划日、挂靠任务
      selfExpectedDay = n.planDay
      selfDriver = 'self'
      const taskMax = counted.map((t) => t.expectedDay).filter((d): d is string => !!d)
      if (taskMax.length) {
        const m = taskMax.reduce(maxDay)
        if (m > selfExpectedDay) [selfExpectedDay, selfDriver] = [m, 'task']
      }
      // 前置节点（和子节点）推到的最晚一天
      let shifted: string | null = null
      for (const p of pushers(id)) {
        const pe = est.get(p)
        if (!pe) continue
        const d = pushOf(pe, n)
        if (!shifted || d > shifted) [shifted, pushedBy] = [d, p]
      }
      // 计划日已过仍未完成：前置没把它推到计划日之后时算自身的（否则是在等前置）
      if (today > selfExpectedDay && (!shifted || shifted <= n.planDay)) [selfExpectedDay, selfDriver] = [today, 'today']
      expectedDay = selfExpectedDay
      driver = selfDriver
      if (shifted && shifted > expectedDay) {
        ;[expectedDay, driver] = [shifted, 'prev']
        upstream = true
      } else pushedBy = null
      if (today > expectedDay) [expectedDay, driver, pushedBy] = [today, 'today', null]
    }
    const selfDelayDays = dayDiff(n.planDay, selfExpectedDay)
    est.set(id, {
      id,
      done: !!actualDay,
      doneBy,
      actualDay,
      expectedDay,
      expectedStartDay: actualDay || !n.startDay || myKids.length ? null : myPreds.reduce((start, pred) => maxDay(start, nextFactoryWorkDay(est.get(pred)?.expectedDay ?? n.planDay, offDays)), n.startDay),
      delayDays: dayDiff(n.planDay, expectedDay),
      driver,
      selfExpectedDay,
      selfDelayDays,
      selfDriver,
      source: !actualDay && selfDelayDays > 0,
      upstream: !actualDay && upstream && dayDiff(n.planDay, expectedDay) > 0,
      preds: myPreds,
      pushedBy,
      children: kids.get(id) ?? [],
      slackDays: null,
      taskCount: counted.length,
      doneCount: counted.filter((t) => t.done).length,
      overdueCount: counted.filter((t) => t.overdue).length,
      lateCount: counted.filter((t) => t.lateForNode).length,
      tasks,
    })
  }
  // 余量：从交期反推各节点最晚完成日，再与当前预计日比较；多个后续取最紧约束。
  const last = order ? lastTopNode(nodes) : nodes.at(-1)
  if (deliveryDay && last) {
    /** pushOf 的逆约束：汇总边同日；FS 边保留自然日工期，并反查最晚可开工的工厂工作日。 */
    const latestPusherDay = (p: NodeFacts, n: NodeFacts, latestFinish: string) => {
      if (parentOf.get(p.id) === n.id) return latestFinish
      const duration = n.startDay ? Math.max(0, dayDiff(n.startDay, n.planDay)) : 0
      let latestStart = addDays(latestFinish, -duration)
      while (offDays.has(latestStart)) latestStart = addDays(latestStart, -1)
      const latestPred = addDays(latestStart, -1)
      if (n.startDay) return latestPred
      // 旧数据的 pushOf 是 max(原计划间隔顺延, 次一工作日)，两条约束都必须满足。
      const intervalLimit = addDays(p.planDay, dayDiff(n.planDay, latestFinish))
      return latestPred < intervalLimit ? latestPred : intervalLimit
    }
    const slack = new Map<string, number>()
    // Every shipment constrains its own predecessors. The customer receipt
    // may be much later and must not consume production slack.
    const terminals = shipmentNodes(nodes)
    if (!terminals.size) terminals.add(last.id)
    for (const id of terminals) {
      const target = est.get(id)
      if (target && !target.done) slack.set(id, dayDiff(target.expectedDay, deliveryDay))
    }
    const succ = new Map<string, string[]>(ids.map((id) => [id, []]))
    for (const id of ids) for (const p of pushers(id)) succ.get(p)?.push(id)
    for (const id of [...(order ?? ids)].reverse()) {
      const me = est.get(id)
      const meFacts = byId.get(id)
      if (!me || !meFacts || me.done) continue
      let best: number | null = slack.get(id) ?? null
      for (const s of succ.get(id) ?? []) {
        const ss = slack.get(s)
        const successor = est.get(s)
        const succFacts = byId.get(s)
        if (ss == null || !successor || !succFacts || successor.done) continue
        const latestFinish = addDays(successor.expectedDay, ss)
        const v = dayDiff(me.expectedDay, latestPusherDay(meFacts, succFacts, latestFinish))
        if (best == null || v < best) best = v
      }
      if (best != null) slack.set(id, best)
    }
    for (const [id, v] of slack) {
      const item = est.get(id)
      if (item) item.slackDays = v
    }
  }
  return input.flatMap((n) => {
    const item = est.get(n.id)
    return item ? [item] : []
  })
}

/** 关键节点：没完成、余量 ≤ 0（再晚就拖交期） */
export const isCritical = (n: Pick<NodeEstimate, 'done' | 'slackDays'>) => !n.done && n.slackDays != null && n.slackDays <= 0

/** 延误节点：没完成、预计日晚于计划日 */
export const isDelayed = (n: Pick<NodeEstimate, 'done' | 'delayDays'>) => !n.done && n.delayDays > 0
