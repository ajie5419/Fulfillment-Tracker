/**
 * 角色与操作权限（权限方案 R13 第二、三节）。角色固定，规则写死在这里，不做可配置的权限矩阵。
 * 纯函数，不碰数据库，便于单测；角色上下文由 server/utils/auth.ts 的 getRoleContext 按请求算一次。
 *
 * Department membership includes heads whose stored department identity matches the business code.
 * 可见范围（resolveScope）不在这里，规则不变。
 */
import type { NotifyRoleKind } from '@prisma/client'
import type { RELEASE_TYPE_TEXT } from '../../../shared/releases'
import { type BusinessDept } from './departments'
import { isProjectManagerOf, isObjectOwner, leadsTeam as leadsTeamIds } from '../../../shared/permissions'
export { leaderTeamOfStep } from '../../../shared/permissions'

export interface RoleContext {
  signers?: { plannerId: string; leaderId: string } | null
  userId: string
  isAdmin: boolean
  /** 通知角色（设置页"人员与角色"） */
  roles: NotifyRoleKind[]
  /** 担任负责人的部门（notify_role.department） */
  deptHeadOf: string[]
  /** 本人 QMS 部门换算出的业务部门（没对上的为 null，算"其他"） */
  businessDept: BusinessDept | null
  /** 担任项目经理的工单 */
  pmOf: Set<string>
  /** 担任班组长的班组（qms_supplier kind = TEAM 的 ID，设置页"班组长"维护）；不传 = 不是班组长 */
  leadOf?: string[]
}

const has = (ctx: RoleContext, role: NotifyRoleKind) => ctx.roles.includes(role)

/** 是该业务部门的人：本人业务部门是它，或是它的部门负责人 */
export function inDept(ctx: RoleContext, dept: BusinessDept): boolean {
  return ctx.businessDept === dept || ctx.deptHeadOf.includes(dept)
}

/** 领导、项目部负责人、管理员：看全部菜单、领导总览 */
export function isLeaderLike(ctx: RoleContext): boolean {
  return ctx.isAdmin || has(ctx, 'LEADER') || has(ctx, 'PROJECT_DEPT_HEAD')
}

export const canCompilePlan = (ctx:RoleContext) => ctx.signers ? ctx.signers.plannerId === ctx.userId : ctx.isAdmin || inDept(ctx,'PROJECT')

const isPM = (ctx: RoleContext, wo: string | null | undefined) => isProjectManagerOf(ctx.pmOf, wo)

/** 是这个班组的班组长 */
export const leadsTeam = (ctx: Pick<RoleContext, 'leadOf'>, teamId: string | null | undefined) => leadsTeamIds(ctx.leadOf, teamId)

// ───────────── 操作（第三节 ★ 行）─────────────

/**
 * drawing：建/改/删设计任务、录/撤客户确认 —— 技术部、管理员
 * processDoc：改设计任务（部件）的料单状态、工艺状态（工艺模块 10-27）—— 工艺部、管理员；其他人只读
 * release：建发放单 —— 技术部、工艺部（只能发"工艺文件"）、管理员（作废仍限发放人或管理员，在发放服务里判断）
 * purchase：建/改/删采购行、Excel 导入、手工标到货/撤销 —— 采购部、该工单项目经理、管理员
 * payment：提付款申请 —— 采购部、该工单项目经理、管理员
 * route：建/改/删工件和工序、调工序顺序、导入 BOM、套模板/复制路线、处理/忽略待确认匹配 —— 生产部、工艺部（定工艺路线）、外协专员、该工单项目经理、管理员
 * stepAction：开工/完工/发出 —— 生产部、外协专员、该工序责任人、管理员；
 *   班组长（生产管理重设计第二批）：本班组的自制工序可以开工、完工、报工（target.teamId 只在这几种操作、且是自制工序时由接口层传入）
 *
 * 总计划（R14，总计划设计第 8 节）：
 * plan：建/改/发布总计划、调整日期、增删节点 —— 该工单项目经理、项目部（含项目部负责人）、管理员
 * planTemplate：维护总计划模板 —— 项目部负责人、管理员
 * teamLeader：设置班组长（设置页"班组长"）—— 生产部、管理员
 * planConfirm：确认/退回节点 —— 该节点责任部门负责人、管理员（项目部的节点：项目部负责人也算）；手里有这条确认待办的人（转交来的）由服务层另外放行
 * planNodeDone：手动标记节点完成 / 撤销 —— 该节点责任部门的人、该工单项目经理、管理员
 * planTask：在节点下分解"其他任务"（建 / 改 / 删 / 标完成）—— 该节点责任部门的人、该工单项目经理、项目部（含项目部负责人）、管理员；
 *   任务负责人本人可以标完成 / 撤销（接口层另外放行）
 *
 * 工单（履约新建工单 10-27，写入 QMS 工单库）：
 * workOrder：新建 / 修改 / 取消工单 —— 项目部（含项目部负责人）、管理员；其他人（含该工单项目经理）只读。
 *   设置页"设项目经理"（PUT /api/settings/work-orders/:wo）仍只限管理员，不走这里
 */
export type Operation =
  | 'purchasePlan'
  | 'purchasePlanConvert'
  | 'drawing'
  | 'processDoc'
  | 'release'
  | 'purchase'
  | 'payment'
  | 'route'
  | 'stepAction'
  | 'plan'
  | 'planTemplate'
  | 'teamLeader'
  | 'planConfirm'
  | 'planNodeDone'
  | 'planTask'
  | 'workOrder'

export interface OperationTarget {
  /** 所属工单（判断"该工单项目经理"） */
  workOrderNumber?: string | null
  /** 也算项目经理的其他工单（如报检关联了多个工单） */
  workOrderNumbers?: (string | null | undefined)[]
  /** 工序责任人（stepAction） */
  ownerId?: string | null
  /** 工序所属班组（stepAction）：只有自制工序的开工、完工、报工才传，班组长据此放行 */
  teamId?: string | null
  /** 总计划节点的责任部门（planConfirm、planNodeDone、planTask） */
  dept?: BusinessDept | null
  /** 发放单类型（release）：工艺部只能发工艺文件；不传时只看能不能发放 */
  releaseType?: keyof typeof RELEASE_TYPE_TEXT
}

export const OPERATION_DENIED: Record<Operation, string> = {
  purchasePlan: '只有技术部或管理员可以编辑、下发、撤回采购计划',
  purchasePlanConvert: '只有采购部负责人或管理员可以分配采购任务',
  drawing: '只有技术部或管理员可以编辑设计任务',
  processDoc: '只有工艺部或管理员可以修改料单、工艺状态',
  release: '只有技术部、管理员可以发放图纸和设计变更；工艺部可以发放工艺文件',
  purchase: '只有采购部、该工单项目经理或管理员可以修改采购行或登记到货',
  payment: '只有采购部、该工单项目经理或管理员可以提付款申请',
  route: '只有生产部、工艺部、外协专员、该工单项目经理或管理员可以修改工件和工序',
  stepAction: '只有生产部、外协专员、该工序责任人、本班组班组长（自制工序的开工、完工、报工）或管理员可以登记开工、完工、发出、返厂',
  plan: '只有该工单项目经理、项目部或管理员可以编辑、发布总计划',
  planTemplate: '只有项目部负责人或管理员可以维护总计划模板',
  teamLeader: '只有生产部或管理员可以设置班组长',
  planConfirm: '只有该节点责任部门的负责人或管理员可以接收、退回计划节点',
  planNodeDone: '只有该节点责任部门的人、该工单项目经理或管理员可以标记节点完成',
  planTask: '只有该节点责任部门的人、该工单项目经理、项目部或管理员可以分解这个节点',
  workOrder: '只有项目部或管理员可以新建、修改、取消工单',
}

export function canOperate(ctx: RoleContext, op: Operation, target: OperationTarget = {}): boolean {
  if (ctx.isAdmin) return true
  const pm = isPM(ctx, target.workOrderNumber) || (target.workOrderNumbers ?? []).some((wo) => isPM(ctx, wo))
  const outsource = has(ctx, 'OUTSOURCE_COORDINATOR')
  switch (op) {
    case 'purchasePlan':
      return inDept(ctx, 'TECH')
    case 'purchasePlanConvert':
      return isDeptHead(ctx, 'PURCHASE')
    case 'drawing':
      return inDept(ctx, 'TECH')
    case 'processDoc':
      return inDept(ctx, 'PROCESS')
    case 'release':
      return inDept(ctx, 'TECH') || (inDept(ctx, 'PROCESS') && (!target.releaseType || target.releaseType === 'PROCESS'))
    case 'purchase':
    case 'payment':
      return inDept(ctx, 'PURCHASE') || pm
    case 'route':
      return inDept(ctx, 'PRODUCTION') || inDept(ctx, 'PROCESS') || outsource || pm
    case 'stepAction':
      return inDept(ctx, 'PRODUCTION') || outsource || isObjectOwner(ctx.userId, target.ownerId) || leadsTeam(ctx, target.teamId)
    case 'plan':
      return ctx.signers ? canCompilePlan(ctx) : pm || inDept(ctx, 'PROJECT') || has(ctx, 'PROJECT_DEPT_HEAD')
    case 'planTemplate':
      return isProjectHead(ctx)
    case 'teamLeader':
      return inDept(ctx, 'PRODUCTION')
    case 'planConfirm':
      return !!target.dept && isDeptHead(ctx, target.dept)
    case 'planNodeDone':
      return pm || (!!target.dept && inDept(ctx, target.dept))
    case 'planTask':
      return pm || inDept(ctx, 'PROJECT') || has(ctx, 'PROJECT_DEPT_HEAD') || (!!target.dept && inDept(ctx, target.dept))
    case 'workOrder':
      return inDept(ctx, 'PROJECT') || has(ctx, 'PROJECT_DEPT_HEAD')
  }
}

/** 项目部负责人：通知角色"项目部负责人"，或部门负责人且部门是项目部 */
const isProjectHead = (ctx: RoleContext) => has(ctx, 'PROJECT_DEPT_HEAD') || ctx.deptHeadOf.includes('PROJECT')

/** 某业务部门的负责人（项目部另含"项目部负责人"角色） */
export function isDeptHead(ctx: RoleContext, dept: BusinessDept): boolean {
  return ctx.deptHeadOf.includes(dept) || (dept === 'PROJECT' && has(ctx, 'PROJECT_DEPT_HEAD'))
}

/** 财务：通知角色"财务"，或业务部门是财务部的人 */
const isFinance = (ctx: RoleContext) => has(ctx, 'FINANCE') || inDept(ctx, 'FINANCE')

/** 付款金额可见：财务、采购部、领导、项目部负责人、管理员、该工单项目经理 */
export function canSeeAmount(ctx: RoleContext, workOrderNumber: string | null | undefined): boolean {
  return isLeaderLike(ctx) || isFinance(ctx) || inDept(ctx, 'PURCHASE') || isPM(ctx, workOrderNumber)
}

/** 手机端"发出"页签：生产部、外协专员、管理员 */
export function canSeeMobileSend(ctx: RoleContext): boolean {
  return ctx.isAdmin || inDept(ctx, 'PRODUCTION') || has(ctx, 'OUTSOURCE_COORDINATOR')
}

/** 领导总览：领导、项目部负责人、管理员 */
export const canSeeOverview = isLeaderLike

// ───────────── 电脑端菜单（第二节）─────────────

/**
 * 菜单分区（"每日"组人人都有，不在这里）：
 *   tech = 设计任务 + 发放签收；process = 工艺（料单、工艺状态）；purchase = 采购到货 + 付款申请；production = 齐套 + 生产调度 + 工序编排 + 外协（含待确认匹配）；
 *   kitting = 齐套；releases = 发放签收；payments = 付款申请；overview = 领导总览。
 * 页面本身不拦，只是不在菜单里显示（从提醒链接点进去仍能只读查看）。
 */
export type MenuSection = 'overview' | 'deptPlan' | 'tech' | 'process' | 'purchase' | 'production' | 'kitting' | 'releases' | 'payments'

/** 多角色取并集；返回固定顺序，便于比较 */
export function menuSections(ctx: RoleContext): MenuSection[] {
  const out = new Set<MenuSection>()
  const all = () => ['tech', 'process', 'purchase', 'production'].forEach((s) => out.add(s as MenuSection))
  if (isLeaderLike(ctx)) {
    out.add('overview')
    all()
  }
  // 部门计划（10-23）：有业务部门（或是某部门负责人）的人接收、分解本部门节点；领导类可切换看各部门
  if (isLeaderLike(ctx) || ctx.businessDept || ctx.deptHeadOf.length) out.add('deptPlan')
  if (ctx.pmOf.size) all()
  if (inDept(ctx, 'TECH')) {
    out.add('tech')
    // 工艺（料单、工艺状态）：技术部看图纸发出后工艺跟上没有
    out.add('process')
  }
  if (inDept(ctx, 'PURCHASE')) {
    out.add('purchase')
    out.add('kitting')
  }
  if (inDept(ctx, 'PRODUCTION') || has(ctx, 'OUTSOURCE_COORDINATOR')) {
    out.add('production')
    out.add('releases')
  }
  // 工艺（料单、工艺状态）：生产部看料单下发没有（下料车间按料单下料）
  if (inDept(ctx, 'PRODUCTION')) out.add('process')
  // 工艺部：工序编排（定工序链）、发放签收（下发工艺文件）；生产调度、外协可看
  if (inDept(ctx, 'PROCESS')) {
    out.add('process')
    out.add('production')
    out.add('releases')
  }
  if (inDept(ctx, 'QUALITY')) out.add('production')
  // 班组长（生产管理重设计第二批）：看生产调度、工序编排、外协（本班组的活在生产调度里登记）
  if (ctx.leadOf?.length) out.add('production')
  if (isFinance(ctx)) out.add('payments')
  const order: MenuSection[] = ['overview', 'deptPlan', 'tech', 'process', 'purchase', 'production', 'kitting', 'releases', 'payments']
  return order.filter((s) => out.has(s))
}

/** 给前端的权限标志（不含"该工单项目经理""该工序责任人"这类按对象判断的部分，前端用 pmOf / 本人 ID 补上；后端仍是最终判断） */
export function permissionFlags(ctx: RoleContext) {
  return {
    purchasePlan: canOperate(ctx, 'purchasePlan'),
    purchasePlanConvert: canOperate(ctx, 'purchasePlanConvert'),
    drawing: canOperate(ctx, 'drawing'),
    /** 改料单、工艺状态（工艺部、管理员） */
    processDoc: canOperate(ctx, 'processDoc'),
    release: canOperate(ctx, 'release'),
    /** 只能发工艺文件（工艺部，不是技术部、管理员） */
    releaseProcessOnly: canOperate(ctx, 'release') && !canOperate(ctx, 'release', { releaseType: 'DRAWING' }),
    purchase: canOperate(ctx, 'purchase'),
    payment: canOperate(ctx, 'payment'),
    route: canOperate(ctx, 'route'),
    stepAction: canOperate(ctx, 'stepAction'),
    seeAmount: canSeeAmount(ctx, null),
    mobileSend: canSeeMobileSend(ctx),
    overview: canSeeOverview(ctx),
    /** 总计划：项目部、管理员（该工单项目经理由前端用 pmOf 补上） */
    plan: canOperate(ctx, 'plan'),
    planTemplate: canOperate(ctx, 'planTemplate'),
    /** 设置班组长（生产部、管理员） */
    teamLeader: canOperate(ctx, 'teamLeader'),
    /** 新建 / 修改 / 取消工单（项目部、项目部负责人、管理员；项目经理不算） */
    workOrder: canOperate(ctx, 'workOrder'),
  }
}
