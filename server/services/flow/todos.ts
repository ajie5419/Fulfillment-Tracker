import { stepRecipients } from './transfer-targets'
/** 我的待办：附上工单、工件、工序（或发放单）和下一步建议，页面拿到就能展示。 */
import { describeReadyTodos } from '../purchases/purchases'
import { describePurchaseTechTodos, lockTechAgreementLine, openTechTodo, PURCHASE_TECH_REF } from '../purchases/stage'
import { prisma } from '../../utils/prisma'
import { describeReleaseTodos, type Actor } from '../releases/releases'
import { recordAudit } from '../audit/record'
import { FlowError, FlowForbidden } from './errors'
import type { Prisma, Todo } from '@prisma/client'
import { canSee, resolveScope } from '../../utils/auth'
import { MODE_TEXT, loadNames } from './names'
import { PLAN_REF, PLAN_TASK_REF } from '../plan/constants'
import { describePlanTodos } from '../plan/plan'
import { describePlanTaskTodos, transferPlanTaskOwner } from '../plan/tasks'
import { todayDay } from './dates'
import { dateFieldDay, shanghaiDay } from '../alerts/rules'
import { workBucket } from '../../../shared/workbench'
import { myDesignWork } from '../drawings/workbench'
import { myIssueWork } from '../issues/workbench'
import { ARRANGE_SEND, CONFIRM_TECH_AGREEMENT, PURCHASE_PLAN_ISSUED, SIGN_RELEASE, todoActionText } from '../../../shared/todo-actions'

/**
 * visibleWorkOrders：可见工单（undefined = 全部）；不可见工单上的步骤待办不列出。
 * 发放相关的待办（签收、确认变更影响）是发给本人的，不受可见范围限制（接收人看得到发给自己的发放单）。
 * "可以开工"（R10，refType = part）按工件所属工单判断可见；附上工件的第一道工序，页面按工序方式给"登记发出"或"开工"。
 * "确认总计划节点"（R14，refType = planNode）发给部门负责人本人，不受可见范围限制；附上总计划页的跳转地址（plan.link）。
 * "完成部门任务"（部门计划二次分解，refType = planTask）发给任务负责人本人，不受可见范围限制；附上任务（planTask，可直接标完成）。
 */
export async function listMyTodos(userId: string, visibleWorkOrders?: string[], now = new Date(), admins: string[] = []) {
  const [designWork, issueWork, rawTodos] = await Promise.all([
    myDesignWork(userId, now),
    myIssueWork(userId, now, admins),
    prisma.todo.findMany({ where: { ownerId: userId, status: 'OPEN' }, orderBy: { createdAt: 'asc' } }),
  ])
  let todos = rawTodos
  if (!todos.length) return [...designWork, ...issueWork]
  const stepIds = todos.filter((t) => t.refType === 'step').map((t) => t.refId)
  let steps = await prisma.routeStep.findMany({ where: { id: { in: stepIds } }, include: { part: true } })
  const ready = await describeReadyTodos(todos.filter((t) => t.refType === 'part').map((t) => t.refId))
  const purchasePlans = await prisma.purchasePlan.findMany({ where: { id: { in: todos.filter(t => t.refType === 'purchasePlan').map(t => t.refId) } }, select: { id: true, title: true, workOrderNumber: true } })
  const purchasePlanOf = new Map(purchasePlans.map(p => [p.id, p]))
  if (visibleWorkOrders) {
    const visible = new Set(visibleWorkOrders)
    todos = todos.filter(t => t.refType !== 'purchasePlan' || visible.has(purchasePlanOf.get(t.refId)?.workOrderNumber ?? ''))
    const hidden = new Set(steps.filter((s) => !visible.has(s.part.workOrderNumber)).map((s) => s.id))
    steps = steps.filter((s) => !hidden.has(s.id))
    todos = todos.filter((t) => !(t.refType === 'step' && hidden.has(t.refId)))
    todos = todos.filter((t) => t.refType !== 'part' || visible.has(ready.get(t.refId)?.workOrderNumber ?? ''))
  }
  // 上一道（触发待办的那道）
  const prevSteps = !steps.length ? [] : await prisma.routeStep.findMany({
    where: { OR: steps.map((s) => ({ partId: s.partId, seq: { lt: s.seq } })) },
    orderBy: { seq: 'desc' },
  })
  const names = await loadNames({
    process: [...steps, ...prevSteps].map((s) => s.processId),
    supplier: [...steps, ...prevSteps].map((s) => s.supplierId),
  })
  const byId = new Map(steps.map((s) => [s.id, s]))
  const releases = await describeReleaseTodos(todos)
  const plans = await describePlanTodos(todos.filter((t) => t.refType === PLAN_REF).map((t) => t.refId))
  const planTasks = await describePlanTaskTodos(todos.filter((t) => t.refType === PLAN_TASK_REF).map((t) => t.refId), visibleWorkOrders)
  const purchaseTechs = await describePurchaseTechTodos(todos.filter((t) => t.refType === PURCHASE_TECH_REF).map((t) => t.refId))

  const rows = todos.map((t) => {
    const actionText = todoActionText(t.action)
    if (t.refType === 'purchasePlan') {
      const p = purchasePlanOf.get(t.refId)
      return { ...t, actionText, title: `${actionText}：${p?.workOrderNumber ?? ''} · ${p?.title ?? '计划已删除'}`, suggestion: '技术部已下发，请查看明细并转入采购行', link: `/purchase-plans/${t.refId}`, step: null, release: null, plan: null }
    }
    if (t.refType === PURCHASE_TECH_REF) {
      const p = purchaseTechs.get(t.refId)
      if (!p) return { ...t, actionText, title: actionText, suggestion: '关联的采购物料已删除', step: null, release: null, plan: null, purchaseTech: null }
      return {
        ...t,
        actionText,
        title: `${actionText}：${p.workOrderNumber} · ${p.materialName}`,
        suggestion: `${p.buyerName ? `采购员 ${p.buyerName} 发起` : '采购部发起'}${p.supplierName ? ` · 供应商 ${p.supplierName}` : ''} · 计划日 ${p.needDate}；确认后自动推进至「合同签订」`,
        link: `/purchases?id=${encodeURIComponent(p.id)}`,
        step: null,
        release: null,
        plan: null,
        purchaseTech: p,
      }
    }
    if (t.refType === PLAN_TASK_REF) {
      const p = planTasks.get(t.refId)
      if (!p) return { ...t, actionText, title: actionText, suggestion: '关联的部门任务已删除', step: null, release: null, plan: null, planTask: null }
      return {
        ...t,
        actionText,
        title: `${actionText}：${p.workOrderNumber} · ${p.name}`,
        suggestion: `总计划节点"${p.nodeName}"（${p.deptText}）下分解的任务，计划 ${p.planDate} 完成；做完点"完成"`,
        step: null,
        release: null,
        plan: null,
        planTask: p,
      }
    }
    if (t.refType === PLAN_REF) {
      const p = plans.get(t.refId)
      if (!p) return { ...t, actionText, title: actionText, suggestion: '关联的总计划节点已删除', step: null, release: null, plan: null }
      return {
        ...t,
        actionText,
        title: `${actionText}：${p.workOrderNumber} · ${p.name}（${p.deptText}，计划 ${p.planDate}）`,
        suggestion: '项目经理已发布总计划：请到"部门计划"接收本部门的节点，再分解任务、指定负责人；按这个日期做不到请退回并写原因',
        step: null,
        release: null,
        plan: { ...p, nodeId: t.refId },
      }
    }
    if (t.refType === 'receipt' || t.refType === 'release') {
      const release = (t.refType === 'receipt' ? releases.byReceipt.get(t.refId) : releases.byRelease.get(t.refId)) ?? null
      if (!release) return { ...t, actionText, title: actionText, suggestion: '关联的发放单已删除', step: null, release: null, plan: null }
      const what = `${release.typeText} ${release.releaseNo}${release.version ? `（${release.version}）` : ''}${release.parts.length ? ` · ${release.parts.join('、')}` : ''}`
      return {
        ...t,
        actionText,
        title: `${actionText}：${what}`,
        suggestion:
          t.action === SIGN_RELEASE
            ? '请核对收到的图纸/文件后签收；版本不对等问题请拒收并写原因'
            : '关联工件已在加工或在外协：请确认变更影响（是否返工、是否通知外协厂），确认后解除未开工工序的"等变更"',
        step: null,
        release: { ...release, receiptId: t.refType === 'receipt' ? t.refId : null },
        plan: null,
      }
    }
    if (t.refType === 'part') {
      const p = ready.get(t.refId)
      if (!p) return { ...t, actionText, title: actionText, suggestion: '关联的工件已删除', step: null, release: null, plan: null }
      const s = p.step
      const verb = s?.mode === 'EXTERNAL_OUTSOURCE' ? '登记发出' : '开工'
      return {
        ...t,
        actionText,
        title: `${actionText}：${p.partName}${s ? ` · ${s.processName}` : ''}`,
        suggestion: `${[p.arrived ? `关键物料已全部到货（${p.arrived} 项）` : '', p.drawings ? `图纸已发放（${p.drawings} 个设计任务）` : ''].filter(Boolean).join('，') || '物料和图纸已齐'}，请安排${s ? `第一道工序${verb}` : '开工'}`,
        step: s,
        release: null,
        plan: null,
      }
    }
    const step = byId.get(t.refId)
    if (!step) return { ...t, actionText, title: actionText, suggestion: '关联对象已删除', step: null, release: null, plan: null }
    const processName = names.process.get(step.processId) ?? step.processId
    const prev = prevSteps.find((p) => p.partId === step.partId && p.seq < step.seq)
    const prevName = prev ? (names.process.get(prev.processId) ?? prev.processId) : null
    const supplierName = step.supplierId ? (names.supplier.get(step.supplierId) ?? null) : null
    const suggestion =
      t.action === ARRANGE_SEND
        ? `${prevName ? `${prevName}已返厂，` : ''}请登记发出${supplierName ? `（计划外协厂：${supplierName}）` : ''}，填承诺返回日`
        : `${prevName ? `${prevName}已返厂，` : ''}请安排${MODE_TEXT[step.mode]}开工`
    return {
      ...t,
      actionText,
      title: `${actionText}：${step.part.name} · ${processName}`,
      suggestion,
      step: {
        id: step.id,
        seq: step.seq,
        status: step.status,
        mode: step.mode,
        processName,
        supplierId: step.supplierId,
        supplierName,
        partId: step.partId,
        partName: step.part.name,
        workOrderNumber: step.part.workOrderNumber,
        /** 等变更（设计变更发放后还没确认影响） */
        held: !!step.holdReleaseId,
      },
      release: null,
      plan: null,
    }
  })
  // 工作台卡片流（前端改版第二轮）：所属工单、截止日、按工厂时区的今天分组。电脑端工作台和手机端 /m 共用这里的 dueDay / bucket。
  // 截止日：总计划节点确认取节点计划日；工序的"安排发出 / 开工"取工序的应开工日；否则待办自带的 dueAt（按工厂时区取日期）；再没有取工序的要求完成日（日期字段）
  const today = todayDay(now)
  const result = rows.map((row) => {
    // 只有"完成部门任务"带 planTask，"确认技术协议"带 purchaseTech，其余补 null
    const t = { planTask: null, purchaseTech: null, link: null as string | null, ...row }
    const stepRow = t.refType === 'step' ? byId.get(t.refId) : undefined
    const stepStart = stepRow?.planStartDate ? dateFieldDay(stepRow.planStartDate) : t.refType === 'part' ? (ready.get(t.refId)?.step?.planStartDay ?? null) : null
    const stepDue = stepRow?.dueDate ? dateFieldDay(stepRow.dueDate) : null
    const dueDay = t.plan?.planDate ?? t.planTask?.planDate ?? t.purchaseTech?.needDate ?? stepStart ?? (t.dueAt ? shanghaiDay(t.dueAt) : stepDue)
    return {
      ...t,
      workOrderNumber: purchasePlanOf.get(t.refId)?.workOrderNumber ?? t.purchaseTech?.workOrderNumber ?? (t.refType === 'part' ? ready.get(t.refId)?.workOrderNumber : null) ?? t.release?.workOrderNumber ?? t.plan?.workOrderNumber ?? t.planTask?.workOrderNumber ?? (t.refType === 'step' ? byId.get(t.refId)?.part.workOrderNumber : null) ?? null,
      dueDay,
      bucket: workBucket({ kind: 'todo', dueDay }, today),
    }
  })
  return [...result, ...designWork, ...issueWork]
}

/** Resolve the business object before delegation; orphaned or unknown references must not grant access. */
async function transferWorkOrder(tx: Prisma.TransactionClient, todo: Todo): Promise<string> {
  let workOrderNumber: string | undefined
  switch (todo.refType) {
    case 'purchasePlan':
      workOrderNumber = (await tx.purchasePlan.findUnique({ where: { id: todo.refId }, select: { workOrderNumber: true } }))?.workOrderNumber
      break
    case 'step':
      workOrderNumber = (await tx.routeStep.findUnique({ where: { id: todo.refId }, select: { part: { select: { workOrderNumber: true } } } }))?.part.workOrderNumber
      break
    case 'part':
      workOrderNumber = (await tx.part.findUnique({ where: { id: todo.refId }, select: { workOrderNumber: true } }))?.workOrderNumber
      break
    case 'release':
      workOrderNumber = (await tx.release.findUnique({ where: { id: todo.refId }, select: { workOrderNumber: true } }))?.workOrderNumber
      break
    case PLAN_REF:
      workOrderNumber = (await tx.planNode.findUnique({ where: { id: todo.refId }, select: { workOrderNumber: true } }))?.workOrderNumber
      break
    case PLAN_TASK_REF:
      workOrderNumber = (await tx.planTask.findUnique({ where: { id: todo.refId }, select: { workOrderNumber: true } }))?.workOrderNumber
      break
    default:
      throw new FlowError('这类待办不支持转交')
  }
  if (!workOrderNumber) throw new FlowError('待办关联对象不存在，不能转交')
  return workOrderNumber
}

/**
 * Only the current owner can delegate, including when the caller is an administrator.
 * Assigned release and plan duties retain their existing owner visibility exceptions;
 * recipients must already have work-order visibility so delegation cannot expand their data scope.
 * Read scope through the active transaction to avoid borrowing another connection while holding the todo lock.
 */
export async function transferTodo(todoId: string, toUserId: string, actor: Actor, recipientIsAdmin = false) {
  return prisma.$transaction(async (tx) => {
    // The target reference is immutable. Take the parent lock before the todo to match stage changes.
    const ref = await tx.todo.findUnique({ where: { id: todoId }, select: { refType: true, refId: true, action: true } })
    const techLine = ref?.refType === PURCHASE_TECH_REF && ref.action === CONFIRM_TECH_AGREEMENT
      ? await lockTechAgreementLine(tx, ref.refId) : null
    await tx.$queryRaw`SELECT id FROM todo WHERE id = ${todoId} FOR UPDATE`
    const todo = await tx.todo.findUnique({ where: { id: todoId } })
    if (!todo) throw new FlowError('待办不存在')
    if (todo.ownerId !== actor.userId) throw new FlowForbidden('只有当前负责人可以转交这条待办')
    if (todo.status !== 'OPEN') throw new FlowError('这条待办已处理或已转交')
    if (todo.ownerId === toUserId) throw new FlowError('不能转交给当前负责人')
    // 签收是本人确认收到，转给别人就失去意义了；发错人请发放人作废后重发
    if (todo.action === PURCHASE_PLAN_ISSUED) throw new FlowError('采购计划待办由采购部负责人执行，不支持转交')
    if (todo.action === SIGN_RELEASE) throw new FlowError('签收待办不能转交：不是发给你的请拒收并写原因')
    const user = await tx.qmsUser.findFirst({ where: { id: toUserId, isDeleted: false, status: 'ACTIVE' }, select: { id: true } })
    if (!user) throw new FlowError('转交对象不存在或已停用')
    const workOrderNumber = techLine?.workOrderNumber ?? await transferWorkOrder(tx, todo)
    const assignedVisibility = todo.refType === 'release' || todo.refType === PLAN_REF || todo.refType === PLAN_TASK_REF
    if (!assignedVisibility && !canSee(await resolveScope(actor.userId, actor.isAdmin, tx), workOrderNumber)) {
      throw new FlowForbidden('无权查看该工单的数据，不能转交待办')
    }
    if (!canSee(await resolveScope(toUserId, recipientIsAdmin, tx), workOrderNumber)) {
      throw new FlowForbidden('转交对象无权查看该工单的数据')
    }
    if (todo.refType === 'step' || todo.refType === 'part') {
      const eligible = await stepRecipients(tx, todo, recipientIsAdmin ? [toUserId] : [], toUserId)
      if (!eligible.length) throw new FlowForbidden('转交对象没有该工序的执行权限，请重新选择')
      await recordAudit(tx, { action: 'todo.transfer', entityType: 'Todo', entityId: todo.id, actorId: actor.userId, metadata: { toUserId } })
    }
    if (techLine && (techLine.status !== 'OPEN' || techLine.stage !== 'TECH_ALIGNMENT')) throw new FlowError('采购行已离开技术对接阶段，不能转交')
    await tx.todo.update({ where: { id: todoId }, data: { status: 'TRANSFERRED', doneAt: new Date() } })
    // 部门任务转交 = 换负责人（总计划里显示新负责人）
    if (todo.refType === PLAN_TASK_REF) await transferPlanTaskOwner(tx, todo.refId, toUserId)
    if (techLine) {
      if (techLine.techOwnerId === actor.userId) {
        await tx.purchaseLine.update({ where: { id: techLine.id }, data: { techOwnerId: toUserId } })
      }
      await recordAudit(tx, { action: 'purchase.tech.transfer', entityType: 'PurchaseLine', entityId: techLine.id,
        actorId: actor.userId, metadata: { todoId, toUserId } })
      const existing = await tx.todo.findFirst({ where: openTechTodo(techLine.id, toUserId) })
      if (existing) return existing
    }
    return tx.todo.create({
      data: { ownerId: toUserId, action: todo.action, refType: todo.refType, refId: todo.refId, dueAt: todo.dueAt },
    })
  }, { isolationLevel: 'ReadCommitted' })
}
