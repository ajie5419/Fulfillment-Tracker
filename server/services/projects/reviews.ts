import { syncUnitSchedule } from './unit-schedule'
import { syncRequirements } from '../purchases/requirements'
import { batchLabel, batchFields, MILESTONES } from '../../../shared/batch-plan'
import { z } from 'zod'
import { newNodeBody, patchNodeBody, deleteNodeBody } from '../../schemas/plan'
import { BUSINESS_DEPT_NAME } from '../../../shared/business-depts'
import { schedule } from '../../../shared/project-center'
import { isDeepStrictEqual } from 'node:util'
import type { Prisma, ProjectReview } from '@prisma/client'
import { prisma } from '../../utils/prisma'
import { createNode, deleteNode, publishPlan, updateNode, type NodeInput } from '../plan/commands'
import { FlowError, FlowForbidden } from '../flow/errors'
import { recordAudit } from '../audit/record'
import { dateFieldDay } from '../../../shared/dates'
import type { Schedule } from '../../../shared/project-center'
import type { RoleContext } from '../auth/permissions'
import { canCompilePlan } from '../auth/permissions'

type Tx = Prisma.TransactionClient
type Change =
  | { type: 'PUBLISH' }
  | { type: 'ADD'; input: NodeInput }
  | { type: 'EDIT'; id: string; input: Parameters<typeof updateNode>[1] }
  | { type: 'DELETE'; id: string; reason?: string | null }
/** Restore persisted ISO dates through the original command validators before replay. */
const storedDates = z
  .object({ planDate: z.string().optional(), startDate: z.string().nullish() })
  .passthrough()
  .transform((v) => ({
    ...v,
    planDate: v.planDate?.slice(0, 10),
    startDate: v.startDate?.slice(0, 10) ?? v.startDate,
  }))
const changeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('PUBLISH') }),
  z.object({ type: z.literal('ADD'), input: storedDates.pipe(newNodeBody.omit({ workOrderNumber: true })) }),
  z.object({ type: z.literal('EDIT'), id: z.string(), input: storedDates.pipe(patchNodeBody) }),
  deleteNodeBody.extend({ type: z.literal('DELETE'), id: z.string() }),
])
const savedPlan = z.object({
  nodes: z.array(z.object({ ...batchFields, id: z.string(), name: z.string(), planDate: z.string(), startDate: z.string().nullable() })),
})
export const json = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value))
export const planner = canCompilePlan
export const approver = (ctx: RoleContext) =>
  ctx.signers ? ctx.signers.leaderId === ctx.userId : ctx.roles.includes('PROJECT_DEPT_HEAD') || ctx.roles.includes('LEADER')
export function requirePlanner(ctx: RoleContext) {
  if (!planner(ctx)) throw new FlowForbidden('仅计划编制人员可提交')
}
async function planSnapshot(tx: Tx, workOrderNumber: string) {
  const nodes = await tx.planNode.findMany({ where: { workOrderNumber }, orderBy: [{ seq: 'asc' }, { id: 'asc' }] })
  const deps = await tx.planNodeDep.findMany({
    where: { nodeId: { in: nodes.map((n) => n.id) } },
    orderBy: [{ nodeId: 'asc' }, { predId: 'asc' }],
  })
  return json({ nodes, deps })
}
async function execute(tx: Tx, wo: string, change: Change, actor: string) {
  switch (change.type) {
    case 'PUBLISH':
      return publishPlan(wo, actor, tx)
    case 'ADD':
      return createNode(wo, change.input, actor, tx)
    case 'EDIT':
      return updateNode(change.id, change.input, actor, tx)
    case 'DELETE':
      return deleteNode(change.id, change.reason, actor, tx)
  }
}
export async function submit(
  tx: Tx,
  workOrderNumber: string,
  submittedBy: string,
  proposal: Change | Schedule,
  baseline: Prisma.InputJsonValue,
) {
  const kind = proposal.type
  const pending = await tx.projectReview.findFirst({
    where: { workOrderNumber, state: 'PENDING', kind: kind === 'SCHEDULE' ? kind : { not: 'SCHEDULE' } },
  })
  if (pending) throw new FlowError('已有待审批版本，请先处理或退回')
  const row = await tx.projectReview.create({
    data: { workOrderNumber, submittedBy, kind, state: 'PENDING', proposal: json(proposal), baseline },
  })
  await recordAudit(tx, {
    entityType: 'ProjectReview',
    entityId: row.id,
    action: 'project.submit',
    actorId: submittedBy,
    metadata: { workOrderNumber, kind },
  })
}
class Candidate extends Error {
  constructor(
    readonly baseline: Prisma.InputJsonValue | null,
    readonly result: Awaited<ReturnType<typeof execute>>,
  ) {
    super('Rollback simulation')
  }
}
export async function proposePlan(ctx: RoleContext, change: Change, order?: string) {
  requirePlanner(ctx)
  const wo = order ?? ('id' in change ? (await prisma.planNode.findUnique({ where: { id: change.id } }))?.workOrderNumber : null)
  if (!wo) throw new FlowError('节点不存在')
  const preview = change.type === 'EDIT' && !!change.input.preview
  if (preview && !change.input.linkedDates) throw new FlowError('请选择联动预览')
  try {
    await prisma.$transaction(async (tx) => {
      await tx.workOrderPlan.upsert({
        where: { workOrderNumber: wo },
        create: { workOrderNumber: wo, createdBy: ctx.userId },
        update: {},
      })
      await tx.$queryRaw`SELECT workOrderNumber FROM work_order_plan WHERE workOrderNumber = ${wo} FOR UPDATE`
      const plan = await tx.workOrderPlan.findUniqueOrThrow({ where: { workOrderNumber: wo } })
      const queue = plan.status === 'PUBLISHED' || change.type === 'PUBLISH'
      const baseline = queue ? await planSnapshot(tx, wo) : null
      // Reuse real validations, rolling back every side effect before storing the proposal.
      const result = await execute(tx, wo, change, ctx.userId)
      if (queue || preview) throw new Candidate(baseline, result)
      await recordAudit(tx, {
        entityType: 'WorkOrderPlan',
        entityId: wo,
        action: 'plan.draft',
        actorId: ctx.userId,
        metadata: { kind: change.type },
      })
    })
    return { pending: false }
  } catch (e) {
    if (!(e instanceof Candidate)) throw e
    if (preview) return { pending: false, preview: 'preview' in e.result ? e.result.preview : undefined }
    const baseline = e.baseline
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT workOrderNumber FROM work_order_plan WHERE workOrderNumber = ${wo} FOR UPDATE`
      if (!baseline || !isDeepStrictEqual(baseline, await planSnapshot(tx, wo))) throw new FlowError('计划已变化，请刷新后提交')
      await submit(tx, wo, ctx.userId, change, baseline)
    })
    return { pending: true }
  }
}
export async function replayPlan(tx: Tx, row: ProjectReview, actor: string) {
  const wo = row.workOrderNumber
  await tx.$queryRaw`SELECT workOrderNumber FROM work_order_plan WHERE workOrderNumber = ${wo} FOR UPDATE`
  if (!isDeepStrictEqual(row.baseline, await planSnapshot(tx, wo))) throw new FlowError('计划已变化，请退回后重新提交')
  await execute(tx, wo, changeSchema.parse(row.proposal), actor)
  await syncRequirements(tx, wo)
  await syncUnitSchedule(tx, wo)
}
export function reviewText(row: ProjectReview) {
  const change = row.kind === 'SCHEDULE' ? schedule.parse(row.proposal) : changeSchema.parse(row.proposal)
  if (change.type === 'SCHEDULE')
    return [
      change.units.join('、') + ' 号设备',
      '组装 ' + (change.assemblyMonth || '未排'),
      '离厂 ' + (change.shipmentPlan || '未排'),
      '验收 ' + (change.acceptancePlan || '未排'),
      change.syncPlan ? '联动调整生产总计划' : null,
      change.reason,
    ]
      .filter(Boolean)
      .join(' · ')
  const { nodes } = savedPlan.parse(row.baseline)
  const lines = nodes
    .filter((n) => !('id' in change) || n.id === change.id)
    .map((n) => [n.planBatch && batchLabel(n.planBatch), n.milestone && MILESTONES[n.milestone], n.name].filter(Boolean).join(' · ') + ' ' + (n.startDate ? dateFieldDay(new Date(n.startDate)) + ' 至 ' : '') + dateFieldDay(new Date(n.planDate)))
  if (change.type === 'PUBLISH') return lines.join('，')
  if (change.type === 'DELETE') return lines.join('') + ' · ' + change.reason
  const f = change.input
  const description = [
    f.name,
    f.planBatch && batchLabel(f.planBatch),
    f.milestone && MILESTONES[f.milestone],
    f.dept && BUSINESS_DEPT_NAME[f.dept],
    f.phase,
    f.startDate && dateFieldDay(f.startDate),
    f.planDate && dateFieldDay(f.planDate),
    f.requiresProcess === undefined ? null : f.requiresProcess ? '需要工艺' : '免工艺',
    f.completeOnPublish === undefined ? null : f.completeOnPublish ? '发布即完成' : '取消发布即完成',
    f.seq != null ? '顺序 ' + f.seq : null,
    f.parentId && '上级 ' + nodes.find((n) => n.id === f.parentId)?.name,
    f.preds?.map((id) => nodes.find((n) => n.id === id)?.name).join('、'),
    f.note,
    f.reason,
  ]
    .filter(Boolean)
    .join(' · ')
  return (change.type === 'EDIT' ? lines.join('') + ' → ' : '') + description
}
