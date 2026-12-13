import type { z } from 'zod'
import { boardFollowQuery as query } from '../../shared/board-directory-query'
import { listBoardFollow } from '../services/plan/board-follow'

export default defineFlowHandler(async event => {
  const options = parseQuery(event, query)
  return listBoardFollow(scopeWorkOrders(await getScope(event)), await getRoleContext(event), options)
})
export type RequestQuery = z.input<typeof query>
