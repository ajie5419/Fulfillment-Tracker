import type { z } from 'zod'
import { boardDetailQuery as query } from '../../shared/board-directory-query'
import { listBoardTasks } from '../services/plan/board-tasks'

export default defineFlowHandler(async event => {
  const options = parseQuery(event, query)
  return listBoardTasks(scopeWorkOrders(await getScope(event)), await getRoleContext(event), options)
})
export type RequestQuery = z.input<typeof query>
