import { historyQuery, HISTORY_TYPES, type HistoryEntry } from '../../../shared/project-history'
import { FlowError } from '../../services/flow/errors'

export default defineFlowHandler(async (event) => {
  const { workOrderNumber } = parseQuery(event, historyQuery)
  await assertCanSee(event, workOrderNumber)
  const order = await prisma.qmsWorkOrder.findFirst({ where: { workOrderNumber, isDeleted: false } })
  if (order?.workOrderNumber !== workOrderNumber) throw new FlowError('工单不可用')
  const history = await prisma.projectHistorySnapshot.findMany({
    where: { workOrderNumber },
    orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    select: { id: true, kind: true, sheet: true, row: true, description: true, createdAt: true },
  })
  return history.map((item) => ({ ...item, label: HISTORY_TYPES[item.kind as HistoryEntry['kind']] }))
})
