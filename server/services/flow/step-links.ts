import type { AlertLevel } from '@prisma/client'
import { stepLinkTab, type StepStatus } from '../../../shared/production'

/**
 * 工序预警的电脑端地址（生产管理重设计第一批）：在外 → 外协页"在外"；其余 → 生产调度，页签按状态和预警级别先猜一个（stepLinkTab），
 * 都带 ?step=：页面找到这道工序后切到它实际所在的页签并标出来（如待开工但缺料 / 等变更的在"卡住"），找不到时提示。都带工单筛选。
 */
export function stepPcLink(step: { id: string; status: string; mode: string }, wo: string, level?: AlertLevel | null): string {
  const id = encodeURIComponent(step.id)
  if (step.status === 'OUT') return `/outsource?tab=out&wo=${wo}&step=${id}`
  return `/production?tab=${stepLinkTab(step.status as StepStatus, level)}&wo=${wo}&step=${id}`
}

/**
 * 工序预警的手机端地址：厂外待发出 → 发出登记；其余待开工 → 生产"能开工"；在外 → 生产"在外"；加工中 → 生产"在做"。
 * 都带 stepId：页面切到这道工序实际所在的分段并定位，不在手机分段里（卡住、完成）时提示。
 */
export function stepMobileLink(step: { id: string; status: string; mode: string }, wo: string): string | null {
  const id = encodeURIComponent(step.id)
  if (step.status === 'PENDING' && step.mode === 'EXTERNAL_OUTSOURCE') return `/m/send?stepId=${id}`
  if (step.status === 'PENDING') return `/m/work?seg=ready&wo=${wo}&stepId=${id}`
  if (step.status === 'OUT') return `/m/work?seg=out&wo=${wo}&stepId=${id}`
  if (step.status === 'IN_PROGRESS') return `/m/work?seg=working&wo=${wo}&stepId=${id}`
  return null
}
