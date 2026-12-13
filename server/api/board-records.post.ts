import type { z } from 'zod'
import { followWrite } from '../../shared/follow-record'
import { writeFollowRecord } from '../services/plan/follow-record'

export default defineFlowHandler(async event =>
  writeFollowRecord(scopeWorkOrders(await getScope(event)), await getRoleContext(event), await parseBody(event, followWrite)))
export type RequestBody = z.input<typeof followWrite>
