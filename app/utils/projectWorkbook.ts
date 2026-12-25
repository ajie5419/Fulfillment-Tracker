import type { ClientResponse } from './transport'
import { PROJECT_STATUS, DEFAULT_CAPACITY, rollingMonths } from '#shared/project-center'

type Board = ClientResponse<'/api/projects', 'GET'>
/** Use only the scoped API response. Plain cell values prevent user input becoming formulas. */
export async function projectWorkbook(data: Board, month: string) {
  const { default: ExcelJS } = await import('exceljs')
  const book = new ExcelJS.Workbook()
  const months = rollingMonths(month)
  function sheet(name: string, headers: string[]) {
    const s = book.addWorksheet(name, { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] })
    s.columns = headers.map((header, i) => ({ header, width: i === 0 ? 24 : 18 }))
    s.getRow(1).font = { bold: true }
    s.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } }
    return s
  }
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
    '采购到货',
    '工件完成',
    '组装登记',
    '离厂登记',
    '验收登记',
    '业务员',
    '项目经理',
    '重点关注',
    '协调措施',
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
  const risks = sheet('可见卡滞', ['工单号', '类别', '事项', '责任方', '要求日期', '状态'])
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
      r.purchase,
      r.production,
      r.assembled,
      r.shipped,
      r.accepted,
      r.sales,
      r.manager,
      r.focus,
      r.nextAction,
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
    for (const b of r.blockers) risks.addRow([r.wo, b.category, b.title, b.owner, b.deadline, b.state])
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
