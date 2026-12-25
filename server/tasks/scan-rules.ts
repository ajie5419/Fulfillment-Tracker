import { remindBoardFollows } from '../services/plan/follow-record'
import { scanCoordinationReminders } from '../services/projects/coordination'
import { observeTask } from '../observability/task'
import { logEvent } from '../observability/logger'
import { generateDailyDigest } from '../services/alerts/digest'
import { scanRules } from '../services/alerts/scan'
import { syncNonconforming } from '../services/issues/nonconforming'

/** 一步失败不影响后面的步骤，失败的下一轮自动重跑 */
async function step<T>(name: string, fn: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await fn()
  } catch (err) {
    logEvent('error', 'scan.step.failed', { module: name }, err)
    return { error: String((err as Error)?.message ?? err) }
  }
}

/**
 * 预警扫描（技术选型第 5 节），由 nuxt.config 的 scheduledTasks 每 15 分钟触发：
 * 1. QMS 不合格转异常（兜底：sync-qms 每轮同步后已做；先做，步骤先变"有异常"，W2 就不会对它的下一道计时）；
 * 2. W1–W6 扫描（W1–W3 红色自动转异常）；
 * 3. 项目跟进到期提醒；
 * 4. 每日汇总：工厂时区 07:30 以后、今天还没生成的补上（与服务器时区无关）。
 */
export default defineTask({
  meta: { name: 'scan-rules', description: 'QMS 不合格转异常；执行 W1–W6；项目跟进提醒；生成每日汇总' },
  async run() {
    return observeTask('scan-rules', async () => {
      const nonconforming = await step('QMS 不合格转异常', syncNonconforming)
      const result = await step('预警扫描', () => scanRules())
      const follows = await step('项目跟进提醒', () => remindBoardFollows())
      const coordination = await step('项目卡滞督办提醒', async () => ({ count: await scanCoordinationReminders() }))
      const digest = await step('每日汇总', () => generateDailyDigest({ adminIds: adminIds() }))
      const incomplete = [nonconforming, result, follows, coordination, digest].some(x => 'error' in x)
      logEvent(incomplete ? 'warn' : 'info', 'scan.result', { resultCode: incomplete ? 'partial-failure' : 'completed' })
      return { result: { nonconforming, scan: result, follows, coordination, digest } }
    })
  },
})
