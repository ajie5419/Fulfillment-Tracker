import { z } from 'zod'
import { day } from './flow'
import { MAX_PAYMENT_LINES } from '../../shared/purchases'
const ids = z.array(z.string().min(1).max(191)).min(1).max(MAX_PAYMENT_LINES)
const text = z.string().trim().min(1).max(191)
const money = z.number().positive().max(999999999999.99).multipleOf(0.01)
export const executionBody = z.discriminatedUnion('action', [
  z.object({ ids, action: z.literal('CONTRACT'), number: text.max(100), supplier: text, total: money, signed: day, terms: text, unitPrice: money.nullish() }),
  z.object({ ids, action: z.literal('READY') }),
  z.object({ ids, action: z.literal('NOTICE') }),
  z.object({ ids, action: z.literal('SEND'), date: day, tracking: text }),
  z.object({ ids, action: z.literal('EXPECT'), date: day }),
  z.object({ ids, action: z.literal('CHECK') }),
])
