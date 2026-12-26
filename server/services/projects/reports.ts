import { z } from 'zod'
import {
  FOCUS_KIND,
  FOCUS_LEVEL,
  PROJECT_STATUS,
  archiveBody,
  reportCommentBody,
  reportQuery,
  reportRange,
} from '../../../shared/project-center'
import { COORDINATION_KIND, COORDINATION_LINK, COORDINATION_REMINDER, impactsSchema } from '../../../shared/coordination'
import { ISSUE_CATEGORY_TEXT } from '../../../shared/issues'
import { addDays, dateFieldDay } from '../../../shared/dates'
import { prisma } from '../../utils/prisma'
import { ledger } from './ledger'
import { analyze, dashboard, type AnalysisDashboard, type AnalysisIssue } from './analysis'
import { recordAudit } from '../audit/record'
import type { RoleContext } from '../auth/permissions'
import { approver, json, planner } from './reviews'
import { FlowError, FlowForbidden } from '../flow/errors'
import { riskIssueWhere, resolveRiskScope } from '../auth/risk-scope'
import { loadNames } from '../flow/names'

export { reportQuery, archiveBody, reportCommentBody }
type Query = z.infer<typeof reportQuery>

const snapshot = z.object({
  orders: z.array(z.string()),
  issues: z.array(z.string()),
  text: z.string(),
  analysis: dashboard.optional(),
  leaderComment: z.string().nullable().optional(),
  leaderName: z.string().nullable().optional(),
  leaderAt: z.string().nullable().optional(),
  version: z.number().int().positive().optional(),
})

/** Period metrics use event dates. Open risks are explicitly an as-of snapshot, never reconstructed history. */
export function renderReport(data: Awaited<ReturnType<typeof ledger>>, query: Query, analysis: AnalysisDashboard) {
  const { start, end } = reportRange(query.day, query.mode)
  const { rows, today } = data
  const within = (d?: string | null) => !!d && d >= start && d <= end
  const title = (r: (typeof rows)[number]) => [r.wo, r.name, r.customer, r.manager ?? '未指定负责人'].filter(Boolean).join(' · ')
  const period = (query.mode === 'week' ? '周报' : '月报') + '  ' + start + ' 至 ' + end
  const units = rows.flatMap((r) => r.units)
  const next = reportRange(addDays(end, 1), query.mode)
  const nextMonth = reportRange(addDays(reportRange(end, 'month').end, 1), 'month').start.slice(0, 7)

  const lines = [
    `项目部${query.mode === 'week' ? '周度' : '月度'}履约工作报告`,
    `报告周期：${start} 至 ${end}（当前状态取自 ${today}）`,
    `口径说明：新增按合同生效日，生产/离厂/验收分别按全部设备完成登记统计；卡滞限本人可见范围；成本资金待金蝶K3对接。`,
    `核心指标：` + analysis.cards.map((c) => `${c.label} ${c.value}（${c.sub}）`).join(' ｜ '),
    `在手项目 ${rows.filter((r) => !r.completed).length} 项 · 交付延期 ${rows.filter((r) => r.delayed).length} 项 · 需协调 ${rows.filter((r) => r.status === 'RISK').length} 项 · 活跃卡滞 ${rows.flatMap((r) => r.coordination).length} 项 / 未闭异常 ${rows.flatMap((r) => r.blockers).length} 条`,
  ]
  function section(name: string, items: string[]) {
    lines.push('', `【${name}】 ${items.length}`, ...(items.length ? items : ['无']))
  }

  const comparison = analysis.tables[0]
  if (comparison) {
    section(
      '一、总体情况与环比',
      comparison.rows.map((r) => `${r[0]}：上期 ${r[1]} → 本期 ${r[2]}（${Number(r[3]) >= 0 ? '+' : ''}${r[3]}，本年累计 ${r[4]}）`),
    )
  }

  section(
    '二、本期新增项目',
    rows.filter((r) => within(r.effective)).map((r) => `${title(r)} · ${r.quantity} 台 · ${r.effective} 生效 · 交期 ${r.due}`),
  )

  const builtDone = rows.filter((r) => r.quantity > 0 && r.assembled === r.quantity && within(r.units.map((u) => u.assembled).sort().at(-1)))
  const shipDone = rows.filter((r) => r.quantity > 0 && r.shipped === r.quantity && within(r.units.map((u) => u.departed).sort().at(-1)))
  const acceptDone = rows.filter((r) => within(r.completed))
  section('三、本期完成项目（生产 / 发货 / 验收分别统计）', [
    `生产组装完成：${builtDone.length} 项` + (builtDone.length ? '（' + builtDone.map((r) => r.wo).join('、') + '）' : ''),
    `整单装车离厂：${shipDone.length} 项` + (shipDone.length ? '（' + shipDone.map((r) => r.wo).join('、') + '）' : ''),
    `整单验收完成：${acceptDone.length} 项` + (acceptDone.length ? '（' + acceptDone.map((r) => r.wo).join('、') + '）' : ''),
    ...acceptDone.map((r) => `  · ${title(r)} · ${r.completed} 全部取得客户验收单`),
  ])

  const divisionTable = analysis.tables.find((t) => t.title === '事业部履约现状')
  section(
    '四、项目履约状态（按事业部）',
    [
      ...(divisionTable
        ? divisionTable.rows.map((r) => `${r[0]}：可见 ${r[1]} · 需协调 ${r[2]} · 延期 ${r[3]} · 待核实 ${r[4]} · 本期验收 ${r[5]}`)
        : []),
      ...rows.slice(0, 60).map(
        (r) =>
          `  · ${title(r)} · ${PROJECT_STATUS[r.status]} · 合同 ${r.due} · 预计 ${r.expected ?? '待核实'} · 设计 ${r.design} · 工艺 ${r.process} · 采购 ${r.purchase} ${r.procurement.map(b => (b.batch ? '第' + b.batch + '批' : '未分批') + '入库' + b.progress + '、可提货' + b.ready + '、已付未发' + b.pending).join('，')} · 齐套 ${r.kitting} · 离厂 ${r.shipped}/${r.quantity} · 验收 ${r.accepted}/${r.quantity}`,
      ),
    ],
  )

  const coordRows = rows.flatMap((r) =>
    r.coordination.map((c) => `[独立卡滞] ${r.wo} · ${c.category} · ${c.title} · 责任人 ${c.owner} · 截止 ${c.deadline} · 预计影响 ${c.days} 天`),
  )
  const issueRows = rows.flatMap((r) =>
    r.blockers.map((b) => `[异常] ${r.wo} · ${b.category} · ${b.title} · ${b.state} · ${b.owner ?? '待指派'} · ${b.deadline ?? '待定'}`),
  )
  section('五、项目卡滞与协调', [...coordRows, ...issueRows])

  section(
    '六、特殊重点项目关注',
    rows
      .filter((r) => r.focus)
      .map((r) => {
        const level = r.focusLevel ? FOCUS_LEVEL[r.focusLevel] : '重点'
        const kind = r.focusKind ? FOCUS_KIND[r.focusKind] : ''
        return [
          `[${level}${kind ? '/' + kind : ''}] ${title(r)}`,
          `状态 ${PROJECT_STATUS[r.status]}`,
          `原因 ${r.focus}`,
          `措施 ${r.nextAction || '待补充'}`,
          r.nextFollow ? `下次跟进 ${r.nextFollow}` : null,
          r.decision ? `需领导决策：${r.decision}` : null,
        ]
          .filter(Boolean)
          .join(' · ')
      }),
  )

  section(
    '七、项目验收与积压跟踪',
    rows.flatMap((r) =>
      r.units
        .filter((u) => within(u.accepted) || within(u.acceptancePlan) || (u.departed && !u.accepted))
        .map((u) =>
          [r.wo, u.serial ?? `${u.ordinal}号`, '计划 ' + (u.acceptancePlan ?? '未排'), '实际 ' + (u.accepted ?? '待验收'), u.siteNote]
            .filter(Boolean)
            .join(' · '),
        ),
    ),
  )

  const nextAssemblyRows = rows
    .map((r) => ({ r, count: r.units.filter((u) => u.assemblyMonth === nextMonth).length }))
    .filter((x) => x.count > 0)
    .map((x) => `[下月${nextMonth}组装预测] ${x.r.wo} · ${x.r.name || x.r.customer} · ${x.count} 台`)
  const nextDeliveryRows = rows.flatMap((r) =>
    r.units.flatMap((u) =>
      [
        ['离厂', u.shipmentPlan],
        ['验收', u.acceptancePlan],
      ].flatMap(([kind, d]) =>
        d && d >= next.start && d <= next.end ? [`${r.wo} · ${u.ordinal} 号 · ${kind} ${d}`] : [],
      ),
    ),
  )
  section('八、下期计划与下月组装预测', [...nextAssemblyRows, ...nextDeliveryRows])

  section(
    '九、到期待核实清单',
    rows.flatMap((r) => r.missingItems.map((item) => `[${item.kindLabel}] ${r.wo} · ${item.text}`)),
  )

  section(
    '十、需领导决策与协调事项',
    rows
      .filter((r) => r.decision)
      .map((r) => `${r.wo} · ${r.name || r.customer} · ${r.decision}${r.nextFollow ? `（要求 ${r.nextFollow}）` : ''}`),
  )

  return { period, text: lines.join('\n'), analysis }
}

async function loadAnalysisIssues(ctx: RoleContext, visible: string[] | undefined): Promise<AnalysisIssue[]> {
  const [riskScope, coordRows] = await Promise.all([
    resolveRiskScope(ctx),
    prisma.projectCoordination.findMany({
      select: { category: true, impacts: true, createdAt: true, closedAt: true },
    }),
  ])
  const rawIssues = await prisma.issue.findMany({
    where: riskIssueWhere(riskScope),
    select: {
      category: true,
      status: true,
      createdAt: true,
      updatedAt: true,
      workOrderNumber: true,
      logs: { where: { toStatus: 'CLOSED' }, orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
    },
  })
  const visibleSet = visible ? new Set(visible) : null
  const fromIssues: AnalysisIssue[] = rawIssues
    .filter((i) => !visibleSet || visibleSet.has(i.workOrderNumber))
    .map((i) => ({
      category: ISSUE_CATEGORY_TEXT[i.category as keyof typeof ISSUE_CATEGORY_TEXT] ?? i.category,
      opened: dateFieldDay(i.createdAt),
      closed: i.status === 'CLOSED' ? dateFieldDay(i.logs[0]?.createdAt ?? i.updatedAt) : null,
    }))
  const fromCoord: AnalysisIssue[] = coordRows
    .filter((c) => {
      if (!visibleSet) return true
      const parsed = impactsSchema.safeParse(c.impacts)
      return parsed.success && parsed.data.some((imp) => visibleSet.has(imp.wo))
    })
    .map((c) => ({
      category: COORDINATION_KIND[c.category as keyof typeof COORDINATION_KIND] ?? c.category,
      opened: dateFieldDay(c.createdAt),
      closed: c.closedAt ? dateFieldDay(c.closedAt) : null,
    }))
  return [...fromIssues, ...fromCoord]
}

export async function reports(ctx: RoleContext, visible: string[] | undefined, query: Query, note?: string) {
  if (!planner(ctx) && !approver(ctx)) throw new FlowForbidden('无报表权限')
  const [data, allIssues] = await Promise.all([ledger(ctx, visible), loadAnalysisIssues(ctx, visible)])
  const analysis = analyze(data, query, allIssues)
  const current = renderReport(data, query, analysis)
  const owner = ctx.userId
  const canApprove = approver(ctx)

  if (note !== undefined) {
    const existingCount = await prisma.projectReport.count({ where: { owner, period: current.period } })
    const content = {
      orders: data.rows.map((r) => r.wo),
      issues: data.rows.flatMap((r) => r.blockers.map((b) => b.id)),
      text: current.text + (note ? '\n\n补充说明及领导协调事项\n' + note : ''),
      analysis,
      leaderComment: null,
      leaderName: null,
      leaderAt: null,
      version: existingCount + 1,
    }
    await prisma.$transaction(async (tx) => {
      const saved = await tx.projectReport.create({ data: { owner, period: current.period, content: json(content) } })
      await recordAudit(tx, {
        actorId: owner,
        action: 'project.archive',
        entityType: 'ProjectReport',
        entityId: saved.id,
        metadata: { period: current.period, version: existingCount + 1 },
      })
    })
  }

  // Leaders can inspect archived reports of this period as well as their own.
  const whereHistory = canApprove ? { period: current.period } : { owner, period: current.period }
  const history = await prisma.projectReport.findMany({ where: whereHistory, orderBy: { createdAt: 'desc' } })
  const readable = new Set(data.rows.map((r) => r.wo))
  const allowed = new Set(
    (await prisma.issue.findMany({ where: riskIssueWhere(await resolveRiskScope(ctx)), select: { id: true } })).map((r) => r.id),
  )
  const ownerNames = (await loadNames({ user: history.map((h) => h.owner) })).user
  return {
    ...current,
    canApprove,
    history: history.flatMap((r) => {
      const parsed = snapshot.safeParse(r.content)
      if (!parsed.success) return []
      const doc = parsed.data
      return doc.orders.every((no) => readable.has(no)) && doc.issues.every((id) => allowed.has(id))
        ? [
            {
              id: r.id,
              ownerName: ownerNames.get(r.owner) ?? r.owner,
              created: r.createdAt,
              version: doc.version ?? 1,
              text: doc.text,
              analysis: doc.analysis ?? null,
              leaderComment: doc.leaderComment ?? null,
              leaderName: doc.leaderName ?? null,
              leaderAt: doc.leaderAt ?? null,
            },
          ]
        : []
    }),
  }
}

/** Leaders can review and write an official directive on an archived report snapshot. */
export async function commentReport(ctx: RoleContext, input: z.infer<typeof reportCommentBody>) {
  if (!approver(ctx) && !ctx.isAdmin) throw new FlowForbidden('仅审批领导可对归档报告进行批示')
  const existing = await prisma.projectReport.findUnique({ where: { id: input.id } })
  if (!existing) throw new FlowError('归档报告不存在')
  const parsed = snapshot.safeParse(existing.content)
  if (!parsed.success) throw new FlowError('报告快照格式异常')
  const names = (await loadNames({ user: [ctx.userId] })).user
  const leaderName = names.get(ctx.userId) ?? ctx.userId
  const leaderAt = new Date().toISOString()
  const updatedContent = {
    ...parsed.data,
    leaderComment: input.comment,
    leaderName,
    leaderAt,
  }
  await prisma.$transaction(async (tx) => {
    await tx.projectReport.update({ where: { id: existing.id }, data: { content: json(updatedContent) } })
    await recordAudit(tx, {
      actorId: ctx.userId,
      action: 'project.report_comment',
      entityType: 'ProjectReport',
      entityId: existing.id,
      metadata: { period: existing.period },
    })
    if (existing.owner !== ctx.userId) {
      await tx.reminder.createMany({
        data: [
          {
            userId: existing.owner,
            kind: COORDINATION_REMINDER,
            level: 'REMIND',
            title: `[报告批示] 领导已审阅批示《${existing.period}》`,
            link: '/reports',
            dedupeKey: `REPORT:COMMENT:${existing.id}:${Date.now()}`.slice(0, 120),
          },
        ],
        skipDuplicates: true,
      })
    }
  })
  return { id: existing.id, leaderComment: input.comment, leaderName, leaderAt }
}

/** Lightweight summary metrics for BoardCockpit.vue leadership dashboard. */
export async function projectCockpit(ctx: RoleContext, visible?: string[]) {
  const [data, allIssues, openCoord] = await Promise.all([
    ledger(ctx, visible),
    loadAnalysisIssues(ctx, visible),
    prisma.projectCoordination.findMany({ where: { state: { in: ['OPEN', 'VERIFY'] } }, select: { impacts: true, deadline: true, updatedAt: true } }),
  ])
  const analysis = analyze(data, { day: data.today, mode: 'month' }, allIssues)
  const visibleSet = visible ? new Set(visible) : null
  const scopedCoord = openCoord.filter((c) => {
    if (!visibleSet) return true
    const parsed = impactsSchema.safeParse(c.impacts)
    return parsed.success && parsed.data.some((i) => visibleSet.has(i.wo))
  })
  const overdueCoord = scopedCoord.filter((c) => dateFieldDay(c.deadline) < data.today).length
  const units = data.rows.flatMap((r) => r.units)
  return {
    today: data.today,
    activeProjects: data.rows.filter((r) => !r.completed).length,
    delayedProjects: data.rows.filter((r) => r.delayed).length,
    pendingAcceptanceUnits: units.filter((u) => u.departed && !u.accepted).length,
    openCoordination: scopedCoord.length,
    overdueCoordination: overdueCoord,
    cards: analysis.cards,
    trend: analysis.trend,
    link: COORDINATION_LINK,
  }
}
