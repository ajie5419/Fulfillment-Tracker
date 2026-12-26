import type { z } from 'zod'
import { prisma } from '../../utils/prisma'
import { recordAudit } from '../audit/record'
import { FlowError } from '../flow/errors'
import type { RoleContext } from '../auth/permissions'
import { requirePlanner } from './reviews'
import { dateFieldDay, todayDay } from '../../../shared/dates'
import type { verifyArchiveBody } from '../../../shared/project-center'

const LEGACY_ARCHIVE_BATCH = '历史归档'

/**
 * 上线初期清理「待核实」（QMS 已完工、履约尚无完整离厂记录）的历史老工单：
 *   ACCEPTED：补齐缺失的离厂与验收日期，直接归档进入「履约完成」（不要求上传历史验收单 PDF）；
 *   SHIPPED ：补齐缺失的离厂日期，转入「待验收」继续跟进客户验收。
 * 仅允许 QMS 状态为 COMPLETED 的工单，且绝不覆盖已有的离厂或验收日期。
 */
export async function archiveVerifiedOrders(ctx: RoleContext, input: z.output<typeof verifyArchiveBody>) {
  requirePlanner(ctx)
  const actorId = ctx.userId
  const today = todayDay()
  if (input.date && input.date > today) throw new FlowError('归档日期不能晚于今天')
  const orderNos = [...new Set(input.workOrderNumbers)]

  return prisma.$transaction(async (tx) => {
    const orders = await tx.qmsWorkOrder.findMany({
      where: { workOrderNumber: { in: orderNos }, isDeleted: false },
      select: { workOrderNumber: true, status: true, quantity: true, deliveryDate: true },
    })
    const byNo = new Map(orders.map((o) => [o.workOrderNumber, o]))
    for (const no of orderNos) {
      const order = byNo.get(no)
      if (!order) throw new FlowError(`工单 ${no} 不存在或已删除`)
      if (order.status !== 'COMPLETED') throw new FlowError(`工单 ${no} 在 QMS 中未完工，不能走历史待核实归档`)
      if (order.quantity <= 0) throw new FlowError(`工单 ${no} 合同数量为 0，无法归档`)
    }

    let unitsUpdated = 0
    for (const no of orderNos) {
      const order = byNo.get(no)
      if (!order) continue
      const key = { workOrderNumber: no }
      await tx.projectProfile.upsert({ where: key, create: key, update: { version: { increment: 1 } } })
      const dueDay = dateFieldDay(order.deliveryDate)
      const archiveDay = input.date ?? (dueDay <= today ? dueDay : today)
      const existingRows = await tx.projectUnit.findMany({
        where: { ...key, ordinal: { gte: 1, lte: order.quantity } },
        select: { ordinal: true, departed: true, batch: true, accepted: true },
      })
      const existingByOrdinal = new Map(existingRows.map((u) => [u.ordinal, u]))
      let filledDeparted = 0
      let filledAccepted = 0
      for (let ordinal = 1; ordinal <= order.quantity; ordinal++) {
        const current = existingByOrdinal.get(ordinal)
        const needDeparted = !current?.departed
        const departedDay = current?.departed ?? archiveDay
        const needAccepted = input.mode === 'ACCEPTED' && !current?.accepted
        if (!needDeparted && !needAccepted) continue
        const acceptedDay = needAccepted ? (archiveDay >= departedDay ? archiveDay : departedDay) : current?.accepted ?? null
        const identity = { ...key, ordinal }
        const data = {
          ...(needDeparted ? { departed: departedDay, batch: current?.batch || LEGACY_ARCHIVE_BATCH } : {}),
          ...(needAccepted ? { accepted: acceptedDay } : {}),
        }
        await tx.projectUnit.upsert({
          where: { workOrderNumber_ordinal: identity },
          create: { ...identity, ...data },
          update: data,
        })
        if (needDeparted) filledDeparted++
        if (needAccepted) filledAccepted++
        unitsUpdated++
      }
      await recordAudit(tx, {
        actorId,
        action: 'project.verify_archive',
        entityType: 'ProjectProfile',
        entityId: no,
        metadata: { mode: input.mode, filledDeparted, filledAccepted, archiveDay },
      })
    }

    return { archived: orderNos.length, mode: input.mode, unitsUpdated }
  }, { timeout: 30000 })
}
