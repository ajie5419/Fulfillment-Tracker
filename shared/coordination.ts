import { z } from 'zod'
import { calendarDay, MAX_BATCH } from './project-center'
import { dayDiff } from './dates'

export const COORDINATION_KIND = {
  DESIGN:'技术', PROCESS:'工艺', PURCHASE:'采购', FUND:'资金', PRODUCTION:'生产', OUTSOURCE:'外协', QUALITY:'质量',
  CUSTOMER:'客户', BUSINESS:'商务', TRANSPORT:'运输', ACCEPTANCE:'验收',
}
export const COORDINATION_STATE = { OPEN:'处理中', VERIFY:'待验证', CLOSED:'已关闭' }
export const COORDINATION_ACTION = {
  CREATE:'上报', DIRECT:'批示督办', UPDATE:'进展反馈', SUBMIT:'提交验证', RETURN:'退回', CLOSE:'验证关闭', REASSIGN:'改派',
}
export const COORDINATION_TITLE = 160
export const COORDINATION_NOTE = 1000
export const COORDINATION_MAX_DAYS = 3650
export const COORDINATION_REMINDER = 'COORDINATION'
export const COORDINATION_LINK = '/projects?view=coordination'
const ID_LIMIT = 64
const id = z.string().trim().min(1).max(ID_LIMIT)
const note = z.string().trim().min(1).max(COORDINATION_NOTE)
const units = z.array(z.number().int().positive()).max(MAX_BATCH).refine(v=>new Set(v).size===v.length,'设备序号重复')
export const impactsSchema = z.array(z.object({wo:id,units,days:z.number().int().nonnegative().max(COORDINATION_MAX_DAYS)}))
  .min(1).max(MAX_BATCH).refine(v=>new Set(v.map(i=>i.wo)).size===v.length,'请合并同一工单的设备')
const existing = {id,version:z.number().int().nonnegative(),note}
export const coordinationBody = z.discriminatedUnion('action',[
  z.object({action:z.literal('CREATE'),title:z.string().trim().min(1).max(COORDINATION_TITLE),
    category:z.enum(Object.keys(COORDINATION_KIND) as [keyof typeof COORDINATION_KIND,...(keyof typeof COORDINATION_KIND)[]]),
    deadline:calendarDay,ownerId:id,impacts:impactsSchema,note}),
  z.object({action:z.literal('REASSIGN'),...existing,ownerId:id,deadline:calendarDay}),
  z.object({action:z.enum(['DIRECT','UPDATE','SUBMIT','RETURN','CLOSE']),...existing}),
])
export type CoordinationBody = z.infer<typeof coordinationBody>
export type CaseState = keyof typeof COORDINATION_STATE

/** Only an independent verifier can close a case. A directive returns the item to execution. */
export function allowedCaseActions(state:CaseState, owner:boolean, verifier:boolean, leader:boolean) {
  const actions:Exclude<CoordinationBody['action'],'CREATE'>[]=[]
  if (state==='CLOSED') return actions
  if (state==='OPEN' && owner) actions.push('UPDATE','SUBMIT')
  if (state==='VERIFY' && verifier && !owner) actions.push('RETURN','CLOSE')
  if (leader) actions.push('DIRECT')
  if (verifier && !owner) actions.push('REASSIGN')
  return actions
}
const REMIND_BEFORE = 1
export const STALE_DAYS = 3
export function reminderLevel(today:string,deadline:string,updated:string,deliveryRisk:boolean) {
  const overdue = dayDiff(deadline,today)
  if (deliveryRisk || overdue>=STALE_DAYS) return 'RED'
  if (overdue>0 || dayDiff(updated,today)>=STALE_DAYS) return 'YELLOW'
  return overdue>=-REMIND_BEFORE ? 'REMIND' : null
}
