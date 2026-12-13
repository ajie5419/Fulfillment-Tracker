import type { z } from 'zod'
import { weeklyQuery } from '../../shared/board-directory-query'
import { boardWeekly } from '../services/plan/weekly'

export default defineFlowHandler(async event =>
  boardWeekly(scopeWorkOrders(await getScope(event)), await getRoleContext(event), parseQuery(event, weeklyQuery)))
export type RequestQuery = z.input<typeof weeklyQuery>
