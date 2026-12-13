import type { z } from 'zod'
import { followRead } from '../../shared/follow-record'
import { readFollowRecords } from '../services/plan/follow-record'

export default defineFlowHandler(async event =>
  readFollowRecords(scopeWorkOrders(await getScope(event)), await getRoleContext(event), parseQuery(event, followRead)))
export type RequestQuery = z.input<typeof followRead>
