export const LIFECYCLE = {
  WORKING: '在制', WAITING: '未启动', SHIPPED: '待验收', ACCEPTED: '履约完成', VERIFY: '待核实',
} as const
export type Lifecycle = keyof typeof LIFECYCLE
export const LIFE_FILTERS = ['WORKING','WAITING','SHIPPED','ACCEPTED','VERIFY','ALL','DIFF'] as const
export type LifeFilter = typeof LIFE_FILTERS[number]
export const LIFE_LABEL = { ...LIFECYCLE, ALL: '全部项目', DIFF: 'QMS 差异' }
export const SYNC_PENDING = '本地已保存，QMS 状态待同步'
export const LIFE_DIFFERENCE = {
  START: '计划已发布，QMS 未开工',
  FINISH: '已全部离厂，QMS 未完工',
  CHECK: 'QMS 已完工，离厂记录不足',
} as const
export interface Facts {
  quantity: number
  shipped: number
  accepted: number
  status: string
  published: boolean
  executed: boolean
}
export function classify(f: Facts) {
  const full = f.quantity > 0 && f.shipped === f.quantity
  // QMS may already mark legacy orders in progress before fulfillment work begins.
  const started = f.published || f.executed || f.shipped > 0
  const stage: Lifecycle = full ? f.accepted === f.quantity ? 'ACCEPTED' : 'SHIPPED'
    : f.status === 'COMPLETED' ? 'VERIFY' : started ? 'WORKING' : 'WAITING'
  const difference: keyof typeof LIFE_DIFFERENCE | null = full && f.status !== 'COMPLETED' ? 'FINISH'
    : stage === 'VERIFY' ? 'CHECK' : f.published && f.status === 'OPEN' ? 'START' : null
  return { stage, difference, needsPlan: stage === 'WORKING' && !f.published }
}
