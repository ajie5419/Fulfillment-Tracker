import { historyBatch } from '../../../shared/project-history'
import { requirePlanner } from '../../services/projects/reviews'
import { saveHistory } from '../../services/projects/history'

export default defineFlowHandler(async (event) => {
  const ctx = await getRoleContext(event)
  requirePlanner(ctx)
  const { entries } = await parseBody(event, historyBatch)
  for (const wo of new Set(entries.map((entry) => entry.workOrderNumber))) await assertCanSee(event, wo)
  return saveHistory(ctx, entries)
})
