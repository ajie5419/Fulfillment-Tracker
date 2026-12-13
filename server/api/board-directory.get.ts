import type { z } from 'zod'
import { boardDirectoryQuery as query } from '../../shared/board-directory-query'
import { listBoardDirectory } from '../services/plan/list'

export default defineFlowHandler(async event => {
  const options = parseQuery(event, query)
  return listBoardDirectory(scopeWorkOrders(await getScope(event)), await getRoleContext(event), options)
})
export type RequestQuery = z.input<typeof query>
