import { lifecycleIndex, lifeTotals, matchesLife, type LifeRow } from '../workorder/lifecycle'
import type { LifeFilter } from '../../../shared/lifecycle'
import { buildBoardCharts, type BoardProjectChartInput } from '../../../shared/board-charts'
import { DELIVERY_HORIZON_DAYS, type DeliveryFilter } from '../../../shared/board-directory'
import { addDays, parseDay } from '../../../shared/dates'
import { MAX_PAGE_SIZE, paginationSchema, type PageInput, type PageResult } from '../../../shared/pagination'
import type { Prisma } from '@prisma/client'
import { isUnsplitPlanNode } from '../../../shared/plan-split'
/**
 * 项目计划列表（zhao 10-22：总计划从工单详情里拿出来，单独成"项目计划"菜单页）。
 *   每个在做的工单一行：计划状态（未编制 / 草稿 / 已发布）、节点完成数、待确认 / 未分解 / 源头延误节点数、预计交期与拖期；
 *   顶部汇总按同一口径数。预计、延误都用 loadPlans 的现算结果，和工单详情、项目总览一致。
 * 只列在做的工单（已完工 / 已取消默认隐藏，withClosed 另列出），范围按当前用户可见工单。
 */
import { prisma } from '../../utils/prisma'
import { dateFieldDay, shanghaiDay } from '../alerts/rules'
import { canCompilePlan, type RoleContext } from '../auth/permissions'
import { loadNames } from '../flow/names'
import { ACTIVE_WO_WHERE } from '../workorder/active'
import { isClosedWorkOrder } from '../../../shared/status'
import { loadPlans } from './plan'
import { planMetrics } from './metrics'

export type { PlanListStatus } from '../../../shared/plan'

async function planRows(visibleWorkOrders: string[] | undefined, ctx: RoleContext, now = new Date(), opts: { withClosed?: boolean; where?: Prisma.QmsWorkOrderWhereInput; paging?: { skip: number; take: number } } = {}) {
  const workOrders = await prisma.qmsWorkOrder.findMany({
    where: opts.where ?? { ...(opts.withClosed ? { isDeleted: false } : ACTIVE_WO_WHERE), ...(visibleWorkOrders ? { workOrderNumber: { in: visibleWorkOrders } } : {}) },
    orderBy: [{ deliveryDate: 'asc' }, { workOrderNumber: 'asc' }],
    ...opts.paging,
    select: { workOrderNumber: true, projectName: true, customerName: true, deliveryDate: true, status: true },
  })
  const wos = workOrders.map((w) => w.workOrderNumber)
  const [plans, exts, meta] = await Promise.all([
    loadPlans({ workOrderNumbers: wos }, now),
    prisma.workOrderExt.findMany({ where: { workOrderNumber: { in: wos } }, select: { workOrderNumber: true, projectManagerId: true } }),
    prisma.workOrderPlan.findMany({ where: { workOrderNumber: { in: wos } }, select: { workOrderNumber: true, publishedBy: true } }),
  ])
  const pmOf = new Map(exts.map((e) => [e.workOrderNumber, e.projectManagerId]))
  const metaOf = new Map(meta.map((m) => [m.workOrderNumber, m]))
  const names = await loadNames({ user: [...exts.map((e) => e.projectManagerId), ...meta.map((m) => m.publishedBy)] })
  const user = (id: string | null | undefined) => (id ? (names.user.get(id) ?? id) : null)

  const rows = workOrders.map((w) => {
    const wo = w.workOrderNumber
    const plan = plans.get(wo)
    const nodes = plan?.nodes ?? []
    const est = plan?.forecast.nodes ?? []
    const closed = isClosedWorkOrder(w.status)
    const { metrics, published, dateConflicts } = planMetrics(plan, closed)
    const m = metaOf.get(wo)
    return {
      workOrderNumber: wo,
      projectName: w.projectName,
      customerName: w.customerName,
      deliveryDate: dateFieldDay(w.deliveryDate),
      closed,
      projectManagerName: user(pmOf.get(wo)),
      ...metrics,
      /** 已发布：等责任部门负责人确认的节点 */
      pendingConfirm: published ? nodes.filter((n) => n.confirmStatus === 'PENDING').length : 0,
      unsplit: published ? est.filter(isUnsplitPlanNode).length : 0,
      dateConflicts,
      publishedDay: published && plan?.publishedAt ? shanghaiDay(plan.publishedAt) : null,
      publishedByName: published ? user(m?.publishedBy) : null,
      /** 能编制 / 发布 / 调整（该工单项目经理、项目部、管理员） */
      canEdit: canCompilePlan(ctx),
    }
  })
  const active = rows.filter((r) => !r.closed)
  return {
    rows,
    summary: {
      total: active.length,
      published: active.filter((r) => r.status === 'PUBLISHED').length,
      draft: active.filter((r) => r.status === 'DRAFT').length,
      none: active.filter((r) => r.status === 'NONE').length,
      late: active.filter(r => r.late).length,
      risk: active.filter(r => r.risk).length,
      /** 已发布、还有未分解节点的工单 */
      unsplit: active.filter((r) => r.unsplit > 0).length,
    },
  }
}

/** 旧页面兼容及全范围汇总入口。loadPlans 的全图预测不可截断节点/挂靠任务。 */
export async function listPlans(visibleWorkOrders: string[] | undefined, ctx: RoleContext, now = new Date(), opts: { withClosed?: boolean } = {}) {
  return planRows(visibleWorkOrders, ctx, now, opts)
}

/** 明细数据库分页；全范围汇总继续由独立的 /api/plan/summary 提供。 */
export async function listPlansPage(visibleWorkOrders: string[] | undefined, ctx: RoleContext, now = new Date(), opts: PageInput & { withClosed?: boolean } = {}): Promise<PageResult<Awaited<ReturnType<typeof planRows>>['rows'][number]>> {
  const { page, pageSize } = paginationSchema.parse(opts)
  const where: Prisma.QmsWorkOrderWhereInput = { ...(opts.withClosed ? { isDeleted: false } : ACTIVE_WO_WHERE), ...(visibleWorkOrders ? { workOrderNumber: { in: visibleWorkOrders } } : {}) }
  const [current, total] = await Promise.all([
    planRows(visibleWorkOrders, ctx, now, { ...opts, paging: { skip: (page - 1) * pageSize, take: pageSize } }),
    prisma.qmsWorkOrder.count({ where }),
  ])
  return { rows: current.rows, total, page, pageSize }
}

export interface BoardFilters {
  life?: LifeFilter
  q: string
  delivery: DeliveryFilter
  mine: string
}

function activeScope(scope: string[] | undefined) {
  return { ...ACTIVE_WO_WHERE, ...(scope && { workOrderNumber: { in: scope } }) }
}

function boardRange(scope: string[] | undefined, ctx: Pick<RoleContext, 'pmOf'>, options: BoardFilters, now: Date, project?: string) {
  const { q, delivery } = options
  const today = shanghaiDay(now)
  const until = addDays(today, DELIVERY_HORIZON_DAYS)
  const base = options.life ? { isDeleted: false, status: { not: 'CANCELLED' }, workOrderNumber: { in: scope } } : activeScope(scope)
  const where: Prisma.QmsWorkOrderWhereInput = {
    AND: [base,
      ...(project ? [{ workOrderNumber: project }] : []),
      ...(options.mine === '1' ? [{ workOrderNumber: { in: [...ctx.pmOf] } }] : []),
      ...(q ? [{ OR: [{ workOrderNumber: { contains: q } }, { projectName: { contains: q } }, { customerName: { contains: q } }] }] : []),
      ...(delivery === 'soon' ? [{ deliveryDate: { gte: parseDay(today), lt: parseDay(addDays(until, 1)) } }] : []),
    ],
  }
  return { where, today, until }
}

const boardOrder = [{ deliveryDate: 'asc' }, { workOrderNumber: 'asc' }] satisfies Prisma.QmsWorkOrderOrderByWithRelationInput[]

/** 仅当目录成员不依赖预测结果时，先取轻量候选，供周报与跟进清单缩小预测范围。 */
export async function boardCandidates(scope: string[] | undefined, ctx: RoleContext, options: BoardFilters, now: Date) {
  if (options.delivery === 'late' || options.delivery === 'risk') return null
  return prisma.qmsWorkOrder.findMany({
    where: boardRange(scope, ctx, options, now).where,
    orderBy: boardOrder, select: { workOrderNumber: true, projectName: true },
  })
}

/** 图表和明细共用可见范围、筛选、预测时点和稳定顺序，明细不能从目录当前页截取。 */
export async function* boardPlans(scope: string[] | undefined, ctx: Pick<RoleContext, 'pmOf'>, options: BoardFilters, now: Date, project?: string, index?: Map<string, LifeRow>) {
  const { delivery } = options
  const life = options.life
  const states = life ? index ?? await lifecycleIndex(scope) : undefined
  const selected = life && states ? [...states].filter(([,v]) => matchesLife(v, life)).map(([wo]) => wo) : scope
  const { where, today, until } = boardRange(selected, ctx, options, now, project)
  // Forecasts and chart aggregations depend on the full filtered work-order set; stream in bounded batches.
  for (let skip = 0; ; skip += MAX_PAGE_SIZE) {
    const batch = await prisma.qmsWorkOrder.findMany({
      where,
      orderBy: boardOrder,
      skip,
      take: MAX_PAGE_SIZE,
      select: { workOrderNumber: true, projectName: true, customerName: true, deliveryDate: true },
    })
    if (!batch.length) break
    const plans = await loadPlans({ workOrderNumbers: batch.map((w) => w.workOrderNumber) }, now)
    for (const w of batch) {
      const wo = w.workOrderNumber
      if (project && wo !== project) continue
      const plan = plans.get(wo)
      const stage = states?.get(wo)?.stage
      const stats = planMetrics(plan, stage === 'ACCEPTED' || stage === 'SHIPPED' || stage === 'VERIFY')
      if ((delivery === 'late' || delivery === 'risk') && !stats.metrics[delivery]) continue
      const deliveryDate = dateFieldDay(w.deliveryDate)
      yield { w, plan, stats, dueSoon: deliveryDate >= today && deliveryDate <= until }
    }
    if (batch.length < MAX_PAGE_SIZE) break
  }
}

export async function listBoardDirectory(scope: string[] | undefined, ctx: RoleContext, options: BoardFilters & {
  page: number; pageSize: number
}, now = new Date()) {
  const { page, pageSize } = options
  const offset = (page - 1) * pageSize
  let total = 0
  const rows: (ReturnType<typeof planMetrics>['metrics'] & {
    workOrderNumber: string
    projectName: string | null
    customerName: string
    dueSoon: boolean
    lifecycle: LifeRow | undefined
  })[] = []
  let riskCount = 0
  let focus: (Pick<typeof rows[number], 'workOrderNumber' | 'projectName' | 'delayDays' | 'late' | 'review' | 'delayedNodes'> & { page: number }) | null = null
  const chartInputs: BoardProjectChartInput[] = []
  const index = await lifecycleIndex(scope)
  const totals = lifeTotals(index)
  const life = options.life ?? 'WORKING'
  const available = totals.find(v => v.key === life)?.projects ?? 0

  for await (const { w, stats, dueSoon } of boardPlans(scope, ctx, { ...options, life }, now, undefined, index)) {
    const { workOrderNumber, projectName, customerName } = w
    const rowPage = Math.floor(total / pageSize) + 1
    // 全部匹配工单中优先展示预计拖期最长的一单，并列时沿用合同交期顺序。
    const { risk, late, delayDays, review, delayedNodes } = stats.metrics
    if (risk) {
      riskCount++
      if (!focus || (late && (delayDays ?? 0) > (focus.delayDays ?? 0))) {
        focus = { workOrderNumber, projectName, delayDays, late, review, delayedNodes, page: rowPage }
      }
    }
    chartInputs.push({ workOrderNumber, projectName, page: rowPage, counts: stats.counts })
    if (total >= offset && rows.length < pageSize) {
      rows.push({ workOrderNumber, projectName, customerName, ...stats.metrics, dueSoon, lifecycle: index.get(workOrderNumber) })
    }
    total++
  }

  return { rows, page, pageSize, total, available, totals, riskCount, focus, canArchiveVerify: canCompilePlan(ctx), charts: buildBoardCharts(chartInputs) }
}
