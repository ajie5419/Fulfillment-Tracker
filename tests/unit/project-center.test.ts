import { describe, expect, it } from 'vitest'
import { eventError, reportRange, revokeEventError, rollingMonths, schedule, signerBody } from '../../shared/project-center'
import { allowedCaseActions, reminderLevel } from '../../shared/coordination'
import { analyze } from '../../server/services/projects/analysis'
import { parseHistoryWorkbook } from '../../app/utils/projectHistoryImport'
import { buildReportDocumentHtml, reportWorkbook } from '../../app/utils/projectWorkbook'

describe('项目中心业务边界', () => {
  it('跨年排产与自然周、闰月按工厂日期计算', () => {
    expect(rollingMonths('2026-12')).toEqual(['2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05'])
    expect(reportRange('2027-01-03', 'week')).toEqual({ start: '2026-12-28', end: '2027-01-03' })
    expect(reportRange('2028-02-13', 'month')).toEqual({ start: '2028-02-01', end: '2028-02-29' })
  })

  it('拒绝重复设备和同人编审', () => {
    expect(
      schedule.safeParse({
        type: 'SCHEDULE',
        units: [1, 1],
        assemblyMonth: '2027-01',
        shipmentPlan: null,
        acceptancePlan: null,
        reason: 'test',
      }).success,
    ).toBe(false)
    expect(signerBody.safeParse({ plannerId: 'a', leaderId: 'a' }).success).toBe(false)
  })

  it('允许同日离厂与收单，禁止倒序和未来日期，撤销须先撤下游节点', () => {
    const unit = { serial: 'A', assembled: '2026-12-20', tested: null, departed: '2026-12-24', accepted: null }
    const action = { type: 'EVENT' as const, event: 'accepted' as const, date: '2026-12-24', receipt: 'file', units: [1], note: '' }
    expect(eventError(unit, action, '2026-12-24')).toBe('')
    expect(eventError(unit, { ...action, date: '2026-12-23' }, '2026-12-24')).toContain('排序')
    expect(eventError(unit, action, '2026-12-23')).toContain('今天')
    expect(eventError(unit, { ...action, receipt: undefined }, '2026-12-24')).toContain('验收单')
    expect(revokeEventError(unit, 'assembled')).toContain('离厂')
    expect(revokeEventError(unit, 'departed')).toBe('')
    expect(revokeEventError(unit, 'accepted')).toContain('尚未登记')
  })

  it('独立项目卡滞闭环权限与逐级催办级别判定', () => {
    expect(allowedCaseActions('OPEN', true, false, false)).toEqual(['UPDATE', 'SUBMIT'])
    expect(allowedCaseActions('VERIFY', true, true, false)).toEqual([])
    expect(allowedCaseActions('VERIFY', false, true, true)).toEqual(['RETURN', 'CLOSE', 'DIRECT', 'REASSIGN'])
    expect(allowedCaseActions('CLOSED', true, true, true)).toEqual([])

    expect(reminderLevel('2026-12-24', '2026-12-25', '2026-12-24', false)).toBe('REMIND')
    expect(reminderLevel('2026-12-25', '2026-12-24', '2026-12-24', false)).toBe('YELLOW')
    expect(reminderLevel('2026-12-27', '2026-12-24', '2026-12-26', false)).toBe('RED')
    expect(reminderLevel('2026-12-20', '2026-12-30', '2026-12-20', true)).toBe('RED')
  })

  it('周月报分析正确计算环比、达成率、事业部统计、卡滞排名及正式报表导出', async () => {
    const mockBoard = {
      today: '2026-12-25',
      deptTimeliness: [{ dept: 'PRODUCTION', label: '生产部', totalDue: 4, updatedOnTime: 3, staleCount: 1, rate: 75 }],
      rows: [
        {
          wo: 'WO-1',
          division: '车辆OBU',
          quantity: 1,
          due: '2026-12-20',
          effective: '2026-12-02',
          shipped: 1,
          assembled: 1,
          accepted: 1,
          completed: '2026-12-19',
          delayed: false,
          status: 'ACCEPTED' as const,
          units: [
            {
              assemblyMonth: '2026-12',
              assembled: '2026-12-10',
              departed: '2026-12-15',
              acceptancePlan: '2026-12-20',
              accepted: '2026-12-19',
            },
          ],
          nodes: [{ dept: 'TECH', summary: false, planned: '2026-12-15', actual: '2026-12-14' }],
        },
        {
          wo: 'WO-2',
          division: '路桥OBU',
          quantity: 1,
          due: '2027-01-20',
          effective: '2026-11-15',
          shipped: 0,
          assembled: 0,
          accepted: 0,
          completed: null,
          delayed: false,
          status: 'RISK' as const,
          units: [
            {
              assemblyMonth: '2027-01',
              assembled: null,
              departed: null,
              acceptancePlan: null,
              accepted: null,
            },
          ],
          nodes: [],
        },
      ],
    } as unknown as Parameters<typeof analyze>[0]

    const result = analyze(mockBoard, { day: '2026-12-25', mode: 'month' }, [
      { category: '采购', opened: '2026-12-05', closed: '2026-12-12' },
      { category: '采购', opened: '2026-12-18', closed: null },
    ])
    expect(result.cards.find((c) => c.label === '合同按期交付率')?.value).toBe('100.0%')
    expect(result.cards.find((c) => c.label.includes('2027-01'))?.value).toBe('1 台')
    expect(result.tables.some((t) => t.title === '卡滞原因排名')).toBe(true)
    expect(result.tables.some((t) => t.title === '各部门数据更新及时率')).toBe(true)

    const xlsxBytes = await reportWorkbook('月报 2026-12', '正文测试', result, '领导批示测试')
    const ExcelJS = (await import('exceljs')).default
    const book = new ExcelJS.Workbook()
    await book.xlsx.load(xlsxBytes)
    expect(book.getWorksheet('汇报总览')?.getCell('B2').value).toBe('月报 2026-12')
    expect(book.getWorksheet('卡滞原因排名')?.getCell('A2').value).toBe('采购')

    const html = buildReportDocumentHtml('月报 2026-12', '正文<script>', result, '批示内容')
    expect(html).toContain('批示内容')
    expect(html).not.toContain('<script>')
  })

  it('历史 Excel 导入解析器可准确匹配可见工单并分离未匹配行', async () => {
    const ExcelJS = (await import('exceljs')).default
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('台账')
    ws.addRow(['工单号', '设备名称', '备注'])
    ws.addRow(['26TL-CL-2701', '制氧机', '历史4台分批交付'])
    ws.addRow(['26TL-CL-9999', '未知设备', '不在系统内'])
    const buf = await wb.xlsx.writeBuffer()
    const bytes = new Uint8Array(buf)
    const parsed = await parseHistoryWorkbook(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      'LEDGER',
      ['26TL-CL-2701'],
    )
    expect(parsed.matched).toHaveLength(1)
    expect(parsed.matched[0]?.workOrderNumber).toBe('26TL-CL-2701')
    expect(parsed.matched[0]?.description).toContain('制氧机')
    expect(parsed.unmatched).toHaveLength(1)
    expect(parsed.unmatched[0]?.candidate).toBe('26TL-CL-9999')
  })
})
