import { expect, it } from 'vitest'
import { outsourceInspectionState } from '../../shared/outsource-inspection'

const report = { status: 'SUBMITTED', inspectionResult: 'PASS', linkedIssueId: null, linkedIssueNo: null, isDeleted: false }
it.each(['SUBMITTED', 'DISPATCHED', 'INSPECTING'])('%s 的默认 PASS 仍在待检', status => {
  expect(outsourceInspectionState({ ...report, status })).toBe('PENDING')
})
it('区分不合格、复检合格、条件接收和无结论结案', () => {
  expect(outsourceInspectionState({ ...report, inspectionResult: 'FAIL' })).toBe('FAILED')
  expect(outsourceInspectionState({ ...report, status: 'INSPECTING', linkedIssueNo: 'ZL1' })).toBe('FAILED')
  expect(outsourceInspectionState({ ...report, status: 'CLOSED', linkedIssueNo: 'ZL1' })).toBe('PASSED')
  expect(outsourceInspectionState({ ...report, status: 'CLOSED', inspectionResult: 'CONDITIONAL' })).toBe('CONDITIONAL')
  expect(outsourceInspectionState({ ...report, status: 'CLOSED', inspectionResult: 'NA' })).toBe('UNKNOWN')
})
it('已撤销或删除的报检不再展示旧结论', () => {
  expect(outsourceInspectionState({ ...report, status: 'CANCELLED', inspectionResult: 'FAIL' })).toBe('CANCELLED')
  expect(outsourceInspectionState({ ...report, isDeleted: true, status: 'CLOSED' })).toBe('CANCELLED')
})
