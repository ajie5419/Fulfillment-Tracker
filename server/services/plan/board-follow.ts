import { followNote } from '../../../shared/follow-record'
import type { Issue } from '@prisma/client'
import { resolveRiskScope, riskIssueWhere } from '../auth/risk-scope'
import { boardFollowQuery, type BoardFollowQuery } from '../../../shared/board-directory-query'
import { FOLLOW_KINDS, FOLLOW_PRIORITY, FOLLOW_WINDOW_DAYS, type FollowKind } from '../../../shared/board-follow'
import { addDays, shanghaiDay } from '../../../shared/dates'
import { nodeState } from '../../../shared/status'
import { isUnsplitPlanNode } from '../../../shared/plan-split'
import { prisma } from '../../utils/prisma'
import { dateFieldDay } from '../alerts/rules'
import { canOperate, isLeaderLike, type RoleContext } from '../auth/permissions'
import { BUSINESS_DEPT_NAME, loadDeptIndex, resolveBusinessDept } from '../auth/departments'
import { loadNames } from '../flow/names'
import { listIssues } from '../issues/queries'
import { outlineCodes } from './constants'
import { boardCandidates, boardPlans, type BoardFilters } from './list'

interface Option { id: string; name: string }
interface FollowRow {
  project: Option
  target: 'order' | 'node' | 'issue'
  id: string
  title: string
  kinds: FollowKind[]
  priority: number
  dept: Option | null
  owners: Option[]
  date: string | null
  expected: string | null
  delay: number
  reason: string
}

function compare(a: FollowRow, b: FollowRow, sort: BoardFollowQuery['sort']) {
  const date = a.date && b.date ? a.date.localeCompare(b.date) : Number(!a.date) - Number(!b.date)
  const delay = b.delay - a.delay
  const priority = a.priority - b.priority
  return (sort === 'date' ? date : sort === 'delay' ? delay : priority)
    || priority || delay || date || a.project.id.localeCompare(b.project.id) || a.id.localeCompare(b.id)
}

type BoardItem = ReturnType<typeof boardPlans> extends AsyncGenerator<infer T> ? T : never

function planFollowRows({ w, plan, stats }: BoardItem, today: string) {
  const end = addDays(today, FOLLOW_WINDOW_DAYS)
  const project = { id: w.workOrderNumber, name: w.projectName?.trim() || w.workOrderNumber }
  const rows: Omit<FollowRow, 'priority'>[] = []
  if (!plan || !stats.published) return rows
  const { metrics } = stats
  if (metrics.late) {
    rows.push({
      project, target: 'order', id: project.id, title: project.name, kinds: ['LATE'],
      dept: null, owners: [], date: dateFieldDay(w.deliveryDate), expected: metrics.expectedDelivery,
      delay: metrics.delayDays ?? 0, reason: '',
    })
  }
  const codes = outlineCodes(plan.nodes)
  const tasks = Map.groupBy(plan.tasks.filter(t => !t.facts.excluded), t => t.nodeId)
  const counted = new Set(stats.counted.map(s => s.estimate.id))
  const estimates = new Map(plan.forecast.nodes.map(e => [e.id, e]))
  const conflicts = Map.groupBy(stats.dateConflicts, c => c.nodeId)
  for (const n of plan.nodes) {
    const e = estimates.get(n.id)
    if (!e) continue
    const date = dateFieldDay(n.planDate)
    const kinds: FollowKind[] = []
    const source = counted.has(n.id) && nodeState(e) === 'SOURCE'
    if (source) kinds.push('SOURCE')
    if (counted.has(n.id) && !e.done && date >= today && date < end) kinds.push('DUE')
    if (isUnsplitPlanNode(e)) kinds.push('UNSPLIT')
    if (n.confirmStatus === 'PENDING') kinds.push('PENDING')
    // 整单交期受所有日期冲突影响，汇总节点和已完成节点也需要核实。
    if (conflicts.has(n.id)) kinds.push('REVIEW')
    if (!kinds.length) continue
    const owners = new Map<string, Option>()
    for (const task of tasks.get(n.id) ?? []) if (task.owner) owners.set(task.owner.id, task.owner)
    rows.push({
      project, target: 'node', id: n.id, title: [codes.get(n.id), n.name].join(' '), kinds,
      dept: { id: n.dept, name: BUSINESS_DEPT_NAME[n.dept] }, owners: [...owners.values()],
      date, expected: e.dateConflict || e.done ? null : e.expectedDay,
      delay: source ? e.selfDelayDays : 0, reason: conflicts.get(n.id)?.map(c => c.message).join('。') ?? '',
    })
  }
  return rows
}

/** 仅检查工单及节点本身，避免扫描提醒时加载无关的异常详情。 */
export async function activeFollowTargets(orders: string[], now: Date) {
  const today = shanghaiDay(now)
  const active = new Map<string, Set<string>>()
  for await (const item of boardPlans(orders, { pmOf: new Set() }, boardFollowQuery.parse({}), now)) {
    active.set(item.w.workOrderNumber, new Set(planFollowRows(item, today).map(r => r.target + ':' + r.id)))
  }
  return (r: { workOrderNumber: string; target: string; targetId: string }) =>
    !!active.get(r.workOrderNumber)?.has(r.target + ':' + r.targetId)
}

/** 一张工单、一条异常或一个节点各占一行。节点可命中多种原因，按最高优先级排一次。 */
export async function collectBoardFollow(scope: string[] | undefined, ctx: RoleContext, query: BoardFilters & { project?: string; manager?: string }, now = new Date(),
  visit?: (item: BoardItem) => void) {
  const today = shanghaiDay(now)
  const projects = new Map<string, Option>()
  const candidates = query.project || query.manager ? await boardCandidates(scope, ctx, query, now) : null
  let selected = scope
  if (candidates) {
    for (const w of candidates) {
      const id = w.workOrderNumber
      projects.set(id, { id, name: w.projectName?.trim() || id })
    }
    selected = [...projects.keys()].filter(id => !query.project || id === query.project)
    if (query.manager && selected.length) {
      const assignments = await prisma.workOrderExt.findMany({
        where: { workOrderNumber: { in: selected }, projectManagerId: query.manager }, select: { workOrderNumber: true },
      })
      selected = assignments.map(row => row.workOrderNumber)
    }
  }
  const rows: FollowRow[] = []
  const late: FollowRow[] = []
  function add(row: Omit<FollowRow, 'priority'>) {
    const item = { ...row, priority: Math.min(...row.kinds.map(k => FOLLOW_PRIORITY[k])) }
    rows.push(item)
    return item
  }

  for await (const item of boardPlans(selected, ctx, query, now)) {
    visit?.(item)
    const { w } = item
    const project = { id: w.workOrderNumber, name: w.projectName?.trim() || w.workOrderNumber }
    // 没有总计划也可能有超期异常，仍须保留工单范围。
    projects.set(project.id, project)
    for (const row of planFollowRows(item, today)) {
      const added = add(row)
      if (row.target === 'order') late.push(added)
    }
  }

  // 周报还需未选项目的异常责任部门作筛选项。跟进清单的部门和负责人只依赖已选项目。
  const issueScope = !visit && query.project ? (projects.has(query.project) ? [query.project] : []) : [...projects.keys()]
  const [issues, managers] = await Promise.all([
    issueScope.length ? listIssues({ visibleWorkOrders: issueScope, status: 'UNCLOSED', overdue: true }, ctx, now) : [],
    late.length ? prisma.workOrderExt.findMany({
      where: { workOrderNumber: { in: late.map(r => r.id) } }, select: { workOrderNumber: true, projectManagerId: true },
    }) : [],
  ])
  const pm = new Map(managers.map(m => [m.workOrderNumber, m.projectManagerId]))
  const names = await loadNames({ user: [...pm.values()] })
  for (const row of late) {
    const id = pm.get(row.id)
    if (id) row.owners.push({ id, name: names.user.get(id) ?? id })
  }
  const index = issues.length ? await loadDeptIndex() : null
  for (const issue of issues) {
    const project = projects.get(issue.workOrderNumber)
    if (!project) continue
    const deptId = issue.responsibleDeptId
    const code = index && resolveBusinessDept(deptId, index)
    const owner = issue.responsibleUserId
    add({
      project, target: 'issue', id: issue.id, title: issue.issueNo + ' · ' + (issue.title || issue.description),
      kinds: ['ISSUE'], dept: code ? { id: code, name: BUSINESS_DEPT_NAME[code] }
        : deptId ? { id: 'qms:' + deptId, name: issue.responsibleDeptName ?? deptId } : null,
      owners: owner ? [{ id: owner, name: issue.responsibleUserName ?? owner }] : [],
      date: issue.dueDate ? dateFieldDay(issue.dueDate) : null, expected: null,
      delay: issue.overdueDays, reason: issue.overdueDays ? issue.statusText : '待受理超时',
    })
  }

  return { today, rows, projects }
}

export function followAccess(ctx: RoleContext, workOrderNumber: string) {
  const edit = canOperate(ctx, 'plan', { workOrderNumber })
  return { edit, read: edit || isLeaderLike(ctx) }
}

export async function listBoardFollow(scope: string[] | undefined, ctx: RoleContext, query: BoardFollowQuery, now = new Date()) {
  const { today, rows, projects } = await collectBoardFollow(scope, ctx, query, now)
  const departments = new Map<string, Option>()
  const owners = new Map<string, Option>()
  const counts = new Map(FOLLOW_KINDS.map(k => [k, 0]))
  let total = 0
  const matched = rows.filter(row => {
    if (query.project && query.project !== row.project.id) return false
    if (row.dept) departments.set(row.dept.id, row.dept)
    if (query.dept && query.dept !== row.dept?.id) return false
    for (const o of row.owners) owners.set(o.id, o)
    if (query.owner && !row.owners.some(o => o.id === query.owner)) return false
    total++
    for (const k of row.kinds) counts.set(k, (counts.get(k) ?? 0) + 1)
    return !query.kind || row.kinds.includes(query.kind)
  })
  matched.sort((a, b) => compare(a, b, query.sort))
  const { page, pageSize } = query
  const start = (page - 1) * pageSize
  const slice = matched.slice(start, start + pageSize)
  return {
    today, page, pageSize, total: matched.length, all: total, counts: Object.fromEntries(counts),
    rows: await attachFollowRecords(slice, ctx),
    projects: [...projects.values()], departments: [...departments.values()], owners: [...owners.values()],
  }
}

// 权限与异常详情一致。未授权时不下发单号、状态、链接。
export async function linkedIssues(records: { id: string; workOrderNumber: string }[], ctx: RoleContext) {
  const links = new Map<string, Pick<Issue, 'id' | 'issueNo' | 'status'>>()
  if (!records.length) return links
  const orders = new Map(records.map(r => [r.id, r.workOrderNumber]))
  const issues = await prisma.issue.findMany({
    where: { refType: 'FOLLOW', refId: { in: [...orders.keys()] }, AND: [riskIssueWhere(await resolveRiskScope(ctx))] },
    select: { id: true, refId: true, workOrderNumber: true, issueNo: true, status: true },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  for (const { refId, workOrderNumber, ...issue } of issues) {
    if (refId && orders.get(refId) === workOrderNumber && !links.has(refId)) links.set(refId, issue)
  }
  return links
}

export async function attachFollowRecords(slice: FollowRow[], ctx: RoleContext) {
  const refs = slice.filter(row => followAccess(ctx, row.project.id).read)
    .map(row => ({ workOrderNumber: row.project.id, target: row.target, targetId: row.id }))
  const records = refs.length ? await prisma.boardFollow.findMany({
    where: { OR: refs }, select: {
      id: true, target: true, workOrderNumber: true, targetId: true, closed: true, nextDay: true, version: true,
      entries: { orderBy: { version: 'desc' }, take: 1, select: { communication: true, measures: true, result: true } },
    },
  }) : []
  const links = await linkedIssues(records, ctx)
  return slice.map(row => {
    const record = records.find(r => r.workOrderNumber === row.project.id && r.target === row.target && r.targetId === row.id)
    const issue = record && links.get(record.id)
    const canFollow = row.target !== 'issue' && followAccess(ctx, row.project.id).edit && (!issue || issue.status === 'CLOSED')
    return { ...row, canFollow, record: record ? {
      id: record.id, version: record.version, issue, closed: record.closed,
      previous: canFollow && !record.closed ? followNote(record.entries[0]) : undefined,
      nextDay: record.nextDay && dateFieldDay(record.nextDay),
    } : null }
  })
}
