import type { ClientResponse } from './transport'
import { PROJECT_STATUS, DEFAULT_CAPACITY, rollingMonths } from '#shared/project-center'

type Board = ClientResponse<'/api/projects', 'GET'>
type ReportPayload = ClientResponse<'/api/projects/reports', 'GET'>

/** Use only the scoped API response. Plain cell values prevent user input becoming formulas. */
export async function projectWorkbook(data: Board, month: string) {
  const { default: ExcelJS } = await import('exceljs')
  const book = new ExcelJS.Workbook()
  const months = rollingMonths(month)
  function sheet(name: string, headers: string[]) {
    const s = book.addWorksheet(name, { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] })
    s.columns = headers.map((header, i) => ({ header, width: i === 0 ? 24 : 16 }))
    s.getRow(1).font = { bold: true }
    s.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } }
    return s
  }
  // Keep columns A-J identical for existing workbook consumers and regression tests.
  const ledger = sheet('履约台账', [
    '工单号',
    '设备名称',
    '客户',
    '事业部',
    '合同号',
    '数量',
    '生效日',
    '合同交期',
    '预计交付',
    '履约状态',
    '设计完成',
    '工艺完成',
    '采购到货',
    '齐套就绪',
    '工件完成',
    '组装登记',
    '离厂登记',
    '验收登记',
    '业务员',
    '项目经理',
    '关注级别',
    '重点关注',
    '协调措施',
    '需领导决策',
    '启动时间',
    '交付完成(离厂)',
    '验收归档',
    '源头延期率',
    '源头延期部门',
  ])
  const schedule = sheet('组装排产', ['工单号', '设备名称', '合同数量', ...months])
  const delivery = sheet('发货验收', [
    '工单号',
    '序号',
    '出厂编号',
    '计划组装月',
    '组装完成',
    '调试完成',
    '计划离厂',
    '实际离厂',
    '批次',
    '计划验收',
    '实际收单',
    '现场进展',
  ])
  const nodes = sheet('总计划对照', ['工单号', '节点', '基准', '计划', '预计', '实际'])
  const risks = sheet('可见卡滞', ['工单号', '来源', '类别', '事项', '责任方', '要求日期', '状态', '预计延期天数'])
  const total = months.map(() => 0)
  for (const r of data.rows) {
    ledger.addRow([
      r.wo,
      r.name,
      r.customer,
      r.division,
      r.contract,
      r.quantity,
      r.effective,
      r.due,
      r.expected,
      PROJECT_STATUS[r.status],
      r.design,
      r.process,
      r.purchase,
      r.kitting,
      r.production,
      r.assembled,
      r.shipped,
      r.accepted,
      r.sales,
      r.manager,
      r.focusLevelLabel,
      r.focus,
      r.nextAction,
      r.decision,
      r.fulfillment.startedAt,
      r.fulfillment.shippedAt,
      r.fulfillment.completedAt,
      r.fulfillment.sourceDelayRate == null ? null : `${r.fulfillment.sourceDelayRate}%`,
      r.fulfillment.delayedDepts.map((d) => `${d.label}(${d.sourceNodes})`).join('、') || null,
    ])
    schedule.addRow([
      r.wo,
      r.name,
      r.quantity,
      ...months.map((m, i) => {
        const count = r.units.filter((u) => u.assemblyMonth === m).length
        total[i] = (total[i] ?? 0) + count
        return count || null
      }),
    ])
    for (const u of r.units)
      delivery.addRow([
        r.wo,
        u.ordinal,
        u.serial,
        u.assemblyMonth,
        u.assembled,
        u.tested,
        u.shipmentPlan,
        u.departed,
        u.batch,
        u.acceptancePlan,
        u.accepted,
        u.siteNote,
      ])
    for (const n of r.nodes) nodes.addRow([r.wo, n.name, n.baseline, n.planned, n.expected, n.actual])
    for (const c of r.coordination)
      risks.addRow([r.wo, '项目卡滞', c.category, c.title, c.owner, c.deadline, c.state, c.days])
    for (const b of r.blockers)
      risks.addRow([r.wo, '异常管理', b.category, b.title, b.owner, b.deadline, b.state, null])
  }
  schedule.addRow(['可见计划合计', null, null, ...total])
  schedule.addRow([
    '月产能上限',
    null,
    null,
    ...months.map((m) => data.capacity.find((c) => c.month === m)?.units ?? DEFAULT_CAPACITY),
  ])
  return book.xlsx.writeBuffer()
}

/** Formal multi-sheet Excel report export for weekly/monthly leadership briefings. */
export async function reportWorkbook(
  period: string,
  text: string,
  analysis: ReportPayload['analysis'] | null,
  leaderComment?: string | null,
) {
  const { default: ExcelJS } = await import('exceljs')
  const book = new ExcelJS.Workbook()

  const cover = book.addWorksheet('汇报总览')
  cover.columns = [
    { header: '项目', width: 24 },
    { header: '指标值', width: 22 },
    { header: '说明', width: 42 },
  ]
  cover.getRow(1).font = { bold: true }
  cover.addRow(['报告周期', period, '项目全过程履约管理系统自动生成'])
  if (analysis) {
    for (const card of analysis.cards) cover.addRow([card.label, card.value, card.sub])
  }
  if (leaderComment) cover.addRow(['领导批示', leaderComment, '已归档批示'])

  if (analysis) {
    for (const table of analysis.tables) {
      const sheetName = table.title.slice(0, 31)
      const ws = book.addWorksheet(sheetName, { views: [{ state: 'frozen', ySplit: 1 }] })
      ws.columns = table.columns.map((header, idx) => ({ header, width: idx === 0 ? 22 : 16 }))
      ws.getRow(1).font = { bold: true }
      for (const row of table.rows) ws.addRow(row)
    }
  }

  const narrative = book.addWorksheet('汇报正文')
  narrative.columns = [{ header: period, width: 110 }]
  narrative.getRow(1).font = { bold: true }
  for (const line of text.split('\n')) narrative.addRow([line])

  return book.xlsx.writeBuffer()
}

function escapeHtml(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** Generate formal print/Word-compatible HTML document for weekly/monthly briefings. */
export function buildReportDocumentHtml(
  period: string,
  text: string,
  analysis: ReportPayload['analysis'] | null,
  leaderComment?: string | null,
) {
  const kpiHtml = analysis?.cards.length
    ? `<div class="kpis">${analysis.cards
        .map(
          (c) =>
            `<div class="kpi"><div class="kpi-label">${escapeHtml(c.label)}</div><div class="kpi-val">${escapeHtml(c.value)}</div><div class="kpi-sub">${escapeHtml(c.sub)}</div></div>`,
        )
        .join('')}</div>`
    : ''
  const tablesHtml = (analysis?.tables ?? [])
    .map(
      (t) =>
        `<h2>${escapeHtml(t.title)}</h2><table><thead><tr>${t.columns.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead><tbody>${
          t.rows.length
            ? t.rows.map((r) => `<tr>${r.map((cell) => `<td>${escapeHtml(String(cell ?? ''))}</td>`).join('')}</tr>`).join('')
            : `<tr><td colspan="${t.columns.length}">暂无数据</td></tr>`
        }</tbody></table>`,
    )
    .join('')
  const directiveHtml = leaderComment
    ? `<div class="directive"><strong>领导批示：</strong>${escapeHtml(leaderComment)}</div>`
    : ''
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(period)}</title>
<style>
  body { font-family: "PingFang SC", "Microsoft YaHei", sans-serif; color: CanvasText; margin: 28px; line-height: 1.6; font-size: 13px; }
  h1 { font-size: 20px; margin: 0 0 8px; }
  h2 { font-size: 15px; margin: 20px 0 8px; border-bottom: 1px solid silver; padding-bottom: 4px; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin: 14px 0; }
  .kpi { border: 1px solid silver; border-radius: 6px; padding: 10px; }
  .kpi-label { font-size: 12px; color: dimgray; }
  .kpi-val { font-size: 18px; font-weight: 700; margin: 4px 0; }
  .kpi-sub { font-size: 11px; color: dimgray; }
  table { width: 100%; border-collapse: collapse; margin: 8px 0 14px; font-size: 12px; }
  th, td { border: 1px solid silver; padding: 6px 8px; text-align: left; }
  th { background: whitesmoke; font-weight: 600; }
  pre { white-space: pre-wrap; font-family: inherit; background: whitesmoke; padding: 14px; border: 1px solid silver; border-radius: 6px; }
  .directive { margin: 14px 0; padding: 10px 12px; border: 1px solid silver; background: lightyellow; }
  @media print { body { margin: 12mm; } }
</style>
</head>
<body>
  <h1>项目部履约工作报告 · ${escapeHtml(period)}</h1>
  ${directiveHtml}
  ${kpiHtml}
  ${tablesHtml}
  <h2>详细汇报正文</h2>
  <pre>${escapeHtml(text)}</pre>
</body>
</html>`
}
