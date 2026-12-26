import { checkUnitSchedule } from './unit-schedule'
import { queueLifecycle } from '../workorder/lifecycle-sync'
import { isDeepStrictEqual } from 'node:util'
import type { Prisma } from '@prisma/client'
import type { z } from 'zod'
import { prisma } from '../../utils/prisma'
import { recordAudit, recordPlanChange } from '../audit/record'
import { FlowError, FlowForbidden } from '../flow/errors'
import { inDept, type RoleContext } from '../auth/permissions'
import { approver, planner, replayPlan, requirePlanner, submit, json } from './reviews'
import { parseDay, todayDay } from '../../../shared/dates'
import {
  eventError,
  mayRegisterEvent,
  projectAction,
  reportRange,
  revokeEventError,
  type projectBody,
  type Schedule,
} from '../../../shared/project-center'

type Tx = Prisma.TransactionClient

/** Keep free text in business records even when new fields are added to an action. */
function auditMetadata(a: z.infer<typeof projectAction>, version: number): Prisma.InputJsonObject {
  switch (a.type) {
    case 'PROFILE':
      return {
        version,
        ...(a.focusLevel !== undefined ? { focusLevel: a.focusLevel } : {}),
        ...(a.focusKind !== undefined ? { focusKind: a.focusKind } : {}),
      }
    case 'PLAN_BATCH':
      return { version, units: a.units, planBatch: a.planBatch }
    case 'SERIAL':
      return { version, ordinal: a.ordinal }
    case 'SCHEDULE':
      return { version, units: a.units, toState: 'PENDING', syncPlan: !!a.syncPlan }
    case 'REVIEW':
      return { version, reviewId: a.id, fromState: 'PENDING', toState: a.approve ? 'APPROVED' : 'RETURNED' }
    case 'EVENT':
      return { version, units: a.units, event: a.event }
    case 'REVOKE_EVENT':
      return { version, units: a.units, event: a.event }
    case 'DEVICE_RECORD':
      return { version, ordinal: a.ordinal, kind: a.kind, hasFile: !!a.fileId }
  }
}

export function rights(ctx: RoleContext, wo: string) {
  const manage = planner(ctx) || ctx.pmOf.has(wo)
  const production = ctx.isAdmin || inDept(ctx, 'PRODUCTION')
  const archive = manage || production || inDept(ctx, 'QUALITY')
  const revoke = ctx.isAdmin || planner(ctx)
  return { manage, production, quality: ctx.isAdmin || inDept(ctx, 'QUALITY'), ship: production || manage, archive, revoke }
}

async function scheduleBase(tx: Tx, workOrderNumber: string, quantity: number, s: Schedule) {
  if (s.units.some((n) => n > quantity)) throw new FlowError('设备序号超过合同数量')
  if (
    (s.assemblyMonth && s.shipmentPlan && s.assemblyMonth > s.shipmentPlan.slice(0, 7)) ||
    (s.acceptancePlan && s.shipmentPlan && s.acceptancePlan < s.shipmentPlan)
  )
    throw new FlowError('计划顺序应为组装、离厂、验收')
  const rows = await tx.projectUnit.findMany({ where: { workOrderNumber, ordinal: { in: s.units } }, orderBy: { ordinal: 'asc' } })
  if (
    rows.some(
      (u) =>
        (u.assembled && u.assemblyMonth !== s.assemblyMonth) ||
        (u.departed && u.shipmentPlan !== s.shipmentPlan) ||
        (u.accepted && u.acceptancePlan !== s.acceptancePlan),
    )
  )
    throw new FlowError('已完成节点的计划不得改写')
  await checkUnitSchedule(tx, workOrderNumber, rows, s)
  return { quantity, rows }
}

/** When schedule approval opts into plan sync, align the latest unfinished production leaf node cleanly. */
async function syncScheduleToPlan(tx: Tx, wo: string, proposal: Schedule, actorId: string) {
  const targetDay = proposal.shipmentPlan ?? (proposal.assemblyMonth ? reportRange(proposal.assemblyMonth + '-01', 'month').end : null)
  if (!targetDay) return
  const plan = await tx.workOrderPlan.findUnique({ where: { workOrderNumber: wo } })
  if (!plan || plan.status !== 'PUBLISHED') return
  const nodes = await tx.planNode.findMany({
    where: { workOrderNumber: wo },
    orderBy: [{ seq: 'desc' }, { planDate: 'desc' }],
  })
  const parentIds = new Set(nodes.map((n) => n.parentId).filter((id): id is string => !!id))
  const candidate = nodes.find((n) => !parentIds.has(n.id) && n.dept === 'PRODUCTION' && !n.actualDate)
  if (!candidate) return
  const nextDate = parseDay(targetDay)
  if (candidate.startDate && candidate.startDate > nextDate) return
  if (candidate.planDate.toISOString().slice(0, 10) === targetDay) return
  await tx.planNode.update({ where: { id: candidate.id }, data: { planDate: nextDate } })
  await recordPlanChange(tx, {
    data: {
      workOrderNumber: wo,
      nodeId: candidate.id,
      nodeName: candidate.name,
      kind: 'DATE',
      oldDate: candidate.planDate,
      newDate: nextDate,
      reason: `排产审批联动：${proposal.reason}`.slice(0, 500),
      actorId,
    },
  })
}

export async function projectCommand(ctx: RoleContext, { workOrderNumber: wo, version, action: a }: z.infer<typeof projectBody>) {
  const actorId = ctx.userId
  const access = rights(ctx, wo)
  return prisma.$transaction(
    async (tx) => {
      let syncPending = false
      const order = await tx.qmsWorkOrder.findFirst({ where: { workOrderNumber: wo, isDeleted: false, status: { not: 'CANCELLED' } } })
      if (!order || order.workOrderNumber !== wo) throw new FlowError('工单不可用')
      const { quantity } = order
      const key = { workOrderNumber: wo }
      await tx.projectProfile.upsert({ where: key, create: key, update: {} })
      const lock = await tx.projectProfile.updateMany({ where: { ...key, version }, data: { version: { increment: 1 } } })
      if (!lock.count) throw new FlowError('记录已更新，请刷新后再操作')

      async function save(
        ordinal: number,
        data: Partial<Omit<Prisma.ProjectUnitUncheckedCreateInput, 'workOrderNumber' | 'ordinal'>>,
      ) {
        if (ordinal > quantity) throw new FlowError('设备序号超过合同数量')
        const identity = { ...key, ordinal }
        await tx.projectUnit.upsert({ where: { workOrderNumber_ordinal: identity }, create: { ...identity, ...data }, update: data })
      }

      if (a.type === 'PROFILE') {
        requirePlanner(ctx)
        const existing = await tx.projectProfile.findUnique({ where: key })
        const { contract, sales, focus, nextAction, focusLevel, focusKind, nextFollow, decision } = a
        const coordinated =
          nextAction !== (existing?.nextAction ?? '') || (decision !== undefined && decision !== (existing?.decision ?? null))
        await tx.projectProfile.update({
          where: key,
          data: {
            contract,
            sales,
            focus,
            nextAction,
            ...(focusLevel !== undefined ? { focusLevel: focus ? focusLevel : null } : {}),
            ...(focusKind !== undefined ? { focusKind: focus ? focusKind : null } : {}),
            ...(nextFollow !== undefined ? { nextFollow: focus ? nextFollow : null } : {}),
            ...(decision !== undefined ? { decision: focus ? decision : null } : {}),
            ...(coordinated ? { coordinatedAt: new Date() } : {}),
          },
        })
      } else if (a.type === 'PLAN_BATCH') {
        requirePlanner(ctx)
        const members = await tx.projectUnit.findMany({ where: key })
        const affected = new Set([a.planBatch])
        for (const member of members.filter(u => a.units.includes(u.ordinal))) {
          if (member.departed) throw new FlowError('已离厂设备不可调整计划批次')
          if (member.planBatch) affected.add(member.planBatch)
        }
        if (await tx.planNode.count({ where: { ...key, planBatch: { in: [...affected] } } }))
          throw new FlowError('该批次已关联总计划节点，请先核对批次计划')
        // Changing membership would silently transfer an existing purchase to another device.
        if (await tx.purchasePlanItem.count({ where: { plan: key, planBatch: { in: [...affected] } } }))
          throw new FlowError('该批次已关联采购需求，请先核对采购计划')
        for (const n of a.units) await save(n, { planBatch: a.planBatch })
      } else if (a.type === 'SERIAL') {
        if (!access.ship) throw new FlowForbidden('无设备维护权限')
        const old = await tx.projectUnit.findUnique({ where: { workOrderNumber_ordinal: { ...key, ordinal: a.ordinal } } })
        if (old?.inspected) throw new FlowError('已出厂检验设备不得更换出厂编号')
        if (old?.departed) throw new FlowError('已发货设备不得更换出厂编号')
        await save(a.ordinal, { serial: a.serial })
      } else if (a.type === 'SCHEDULE') {
        requirePlanner(ctx)
        await submit(tx, wo, actorId, a, json(await scheduleBase(tx, wo, quantity, a)))
      } else if (a.type === 'REVIEW') {
        if (!approver(ctx)) throw new FlowForbidden('仅领导可审批')
        const review = await tx.projectReview.findFirst({ where: { id: a.id, ...key, state: 'PENDING' } })
        if (!review) throw new FlowError('审批已处理或不存在')
        if (review.submittedBy === actorId) throw new FlowForbidden('编制人不得自审')
        if (!a.approve && !a.comment) throw new FlowError('请填写退回意见')
        if (a.approve && review.kind === 'SCHEDULE') {
          const proposal = projectAction.parse(review.proposal)
          if (proposal.type !== 'SCHEDULE') throw new FlowError('排产数据异常')
          const base = await scheduleBase(tx, wo, quantity, proposal)
          if (!isDeepStrictEqual(review.baseline, json(base))) throw new FlowError('设备已变化，请退回重提')
          const { assemblyMonth, shipmentPlan, acceptancePlan } = proposal
          for (const n of proposal.units) await save(n, { assemblyMonth, shipmentPlan, acceptancePlan })
          if (proposal.syncPlan) await syncScheduleToPlan(tx, wo, proposal, actorId)
        } else if (a.approve) {
          await replayPlan(tx, review, actorId)
          syncPending = review.kind === 'PUBLISH'
        }
        await tx.projectReview.update({
          where: { id: a.id },
          data: { state: a.approve ? 'APPROVED' : 'RETURNED', decidedBy: actorId, decidedAt: new Date(), comment: a.comment },
        })
      } else if (a.type === 'REVOKE_EVENT') {
        if (!access.revoke) throw new FlowForbidden('仅计划编制人或管理员可撤销错误登记')
        const rows = await tx.projectUnit.findMany({ where: { ...key, ordinal: { in: a.units } } })
        for (const n of a.units) {
          const u = rows.find((r) => r.ordinal === n) ?? {
            serial: null,
            assembled: null,
            tested: null,
            departed: null,
            accepted: null,
          }
          const error = revokeEventError(u, a.event)
          if (error) throw new FlowError(error)
          await save(n, {
            [a.event]: null,
            ...(a.event === 'inspected' ? { inspectionRef: null } : a.event === 'departed' ? { batch: null } : a.event === 'accepted' ? { receipt: null } : {}),
          })
        }
      } else if (a.type === 'DEVICE_RECORD') {
        if (!access.archive) throw new FlowForbidden('无单台设备档案维护权限')
        if (a.ordinal > quantity) throw new FlowError('设备序号超过合同数量')
        if (a.fileId) {
          const bound = await tx.uploadFile.updateMany({
            where: {
              id: a.fileId,
              uploaderId: actorId,
              issueId: null,
              releaseId: null,
              acceptanceOrder: null,
              mime: { in: ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'] },
            },
            data: { acceptanceOrder: wo },
          })
          if (!bound.count) throw new FlowError('附件无效或已绑定')
        }
        await tx.projectDeviceRecord.create({
          data: {
            workOrderNumber: wo,
            ordinal: a.ordinal,
            kind: a.kind,
            detail: a.detail,
            fileId: a.fileId ?? null,
            authorId: actorId,
          },
        })
      } else {
        const allowed = mayRegisterEvent(a.event, access)
        if (!allowed) throw new FlowForbidden('无此节点登记权限')
        if (a.event === 'accepted') {
          if (!a.receipt) throw new FlowError('请上传客户验收单')
          const bound = await tx.uploadFile.updateMany({
            where: {
              id: a.receipt,
              uploaderId: actorId,
              issueId: null,
              releaseId: null,
              acceptanceOrder: null,
              mime: { in: ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'] },
            },
            data: { acceptanceOrder: wo },
          })
          if (!bound.count) throw new FlowError('验收单无效或已绑定')
        }
        const rows = await tx.projectUnit.findMany({ where: { ...key, ordinal: { in: a.units } } })
        // Only published batch milestones impose additional prerequisites.
        // Legacy projects may have a departure without historical production data.
        const required = ['tested', 'inspected', 'departed'].includes(a.event) && rows.some(u => u.planBatch) &&
          (await tx.workOrderPlan.findUnique({ where: key }))?.status === 'PUBLISHED'
          ? await tx.planNode.findMany({ where: { ...key, milestone: { in: ['ASSEMBLED', 'TESTED', 'INSPECTED'] } },
            select: { planBatch: true, milestone: true } }) : []
        for (const n of a.units) {
          const existing = rows.find(r => r.ordinal === n)
          if (existing?.planBatch) {
            const needs = new Set(required.filter(node => node.planBatch === existing.planBatch).map(node => node.milestone))
            if (needs.has('ASSEMBLED') && !existing.assembled) throw new FlowError('请先登记该设备的组装完成日期')
            if (a.event === 'departed' && needs.has('TESTED') && !existing.tested) throw new FlowError('请先登记该设备的调试完成日期')
            if (a.event === 'departed' && needs.has('INSPECTED') && !existing.inspected)
              throw new FlowError('该批次要求出厂检验，请质量部先登记合格记录')
          }
          const u = existing ?? {
            serial: null,
            assembled: null,
            tested: null,
            departed: null,
            accepted: null,
          }
          const error = eventError(u, a, todayDay())
          if (error) throw new FlowError(error)
          await save(
            n,
            a.event === 'siteNote'
              ? { siteNote: a.date + ' ' + a.note }
              : {
                  [a.event]: a.date,
                  ...(a.event === 'inspected' ? { inspectionRef: a.note.trim() } : a.event === 'departed' ? { batch: a.note } : a.event === 'accepted' ? { receipt: a.receipt } : {}),
                },
          )
        }
      }
      if ((a.type === 'EVENT' || a.type === 'REVOKE_EVENT') && a.event === 'departed') {
        const count = await tx.projectUnit.count({ where: { ...key, ordinal: { gte: 1, lte: quantity }, departed: { not: null } } })
        syncPending = quantity > 0 && (a.type === 'EVENT' ? count : count + a.units.length) === quantity
      }
      if (syncPending) await queueLifecycle(tx, wo, actorId)
      await recordAudit(tx, {
        actorId,
        action: 'project.' + a.type.toLowerCase(),
        entityType: 'ProjectProfile',
        entityId: wo,
        metadata: auditMetadata(a, version),
      })
      return { ok: true, syncPending }
    },
    { timeout: 30000 },
  )
}
