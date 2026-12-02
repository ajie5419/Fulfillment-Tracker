/** 发放单类型。 */
export const RELEASE_TYPE_TEXT = { DRAWING: '图纸', CHANGE: '设计变更', PURCHASE_PLAN: '采购计划', PROCESS: '工艺文件' } as const

/** 发放单签收状态。 */
export const RECEIPT_STATUS_TEXT = { PENDING: '待签收', SIGNED: '已签收', REJECTED: '已拒收', CANCELLED: '已作废' } as const
