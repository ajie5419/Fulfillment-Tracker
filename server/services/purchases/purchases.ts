import { recordSplit } from '../plan/split-submission'
import { recordAudit } from '../audit/record'
import { awaitingDispatch, PURCHASE_STAGE_GROUPS, PURCHASE_STAGE_TEXT, type PurchaseStageGroupKey } from '../../../shared/purchases'
import { CONFIRM_TECH_AGREEMENT } from '../../../shared/todo-actions'
import { PROJECT_READY_REMINDER } from '../../../shared/project-center'
import { requiresProcessForNode } from '../../../shared/process'
/**
 * 关键物料采购跟踪（R10）：采购行增改删、到货确认（手工 / QMS 进货检验）、撤销到货、延误原因、"可以开工"待办。
 *
 * 只跟踪关键物料（长周期、进口、大件），采购员手工录入或 Excel 导入。不做审批。
 * 权限从简：能看到该工单的人都能录入、修改、确认到货（采购、仓库、使用部门都可能是确认人）；可见范围由接口层 canSee 判断。
 * 责任人：采购负责人（buyerId）；没指定时是采购部负责人。W6 未到货预警见 alerts/scan.ts。
 *
 * "可以开工"：工件挂的关键物料（未取消的）全部到货、且关联的设计任务（R11，未取消的）全部完成（设计完成、已发放、需要时客户已确认）、料单全部已下发
 * 的那一刻，给第一道工序负责人（没有时给生产部负责人）发待办；第一道已经开工/发出的不发。
 * 之后又挂上未到货的物料（新增、撤销到货、重新启用）或未完成的设计任务（新建、发放单作废、撤销设计完成）时，没处理的"可以开工"待办作废。
 * 待办在该工件任一道工序开工、发出或返厂时自动关闭（flow.ts）。
 *
 * 并发：采购事务都用 READ COMMITTED（锁到之后读到的是最新已提交数据，而不是事务开始时的快照），
 * 加锁顺序一律 先工件（按 ID 排序）→ 再采购行 / 设计任务（FOR UPDATE）。设计任务（drawings.ts）沿用同一事务和顺序。同一行的确认、撤销、修改串行执行；
 * 同一工件的几项同时到货时，"是否全部到货"的判断也串行，不会谁都不发"可以开工"。
 * 先锁工件是因为写采购行时外键检查会给工件行加共享锁，之后再要排他锁会和并发的另一项互相等（死锁）。
 */
import type { DelayReason, DrawingTaskStatus, MaterialListStatus, FlowSource, Prisma, PurchaseLine, PurchaseStatus, RouteStep } from '@prisma/client'
import { firstStepTodoReady, prereqState } from '../flow/readiness'
import { resolveStepResponsible } from '../flow/responsible'
import { prisma } from '../../utils/prisma'
import { DEFAULT_PAGE_SIZE } from '../../../shared/pagination'
import { countComments, deleteCommentsOf } from '../comments/comments'
import { clearAlertKeys } from '../alerts/clear'
import { alertKey, dateFieldDay, shanghaiDay } from '../alerts/rules'
import { FlowError } from '../flow/errors'
import { loadNames } from '../flow/names'
import { planNodeLabels, planWarning, resolvePlanNode } from '../plan/links'
import {
  DELAY_REASON_TEXT,
  PAYMENT_STATUS_TEXT,
  PURCHASE_DEPT_NAME,
  READY_TO_START,
  delayStats,
  lineProgress,
  num,
  todayDate,
} from './constants'

export type Tx = Prisma.TransactionClient

export interface LineInput {
  splitReason?: string
  planBatch?: number | null
  partId?: string | null
  materialName: string
  spec?: string | null
  quantity: number
  unit?: string | null
  supplierId?: string | null
  supplierName?: string | null
  needDate: Date
  promisedDate?: Date | null
  /** 所属总计划节点（R14） */
  planNodeId?: string | null
  buyerId?: string | null
  note?: string | null
}

export interface NewLineInput extends LineInput {
  workOrderNumber: string
  /** 录入时已经到了（导入历史数据、补录） */
  arrivedDate?: Date | null
}

export interface PatchLineInput extends Partial<LineInput> {
  delayReason?: DelayReason | null
  delayNote?: string | null
  /** 只能在 未到货 ⇄ 已取消 之间改；到货走 confirmArrival / undoArrival */
  status?: Extract<PurchaseStatus, 'OPEN' | 'CANCELLED'>
  /** 改已到货行的到货日（填错了） */
  arrivedDate?: Date
}

/** 采购相关的事务：READ COMMITTED，配合下面的加锁顺序 */
export function purchaseTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(fn, { isolationLevel: 'ReadCommitted' })
}

/** 按 ID 顺序锁工件（FOR UPDATE） */
export async function lockParts(tx: Tx, ids: (string | null | undefined)[]) {
  for (const id of [...new Set(ids.filter((x): x is string => !!x))].sort()) {
    await tx.$queryRaw`SELECT id FROM part WHERE id = ${id} FOR UPDATE`
  }
}

/** 先锁所属工件（及 alsoParts，比如要移到的新工件），再锁住采购行并读最新数据 */
export async function lockExistingLine(tx: Tx, id: string, alsoParts: (string | null | undefined)[] = []): Promise<PurchaseLine | null> {
  const cur = await tx.purchaseLine.findUnique({ where: { id }, select: { partId: true } })
  if (!cur) return null
  await lockParts(tx, [cur.partId, ...alsoParts])
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM purchase_line WHERE id = ${id} FOR UPDATE`
  if (!rows.length) return null
  const line = await tx.purchaseLine.findUniqueOrThrow({ where: { id } })
  // 极少见：锁之前刚被移到别的工件
  if (line.partId && line.partId !== cur.partId) await lockParts(tx, [line.partId])
  return line
}

export async function lockLine(tx: Tx, id: string, alsoParts: (string | null | undefined)[] = []): Promise<PurchaseLine> {
  const line = await lockExistingLine(tx, id, alsoParts)
  if (!line) throw new FlowError('采购行不存在')
  return line
}

const w6Key = (id: string) => alertKey('W6', 'purchase', id)

function assertNotFuture(d: Date, now: Date) {
  if (dateFieldDay(d) > shanghaiDay(now)) throw new FlowError('到货日期不能晚于今天')
}

// ───────────── 校验关联对象 ─────────────

/** 供应商：选了 QMS 供应商 → 存 ID 和名称；手填 → 只存名称 */
async function resolveSupplier(tx: Tx, supplierId: string | null | undefined, supplierName: string | null | undefined) {
  if (supplierId) {
    const s = await tx.qmsSupplier.findFirst({ where: { id: supplierId, isDeleted: false }, select: { id: true, name: true } })
    if (!s) throw new FlowError('供应商不存在或已停用')
    return { supplierId: s.id, supplierName: s.name }
  }
  return { supplierId: null, supplierName: supplierName?.trim() || null }
}

async function assertBuyer(tx: Tx, buyerId: string | null | undefined) {
  if (!buyerId) return
  const u = await tx.qmsUser.findFirst({ where: { id: buyerId, isDeleted: false, status: 'ACTIVE' }, select: { id: true } })
  if (!u) throw new FlowError('采购负责人不存在或已停用')
}

async function assertPart(tx: Tx, partId: string | null | undefined, workOrderNumber: string) {
  if (!partId) return
  const p = await tx.part.findUnique({ where: { id: partId }, select: { workOrderNumber: true } })
  if (!p || p.workOrderNumber !== workOrderNumber) throw new FlowError('工件不存在或不属于该工单')
}

// ───────────── 可以开工 ─────────────

/** 工件"可以开工"待办发给谁：第一道的负责人 → 班组长 → 生产部负责人。发待办和转交待办（steps.stepTodoHolders）共用 */
export async function readyOwners(tx: Tx, first: Pick<FirstStep, 'ownerId' | 'mode' | 'supplierId'>, workOrderNumber: string): Promise<string[]> {
  const owner = await resolveStepResponsible(tx, { ...first, workOrderNumber }, { lock: true })
  if (owner) return [owner]
  const heads = await tx.notifyRole.findMany({ where: { role: 'DEPT_HEAD', department: 'PRODUCTION' }, select: { userId: true } })
  return [...new Set(heads.map((h) => h.userId))]
}

type FirstStep = { status: RouteStep['status']; ownerId: string | null; mode: RouteStep['mode']; supplierId: string | null; holdReleaseId: string | null }

/**
 * 按工件当前的关键物料和设计任务情况处理"可以开工"待办：
 *   还有未到货的物料，或未完成的设计任务（未取消的），或第一道已不在待开工、正在"等变更" → 作废没处理的"可以开工"待办；
 *   都齐了（至少挂着一项物料或一个设计任务）、且 notify（本次操作让最后一项缺口没了：到货、取消、删除、移走、设计完成并发放）
 *   → 没有打开的待办时发一条。
 * 只在状态变化的那一刻发（notify），改备注之类的保存不会重复发。返回 sent / revoked / null。
 *
 * 锁顺序（全系统统一，见 server/utils/prisma.ts）：先锁工件（part FOR UPDATE，多个按 ID 排序，lockParts），再锁 / 改工序、采购行、待办，
 * 班组行最后（这里发待办算"谁负责"时对班组行加共享锁）。
 * 这里会锁工件：调用方如果要改工序（打 / 解"等变更"、建 / 调第一道），必须先 lockParts 再动工序，不能先改工序再进来，
 * 否则会和改工序（steps.updateStep 先锁工件再改工序）互相等锁。
 */
export async function refreshPartReady(tx: Tx, partId: string | null, notify: boolean): Promise<'sent' | 'revoked' | null> {
  if (!partId) return null
  // 串行化同一工件的判断（调用方通常已按顺序锁过，这里重入无害）；加锁读保证看到最新已提交数据
  const part = await tx.$queryRaw<{ id: string; workOrderNumber: string }[]>`SELECT id, workOrderNumber FROM part WHERE id = ${partId} FOR UPDATE`
  if (!part.length) return null
  const lines = await tx.$queryRaw<{ status: PurchaseStatus }[]>`SELECT status FROM purchase_line WHERE partId = ${partId} AND status <> 'CANCELLED' FOR SHARE`
  const drawings = await tx.$queryRaw<{ status: DrawingTaskStatus; materialStatus: MaterialListStatus; planNodeId: string | null }[]>`
    SELECT t.status, t.materialStatus, t.planNodeId FROM drawing_task t JOIN drawing_task_part p ON p.taskId = t.id WHERE p.partId = ${partId} AND t.status <> 'CANCELLED' FOR SHARE`
  const now = new Date()
  const first = await tx.routeStep.findFirst({ where: { partId }, orderBy: { seq: 'asc' }, select: { status: true, ownerId: true, mode: true, supplierId: true, holdReleaseId: true } })
  // 与生产调度同一条规则（flow/readiness.ts firstStepTodoReady）：挂了东西、都齐了、第一道还在待开工且没在"等变更"
  // Read routing metadata without extending the task/part locking order to plan nodes.
  const nodeIds = [...new Set(drawings.map(d => d.planNodeId).filter((id): id is string => !!id))]
  const nodes = nodeIds.length ? await tx.planNode.findMany({ where: { id: { in: nodeIds } }, select: { id: true, requiresProcess: true } }) : []
  const processPolicies = new Map(nodes.map(n => [n.id, n]))
  const prereq = prereqState({ purchases: lines.map((l) => l.status), drawings: drawings.map(d => ({ ...d, requiresProcess: requiresProcessForNode(d.planNodeId ? processPolicies.get(d.planNodeId) : null) })) })
  const ready = firstStepTodoReady(first && { status: first.status, held: !!first.holdReleaseId }, prereq)
  const where = { refType: 'part', refId: partId, action: READY_TO_START, status: 'OPEN' as const }
  if (!ready) {
    const r = await tx.todo.updateMany({ where, data: { status: 'CANCELLED', doneAt: now } })
    return r.count ? 'revoked' : null
  }
  if (!notify || !first || !part[0]) return null
  const open = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM todo WHERE refType = 'part' AND refId = ${partId} AND action = ${READY_TO_START} AND status = 'OPEN' LIMIT 1 FOR SHARE`
  if (open.length) return null
  const owners = await readyOwners(tx, first, part[0].workOrderNumber)
  if (!owners.length) return null
  await tx.todo.createMany({ data: owners.map((ownerId) => ({ ownerId, action: READY_TO_START, refType: 'part', refId: partId })) })
  return 'sent'
}

// ───────────── 新建 / 修改 / 删除 ─────────────

export async function createLine(input: NewLineInput, actorId: string, tx?: Tx) {
  if (tx) return createLineInTx(tx, input, actorId, false)
  return purchaseTx((db) => createLineInTx(db, input, actorId, true))
}

/** 同一事务内创建并关联采购计划明细，保持采购行既有校验与副作用。 */
async function createLineInTx(tx: Tx, input: NewLineInput, actorId: string, manual: boolean) {
  const now = new Date()
  if (input.arrivedDate) assertNotFuture(input.arrivedDate, now)
  await lockParts(tx, [input.partId])
  const wo = await tx.qmsWorkOrder.findFirst({ where: { workOrderNumber: input.workOrderNumber, isDeleted: false }, select: { workOrderNumber: true } })
  if (!wo) throw new FlowError('工单不存在或已删除')
  await assertPart(tx, input.partId, wo.workOrderNumber)
  await assertBuyer(tx, input.buyerId)
  const supplier = await resolveSupplier(tx, input.supplierId, input.supplierName)
  const link = await resolvePlanNode(tx, wo.workOrderNumber, input.planNodeId, { creating: true })
  if (manual && link.value && await tx.planNode.count({ where: { id: link.value, milestone: { in: ['ISSUE', 'MATERIAL'] } } }))
    throw new FlowError('该节点由技术采购计划下发，请从采购计划分配，补充采购请关联普通节点')
  if (manual) await recordSplit(tx, link.value, actorId, input.splitReason, input.materialName)
  const line = await tx.purchaseLine.create({
    data: {
      workOrderNumber: wo.workOrderNumber,
      planBatch: input.planBatch,
      partId: input.partId || null,
      materialName: input.materialName.trim(),
      spec: input.spec?.trim() || null,
      quantity: input.quantity,
      unit: input.unit?.trim() || null,
      ...supplier,
      needDate: input.needDate,
      promisedDate: input.promisedDate ?? null,
      planNodeId: link.value ?? null,
      buyerId: input.buyerId || null,
      note: input.note?.trim() || null,
      createdBy: actorId,
      ...(input.arrivedDate
        ? { status: 'ARRIVED', stage: 'QUALIFIED_STORED', arrivedDate: input.arrivedDate, arrivalSource: 'PC', arrivedBy: actorId, arrivedAt: now }
        : (supplier.supplierId || supplier.supplierName) && input.promisedDate
          ? { stage: 'PRODUCTION' }
          : {}),
    },
  })
  // 补录已到货的不发"可以开工"（不是这一刻到的）；挂上未到货的，作废没处理的"可以开工"
  await refreshPartReady(tx, line.partId, false)
  return { ...line, planWarning: purchaseWarning(line, link.node) }
}

/** 采购行的日期晚于节点计划日：有承诺到货日看承诺日，否则看需求日 */
const purchaseWarning = (l: { needDate: Date; promisedDate: Date | null }, node: Parameters<typeof planWarning>[2]) =>
  l.promisedDate ? planWarning('承诺到货日', l.promisedDate, node) : planWarning('需求日', l.needDate, node)

export async function updateLine(id: string, input: PatchLineInput, actorId?: string) {
  const now = new Date()
  return purchaseTx(async (tx) => {
    const old = await lockLine(tx, id, [input.partId])
    const data: Prisma.PurchaseLineUncheckedUpdateInput = {}
    if (input.partId !== undefined) {
      await assertPart(tx, input.partId, old.workOrderNumber)
      data.partId = input.partId || null
    }
    if (input.materialName !== undefined) data.materialName = input.materialName.trim()
    if (input.spec !== undefined) data.spec = input.spec?.trim() || null
    if (input.quantity !== undefined) {
      if (input.quantity !== Number(old.quantity) && (old.reportedAt || old.planBatch || await tx.purchasePlanItem.count({ where: { convertedLineId: id } }))) throw new FlowError('由采购计划下发或已报检的物料不可修改需求数量')
      data.quantity = input.quantity
    }
    if (input.unit !== undefined) data.unit = input.unit?.trim() || null
    if (input.supplierId !== undefined || input.supplierName !== undefined) {
      const supplier = await resolveSupplier(tx, input.supplierId ?? null, input.supplierName ?? null)
      if (old.contractNo && supplier.supplierName !== old.supplierName) throw new FlowError('已关联合同，供应商须与合同一致')
      Object.assign(data, supplier)
    }
    if ((input.needDate && +input.needDate !== +old.needDate) || (input.planNodeId !== undefined && input.planNodeId !== old.planNodeId)) {
      const linked = [old.planNodeId, input.planNodeId].filter((id): id is string => !!id)
      if (linked.length && await tx.planNode.count({ where: { id: { in: linked }, milestone: { in: ['ISSUE', 'MATERIAL'] } } }))
        throw new FlowError('批次到货节点和要求日期由项目部计划控制，请更新供应商承诺日或预计到货日')
    }
    if (input.needDate !== undefined) data.needDate = input.needDate
    if (input.promisedDate !== undefined) data.promisedDate = input.promisedDate
    const link = await resolvePlanNode(tx, old.workOrderNumber, input.planNodeId, { creating: false, oldNodeId: old.planNodeId })
    await recordSplit(tx, link.value, actorId, input.splitReason, input.materialName ?? old.materialName, old.planNodeId)
    if (link.value !== undefined) data.planNodeId = link.value
    if (input.buyerId !== undefined) {
      await assertBuyer(tx, input.buyerId)
      data.buyerId = input.buyerId || null
    }
    if (input.note !== undefined) data.note = input.note?.trim() || null
    if (input.delayReason !== undefined) data.delayReason = input.delayReason
    if (input.delayNote !== undefined) data.delayNote = input.delayNote?.trim() || null
    if (input.arrivedDate !== undefined) {
      if (old.status !== 'ARRIVED') throw new FlowError('还没到货，请用"确认到货"')
      assertNotFuture(input.arrivedDate, now)
      data.arrivedDate = input.arrivedDate
    }
    if (input.status !== undefined && input.status !== old.status) {
      if (old.status === 'ARRIVED') throw new FlowError('已到货的不能直接改状态，请先撤销到货')
      data.status = input.status
    }
    const nextStatus = input.status ?? old.status
    if (nextStatus === 'OPEN' && old.stage === 'PLAN_RECEIVED') {
      const hasSupplier =
        (data.supplierId !== undefined ? !!data.supplierId : !!old.supplierId) ||
        (data.supplierName !== undefined ? !!data.supplierName : !!old.supplierName)
      const hasPromised = data.promisedDate !== undefined ? !!data.promisedDate : !!old.promisedDate
      if (hasSupplier && hasPromised) data.stage = 'PRODUCTION'
    }
    const line = await tx.purchaseLine.update({ where: { id }, data })
    if (line.status !== 'OPEN') await clearAlertKeys(tx, [w6Key(id)])
    // 原工件：这一行原来未到货、现在不再算它的缺料（取消或移到别的工件）→ 可能刚好齐了
    const leftOld = old.partId && (line.partId !== old.partId || line.status === 'CANCELLED')
    if (leftOld) await refreshPartReady(tx, old.partId, old.status === 'OPEN')
    if (line.partId && (line.partId !== old.partId || line.status !== old.status)) await refreshPartReady(tx, line.partId, false)
    return { ...line, planWarning: line.status === 'OPEN' ? purchaseWarning(line, link.node) : null }
  })
}

/** 删除：关联了付款申请的不能删（改为"已取消"） */
export async function deleteLine(id: string) {
  return purchaseTx(async (tx) => {
    const line = await lockLine(tx, id)
    if (await tx.paymentLine.findFirst({ where: { purchaseLineId: id }, select: { paymentId: true } })) {
      throw new FlowError('已关联付款申请，不能删除；不再跟踪请改为"已取消"')
    }
    await deleteCommentsOf(tx, 'purchase', id) // 留言和它发出的提醒都没有外键，一起删
    await tx.todo.deleteMany({ where: { refType: 'purchase', refId: id } })
    if (await tx.purchasePlanItem.findUnique({ where: { convertedLineId: id }, select: { id: true } })) throw new FlowError('由采购计划转入的采购行不能删除，请改为已取消')
    await tx.purchaseLine.delete({ where: { id } })
    await clearAlertKeys(tx, [w6Key(id)])
    await refreshPartReady(tx, line.partId, line.status === 'OPEN')
    return { ok: true }
  })
}

// ───────────── 到货 ─────────────

export interface ArrivalInput {
  /** 默认今天（工厂时区） */
  arrivedDate?: Date | null
  delayReason?: DelayReason | null
  delayNote?: string | null
  source: FlowSource
  /** QMS 进货检验自动确认时的报检 ID */
  qmsInspectionId?: string | null
}

/** QMS reports integer counts only. Fractional demand needs an explicit reconciliation.
 * A retained inspection ID means the operator undid an arrival and automatic matching is disabled.
 */
function manualReconciliation(line: PurchaseLine) {
  return !!line.qmsInspectionId || !Number.isInteger(Number(line.quantity))
}

/** 在已锁住的采购行上记到货（手工确认、进货检验自动确认共用） */
export async function applyArrival(tx: Tx, line: PurchaseLine, input: ArrivalInput, actorId: string | null) {
  if (line.status === 'ARRIVED') throw new FlowError('这一项已经确认到货了，请刷新')
  if (line.status === 'CANCELLED') throw new FlowError('这一项已取消，不用确认到货')
  const now = new Date()
  if (!input.qmsInspectionId && !line.qmsInspectionId) {
    if (manualReconciliation(line)) {
      if (line.stage === 'UNQUALIFIED_REWORK' || await tx.incomingCheck.count({ where: { purchaseLineId: line.id, result: { in: ['TRACKING', 'MANUAL_TRACKING'] } } }))
        throw new FlowError('仍有待检或返修的报检单，请先在 QMS 完成检验')
    } else if (line.planBatch || line.qualifiedQty || await tx.purchasePlanItem.count({ where: { convertedLineId: line.id } })) {
      throw new FlowError('分批或已报检物料须由 QMS 检验完成后确认')
    }
  }
  const arrivedDate = input.arrivedDate ?? todayDate(now)
  assertNotFuture(arrivedDate, now)
  const late = lineProgress({ ...line, status: 'ARRIVED', arrivedDate }, now).late
  const updated = await tx.purchaseLine.update({
    where: { id: line.id },
    data: {
      status: 'ARRIVED',
      stage: 'QUALIFIED_STORED',
      arrivedDate,
      arrivalSource: input.source,
      arrivedBy: actorId,
      arrivedAt: now,
      ...(input.qmsInspectionId ? { qmsInspectionId: input.qmsInspectionId } : {}),
      // 延误原因只对晚到的有意义；没晚的不改（可能是之前超期时填的，保留）
      ...(late && input.delayReason !== undefined ? { delayReason: input.delayReason } : {}),
      ...(late && input.delayNote !== undefined ? { delayNote: input.delayNote?.trim() || null } : {}),
    },
  })
  await tx.todo.updateMany({ where: { refType: 'purchase', refId: line.id, action: CONFIRM_TECH_AGREEMENT, status: 'OPEN' }, data: { status: 'DONE', doneAt: now } })
  await clearAlertKeys(tx, [w6Key(line.id)])
  const ready = await refreshPartReady(tx, line.partId, true)
  const kittingReady = await notifyKittingReady(tx, line)
  return { line: updated, late, readySent: ready === 'sent', kittingReady }
}

async function notifyKittingReady(tx: Tx, line: PurchaseLine) {
  const nodes = await tx.assemblyNode.findMany({
    where: { purchases: { some: { purchaseLineId: line.id } } },
    select: {
      id: true,
      workOrderNumber: true,
      name: true,
      ownerId: true,
      parts: { select: { part: { select: { status: true, steps: { select: { status: true } } } } } },
      purchases: { select: { purchase: { select: { status: true } } } },
    },
  })
  if (!nodes.length) return 0
  const readyNodes = nodes.filter(
    (node) =>
      node.parts.every((p) => p.part.status === 'DONE' && p.part.steps.every((s) => s.status === 'DONE')) &&
      node.purchases.every((pu) => pu.purchase.status !== 'OPEN'),
  )
  if (!readyNodes.length) return 0
  await clearAlertKeys(
    tx,
    readyNodes.map((n) => alertKey('W8', 'node', n.id)),
  )
  const needsProdHead = readyNodes.some((n) => !n.ownerId)
  const prodHeads = needsProdHead
    ? (await tx.notifyRole.findMany({ where: { role: 'DEPT_HEAD', department: 'PRODUCTION' }, select: { userId: true } })).map((r) => r.userId)
    : []
  const reminders = readyNodes.flatMap((node) => {
    const targets = node.ownerId ? [node.ownerId] : prodHeads
    const link = `/kitting?wo=${encodeURIComponent(node.workOrderNumber)}`
    return [...new Set(targets)].map((userId) => ({
      userId,
      kind: PROJECT_READY_REMINDER,
      level: 'REMIND' as const,
      title: `[齐套就绪] ${node.workOrderNumber} · ${node.name} 物料与工件已齐套，可安排组装`.slice(0, 190),
      link,
      dedupeKey: `KIT_READY:${node.id}:${line.id}:${userId}`.slice(0, 120),
    }))
  })
  if (!reminders.length) return 0
  const { count } = await tx.reminder.createMany({ data: reminders, skipDuplicates: true })
  return count
}

/** 手工确认到货（采购、仓库、使用部门；手机签收页或电脑） */
export async function confirmArrival(id: string, input: ArrivalInput, actorId: string) {
  return purchaseTx(async (tx) => {
    const line = await lockLine(tx, id)
    const r = await applyArrival(tx, line, { ...input, qmsInspectionId: null }, actorId)
    if (manualReconciliation(line)) {
      await recordAudit(tx, { action: 'purchase.reconcile', actorId, entityType: 'PurchaseLine', entityId: id,
        metadata: { quantity: String(line.quantity), qualifiedQty: line.qualifiedQty, restored: !!line.qmsInspectionId } })
    }
    return { id, late: r.late, readySent: r.readySent }
  })
}

/** 撤销到货（确认错了）：回到未到货。自动到货用过的报检 ID 保留，这一行之后只能手工确认 */
export async function undoArrival(id: string) {
  return purchaseTx(async (tx) => {
    const line = await lockLine(tx, id)
    if (line.status !== 'ARRIVED') throw new FlowError('这一项还没到货')
    await tx.purchaseLine.update({ where: { id }, data: { status: 'OPEN', stage: 'ARRIVED_UNINSPECTED', arrivedDate: null, arrivalSource: null, arrivedBy: null, arrivedAt: null } })
    await refreshPartReady(tx, line.partId, false)
    return { ok: true }
  })
}

// ───────────── 查询 ─────────────

/** blocked = 卡付款（未到货且有没付的卡交期付款申请，与统计 blockedByPayment 同一口径，前端改版第二轮统计卡用） */
export type LineView = 'open' | 'shortage' | 'late' | 'blocked' | 'arrived' | 'cancelled' | 'all'

export interface LineFilter {
  page?: number
  pageSize?: number
  workOrderNumber?: string
  partId?: string
  view?: LineView
  stageGroup?: PurchaseStageGroupKey
  /** 物料名称、规格、供应商关键字 */
  q?: string
  /** 可见工单（undefined = 全部） */
  visibleWorkOrders?: string[]
  /** 付款金额可见（权限方案 R13：财务、采购部、领导、项目部负责人、管理员、该工单项目经理）；不给时都可见 */
  amountVisible?: AmountVisible
}

/** 按工单判断付款金额是否可见；不可见时接口里金额返回 null（不只是前端隐藏） */
export type AmountVisible = (workOrderNumber: string) => boolean

type LineWithPayments = PurchaseLine & {
  purchasePlanItem?: { id: string } | null
  contract?: { signed: Date; total: Prisma.Decimal; terms: string } | null
  payments: { payment: { id: string; kind?: string; status: 'PENDING' | 'PAID' | 'ON_HOLD'; blocksDelivery: boolean; amount: Prisma.Decimal } }[]
}

async function describeLines(rows: LineWithPayments[], now: Date, amountVisible: AmountVisible = () => true) {
  const partIds = [...new Set(rows.map((r) => r.partId).filter((x): x is string => !!x))]
  const [parts, names, heads, planNodes] = await Promise.all([
    partIds.length ? prisma.part.findMany({ where: { id: { in: partIds } }, select: { id: true, name: true, drawingNo: true } }) : [],
    loadNames({ user: rows.flatMap((r) => [r.buyerId, r.arrivedBy, r.techOwnerId, r.techConfirmedBy]) }),
    prisma.notifyRole.findMany({ where: { role: 'DEPT_HEAD', department: 'PURCHASE' }, select: { userId: true } }),
    planNodeLabels(rows.map((r) => r.planNodeId)),
  ])
  const headNames = (await loadNames({ user: heads.map((h) => h.userId) })).user
  const deptHead = heads.length ? `${PURCHASE_DEPT_NAME}（${heads.map((h) => headNames.get(h.userId) ?? h.userId).join('、')}）` : `${PURCHASE_DEPT_NAME}负责人（未设置）`
  const partOf = new Map(parts.map((p) => [p.id, p]))
  const alerts = rows.length
    ? await prisma.alert.findMany({ where: { activeKey: { in: rows.map((r) => w6Key(r.id)) } }, select: { activeKey: true, level: true } })
    : []
  const levelOf = new Map(alerts.flatMap((a) => (a.activeKey ? [[a.activeKey, a.level] as const] : [])))
  return rows.map(({ payments, contract, purchasePlanItem, ...r }) => {
    const p = lineProgress(r, now)
    const unpaid = payments.map((x) => x.payment).filter((x) => x.status !== 'PAID')
    const part = r.partId ? partOf.get(r.partId) : undefined
    return {
      ...r,
      awaitingDispatch: awaitingDispatch({ ...r, payments }),
      manualReconciliation: manualReconciliation(r),
      qmsManaged: !!(purchasePlanItem || r.planBatch || r.qualifiedQty),
      contract: contract && amountVisible(r.workOrderNumber) ? { ...contract, total: Number(contract.total) } : null,
      unitPrice: amountVisible(r.workOrderNumber) ? num(r.unitPrice) : null,
      quantity: num(r.quantity),
      stageText: PURCHASE_STAGE_TEXT[r.stage],
      techOwnerName: r.techOwnerId ? (names.user.get(r.techOwnerId) ?? r.techOwnerId) : null,
      techConfirmedByName: r.techConfirmedBy ? (names.user.get(r.techConfirmedBy) ?? r.techConfirmedBy) : null,
      progressText: p.text,
      late: p.late,
      shortage: p.shortage,
      lateDays: p.lateDays,
      delayReasonText: r.delayReason ? DELAY_REASON_TEXT[r.delayReason] : null,
      partName: part ? (part.drawingNo ? `${part.name}（${part.drawingNo}）` : part.name) : null,
      buyerName: r.buyerId ? (names.user.get(r.buyerId) ?? r.buyerId) : null,
      /** 没指定采购负责人时显示的默认责任人 */
      ownerText: r.buyerId ? (names.user.get(r.buyerId) ?? r.buyerId) : deptHead,
      arrivedByName: r.arrivedBy ? (names.user.get(r.arrivedBy) ?? r.arrivedBy) : r.arrivalSource === 'QMS_INSPECTION' ? 'QMS 进货检验' : null,
      payments: payments.map((x) => ({
        id: x.payment.id,
        status: x.payment.status,
        statusText: PAYMENT_STATUS_TEXT[x.payment.status],
        blocksDelivery: x.payment.blocksDelivery,
        amount: amountVisible(r.workOrderNumber) ? num(x.payment.amount) : null,
      })),
      /** 有没付的"卡交期"付款申请 */
      blockedByPayment: unpaid.some((x) => x.blocksDelivery),
      alertLevel: levelOf.get(w6Key(r.id)) ?? null,
      /** 所属总计划节点的序号、名称（列表"总计划节点"列）；没挂为 null */
      planNode: (r.planNodeId && planNodes.get(r.planNodeId)) || null,
    }
  })
}

const PAYMENTS_INCLUDE = { purchasePlanItem: { select: { id: true } }, contract: { select: { signed: true, total: true, terms: true } }, payments: { select: { payment: { select: { id: true, kind: true, status: true, blocksDelivery: true, amount: true } } } } } as const

/** 延误（与 lineProgress 的 late 一致；日期都存为当天 UTC 零点，可以直接比较） */
function lateWhere(today: Date): Prisma.PurchaseLineWhereInput {
  const F = prisma.purchaseLine.fields
  return {
    OR: [
      { status: 'OPEN', OR: [{ needDate: { lt: today } }, { promisedDate: { lt: today } }] },
      { status: 'ARRIVED', OR: [{ arrivedDate: { gt: F.needDate } }, { arrivedDate: { gt: F.promisedDate } }] },
    ],
  }
}

/** 卡付款：未到货且有没付的"卡交期"付款申请 */
const BLOCKED_WHERE: Prisma.PurchaseLineWhereInput = { status: 'OPEN', payments: { some: { payment: { blocksDelivery: true, status: { not: 'PAID' } } } } }

function viewWhere(view: LineView, today: Date): Prisma.PurchaseLineWhereInput {
  switch (view) {
    case 'blocked':
      return BLOCKED_WHERE
    case 'open':
      return { status: 'OPEN' }
    case 'shortage':
      return { status: 'OPEN', needDate: { lte: today } }
    case 'late':
      return lateWhere(today)
    case 'arrived':
      return { status: 'ARRIVED' }
    case 'cancelled':
      return { status: 'CANCELLED' }
    default:
      return {}
  }
}

/** 统计：按可见范围、所选工单，不受视图和搜索影响；用 count / groupBy，不受列表截断影响 */
async function lineStats(scope: Prisma.PurchaseLineWhereInput[], today: Date) {
  const count = (w: Prisma.PurchaseLineWhereInput) => prisma.purchaseLine.count({ where: { AND: [...scope, w] } })
  const [open, shortage, noPromise, arrived, blockedByPayment, reasons] = await Promise.all([
    count({ status: 'OPEN' }),
    count({ status: 'OPEN', needDate: { lte: today } }),
    count({ status: 'OPEN', promisedDate: null }),
    count({ status: 'ARRIVED' }),
    count(BLOCKED_WHERE),
    prisma.purchaseLine.groupBy({ by: ['delayReason'], where: { AND: [...scope, lateWhere(today)] }, _count: { _all: true } }),
  ])
  const delay = delayStats([])
  for (const r of reasons) {
    delay.late += r._count._all
    if (r.delayReason) delay.byReason[r.delayReason] += r._count._all
    else delay.unfilled += r._count._all
  }
  delay.payment = delay.byReason.PAYMENT
  delay.management = delay.byReason.SUPPLIER + delay.byReason.DEMAND_CHANGE + delay.byReason.OTHER
  return { open, shortage, noPromise, arrived, blockedByPayment, delay }
}

/**
 * Paginate the complete filtered result; statistics retain their work-order scope.
 * 排序：未到货的按需求日从近到远在前；已到货的按到货日从近到远；已取消的最后。
 */
export async function listLines(filter: LineFilter, now = new Date()) {
  const today = todayDate(now)
  const scope: Prisma.PurchaseLineWhereInput[] = []
  if (filter.visibleWorkOrders) scope.push({ workOrderNumber: { in: filter.visibleWorkOrders } })
  if (filter.workOrderNumber) scope.push({ workOrderNumber: filter.workOrderNumber })
  if (filter.partId) scope.push({ partId: filter.partId })
  const view = filter.view ?? 'open'
  const q = filter.q?.trim()
  // MySQL 默认排序规则不区分大小写
  const search: Prisma.PurchaseLineWhereInput[] = q
    ? [{ OR: [{ materialName: { contains: q } }, { spec: { contains: q } }, { supplierName: { contains: q } }, { workOrderNumber: { contains: q } }] }]
    : []
  const stageGroupStages = filter.stageGroup ? PURCHASE_STAGE_GROUPS.find((g) => g.key === filter.stageGroup)?.stages : undefined
  const stageFilter: Prisma.PurchaseLineWhereInput[] = stageGroupStages ? [{ stage: { in: [...stageGroupStages] } }] : []
  const where: Prisma.PurchaseLineWhereInput = { AND: [...scope, viewWhere(view, today), ...stageFilter, ...search] }
  const [counts, stats] = await Promise.all([
    prisma.purchaseLine.groupBy({ by: ['status'], where, _count: { _all: true } }),
    lineStats(scope, today),
  ])
  const total = counts.reduce((n, row) => n + row._count._all, 0)
  const pageSize = filter.pageSize ?? DEFAULT_PAGE_SIZE
  const page = Math.min(filter.page ?? 1, Math.max(1, Math.ceil(total / pageSize)))
  let skip = (page - 1) * pageSize
  let remaining = pageSize
  const reads: Promise<LineWithPayments[]>[] = []
  /** Each status has a different date order. Slice its global block before reading
   * details so an arrival cannot move across pages after an in-memory re-sort. */
  for (const status of ['OPEN', 'ARRIVED', 'CANCELLED'] as const) {
    const count = counts.find((r) => r.status === status)?._count._all ?? 0
    if (skip >= count) { skip -= count; continue }
    const take = Math.min(remaining, count - skip)
    const orderBy: Prisma.PurchaseLineOrderByWithRelationInput[] = status === 'ARRIVED'
      ? [{ arrivedDate: 'desc' }, { id: 'asc' }]
      : [{ needDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }]
    reads.push(prisma.purchaseLine.findMany({ where: { AND: [where, { status }] }, include: PAYMENTS_INCLUDE, orderBy, skip, take }))
    remaining -= take
    skip = 0
    if (!remaining) break
  }
  const found = (await Promise.all(reads)).flat()
  const grouped = found.length ? await prisma.purchaseLine.groupBy({
    by: ['workOrderNumber', 'status'],
    where: { AND: [where, { workOrderNumber: { in: [...new Set(found.map((r) => r.workOrderNumber))] } }] },
    _count: { _all: true },
  }) : []
  const groups: Record<string, { done: number; total: number; count: number }> = Object.create(null)
  for (const r of grouped) {
    const g = groups[r.workOrderNumber] ??= { done: 0, total: 0, count: 0 }
    g.count += r._count._all
    if (r.status !== 'CANCELLED') g.total += r._count._all
    if (r.status === 'ARRIVED') g.done += r._count._all
  }
  const [described, comments] = await Promise.all([describeLines(found, now, filter.amountVisible), countComments('purchase', found.map((l) => l.id))])
  // 留言条数（列表上"留言 N"，10-26）
  const rows = described.map((r) => ({ ...r, commentCount: comments.get(r.id) ?? 0 }))
  return { rows, total, page, pageSize, stats, groups }
}

/** Lightweight choices keep search and selected-ID hydration inside the same scope. */
export async function listLineOptions(filter: { workOrderNumber: string; q?: string; ids?: string[]; page: number; pageSize: number; visibleWorkOrders?: string[] }) {
  const q = filter.q?.trim()
  const where: Prisma.PurchaseLineWhereInput = {
    workOrderNumber: filter.workOrderNumber,
    status: { not: 'CANCELLED' },
    AND: [
      ...(filter.visibleWorkOrders ? [{ workOrderNumber: { in: filter.visibleWorkOrders } }] : []),
      ...(filter.ids ? [{ id: { in: filter.ids } }] : []),
      ...(q ? [{ OR: [{ materialName: { contains: q } }, { spec: { contains: q } }, { supplierName: { contains: q } }] }] : []),
    ],
  }
  const total = await prisma.purchaseLine.count({ where })
  const page = Math.min(filter.page, Math.max(1, Math.ceil(total / filter.pageSize)))
  const rows = await prisma.purchaseLine.findMany({
    where, select: { id: true, workOrderNumber: true, materialName: true, spec: true, supplierName: true, needDate: true },
    orderBy: [{ needDate: 'asc' }, { id: 'asc' }], skip: (page - 1) * filter.pageSize, take: filter.pageSize,
  })
  return { rows, total, page, pageSize: filter.pageSize }
}

/** 单行详情（手机到货确认页、电脑详情） */
export async function getLine(id: string, now = new Date(), amountVisible?: AmountVisible) {
  const line = await prisma.purchaseLine.findUnique({ where: { id }, include: PAYMENTS_INCLUDE })
  if (!line) throw new FlowError('采购行不存在')
  const [row] = await describeLines([line], now, amountVisible)
  if (!row) throw new FlowError('采购行不存在')
  const wo = await prisma.qmsWorkOrder.findUnique({ where: { workOrderNumber: line.workOrderNumber }, select: { projectName: true, customerName: true } })
  return { ...row, projectName: wo?.projectName ?? null, customerName: wo?.customerName ?? null }
}

/** 我的待办里的"可以开工"：附上工件和第一道工序，页面按工序方式给"登记发出"或"开工"按钮 */
export async function describeReadyTodos(partIds: string[]) {
  if (!partIds.length) return new Map<string, Awaited<ReturnType<typeof readyPart>>>()
  const parts = await prisma.part.findMany({
    where: { id: { in: partIds } },
    include: {
      steps: { orderBy: { seq: 'asc' }, take: 1 },
      purchaseLines: { where: { status: 'ARRIVED' }, select: { id: true } },
      drawingTasks: { where: { task: { status: 'DONE' } }, select: { taskId: true } },
    },
  })
  const firsts = parts.map((p) => p.steps[0]).filter((s): s is NonNullable<typeof s> => !!s)
  const names = await loadNames({ process: firsts.map((s) => s.processId), supplier: firsts.map((s) => s.supplierId) })
  return new Map(parts.map((p) => [p.id, readyPart(p, names)]))
}

function readyPart(
  p: Prisma.PartGetPayload<{ include: { steps: true; purchaseLines: { select: { id: true } }; drawingTasks: { select: { taskId: true } } } }>,
  names: Awaited<ReturnType<typeof loadNames>>,
) {
  const s = p.steps[0]
  return {
    partId: p.id,
    partName: p.name,
    workOrderNumber: p.workOrderNumber,
    arrived: p.purchaseLines.length,
    /** 已完成（已发放）的设计任务数（R11） */
    drawings: p.drawingTasks.length,
    step: s
      ? {
          id: s.id,
          seq: s.seq,
          status: s.status,
          mode: s.mode,
          processName: names.process.get(s.processId) ?? s.processId,
          supplierId: s.supplierId,
          supplierName: s.supplierId ? (names.supplier.get(s.supplierId) ?? null) : null,
          partId: p.id,
          partName: p.name,
          workOrderNumber: p.workOrderNumber,
          held: !!s.holdReleaseId,
          /** 第一道的应开工日（YYYY-MM-DD），待办截止日用 */
          planStartDay: s.planStartDate ? s.planStartDate.toISOString().slice(0, 10) : null,
        }
      : null,
  }
}
