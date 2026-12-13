import { Prisma, type BoardFollow } from '@prisma/client'
import { boardFollowQuery } from '../../../shared/board-directory-query'
import { FOLLOW_REMINDER, followLink, followNote, followRef, type FollowRead, type FollowWrite } from '../../../shared/follow-record'
import { dateFieldDay, parseDay, shanghaiDay } from '../../../shared/dates'
import { prisma } from '../../utils/prisma'
import { recordAudit } from '../audit/record'
import type { RoleContext } from '../auth/permissions'
import { resolveRiskScope, riskIssueWhere } from '../auth/risk-scope'
import { FlowError, FlowForbidden, FlowHttpError } from '../flow/errors'
import { loadNames } from '../flow/names'
import { FOLLOW_LABEL } from '../../../shared/board-follow'
import { ISSUE_TITLE_LIMIT } from '../../../shared/issues'
import { issueTransaction } from '../issues/transaction'
import { prepareManualIssue } from '../issues/commands'
import { activeFollowTargets, collectBoardFollow, followAccess, linkedIssues } from './board-follow'

const forbidden = () => new FlowForbidden('无权访问此跟进记录')
const conflict = () => new FlowHttpError('跟进已更新，请刷新后再操作', 409)
const key = (r: Pick<BoardFollow, 'id' | 'version'>) => FOLLOW_REMINDER + ':' + r.id + ':' + r.version
const asDay = (d: Date | null) => d && dateFieldDay(d)

export async function readFollowRecords(scope: string[] | undefined, ctx: RoleContext, query: FollowRead, now = new Date()) {
  const today = shanghaiDay(now)
  const { page, pageSize, id, state } = query
  const skip = (page - 1) * pageSize
  const filter: Prisma.BoardFollowWhereInput = {
    id, workOrderNumber: { equals: query.workOrderNumber, in: scope },
    closed: id || state === 'all' ? undefined : state === 'closed',
    nextDay: !id && state === 'due' ? { lte: parseDay(today) } : undefined,
  }
  // 对历史记录也按当前权限过滤。先确定可见集合，再计数、分页，避免泄露不可见异常。
  const candidates = await prisma.boardFollow.findMany({
    where: filter, select: { id: true, workOrderNumber: true, target: true, targetId: true },
    orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
  })
  const allowed = candidates.filter(r => followAccess(ctx, r.workOrderNumber).read)
  const issueIds = allowed.filter(r => r.target === 'issue').map(r => r.targetId)
  const [orders, issues] = await Promise.all([
    prisma.qmsWorkOrder.findMany({ where: { isDeleted: false, workOrderNumber: { in: [...new Set(allowed.map(r => r.workOrderNumber))] } },
      select: { workOrderNumber: true, projectName: true } }),
    issueIds.length ? prisma.issue.findMany({ where: { id: { in: issueIds }, AND: [riskIssueWhere(await resolveRiskScope(ctx))] },
      select: { id: true, workOrderNumber: true } }) : [],
  ])
  const projects = new Map(orders.map(w => [w.workOrderNumber, w.projectName]))
  const issueOrders = new Map(issues.map(i => [i.id, i.workOrderNumber]))
  const visible = allowed.filter(r => projects.has(r.workOrderNumber) && (r.target !== 'issue' || issueOrders.get(r.targetId) === r.workOrderNumber))
  if (id && !visible.length) throw forbidden()
  const selected = id ? visible : visible.slice(skip, skip + pageSize)
  const records = await prisma.boardFollow.findMany({
    where: { id: { in: selected.map(r => r.id) } }, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
    include: { entries: { orderBy: { version: 'desc' }, skip: id ? skip : 0, take: id ? pageSize : 1 } },
  })
  const links = await linkedIssues(records, ctx)
  const active = id && records.length ? await activeFollowTargets(records.map(r => r.workOrderNumber), now) : () => false
  const names = await loadNames({ user: records.flatMap(r => r.entries.map(e => e.actorId)) })
  return { today, page, pageSize, total: id ? records[0]?.version ?? 0 : visible.length,
    rows: records.map(r => ({
      ...followRef.parse(r), id: r.id, projectName: projects.get(r.workOrderNumber), title: r.title,
      version: r.version, closed: r.closed, issue: links.get(r.id),
      canEdit: active(r) && followAccess(ctx, r.workOrderNumber).edit && (!links.has(r.id) || links.get(r.id)?.status === 'CLOSED'),
      nextDay: asDay(r.nextDay), due: !!r.nextDay && dateFieldDay(r.nextDay) <= today,
      entries: r.entries.map(e => ({
        version: e.version, actor: names.user.get(e.actorId) ?? e.actorId, createdAt: e.createdAt,
        communication: e.communication, measures: e.measures, result: e.result, closed: e.closed,
        promisedDay: asDay(e.promisedDay), nextDay: asDay(e.nextDay),
      })),
    })) }
}

export async function writeFollowRecord(scope: string[] | undefined, ctx: RoleContext, input: FollowWrite, now = new Date()) {
  const ref = followRef.parse(input)
  const wo = ref.workOrderNumber
  if ((scope && !scope.includes(wo)) || !followAccess(ctx, wo).edit) throw forbidden()
  if (input.nextDay && input.nextDay < shanghaiDay(now)) throw new FlowError('下次跟进日期不能早于今天')
  const order = await prisma.qmsWorkOrder.findFirst({ where: { workOrderNumber: wo, isDeleted: false }, select: { workOrderNumber: true } })
  if (order?.workOrderNumber !== wo) throw forbidden()
  const convert = input.action === 'convert'
  if (ref.target === 'issue') {
    const issue = await prisma.issue.findFirst({ where: { id: ref.targetId, workOrderNumber: wo,
      AND: [riskIssueWhere(await resolveRiskScope(ctx))] }, select: { id: true } })
    if (issue?.id !== ref.targetId) throw forbidden()
    throw new FlowError('请直接在异常处理中更新该异常')
  }
  const existing = await prisma.boardFollow.findUnique({ where: { workOrderNumber_target_targetId: ref } })
  if ((existing?.version ?? 0) !== input.version || (existing && existing.targetId !== ref.targetId)) throw conflict()
  if (!convert && (existing?.closed ?? false) !== (input.action === 'reopen')) throw conflict()
  let title = existing?.title
  let context = ''
  if (input.action !== 'close') {
    const { rows } = await collectBoardFollow([wo], ctx, boardFollowQuery.parse({}), now)
    const item = rows.find(r => r.target === ref.target && r.id === ref.targetId)
    title = item?.title
    if (item) context = [item.kinds.map(k => FOLLOW_LABEL[k]).join('、'), item.date, item.reason].filter(Boolean).join(' · ')
  }
  if (!title) throw new FlowError('事项已不在跟进清单，请刷新')
  const actorId = ctx.userId
  const previous = convert && existing && !existing.closed && !input.communication ? await prisma.boardFollowEntry.findFirst({
    where: { followId: existing.id, version: existing.version },
  }) : null
  const note = input.communication || followNote(previous)
  const createIssue = convert && input.category ? await prepareManualIssue({
    workOrderNumber: wo, category: input.category, title: [...title].slice(0, ISSUE_TITLE_LIMIT).join(''),
    description: [title, context, note].filter(Boolean).join('\n'),
  }, actorId) : null
  const data = { actorId, version: input.version + 1, closed: convert || input.action === 'close', nextDay: input.nextDay ? parseDay(input.nextDay) : null }
  try {
    return await issueTransaction(async tx => {
      let id: string
      if (existing) {
        const changed = await tx.boardFollow.updateMany({ where: { id: existing.id, version: input.version }, data: { ...data, notified: false } })
        if (!changed.count) throw conflict()
        id = existing.id
        if (await tx.issue.findFirst({ where: { refType: 'FOLLOW', refId: id, status: { not: 'CLOSED' } }, select: { id: true } }))
          throw new FlowError('该事项已有未关闭异常，请在异常处理中继续')
        await tx.reminder.updateMany({ where: { dedupeKey: key(existing), readAt: null }, data: { readAt: now } })
      } else {
        id = (await tx.boardFollow.create({ data: { ...ref, title, ...data } })).id
      }
      const issue = await createIssue?.(tx, id)
      await tx.boardFollowEntry.create({ data: { ...data, followId: id, communication: input.communication,
        measures: input.measures, promisedDay: input.promisedDay ? parseDay(input.promisedDay) : null, result: issue ? '已转异常' : input.result } })
      await recordAudit(tx, { action: 'board.follow.' + input.action, entityType: 'BoardFollow', entityId: id, actorId,
        metadata: { version: data.version, closed: data.closed } })
      return { id, version: data.version, issueId: issue?.id }
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw conflict()
    throw error
  }
}

/** 扫描与编辑用同一版本竞争。提醒只含通用提示，详情打开时重新鉴权。 */
export async function remindBoardFollows(now = new Date()) {
  const due = { closed: false, nextDay: { not: null } }
  const rows = await prisma.boardFollow.findMany({ where: due, select: { id: true, version: true, actorId: true, updatedAt: true, workOrderNumber: true, target: true, targetId: true, nextDay: true, notified: true } })
  if (!rows.length) return { count: 0 }
  const active = await activeFollowTargets([...new Set(rows.map(r => r.workOrderNumber))], now)
  const today = shanghaiDay(now)
  let count = 0
  for (const row of rows) {
    const cleared = !active(row)
    if (!cleared && (row.notified || !row.nextDay || dateFieldDay(row.nextDay) > today)) continue
    count += await prisma.$transaction(async tx => {
      const where = { ...due, id: row.id, version: row.version }
      if (cleared) {
        const stopped = await tx.boardFollow.updateMany({ where, data: { nextDay: null, updatedAt: row.updatedAt } })
        if (!stopped.count) return 0
        await tx.reminder.updateMany({ where: { dedupeKey: key(row), readAt: null }, data: { readAt: now } })
        await recordAudit(tx, { action: 'board.follow.cancelReminder', entityType: 'BoardFollow', entityId: row.id,
          metadata: { version: row.version } })
        return 0
      }
      const claimed = await tx.boardFollow.updateMany({ where: { ...where, notified: false },
        data: { notified: true, updatedAt: row.updatedAt } })
      if (!claimed.count) return 0
      await tx.reminder.create({ data: { userId: row.actorId, kind: FOLLOW_REMINDER, title: '项目跟进已到期，请查看跟进记录',
        dedupeKey: key(row), link: followLink(row.id) } })
      await recordAudit(tx, { action: 'board.follow.remind', actorId: null, entityType: 'BoardFollow', entityId: row.id,
        metadata: { version: row.version } })
      return 1
    })
  }
  return { count }
}
