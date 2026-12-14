import { z } from 'zod'
import { INCOMING_ID_LIMIT } from '../../shared/purchases'

const id = z.string().trim().min(1).max(INCOMING_ID_LIMIT)
export const incomingQuery = z.object({ workOrderNumber: id.optional() }).strict()
export const incomingAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('retry') }).strict(),
  z.object({ action: z.literal('link'), lineId: id }).strict(),
  z.object({ action: z.literal('dismiss') }).strict(),
])
export type IncomingAction = z.infer<typeof incomingAction>
