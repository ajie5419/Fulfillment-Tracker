import { z } from 'zod'
import { SPLIT_REASON_LIMIT } from '../../shared/plan-split'

export const splitReasonField = z.string().trim().max(SPLIT_REASON_LIMIT).optional()
