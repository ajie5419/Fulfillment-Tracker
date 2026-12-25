import { z } from 'zod'
import { PROJECT_STATUS, calendarDay, reportRange, TEXT_LIMIT } from '../../../shared/project-center'
import { addDays } from '../../../shared/dates'
import { prisma } from '../../utils/prisma'
import { ledger } from './ledger'
import { recordAudit } from '../audit/record'
import type { RoleContext } from '../auth/permissions'
import { approver, planner } from './reviews'
import { FlowForbidden } from '../flow/errors'
import { riskIssueWhere, resolveRiskScope } from '../auth/risk-scope'

export const reportQuery = z.object({ day: calendarDay, mode: z.enum(['week', 'month']) })
export const archiveBody = reportQuery.extend({ note: z.string().trim().max(TEXT_LIMIT) })
type Query = z.infer<typeof reportQuery>
const snapshot = z.object({ orders: z.array(z.string()), issues: z.array(z.string()), text: z.string() })

/** Period metrics use event dates. Open risks are explicitly an as-of snapshot, never reconstructed history. */
export function renderReport(data: Awaited<ReturnType<typeof ledger>>, query: Query) {
  const { start, end } = reportRange(query.day, query.mode)
  const { rows, today } = data
  const within = (d?: string | null) => !!d && d >= start && d <= end
  const title = (r: (typeof rows)[number]) => [r.wo, r.name, r.customer, r.manager ?? '未指定负责人'].filter(Boolean).join(' · ')
  const period = (query.mode === 'week' ? '周报' : '月报') + '  ' + start + ' 至 ' + end
  const units = rows.flatMap((r) => r.units)
  const next = reportRange(addDays(end, 1), query.mode)
  const lines = [
    period,
    '当前状态取自 ' + today + '，新增按合同生效，完成按全数取得验收单。卡滞限本人可见范围。',
    '工单 ' +
      rows.length +
      ' 项 · 交付延期 ' +
      rows.filter((r) => r.delayed).length +
      ' 项 · 未关闭异常 ' +
      rows.flatMap((r) => r.blockers).length +
      ' 条',
    '本期组装 ' +
      units.filter((u) => within(u.assembled)).length +
      ' 台 · 离厂 ' +
      units.filter((u) => within(u.departed)).length +
      ' 台 · 计划验收 ' +
      units.filter((u) => within(u.acceptancePlan)).length +
      ' 台 · 实际验收 ' +
      units.filter((u) => within(u.accepted)).length +
      ' 台',
  ]
  function section(name: string, items: string[]) {
    lines.push('', '【' + name + '】 ' + items.length, ...items)
  }
  section(
    '新增项目',
    rows.filter((r) => within(r.effective)).map((r) => title(r) + ' · ' + r.effective + ' 生效'),
  )
  section(
    '完成项目',
    rows.filter((r) => within(r.completed)).map((r) => title(r) + ' · ' + r.completed + ' 验收完成'),
  )
  section(
    '当前履约状态',
    rows.map(
      (r) =>
        title(r) +
        ' · ' +
        PROJECT_STATUS[r.status] +
        ' · 合同 ' +
        r.due +
        ' · 预计 ' +
        (r.expected ?? '待核实') +
        ' · 离厂 ' +
        r.shipped +
        '/' +
        r.quantity +
        ' · 验收 ' +
        r.accepted +
        '/' +
        r.quantity,
    ),
  )
  section(
    '卡滞与协调',
    rows.flatMap((r) =>
      r.blockers.map((b) => [r.wo, b.category, b.title, b.state, b.owner ?? '待指派', b.deadline ?? '待定'].join(' · ')),
    ),
  )
  section(
    '到期待核实',
    rows.flatMap((r) => r.missing.map((item) => r.wo + ' · ' + item)),
  )
  section(
    '特殊关注',
    rows.filter((r) => r.focus).map((r) => [title(r), r.focus, r.nextAction].join(' · ')),
  )
  section(
    '验收跟踪',
    rows.flatMap((r) =>
      r.units
        .filter((u) => within(u.accepted) || within(u.acceptancePlan) || (u.departed && !u.accepted))
        .map((u) =>
          [r.wo, u.serial ?? u.ordinal, '计划 ' + (u.acceptancePlan ?? '未排'), '实际 ' + (u.accepted ?? '待验收'), u.siteNote].join(
            ' · ',
          ),
        ),
    ),
  )
  section(
    '下期安排',
    rows.flatMap((r) =>
      r.units.flatMap((u) =>
        [
          ['离厂', u.shipmentPlan],
          ['验收', u.acceptancePlan],
        ].flatMap(([kind, d]) =>
          d && d >= next.start && d <= next.end ? [r.wo + ' · ' + u.ordinal + ' 号 · ' + kind + ' ' + d] : [],
        ),
      ),
    ),
  )
  return { period, text: lines.join('\n') }
}
export async function reports(ctx: RoleContext, visible: string[] | undefined, query: Query, note?: string) {
  if (!planner(ctx) && !approver(ctx)) throw new FlowForbidden('无报表权限')
  const data = await ledger(ctx, visible)
  const current = renderReport(data, query)
  const owner = ctx.userId
  if (note !== undefined) {
    const content = {
      orders: data.rows.map((r) => r.wo),
      issues: data.rows.flatMap((r) => r.blockers.map((b) => b.id)),
      text: current.text + '\n\n补充说明及领导协调事项\n' + note,
    }
    await prisma.$transaction(async (tx) => {
      const saved = await tx.projectReport.create({ data: { owner, period: current.period, content } })
      await recordAudit(tx, { actorId: owner, action: 'project.archive', entityType: 'ProjectReport', entityId: saved.id })
    })
  }
  const history = await prisma.projectReport.findMany({ where: { owner, period: current.period }, orderBy: { createdAt: 'desc' } })
  const readable = new Set(data.rows.map((r) => r.wo))
  const allowed = new Set(
    (await prisma.issue.findMany({ where: riskIssueWhere(await resolveRiskScope(ctx)), select: { id: true } })).map((r) => r.id),
  )
  return {
    ...current,
    history: history.flatMap((r) => {
      const doc = snapshot.parse(r.content)
      return doc.orders.every((no) => readable.has(no)) && doc.issues.every((id) => allowed.has(id))
        ? [{ id: r.id, created: r.createdAt, text: doc.text }]
        : []
    }),
  }
}
