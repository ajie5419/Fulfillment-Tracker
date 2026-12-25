import { isDeepStrictEqual } from 'node:util'
import type { Prisma } from '@prisma/client'
import type { z } from 'zod'
import { prisma } from '../../utils/prisma'
import { recordAudit } from '../audit/record'
import { FlowError, FlowForbidden } from '../flow/errors'
import { inDept, type RoleContext } from '../auth/permissions'
import { approver, planner, replayPlan, requirePlanner, submit, json } from './reviews'
import { todayDay } from '../../../shared/dates'
import { eventError, projectAction, type projectBody, type Schedule } from '../../../shared/project-center'

type Tx = Prisma.TransactionClient
/** Keep free text in business records even when new fields are added to an action. */
function auditMetadata(a: z.infer<typeof projectAction>, version: number): Prisma.InputJsonObject {
  switch (a.type) {
    case 'PROFILE':
      return { version }
    case 'SERIAL':
      return { version, ordinal: a.ordinal }
    case 'SCHEDULE':
      return { version, units: a.units, toState: 'PENDING' }
    case 'REVIEW':
      return { version, reviewId: a.id, fromState: 'PENDING', toState: a.approve ? 'APPROVED' : 'RETURNED' }
    case 'EVENT':
      return { version, units: a.units, event: a.event }
  }
}

export function rights(ctx: RoleContext, wo: string) {
  const manage = planner(ctx) || ctx.pmOf.has(wo)
  const production = ctx.isAdmin || inDept(ctx, 'PRODUCTION')
  return { manage, production, ship: production || manage }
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
  return { quantity, rows }
}
export async function projectCommand(ctx: RoleContext, { workOrderNumber: wo, version, action: a }: z.infer<typeof projectBody>) {
  const actorId = ctx.userId
  const access = rights(ctx, wo)
  return prisma.$transaction(
    async (tx) => {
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
        const { contract, sales, focus, nextAction } = a
        await tx.projectProfile.update({ where: key, data: { contract, sales, focus, nextAction } })
      } else if (a.type === 'SERIAL') {
        if (!access.ship) throw new FlowForbidden('无设备维护权限')
        const old = await tx.projectUnit.findUnique({ where: { workOrderNumber_ordinal: { ...key, ordinal: a.ordinal } } })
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
        } else if (a.approve) await replayPlan(tx, review, actorId)
        await tx.projectReview.update({
          where: { id: a.id },
          data: { state: a.approve ? 'APPROVED' : 'RETURNED', decidedBy: actorId, decidedAt: new Date(), comment: a.comment },
        })
      } else {
        const allowed =
          a.event === 'departed' ? access.ship : a.event === 'siteNote' || a.event === 'accepted' ? access.manage : access.production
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
        for (const n of a.units) {
          const u = rows.find((r) => r.ordinal === n) ?? {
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
                  ...(a.event === 'departed' ? { batch: a.note } : a.event === 'accepted' ? { receipt: a.receipt } : {}),
                },
          )
        }
      }
      await recordAudit(tx, {
        actorId,
        action: 'project.' + a.type.toLowerCase(),
        entityType: 'ProjectProfile',
        entityId: wo,
        metadata: auditMetadata(a, version),
      })
      return { ok: true }
    },
    { timeout: 30000 },
  )
}
