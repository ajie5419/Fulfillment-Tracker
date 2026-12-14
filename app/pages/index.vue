<script setup lang="ts">
import { showTodoTransfer, WORK_BUCKET_TEXT, factoryTimeText } from '#shared/workbench'
import { ALERT_LEVEL_TEXT } from '#shared/alert-rules'
import { todoLink, hasTodoMenu, toneIcon, type WorkbenchTodo, type Card, type WorkbenchFilter } from '../composables/useWorkbenchFeed'
import { buildNotificationGroups, type NotificationGroup } from '../utils/notification-inbox'

const { data, pending, error: remindersError } = await useReminders()
const { openReminder, openPinned, readAll } = useWorkbenchReminderActions()
const { data: todos, pending: todosPending, error: todosError, refresh: refreshTodos } = await useTodos()
const { data: master } = await useMaster()
const { data: me } = await useMe()

/** Refresh both feeds after business mutations; reading a notification never completes a task. */
async function afterTodo() {
  await Promise.all([refreshTodos(), refreshReminders()])
}
const { sending, openSend, start, finishing, finish, finishPlanTask, confirmPurchaseTech, releaseId, transferring, transferTo, transfer } = useWorkbenchTodoActions({ afterTodo })
const transferIds = ref<string[]>([])
const loadingTargets = ref(false)
async function chooseTransfer(todo: WorkbenchTodo) {
  if (loadingTargets.value) return
  loadingTargets.value = true
  try {
    transferIds.value = await todoTransferIds(todo, master.value.users, me.value?.id)
    if (!transferIds.value.length) return message.warning('没有可转交的人员')
    transferTo.value = undefined
    transferring.value = todo
  } catch (error) {
    message.warning(apiError(error))
  } finally {
    loadingTargets.value = false
  }
}
const todosAvailable = computed(() => !todosError.value && !todosPending.value)
const { allCards, active, counts, cards, groups, filterTo, isNotifications, notificationFilter, selectedWo, selectedAction, workOrders, actionOptions, updateFilter } = useWorkbenchFeed({ todos, reminders: data, todosAvailable })
const loadError = computed(() => isNotifications.value ? remindersError.value : todosError.value)
const loading = computed(() => isNotifications.value ? pending.value : todosPending.value)
const filterOptions = computed(() => [
  { value: 'todo', label: `我的待办 (${todosAvailable.value ? counts.value.todo : '—'})` },
  { value: 'notifications', label: `通知 (${pending.value || remindersError.value ? '—' : counts.value.unread} 未读)` },
])
const filterChips = computed(() => [
  ...(selectedWo.value ? [{ key: 'wo', text: `工单：${selectedWo.value}`, clear: () => updateFilter('wo') }] : []),
  ...(!isNotifications.value && selectedAction.value ? [{ key: 'action', text: `类型：${actionOptions.value.find(a => a.value === selectedAction.value)?.label ?? selectedAction.value}`, clear: () => updateFilter('action') }] : []),
])
async function retryLoad() {
  await Promise.all([refreshTodos(), refreshReminders()])
}
function onCardClick(c: Card) {
  if (c.reminder) return openReminder(c.reminder)
}

// ───── 通知紧凑列表（同源升级去重 + 多人未签收聚合 + 一眼抓重点） ─────
const hideCleared = ref(false)
const reporting = ref(false)
const issueId = ref<string | null>(null)
function onReported(issue: { id: string }) {
  reporting.value = false
  issueId.value = issue.id
  return afterTodo()
}
const notificationGroups = computed(() => {
  const all = buildNotificationGroups(cards.value)
  // 默认「只看未读」视图自动过滤已消除的旧预警；历史视图按开关控制
  const shouldHideCleared = notificationFilter.value === 'unread' || hideCleared.value
  return shouldHideCleared ? all.filter((g) => !g.cleared) : all
})
function levelTone(level: NotificationGroup['level']): 'late' | 'risk' | 'primary' {
  return level === 'RED' ? 'late' : level === 'YELLOW' ? 'risk' : 'primary'
}
async function readGroup(g: NotificationGroup) {
  const unread = g.items.filter((i) => i.card.unread)
  if (!unread.length) return
  await Promise.all(unread.map((i) => readReminder(i.reminder)))
}
async function openGroup(g: NotificationGroup) {
  await readGroup(g)
  if (g.primaryLink) await navigateTo(g.primaryLink)
}
</script>

<template>
  <div class="wb">
    <UiSectionCard icon="inbox" padding="none" :title="isNotifications ? '通知' : '我的待办'" tray>
      <template #extra>
        <a-button v-if="isNotifications && !pending && !remindersError && counts.unread > 0" size="small" @click="readAll">全部标为已读</a-button>
        <a-button v-if="!isNotifications" class="ft-btn-ink" type="primary" size="small" @click="reporting = true">上报异常</a-button>
        <UiRefreshButton :loading="loading" @click="retryLoad" />
      </template>
      <div class="controls">
        <a-segmented class="views" :value="active" :options="filterOptions" @change="(f) => navigateTo(filterTo(f as WorkbenchFilter))" />
        <div class="filters">
          <a-select v-if="!isNotifications" aria-label="任务类型" :value="selectedAction" :options="actionOptions" allow-clear placeholder="全部类型" @change="(v) => updateFilter('action', typeof v === 'string' ? v : undefined)" />
          <a-select aria-label="工单筛选" :value="selectedWo" :options="workOrders" allow-clear show-search option-filter-prop="label" placeholder="全部工单" @change="(v) => updateFilter('wo', typeof v === 'string' ? v : undefined)" />
          <label v-if="isNotifications" class="unread-switch"><a-switch aria-label="只看未读" size="small" :checked="notificationFilter === 'unread'" @change="(checked) => updateFilter('n', checked ? undefined : 'history')" />只看未读</label>
          <label v-if="isNotifications && notificationFilter === 'history'" class="unread-switch"><a-switch v-model:checked="hideCleared" aria-label="隐藏已消除" size="small" />隐藏已消除</label>
        </div>
        <UiFilterChips :items="filterChips" @clear-all="navigateTo({ query: { f: active === 'todo' ? undefined : active, n: notificationFilter === 'unread' ? undefined : notificationFilter } })" />
      </div>
      <div v-if="!remindersError && !pending && data?.pinned.length" class="sync-notices">
        <div v-for="p in data.pinned" :key="p.id" class="sync-notice">
          <UiAlertMark level="late" /><span>{{ p.title }}</span><a-button size="small" @click="openPinned(p)">查看同步</a-button>
        </div>
      </div>
      <a-alert v-if="!isNotifications && remindersError" class="notice-error" type="warning" message="通知加载失败，待办仍可处理。" show-icon>
        <template #action><a-button size="small" @click="refreshReminders()">重试</a-button></template>
      </a-alert>
      <a-spin :spinning="loading">
        <a-result v-if="loadError && !loading" status="error" :title="isNotifications ? '通知加载失败' : '待办加载失败'" :sub-title="apiError(loadError)">
          <template #extra><a-button @click="retryLoad">重试</a-button></template>
        </a-result>
        <template v-else-if="!loading">
          <template v-if="isNotifications">
            <div v-if="!notificationGroups.length" class="empty-box"><a-empty description="没有符合条件的通知" /></div>
            <div v-else class="inbox-feed" role="list" aria-label="通知列表">
              <div
                v-for="g in notificationGroups"
                :key="g.key"
                role="listitem"
                class="nf-row"
                :class="[`nf-${levelTone(g.level)}`, { dim: g.cleared, unread: g.unreadCount > 0 }]"
              >
                <div class="nf-main">
                  <div class="nf-head">
                    <UiStatusTag :tone="g.cleared ? 'none' : levelTone(g.level)">{{ ALERT_LEVEL_TEXT[g.level] }}</UiStatusTag>
                    <button type="button" class="nf-subject" :class="{ unread: g.unreadCount > 0 }" @click="openGroup(g)">{{ g.subject }}</button>
                    <span v-if="g.highlight" class="nf-focus" :class="g.cleared ? 'tone-none' : `tone-${levelTone(g.level)}`">{{ g.highlight }}</span>
                    <UiStatusTag v-if="g.cleared" tone="none">已消除</UiStatusTag>
                    <UiStatusTag v-else-if="g.issueNo" tone="risk">已转异常 {{ g.issueNo }}</UiStatusTag>
                  </div>
                  <div class="nf-meta">
                    <WoLink v-if="g.wo" :no="g.wo" />
                    <span class="nf-rule">{{ g.ruleText }}</span>
                    <span v-if="g.detail" class="nf-detail">{{ g.detail }}</span>
                    <span v-else-if="g.hint" class="nf-detail">{{ g.hint }}</span>
                    <span class="nf-time">{{ factoryTimeText(g.createdAt) }}</span>
                  </div>
                  <div v-if="g.items.length > 1 && g.items.some((i) => i.nodeLabel)" class="nf-chips">
                    <button
                      v-for="item in g.items"
                      :key="item.reminder.id"
                      type="button"
                      class="nf-chip"
                      @click="onCardClick(item.card)"
                    >
                      <span>{{ item.nodeLabel ?? item.shortTitle }}</span>
                      <span v-if="item.planDate" class="nf-chip-date">{{ item.planDate }}</span>
                    </button>
                  </div>
                </div>
                <div class="nf-actions">
                  <a-button v-if="g.unreadCount > 0" size="small" @click="readGroup(g)">标为已读</a-button>
                  <a-button v-if="g.primaryLink" type="primary" class="ft-btn-ink" size="small" @click="openGroup(g)">去处理 →</a-button>
                </div>
              </div>
            </div>
          </template>
          <template v-else>
            <div v-if="!groups.length" class="empty-box"><a-empty :description="active !== 'todo' || filterChips.length ? '没有符合条件的待办' : '暂无待处理事项'" /></div>
            <section v-for="g in groups" :key="g.bucket" class="group">
              <h3 class="group-title">{{ WORK_BUCKET_TEXT[g.bucket] }} <span>{{ g.items.length }}</span></h3>
              <div class="feed-rows">
                <UiListItem v-for="c in g.items" :key="c.key" compact :tone="c.tone === 'normal' ? 'none' : c.tone" :icon="toneIcon(c.tone)">
                  <template #title>{{ c.title }} <span v-if="c.todo?.step?.held" class="muted">等待变更确认</span></template>
                  <template #meta><WoLink v-if="c.wo" :no="c.wo" /><span v-else>未关联工单</span></template>
                  <template #desc>
                    <details v-if="c.todo?.suggestion || c.alerts.length" class="task-details">
                      <summary><span v-if="c.alerts.length" :class="{ late: c.alerts.some(r => r.level === 'RED') }">{{ c.alerts.length }} 条预警 · </span>处理说明</summary>
                      <p v-if="c.todo?.suggestion">{{ c.todo.suggestion }}</p>
                      <div v-for="r in c.alerts" :key="r.id" class="linked-alert">
                        <span>{{ ALERT_LEVEL_TEXT[r.level] }} · {{ r.title }}</span>
                        <a-button size="small" @click="openReminder(r)">{{ r.link ? '查看预警' : '标为已读' }}</a-button>
                      </div>
                    </details>
                  </template>
                  <template #extra>
                    <span class="due" :class="{ late: c.bucket === 'OVERDUE' }">{{ c.dueDay ? `${c.bucket === 'OVERDUE' ? '逾期 · ' : '截止 '}${c.dueDay}` : '未定截止日' }}</span>
                    <div v-if="c.todo" class="ops">
                      <a-button v-if="c.todo.action === 'CONFIRM_TECH_AGREEMENT' && c.todo.purchaseTech" size="small" type="primary" class="ft-btn-ink" @click="confirmPurchaseTech(c.todo)">确认技术协议</a-button>
                      <a-button v-else-if="c.todo.refType === 'issue'" size="small" @click="issueId = c.todo.refId">{{ c.todo.actionText }}</a-button>
                      <a-button v-else-if="c.todo.link" size="small" @click="navigateTo(c.todo.link)">去处理</a-button>
                      <a-button v-else-if="c.todo.action === 'ARRANGE_SEND' && c.todo.step" size="small" @click="openSend(c.todo)">登记发出</a-button>
                      <a-button v-else-if="c.todo.action === 'ARRANGE_START' && c.todo.step" size="small" @click="start(c.todo)">开工</a-button>
                      <template v-else-if="c.todo.action === 'READY_TO_START' && c.todo.step && c.todo.step.status === 'PENDING'">
                        <a-button v-if="c.todo.step.mode === 'EXTERNAL_OUTSOURCE'" size="small" @click="openSend(c.todo)">登记发出</a-button>
                        <a-button v-else size="small" @click="start(c.todo)">开工</a-button>
                      </template>
                      <a-button v-else-if="c.todo.action === 'SIGN_RELEASE' && c.todo.release" size="small" @click="releaseId = c.todo.release.id">查看并签收</a-button>
                      <a-button v-else-if="c.todo.action === 'CONFIRM_CHANGE' && c.todo.release" size="small" @click="releaseId = c.todo.release.id">确认变更影响</a-button>
                      <a-button v-else-if="c.todo.action === 'CONFIRM_PLAN_NODE' && c.todo.plan" size="small" @click="navigateTo(c.todo.plan.link)">去接收</a-button>
                      <a-button v-else-if="c.todo.action === 'DO_PLAN_TASK' && c.todo.planTask" size="small" @click="finishPlanTask(c.todo)">完成</a-button>
                      <a-dropdown v-if="hasTodoMenu(c.todo)" :trigger="['click']">
                        <a-button size="small" aria-label="更多任务操作">更多</a-button>
                        <template #overlay>
                          <a-menu>
                            <a-menu-item v-if="todoLink(c.todo)" key="view" @click="navigateTo(todoLink(c.todo) ?? '/')">查看详情</a-menu-item>
                            <a-menu-item v-if="c.todo.step && (c.todo.action === 'ARRANGE_START' || (c.todo.action === 'READY_TO_START' && c.todo.step.status === 'PENDING' && c.todo.step.mode !== 'EXTERNAL_OUTSOURCE'))" key="finish" @click="finish(c.todo)">登记完工</a-menu-item>
                            <a-menu-item v-if="showTodoTransfer(c.todo)" key="transfer" @click="chooseTransfer(c.todo)">转交</a-menu-item>
                          </a-menu>
                        </template>
                      </a-dropdown>
                    </div>
                  </template>
                </UiListItem>
              </div>
            </section>
          </template>
        </template>
      </a-spin>
    </UiSectionCard>
    <IssueReportModal v-if="reporting" :open="reporting" :work-order-number="selectedWo" @close="reporting = false" @done="onReported" />
    <IssueDrawer v-if="issueId" :id="issueId" @close="issueId = null" @changed="afterTodo()" />
    <SendStepModal :step="sending" @close="sending = null" @done="sending = null; afterTodo()" />
    <FinishStepModal :step="finishing" @close="finishing = null" @done="finishing = null; afterTodo()" />
    <ReleaseDrawer :id="releaseId" @close="releaseId = null" @changed="afterTodo()" />
    <a-modal :open="!!transferring" title="转交待办" ok-text="转交" @ok="transfer" @cancel="transferring = null">
      <p>{{ transferring?.title }}</p>
      <a-select v-model:value="transferTo" style="width: 100%" placeholder="选择转交给谁" show-search option-filter-prop="label" :options="master.users.filter((u) => transferIds.includes(u.id)).map((u) => ({ value: u.id, label: `${u.name}（${u.department}）` }))" />
    </a-modal>
  </div>
</template>

<style scoped>
.wb { display: flex; flex-direction: column; gap: 16px; }
.controls { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; padding: 4px 20px 16px; }
.controls :deep(.ft-chips) { flex-basis: 100%; margin-bottom: 0; }
.views { flex-shrink: 0; max-width: 100%; }
.filters { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; max-width: 100%; }
.filters :deep(.ant-select) { width: 180px; max-width: 100%; }
.unread-switch { display: inline-flex; align-items: center; gap: 6px; color: var(--ft-text-2); font-size: 12px; white-space: nowrap; cursor: pointer; }
.muted, .notification-hint { color: var(--ft-text-2); font-size: 12px; }
.notification-hint { margin: 12px 20px; }
.sync-notices, .notice-error { margin: 0 20px 12px; }
.sync-notice { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--ft-late-text); }
.sync-notice > span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.empty-box { padding: 24px 20px; }
.group-title { margin: 0; padding: 8px 20px; background: var(--ft-fill); border-block: 1px solid var(--ft-border); font-size: 13px; color: var(--ft-text-2); }
.group-title span { margin-left: 8px; font-weight: 400; }
.feed-rows { padding: 0; }
.feed-rows :deep(.ft-li) { padding-inline: 20px; }
.feed-rows :deep(.title), .task-details { overflow-wrap: anywhere; }
.feed-rows :deep(.extra) { gap: 24px; }
.due { min-width: 145px; text-align: right; color: var(--ft-text-2); }
.late { color: var(--ft-late-text); }
.ops { display: flex; justify-content: flex-end; gap: 8px; white-space: nowrap; }
.task-details { color: var(--ft-text-2); font-size: 12px; }
.task-details summary { cursor: pointer; width: fit-content; }
.task-details p { margin: 8px 0; }
.linked-alert { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
.linked-alert span { flex: 1; min-width: 0; }
.inbox-feed { display: flex; flex-direction: column; gap: 8px; padding: 0 16px 16px; }
.nf-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 16px; background: var(--card-surface-bg); border: 1px solid var(--card-hairline); border-left: 3px solid var(--ft-border); border-radius: var(--card-radius-inner); transition: border-color 0.12s, background-color 0.12s; }
.nf-row:hover { border-color: var(--ft-border-hover); background: var(--ft-fill); }
.nf-row.nf-late { border-left-color: var(--ft-late); }
.nf-row.nf-risk { border-left-color: var(--ft-risk); }
.nf-row.nf-primary { border-left-color: var(--ft-primary); }
.nf-row.dim { opacity: 0.62; border-left-color: var(--ft-border); }
.nf-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.nf-head { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.nf-subject { padding: 0; border: 0; background: none; color: var(--ft-text); font-size: 14px; font-weight: 500; line-height: 1.4; text-align: left; cursor: pointer; }
.nf-subject.unread { font-weight: 600; }
.nf-subject:hover { color: var(--ft-primary); }
.nf-focus { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 6px; font-size: 12.5px; font-weight: 600; font-variant-numeric: tabular-nums; }
.tone-late { background: var(--ft-late-bg); color: var(--ft-late-text); }
.tone-risk { background: var(--ft-risk-bg); color: var(--ft-risk-text); }
.tone-primary { background: var(--ft-primary-bg); color: var(--ft-primary-text); }
.tone-none { background: var(--ft-fill); color: var(--ft-text-3); }
.nf-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 12px; color: var(--ft-text-2); font-variant-numeric: tabular-nums; }
.nf-rule { color: var(--ft-text-3); }
.nf-detail { color: var(--ft-text-2); }
.nf-time { color: var(--ft-text-3); }
.nf-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 2px; }
.nf-chip { display: inline-flex; align-items: center; gap: 6px; padding: 3px 9px; border-radius: 6px; border: 1px solid var(--card-hairline); background: var(--ft-fill); color: var(--ft-text); font-size: 12px; cursor: pointer; transition: border-color 0.12s; }
.nf-chip:hover { border-color: var(--ft-border-hover); }
.nf-chip-date { color: var(--ft-text-3); font-variant-numeric: tabular-nums; }
.nf-actions { display: flex; align-items: center; gap: 8px; flex: none; }
.due, .views, .group-title, .feed-rows :deep(.meta) { font-variant-numeric: tabular-nums; }
.nf-subject:focus-visible, summary:focus-visible, .nf-chip:focus-visible { outline: 2px solid var(--ft-primary); outline-offset: 2px; }
@media (max-width: 960px) {
  .nf-row { flex-direction: column; align-items: stretch; gap: 10px; }
  .nf-actions { justify-content: flex-end; }
}
@media (max-width: 767px) {
  .controls { padding-inline: 12px; }
  .views { flex-basis: 100%; font-size: 12px; }
  .views :deep(.ant-segmented-item-label) { padding-inline: 7px; }
  .filters { flex: 1; min-width: 0; }
  .filters :deep(.ant-select) { flex: 1; min-width: 120px; }
  .feed-rows :deep(.ft-li) { flex-wrap: wrap; padding-inline: 12px; }
  .feed-rows :deep(.extra) { width: 100%; padding-left: 46px; justify-content: space-between; flex-wrap: wrap; gap: 8px; white-space: normal; }
  .due { min-width: 0; text-align: left; }
  .ops { flex-shrink: 0; }
  .group-title { padding-inline: 12px; }
}
@media (max-width: 480px) {
  .views :deep(.ant-segmented-group) { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .due { width: 100%; }
  .ops { margin-left: auto; }
}
</style>
