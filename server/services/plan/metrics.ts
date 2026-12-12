import { planDisplayState, summarizePlanProgress, type PlanProgressNode } from '../../../shared/plan'
import { hasPlanRisk, isDeliveryLate } from '../../../shared/status'
import type { NodeEstimate } from './estimate-types'
import type { PlanData } from './types'

function progressSample(e: NodeEstimate): PlanProgressNode {
  return {
    childCount: e.children.length,
    taskCount: e.taskCount,
    done: e.done,
    source: e.source,
    upstream: e.upstream,
    dateConflict: e.dateConflict,
  }
}

/** 项目计划与总览目录按同一次预测判定工单范围。关闭的工单可查历史，不进风险和拖期筛选。 */
export function planMetrics(plan: PlanData | undefined, closed = false) {
  const status = planDisplayState(plan?.status, plan?.nodes.length ?? 0)
  const published = status === 'PUBLISHED'
  const { counts, total, done, delayed } = summarizePlanProgress(plan?.forecast.nodes.map(progressSample) ?? [], published)
  const dateConflicts = plan?.forecast.dateConflicts ?? []
  const review = published && dateConflicts.length > 0
  const delayDays = published && !review ? (plan?.forecast.deliveryDelayDays ?? null) : null
  const sourceNodes = counts.SOURCE
  const upstreamNodes = counts.UPSTREAM
  return {
    counts, published, dateConflicts,
    metrics: {
      status, nodeCount: total, doneNodes: done,
      sourceNodes, upstreamNodes, delayedNodes: delayed, reviewNodes: counts.REVIEW,
      delayDays, review,
      expectedDelivery: published && !review ? (plan?.forecast.expectedDelivery ?? null) : null,
      late: !closed && isDeliveryLate(delayDays),
      risk: !closed && published && hasPlanRisk({ delayDays, dateConflicts, delayedPlanNodes: sourceNodes, upstreamNodes }),
    },
  }
}
