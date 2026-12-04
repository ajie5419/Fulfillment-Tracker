export const OUTSOURCE_INSPECTION_LABEL = {
  PENDING: '已报检待检',
  PASSED: '检验合格',
  FAILED: '不合格',
  CONDITIONAL: '有条件接收',
  CANCELLED: '报检已撤销',
  UNLINKED: '无关联报检',
  UNKNOWN: '结果待确认',
} as const

type Verdict = {
  status: string
  inspectionResult: string
  isDeleted: boolean
  linkedIssueId: string | null
  linkedIssueNo: string | null
}

/** 当前报检结论：QMS 的初始结果也是 PASS，只有合格结案才表示检验通过。 */
export function outsourceInspectionState(inspection: Verdict): keyof typeof OUTSOURCE_INSPECTION_LABEL {
  if (inspection.isDeleted || inspection.status === 'CANCELLED') return 'CANCELLED'
  if (inspection.inspectionResult === 'FAIL') return 'FAILED'
  if (inspection.status === 'CLOSED') {
    if (inspection.inspectionResult === 'PASS') return 'PASSED'
    if (inspection.inspectionResult === 'CONDITIONAL') return 'CONDITIONAL'
    return 'UNKNOWN'
  }
  if (inspection.linkedIssueId || inspection.linkedIssueNo) return 'FAILED'
  if (['SUBMITTED', 'DISPATCHED', 'INSPECTING'].includes(inspection.status)) return 'PENDING'
  return 'UNKNOWN'
}
