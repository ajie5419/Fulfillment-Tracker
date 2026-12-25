import type { AlertLevel, Prisma } from '@prisma/client'
import { prisma } from '../../utils/prisma'
import { dateFieldDay, dayDiff, todayDay, parseDay } from '../../../shared/dates'
import {
  allowedCaseActions,
  COORDINATION_ACTION,
  COORDINATION_KIND,
  COORDINATION_LINK,
  COORDINATION_REMINDER,
  COORDINATION_STATE,
  impactsSchema,
  reminderLevel,
  type CaseState,
  type CoordinationBody,
} from '../../../shared/coordination'
import type { RoleContext } from '../auth/permissions'
import { recordAudit } from '../audit/record'
import { FlowError, FlowForbidden } from '../flow/errors'
import { departmentNames, loadNames } from '../flow/names'
import { approver, json, planner } from './reviews'

type Tx = Prisma.TransactionClient

const ACTIVE_STATES: CaseState[] = ['OPEN', 'VERIFY']

function parseImpacts(raw: unknown) {
  const parsed = impactsSchema.safeParse(raw)
  return parsed.success ? parsed.data : []
}

function canCreateCoordination(ctx: RoleContext) {
  return ctx.isAdmin || planner(ctx) || approver(ctx) || ctx.pmOf.size > 0 || ctx.deptHeadOf.length > 0
}

function isVerifierFor(ctx: RoleContext, authorId: string) {
  return ctx.isAdmin || planner(ctx) || ctx.userId === authorId
}

function isLeaderFor(ctx: RoleContext) {
  return ctx.isAdmin || approver(ctx)
}

async function notifyUsers(
  tx: Tx,
  userIds: string[],
  level: AlertLevel,
  title: string,
  dedupePrefix: string,
  link = COORDINATION_LINK,
) {
  const unique = [...new Set(userIds.filter(Boolean))]
  if (!unique.length) return 0
  const { count } = await tx.reminder.createMany({
    data: unique.map((userId) => ({
      userId,
      kind: COORDINATION_REMINDER,
      level,
      title: title.slice(0, 190),
      link,
      dedupeKey: `${dedupePrefix}:${userId}`.slice(0, 120),
    })),
    skipDuplicates: true,
  })
  return count
}

export async function coordinationBoard(ctx: RoleContext, visible?: string[]) {
  const now = new Date()
  const today = todayDay(now)
  const visibleSet = visible ? new Set(visible) : null
  const isLeader = isLeaderFor(ctx)

  const [rawCases, activeUsers] = await Promise.all([
    prisma.projectCoordination.findMany({
      include: { history: { orderBy: { createdAt: 'desc' } } },
      orderBy: [{ state: 'asc' }, { deadline: 'asc' }, { createdAt: 'desc' }],
    }),
    prisma.qmsUser.findMany({
      where: { status: 'ACTIVE', isDeleted: false },
      select: { id: true, realName: true, username: true, departmentId: true },
      orderBy: [{ realName: 'asc' }, { username: 'asc' }],
    }),
  ])

  const parsed = rawCases.map((item) => ({ item, impacts: parseImpacts(item.impacts) }))
  const scoped = parsed.filter(({ item, impacts }) => {
    if (!visibleSet || isLeader) return true
    if (item.ownerId === ctx.userId || item.authorId === ctx.userId) return true
    return impacts.some((impact) => visibleSet.has(impact.wo))
  })

  const allOrderNumbers = [
    ...new Set(
      scoped.flatMap(({ impacts }) =>
        impacts.filter((i) => !visibleSet || isLeader || visibleSet.has(i.wo)).map((i) => i.wo),
      ),
    ),
  ]
  const orders = allOrderNumbers.length
    ? await prisma.qmsWorkOrder.findMany({
        where: { workOrderNumber: { in: allOrderNumbers }, isDeleted: false },
        select: { workOrderNumber: true, projectName: true, customerName: true, quantity: true, deliveryDate: true },
      })
    : []
  const orderMap = new Map(orders.map((o) => [o.workOrderNumber, o]))

  const userIds = scoped.flatMap(({ item }) => [item.ownerId, item.authorId, ...item.history.map((h) => h.actorId)])
  const deptIds = [...scoped.map(({ item }) => item.departmentId), ...activeUsers.map((u) => u.departmentId ?? '')].filter(Boolean)
  const [nameMap, deptMap] = await Promise.all([loadNames({ user: userIds }), departmentNames(deptIds)])

  const items = scoped.map(({ item, impacts }) => {
    const shownImpacts = visibleSet && !isLeader ? impacts.filter((i) => visibleSet.has(i.wo)) : impacts
    const state = (item.state in COORDINATION_STATE ? item.state : 'OPEN') as CaseState
    const category = (item.category in COORDINATION_KIND ? item.category : 'PRODUCTION') as keyof typeof COORDINATION_KIND
    const deadline = dateFieldDay(item.deadline)
    const createdDay = dateFieldDay(item.createdAt)
    const updatedDay = dateFieldDay(item.updatedAt)
    const closedDay = item.closedAt ? dateFieldDay(item.closedAt) : null
    const endDay = closedDay ?? today
    const durationDays = Math.max(0, dayDiff(createdDay, endDay))
    const overdueDays = state === 'CLOSED' ? 0 : Math.max(0, dayDiff(deadline, today))
    const staleDays = state === 'CLOSED' ? 0 : Math.max(0, dayDiff(updatedDay, today))

    const enrichedImpacts = shownImpacts.map((imp) => {
      const order = orderMap.get(imp.wo)
      const due = order ? dateFieldDay(order.deliveryDate) : null
      const unitCount = imp.units.length || order?.quantity || 0
      return {
        wo: imp.wo,
        projectName: order?.projectName ?? null,
        customerName: order?.customerName ?? null,
        due,
        units: imp.units,
        unitCount,
        days: imp.days,
      }
    })
    const affectedUnits = enrichedImpacts.reduce((sum, i) => sum + i.unitCount, 0)
    const maxDelayDays = enrichedImpacts.reduce((max, i) => Math.max(max, i.days), 0)
    const deliveryRisk = enrichedImpacts.some((i) => i.days > 0 || (i.due ? i.due <= deadline : false))
    const level = state === 'CLOSED' ? null : reminderLevel(today, deadline, updatedDay, deliveryRisk)

    const isOwner = item.ownerId === ctx.userId
    const isVerifier = isVerifierFor(ctx, item.authorId)
    const actions = allowedCaseActions(state, isOwner, isVerifier, isLeader)

    return {
      id: item.id,
      version: item.version,
      category,
      categoryLabel: COORDINATION_KIND[category],
      title: item.title,
      ownerId: item.ownerId,
      ownerName: nameMap.user.get(item.ownerId) ?? item.ownerId,
      departmentId: item.departmentId,
      departmentName: deptMap.get(item.departmentId) ?? item.departmentId,
      authorId: item.authorId,
      authorName: nameMap.user.get(item.authorId) ?? item.authorId,
      deadline,
      state,
      stateLabel: COORDINATION_STATE[state],
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      closedAt: item.closedAt,
      durationDays,
      overdueDays,
      staleDays,
      affectedUnits,
      maxDelayDays,
      totalImpactOrders: impacts.length,
      impacts: enrichedImpacts,
      level,
      actions,
      history: item.history.map((h) => ({
        id: h.id,
        actorId: h.actorId,
        actorName: nameMap.user.get(h.actorId) ?? h.actorId,
        action: h.action,
        actionLabel: COORDINATION_ACTION[h.action as keyof typeof COORDINATION_ACTION] ?? h.action,
        note: h.note,
        createdAt: h.createdAt,
      })),
    }
  })

  const activeItems = items.filter((i) => i.state !== 'CLOSED')
  const affectedWoSet = new Set(activeItems.flatMap((i) => i.impacts.map((imp) => imp.wo)))
  const categoryStats = (Object.keys(COORDINATION_KIND) as Array<keyof typeof COORDINATION_KIND>)
    .map((key) => {
      const list = items.filter((i) => i.category === key)
      const open = list.filter((i) => i.state === 'OPEN').length
      const verify = list.filter((i) => i.state === 'VERIFY').length
      const closed = list.filter((i) => i.state === 'CLOSED').length
      const maxDelayDays = list.filter((i) => i.state !== 'CLOSED').reduce((m, i) => Math.max(m, i.maxDelayDays), 0)
      return {
        key,
        label: COORDINATION_KIND[key],
        open,
        verify,
        closed,
        total: list.length,
        active: open + verify,
        maxDelayDays,
      }
    })
    .filter((c) => c.total > 0)
    .sort((a, b) => b.active - a.active || b.total - a.total)

  const closedCount = items.filter((i) => i.state === 'CLOSED').length
  return {
    today,
    canCreate: canCreateCoordination(ctx),
    canDirect: isLeader,
    summary: {
      total: items.length,
      open: items.filter((i) => i.state === 'OPEN').length,
      verify: items.filter((i) => i.state === 'VERIFY').length,
      closed: closedCount,
      overdue: activeItems.filter((i) => i.overdueDays > 0).length,
      red: activeItems.filter((i) => i.level === 'RED').length,
      affectedProjects: affectedWoSet.size,
      affectedUnits: activeItems.reduce((sum, i) => sum + i.affectedUnits, 0),
      resolutionRate: items.length ? Number(((closedCount * 100) / items.length).toFixed(1)) : null,
    },
    categoryStats,
    items,
    owners: activeUsers.map((u) => ({
      id: u.id,
      name: u.realName || u.username,
      department: u.departmentId ? (deptMap.get(u.departmentId) ?? '') : '',
    })),
  }
}

export async function changeCoordination(ctx: RoleContext, body: CoordinationBody, visible?: string[]) {
  const actorId = ctx.userId
  const visibleSet = visible ? new Set(visible) : null

  return prisma.$transaction(async (tx) => {
    if (body.action === 'CREATE') {
      if (!canCreateCoordination(ctx)) throw new FlowForbidden('无卡滞上报权限')
      const woIds = body.impacts.map((i) => i.wo)
      if (visibleSet && woIds.some((wo) => !visibleSet.has(wo))) throw new FlowForbidden('包含无权操作的工单')
      const [orders, owner] = await Promise.all([
        tx.qmsWorkOrder.findMany({
          where: { workOrderNumber: { in: woIds }, isDeleted: false, status: { not: 'CANCELLED' } },
          select: { workOrderNumber: true, quantity: true },
        }),
        tx.qmsUser.findUnique({ where: { id: body.ownerId }, select: { id: true, status: true, isDeleted: true, departmentId: true } }),
      ])
      if (orders.length !== woIds.length) throw new FlowError('部分关联工单不存在或已取消')
      if (!owner || owner.status !== 'ACTIVE' || owner.isDeleted) throw new FlowError('责任人不存在或已停用')
      const qtyMap = new Map(orders.map((o) => [o.workOrderNumber, o.quantity]))
      for (const imp of body.impacts) {
        const maxQty = qtyMap.get(imp.wo) ?? 0
        if (imp.units.some((u) => u > maxQty)) throw new FlowError(`工单 ${imp.wo} 存在超出合同数量的设备序号`)
      }
      const created = await tx.projectCoordination.create({
        data: {
          category: body.category,
          title: body.title,
          ownerId: owner.id,
          departmentId: owner.departmentId ?? '',
          authorId: actorId,
          impacts: json(body.impacts),
          deadline: parseDay(body.deadline),
          state: 'OPEN',
        },
      })
      await tx.coordinationEntry.create({
        data: { caseId: created.id, actorId, action: 'CREATE', note: body.note },
      })
      if (owner.id !== actorId) {
        await notifyUsers(
          tx,
          [owner.id],
          'YELLOW',
          `[项目卡滞] ${COORDINATION_KIND[body.category]}：${body.title}（要求 ${body.deadline} 解决）`,
          `COORD:CREATE:${created.id}`,
        )
      }
      await recordAudit(tx, {
        actorId,
        entityType: 'ProjectCoordination',
        entityId: created.id,
        action: 'coordination.create',
        metadata: { category: body.category, ownerId: owner.id, orderCount: woIds.length, deadline: body.deadline },
      })
      return { id: created.id, state: created.state, version: created.version }
    }

    const existing = await tx.projectCoordination.findUnique({ where: { id: body.id } })
    if (!existing) throw new FlowError('卡滞事项不存在')
    const state = (existing.state in COORDINATION_STATE ? existing.state : 'OPEN') as CaseState
    const isOwner = existing.ownerId === actorId
    const isVerifier = isVerifierFor(ctx, existing.authorId)
    const isLeader = isLeaderFor(ctx)
    const allowed = allowedCaseActions(state, isOwner, isVerifier, isLeader)
    if (!allowed.includes(body.action)) throw new FlowForbidden('当前状态或角色无权执行该操作')

    const nextVersion = existing.version + 1
    let nextState: CaseState = state
    const updateData: Prisma.ProjectCoordinationUpdateManyMutationInput = { version: { increment: 1 } }

    if (body.action === 'SUBMIT') {
      nextState = 'VERIFY'
      updateData.state = nextState
    } else if (body.action === 'RETURN') {
      nextState = 'OPEN'
      updateData.state = nextState
    } else if (body.action === 'CLOSE') {
      nextState = 'CLOSED'
      updateData.state = nextState
      updateData.closedAt = new Date()
    } else if (body.action === 'DIRECT') {
      nextState = 'OPEN'
      updateData.state = nextState
    } else if (body.action === 'REASSIGN') {
      const nextOwner = await tx.qmsUser.findUnique({
        where: { id: body.ownerId },
        select: { id: true, status: true, isDeleted: true, departmentId: true },
      })
      if (!nextOwner || nextOwner.status !== 'ACTIVE' || nextOwner.isDeleted) throw new FlowError('新责任人不存在或已停用')
      nextState = 'OPEN'
      updateData.state = nextState
      updateData.ownerId = nextOwner.id
      updateData.departmentId = nextOwner.departmentId ?? ''
      updateData.deadline = parseDay(body.deadline)
    }

    const locked = await tx.projectCoordination.updateMany({
      where: { id: existing.id, version: body.version },
      data: updateData,
    })
    if (!locked.count) throw new FlowError('卡滞记录已更新，请刷新后再操作')

    await tx.coordinationEntry.create({
      data: { caseId: existing.id, actorId, action: body.action, note: body.note },
    })

    const targetOwnerId = body.action === 'REASSIGN' ? body.ownerId : existing.ownerId
    if (body.action === 'SUBMIT' && existing.authorId !== actorId) {
      await notifyUsers(
        tx,
        [existing.authorId],
        'REMIND',
        `[待验证] 项目卡滞已提交验证：${existing.title}`,
        `COORD:SUBMIT:${existing.id}:v${nextVersion}`,
      )
    } else if (body.action === 'RETURN') {
      await notifyUsers(
        tx,
        [existing.ownerId],
        'YELLOW',
        `[退回重办] 项目卡滞验证退回：${existing.title}`,
        `COORD:RETURN:${existing.id}:v${nextVersion}`,
      )
    } else if (body.action === 'DIRECT') {
      await notifyUsers(
        tx,
        [existing.ownerId, existing.authorId],
        'RED',
        `[领导批示督办] ${existing.title}，请立即落实反馈`,
        `COORD:DIRECT:${existing.id}:v${nextVersion}`,
      )
    } else if (body.action === 'REASSIGN' && targetOwnerId !== actorId) {
      await notifyUsers(
        tx,
        [targetOwnerId],
        'YELLOW',
        `[卡滞改派] ${existing.title}（要求 ${body.deadline} 解决）`,
        `COORD:REASSIGN:${existing.id}:v${nextVersion}`,
      )
    } else if (body.action === 'CLOSE') {
      await tx.reminder.updateMany({
        where: { kind: COORDINATION_REMINDER, dedupeKey: { contains: existing.id }, readAt: null },
        data: { readAt: new Date() },
      })
    }

    await recordAudit(tx, {
      actorId,
      entityType: 'ProjectCoordination',
      entityId: existing.id,
      action: `coordination.${body.action.toLowerCase()}`,
      metadata: { version: body.version, fromState: state, toState: nextState },
    })
    return { id: existing.id, state: nextState, version: nextVersion }
  })
}

/**
 * Scan active coordination cases and emit tiered reminders:
 * REMIND -> owner; YELLOW -> owner + dept heads; RED -> owner + dept heads + leader/planner.
 */
export async function scanCoordinationReminders(now = new Date()) {
  const today = todayDay(now)
  const cases = await prisma.projectCoordination.findMany({
    where: { state: { in: ACTIVE_STATES } },
  })
  if (!cases.length) return 0

  const [signers, notifyRoles, deptMappings] = await Promise.all([
    prisma.projectSigners.findUnique({ where: { id: 1 } }),
    prisma.notifyRole.findMany({ where: { role: { in: ['DEPT_HEAD', 'LEADER', 'PROJECT_DEPT_HEAD'] } } }),
    prisma.deptMapping.findMany(),
  ])
  const deptToBiz = new Map(deptMappings.map((d) => [d.qmsDepartmentId, d.businessDept]))
  const leaders = signers
    ? [signers.leaderId, signers.plannerId]
    : notifyRoles.filter((r) => r.role === 'LEADER' || r.role === 'PROJECT_DEPT_HEAD').map((r) => r.userId)

  let sent = 0
  for (const item of cases) {
    const impacts = parseImpacts(item.impacts)
    const deadline = dateFieldDay(item.deadline)
    const updated = dateFieldDay(item.updatedAt)
    const deliveryRisk = impacts.some((i) => i.days > 0)
    const level = reminderLevel(today, deadline, updated, deliveryRisk)
    if (!level) continue

    const recipients = [item.ownerId]
    if (level === 'YELLOW' || level === 'RED') {
      const bizDept = deptToBiz.get(item.departmentId)
      const heads = notifyRoles
        .filter((r) => r.role === 'DEPT_HEAD' && (r.department === bizDept || r.department === item.departmentId))
        .map((r) => r.userId)
      recipients.push(...heads, item.authorId)
    }
    if (level === 'RED') recipients.push(...leaders)

    const overdue = Math.max(0, dayDiff(deadline, today))
    const label = overdue > 0 ? `已超期 ${overdue} 天` : `截止 ${deadline}`
    const title = `[卡滞督办] ${item.title}（${label}，涉及 ${impacts.length} 项工单）`
    sent += await notifyUsers(prisma, recipients, level, title, `COORD:ESC:${item.id}:${level}:${today}`)
  }
  return sent
}
