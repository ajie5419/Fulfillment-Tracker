import { z } from 'zod'
import { projectBody } from './project-center'

export const HISTORY_TYPES = {
  PROCUREMENT: '采购执行历史',
  LEDGER: '履约台账',
  ASSEMBLY: '组装排产',
  PROCESS: '车辆工序',
  ACCEPTANCE: '验收计划',
}
export const HISTORY_BATCH = 30
export const HISTORY_LIMIT = 5000
export const HISTORY_FILE_MB = 16
export const HISTORY_BYTES = HISTORY_FILE_MB * 1024 * 1024
export const historyQuery = projectBody.pick({ workOrderNumber: true })
export const historyEntry = historyQuery.extend({
  kind: z.enum(['PROCUREMENT', 'LEDGER', 'ASSEMBLY', 'PROCESS', 'ACCEPTANCE']),
  sheet: z.string().trim().min(1).max(31),
  row: z.number().int().min(1).max(HISTORY_LIMIT),
  description: z.string().trim().min(1).max(4096),
})
export const historyBatch = z.object({ entries: z.array(historyEntry).min(1).max(HISTORY_BATCH) })
export type HistoryEntry = z.infer<typeof historyEntry>
