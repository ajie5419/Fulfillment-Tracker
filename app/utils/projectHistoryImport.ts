import { HISTORY_LIMIT, type HistoryEntry } from '#shared/project-history'

export type ParsedHistoryPreview = {
  matched: HistoryEntry[]
  unmatched: Array<{ sheet: string; row: number; candidate: string; summary: string }>
  sheets: string[]
}

const WO_HEADER_KEYS = ['工单号', '工单编号', '生产工单', '项目工单', '工作令', '合同工单']
const WO_PATTERN = /\b\d{2}[A-Z]{2}[-/][A-Z]{1,4}[-/]\d{3,5}\b/i

function cellText(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return String(value).replace(/\s+/g, ' ').trim()
}

/**
 * Parse historical .xls/.xlsx workbooks from Project Department in the browser.
 * Matches work order numbers against visible system work orders and builds read-only evidence entries.
 */
export async function parseHistoryWorkbook(
  buffer: ArrayBuffer,
  kind: HistoryEntry['kind'],
  knownWorkOrders: string[],
): Promise<ParsedHistoryPreview> {
  const XLSX = await import('@e965/xlsx')
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true })
  const knownMap = new Map(knownWorkOrders.map((wo) => [wo.trim().toUpperCase(), wo]))

  const normalize = (s: string) => s.toUpperCase().replace(/[-/\s]/g, '')
  const aliases = new Map<string, string | null>()
  for (const wo of knownWorkOrders) {
    const key = normalize(wo)
    aliases.set(key, aliases.has(key) && aliases.get(key) !== wo ? null : wo)
  }

  const matched: HistoryEntry[] = []
  const unmatched: ParsedHistoryPreview['unmatched'] = []

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName]
    if (!sheet) continue
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', blankrows: kind === 'PROCUREMENT' })
    if (!matrix.length) continue

    if (kind === 'PROCUREMENT') {
      // Project sheets have a title, while the spare parts sheet has an order in each row.
      const header = matrix.findIndex(r => r.includes('计划控制号') && r.includes('产品名称'))
      if (header < 0) throw new Error(sheetName + ' 缺少采购执行表头')
      const labels = (matrix[header] ?? []).map(cellText)
      const allowed = ['序号','计划控制号','计划下发时间','产品名称','型号规格','单位','数量','业务员','合同编号','合同到货时间','供应商','实际到货','实施进展']
      const title = sheetName.match(/^\s*(\d{2}[A-Z]{2}[-/][A-Z]+[-/]?\d{3,5})(?!\d)/i)?.[1]
      for (let i = header + 1; i < matrix.length; i++) {
        const values = (matrix[i] ?? []).map(cellText)
        const at = (name: string) => values[labels.indexOf(name)] ?? ''
        if (!at('产品名称') || at('产品名称') === '产品名称') continue
        const candidate = at('设备名称') || title || ''
        const wo = aliases.get(normalize(candidate))
        const control = at('计划控制号').match(/^(\d{2}[A-Z]{2}[-/][A-Z]+[-/]?\d{3,5})(?!\d)/i)?.[1]
        const description = allowed.filter(k => at(k)).map(k => k + '：' + at(k)).join(' | ')
        if (!wo || (control && normalize(control) !== normalize(wo)) || i >= HISTORY_LIMIT || description.length > 4096) {
          unmatched.push({ sheet: sheetName, row: i+1, candidate: candidate || '未识别', summary: description.slice(0,120) })
        } else matched.push({ workOrderNumber: wo, kind, sheet: sheetName.trim(), row: i+1, description })
      }
      continue
    }

    // Find the best header row within the top 10 rows.
    let headerIdx = 0
    let woCol = -1
    for (let i = 0; i < Math.min(10, matrix.length); i++) {
      const row = matrix[i] ?? []
      const idx = row.findIndex((c) => WO_HEADER_KEYS.some((key) => cellText(c).includes(key)))
      if (idx >= 0) {
        headerIdx = i
        woCol = idx
        break
      }
    }
    const headers = (matrix[headerIdx] ?? []).map((c, idx) => cellText(c) || `列${idx + 1}`)

    for (let r = headerIdx + 1; r < matrix.length && r < HISTORY_LIMIT; r++) {
      const cells = matrix[r] ?? []
      const texts = cells.map(cellText)
      if (texts.every((t) => !t)) continue

      let foundWo: string | null = null
      let rawCandidate = woCol >= 0 ? (texts[woCol] ?? '') : ''

      // First try exact match on the detected WO column or any cell matching known WOs.
      if (rawCandidate) {
        foundWo = knownMap.get(rawCandidate.toUpperCase()) ?? null
      }
      if (!foundWo) {
        for (const text of texts) {
          if (!text) continue
          const direct = knownMap.get(text.toUpperCase())
          if (direct) {
            foundWo = direct
            rawCandidate = text
            break
          }
          const m = text.match(WO_PATTERN)
          if (m) {
            rawCandidate = m[0]
            const byPattern = knownMap.get(m[0].toUpperCase())
            if (byPattern) {
              foundWo = byPattern
              break
            }
          }
        }
      }

      const pairs = texts
        .map((val, idx) => (val ? `${headers[idx] ?? `列${idx + 1}`}:${val}` : ''))
        .filter(Boolean)
      const description = pairs.join(' | ').slice(0, 4096)
      if (!description) continue

      const rowNo = r + 1
      if (foundWo) {
        matched.push({
          workOrderNumber: foundWo,
          kind,
          sheet: sheetName.slice(0, 31),
          row: rowNo,
          description,
        })
      } else if (rawCandidate) {
        unmatched.push({
          sheet: sheetName.slice(0, 31),
          row: rowNo,
          candidate: rawCandidate,
          summary: description.slice(0, 120),
        })
      }
    }
  }

  return { matched, unmatched, sheets: workbook.SheetNames }
}
