import { describe, expect, it } from 'vitest'
import * as XLSX from '@e965/xlsx'
import { parseHistoryWorkbook } from '../../app/utils/projectHistoryImport'

describe('procurement history', () => {
  it('preserves sheet row numbers and separates conflicting orders without exposing prices', async () => {
    const book = XLSX.utils.book_new()
    const header = ['计划控制号','产品名称','合同单价','实际到货']
    XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['项目'],header,[],['26TL-CL2661-JX-001','电机',300,'已付预付'],['26TL-CL2662-JX-001','马达']]),'26TL-CL2661 项目')
    XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['设备名称',...header],['26TL-CL-2661','2026-CLSH-001','支架']]),'配件')
    const preview = await parseHistoryWorkbook(XLSX.write(book,{ type:'array', bookType:'xlsx' }),'PROCUREMENT',['26TL-CL-2661'])
    expect(preview.matched.map(x=>x.row)).toEqual([4,2])
    expect(preview.unmatched).toHaveLength(1)
    expect(preview.matched[0]?.description).not.toContain('300')
    expect(preview.matched[0]?.description).toContain('已付预付')
  })
})
