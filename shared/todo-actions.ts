/** Stable persisted action codes. Display labels may change without migrating todos. */
export const ARRANGE_SEND = 'ARRANGE_SEND'
export const ARRANGE_START = 'ARRANGE_START'
export const SIGN_RELEASE = 'SIGN_RELEASE'
export const CONFIRM_CHANGE = 'CONFIRM_CHANGE'
export const READY_TO_START = 'READY_TO_START'
export const CONFIRM_PLAN_NODE = 'CONFIRM_PLAN_NODE'
export const DO_PLAN_TASK = 'DO_PLAN_TASK'
export const PURCHASE_PLAN_ISSUED = 'PURCHASE_PLAN_ISSUED'
export const DO_DESIGN_TASK = 'DO_DESIGN_TASK'
export const CONFIRM_TECH_AGREEMENT = 'CONFIRM_TECH_AGREEMENT'
export const VERIFY_ISSUE = 'VERIFY_ISSUE'
export const ACCEPT_ISSUE = 'ACCEPT_ISSUE'
export const RESOLVE_ISSUE = 'RESOLVE_ISSUE'

export const HANDOFF_TEXT = {
  BUY_ISSUE: '下发采购计划',
  BUY_ASSIGN: '分配采购员',
  BUY_CONTRACT: '落实采购合同',
  BUY_CHECK: '更新到货进度',
  PICKUP_CHECK: '核实提货条件',
  PICKUP_REQUEST: '核实提货款申请',
  PAY_CONFIRM: '核实实际付款',
  SEND_NOTICE: '通知供应商发货',
  SEND_FOLLOW: '跟踪供应商发货',
  SEND_ESCALATE: '督办已付未发',
  TRACK_TRANSIT: '跟踪在途物料',
  CHECK_RECEIPT: '跟进到货检验',
  FIX_RECEIPT: '跟进不合格处理',
  KIT_CHECK: '核实生产齐套',
  BUILD_BATCH: '安排组装',
  TEST_BATCH: '登记调试',
  INSPECT_BATCH: '核实出厂检验',
  SHIP_BATCH: '安排装车离厂',
  SITE_FOLLOW: '跟进现场交付',
  ACCEPT_BATCH: '跟进客户验收',
} as const
export type HandoffAction = keyof typeof HANDOFF_TEXT

export const TODO_ACTION_TEXT = {
  ...HANDOFF_TEXT,
  [ARRANGE_SEND]: '安排发出',
  [ARRANGE_START]: '安排开工',
  [SIGN_RELEASE]: '签收',
  [CONFIRM_CHANGE]: '确认变更影响',
  [READY_TO_START]: '可以开工',
  [CONFIRM_PLAN_NODE]: '接收计划节点',
  [DO_PLAN_TASK]: '完成部门任务',
  [PURCHASE_PLAN_ISSUED]: '执行采购计划',
  [DO_DESIGN_TASK]: '完成设计任务',
  [CONFIRM_TECH_AGREEMENT]: '确认技术协议',
  [VERIFY_ISSUE]: '确认异常',
  [ACCEPT_ISSUE]: '受理异常',
  [RESOLVE_ISSUE]: '处理异常',
} as const
export type TodoAction = keyof typeof TODO_ACTION_TEXT
export const isTodoAction = (action: string): action is TodoAction => Object.hasOwn(TODO_ACTION_TEXT, action)
export const todoActionText = (action: string) => isTodoAction(action) ? TODO_ACTION_TEXT[action] : action
