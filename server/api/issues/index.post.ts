import { ISSUE_MAX_DELAY_DAYS, ISSUE_MAX_IMPACT_ORDERS, ISSUE_MAX_IMPACT_UNITS, ISSUE_TITLE_LIMIT } from '../../../shared/issues'
import { z } from 'zod'
import { createIssue, MAX_PHOTOS } from '../../services/issues/issues'
import { day } from '../../schemas/flow'
import { category } from '../../schemas/issues'

const body = z
  .object({
    workOrderNumber: z.string().min(1, '请选择工单').max(64),
    partId: z.string().max(191).nullish(),
    category,
    title: z.string().trim().min(1, '请填写标题').max(ISSUE_TITLE_LIMIT, `标题最多 ${ISSUE_TITLE_LIMIT} 字`).optional(),
    description: z.string().trim().min(1, '请填写一句话描述').max(500, '描述最多 500 字'),
    photoIds: z.array(z.string().regex(/^[a-f0-9]{32}$/, '照片无效')).max(MAX_PHOTOS, `照片最多 ${MAX_PHOTOS} 张`).default([]),
    dueDate: day.nullish(),
    responsibleSupplierId: z.string().max(64).nullish(),
    impactOrders: z.array(z.string().trim().min(1).max(64)).max(ISSUE_MAX_IMPACT_ORDERS).nullish(),
    impactUnits: z.number().int().positive().max(ISSUE_MAX_IMPACT_UNITS).nullish(),
    delayDays: z.number().int().nonnegative().max(ISSUE_MAX_DELAY_DAYS).nullish(),
  })
  .strict()

/** 上报异常（手工）：按分类默认责任部门和责任人，可选填写跨工单、影响台数和预计延期天数 */
export default defineFlowHandler(async (event, user) => {
  const input = await parseBody(event, body)
  await assertCanSee(event, input.workOrderNumber)
  for (const extraWo of input.impactOrders ?? []) await assertCanSee(event, extraWo)
  const issue = await createIssue(input, user.qmsUserId)
  return { id: issue.id, issueNo: issue.issueNo }
})

/** 客户端请求契约（仅类型导出）。 */
export type RequestBody = z.input<typeof body>
