/** Payment eligibility is independent of physical dispatch. */
export function awaitingDispatch(row: { status: string; stage: string; payments: { payment: { kind?: string; status: string; blocksDelivery: boolean } }[] }) {
  return row.status === 'OPEN' && row.stage === 'DELIVERY_PAYMENT' &&
    row.payments.some(({ payment: p }) => p.kind === 'DELIVERY_PAYMENT' && p.status === 'PAID') &&
    !row.payments.some(({ payment: p }) => p.status !== 'PAID' && (p.blocksDelivery || p.kind === 'DELIVERY_PAYMENT'))
}

export const EXECUTION_ACTIONS = { CONTRACT: '关联合同', READY: '具备提货条件', NOTICE: '已通知供应商', SEND: '确认发货', EXPECT: '更新预计到货', CHECK: '今日无变化' } as const
export const MAX_PAYMENT_LINES = 50

/** 采购到货状态。 */
export const PURCHASE_STATUS_TEXT = { OPEN: '未到货', ARRIVED: '已到货', CANCELLED: '已取消' } as const

/** 采购执行阶段（12 阶段全链路，可自由跳选；仅 QUALIFIED_STORED 计入已到货/齐套）。 */
export const PURCHASE_STAGE_TEXT = {
  PLAN_RECEIVED: '待接单',
  CONTRACT_REVIEW: '合同评审',
  TECH_ALIGNMENT: '技术对接',
  CONTRACT_SIGNED: '合同签订',
  PREPAYMENT: '预付款',
  PRODUCTION: '生产中',
  DELIVERY_PAYMENT: '付款提货',
  SHIPPED: '已发货',
  ARRIVED_UNINSPECTED: '到货未报检',
  ARRIVED_INSPECTING: '到货已报检',
  QUALIFIED_STORED: '合格入库',
  UNQUALIFIED_REWORK: '不合格返修',
} as const

export type PurchaseStageKey = keyof typeof PURCHASE_STAGE_TEXT

export const PURCHASE_STAGE_GROUPS = [
  { key: 'pre', label: '签单前', stages: ['PLAN_RECEIVED', 'CONTRACT_REVIEW', 'TECH_ALIGNMENT', 'CONTRACT_SIGNED'] as PurchaseStageKey[] },
  { key: 'prod', label: '生产发运', stages: ['PREPAYMENT', 'PRODUCTION', 'DELIVERY_PAYMENT', 'SHIPPED'] as PurchaseStageKey[] },
  { key: 'inspect', label: '到货检验', stages: ['ARRIVED_UNINSPECTED', 'ARRIVED_INSPECTING', 'QUALIFIED_STORED', 'UNQUALIFIED_REWORK'] as PurchaseStageKey[] },
] as const

export type PurchaseStageGroupKey = (typeof PURCHASE_STAGE_GROUPS)[number]['key']

export const NEXT_PURCHASE_STAGE: Partial<Record<PurchaseStageKey, PurchaseStageKey>> = {
  PLAN_RECEIVED: 'CONTRACT_REVIEW',
  CONTRACT_REVIEW: 'TECH_ALIGNMENT',
  TECH_ALIGNMENT: 'CONTRACT_SIGNED',
  CONTRACT_SIGNED: 'PREPAYMENT',
  PREPAYMENT: 'PRODUCTION',
  PRODUCTION: 'DELIVERY_PAYMENT',
  DELIVERY_PAYMENT: 'SHIPPED',
  SHIPPED: 'ARRIVED_UNINSPECTED',
  ARRIVED_UNINSPECTED: 'ARRIVED_INSPECTING',
  ARRIVED_INSPECTING: 'QUALIFIED_STORED',
  UNQUALIFIED_REWORK: 'ARRIVED_INSPECTING',
}

/** 采购延误原因。 */
export const DELAY_REASON_TEXT = { PAYMENT: '付款', SUPPLIER: '供应商', DEMAND_CHANGE: '我方需求变化', OTHER: '其他' } as const

/** 付款状态。 */
export const PAYMENT_STATUS_TEXT = { PENDING: '待付', PAID: '已付', ON_HOLD: '暂缓' } as const

/** 付款款项类型（申请付款时联动推进采购阶段）。 */
export const PAYMENT_KIND_TEXT = { PREPAYMENT: '预付款', DELIVERY_PAYMENT: '提货款', OTHER: '其他款项' } as const
export type PaymentKindKey = keyof typeof PAYMENT_KIND_TEXT

/** 进货检验待确认，沿用 incoming_check 的历史编码。 */
export const INCOMING_REVIEW_TEXT = { NO_CANDIDATE: '未匹配', MULTIPLE: '匹配多行' } as const
export type IncomingReason = keyof typeof INCOMING_REVIEW_TEXT
export const needsIncomingReview = (result: string): result is IncomingReason => Object.hasOwn(INCOMING_REVIEW_TEXT, result)
export const INCOMING_ID_LIMIT = 64

/** 延误按较早的约定日计算。日期字段为 YYYY-MM-DD 或其 ISO 序列化值。 */
export function purchaseDeadline(needDate: string, promisedDate: string | null) {
  const need = needDate.slice(0, 10)
  const promise = promisedDate?.slice(0, 10)
  return promise && promise < need ? { day: promise, label: '承诺日' } : { day: need, label: '需求日' }
}

export function purchaseDelayText(row: { needDate: string; promisedDate: string | null; lateDays: number }) {
  if (!row.lateDays) return ''
  return `超${purchaseDeadline(row.needDate, row.promisedDate).label} ${row.lateDays} 天`
}
