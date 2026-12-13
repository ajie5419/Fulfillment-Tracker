<script setup lang="ts">
import { MCard, UiListItem } from '#components'
import { ISSUE_STATUS_TEXT, followIssueLink, followNote } from '#shared/follow-record'
import { FACTORY_TZ } from '#shared/dates'
import { DIRECTORY_PAGE_SIZE } from '#shared/board-directory'

defineProps<{ mobile?: boolean }>()
const route = useRoute()
const router = useRouter()
const query = computed(() => {
  const id = typeof route.query.record === 'string' ? route.query.record || undefined : undefined
  const page = Number(id ? route.query.historyPage : route.query.journalPage)
  return {
    id, page: page > 0 && Number.isSafeInteger(page) ? page : 1, pageSize: DIRECTORY_PAGE_SIZE,
    workOrderNumber: typeof route.query.historyWo === 'string' ? route.query.historyWo : undefined,
  }
})
const { data, status, error, refresh } = useApiFetch('/api/board-records', {
  query, key: computed(() => 'board-records:' + JSON.stringify(query.value)),
})
defineExpose({ refresh })
const pages = computed(() => Math.max(1, Math.ceil((data.value?.total ?? 0) / DIRECTORY_PAGE_SIZE)))
const link = (patch: Record<string, string | undefined>) => ({ path: route.path, query: { ...route.query, ...patch } })
const list = computed(() => link({ record: undefined, historyPage: undefined }))
const follow = computed(() => link({ view: query.value.workOrderNumber ? undefined : route.query.fromWeekly === '1' ? 'weekly' : 'follow', historyWo: undefined, fromWeekly: undefined, record: undefined, historyPage: undefined, journalPage: undefined, journalState: undefined }))
function turn(page: number) {
  return router.replace(link({ [query.value.id ? 'historyPage' : 'journalPage']: page > 1 ? String(page) : undefined }))
}
watch([status, pages], () => {
  if (status.value === 'success' && query.value.page > pages.value) void turn(pages.value)
}, { immediate: true })
const time = new Intl.DateTimeFormat('zh-CN', { timeZone: FACTORY_TZ, dateStyle: 'medium', timeStyle: 'short' })
</script>

<template>
  <UiSectionCard :title="query.id ? '跟进历史' : '工单跟进记录'" :flat="mobile" padding="tight" class="journal">
    <template #extra>
      <NuxtLink v-if="query.id && query.workOrderNumber" :to="list">工单记录</NuxtLink>
      <NuxtLink :to="follow">{{ query.workOrderNumber ? '返回工单' : route.query.fromWeekly === '1' ? '返回周报' : '返回清单' }}</NuxtLink>
      <UiRefreshButton @click="refresh()" />
    </template>
    <p v-if="error" role="alert">跟进记录加载失败 · {{ apiError(error) }} <button type="button" @click="refresh()">重试</button></p>
    <p v-else-if="status !== 'success'" role="status">正在读取记录…</p>
    <p v-else-if="!data?.rows.length" class="ft-muted">暂无数据</p>
    <template v-else>
      <p class="ft-muted">{{ query.id ? '按时间倒序，显示每次保存的内容' : query.workOrderNumber }} · 共 {{ data.total }} 条</p>
      <component :is="mobile ? MCard : UiListItem" v-for="row in data.rows" :key="row.id"
        :tone="row.issue?.status === 'CLOSED' ? 'done' : row.due ? 'late' : 'primary'">
        <template #[mobile?'default':'title']>
          <div class="body">
            <div class="heading">
              <strong v-if="query.id">{{ row.title }}</strong>
              <NuxtLink v-else :to="link({ record: row.id, historyPage: undefined })">{{ row.title }} · 查看备注</NuxtLink>
              <NuxtLink v-if="row.issue" :to="followIssueLink(row.issue.id, row.workOrderNumber, route.fullPath, mobile)">
                {{ row.issue.issueNo }} · {{ ISSUE_STATUS_TEXT[row.issue.status] }}
              </NuxtLink>
              <NuxtLink v-else-if="row.target === 'issue'" :to="followIssueLink(row.targetId, row.workOrderNumber, route.fullPath, mobile)">查看异常</NuxtLink>
              <span v-if="row.nextDay" :class="{ 'ft-text-late': row.due }">下次提醒 {{ row.nextDay }}</span>
            </div>
            <p>{{ row.projectName }} · {{ row.workOrderNumber }}</p>
            <BoardFollowEditor v-if="query.id && row.canEdit && query.page === 1" :key="row.id + ':' + row.version"
              :subject="{ target: row.target, targetId: row.targetId, workOrderNumber: row.workOrderNumber, version: row.version }"
              :closed="row.closed" :previous="row.closed ? undefined : followNote(row.entries[0])" :next="row.nextDay"
              :today="data.today" @saved="refresh()" />
            <div v-for="e in row.entries" :key="e.version" class="entry">
              <div class="ft-muted">第 {{ e.version }} 次 · {{ e.actor }} · {{ time.format(new Date(e.createdAt)) }}</div>
              <p v-if="e.communication">备注　{{ e.communication }}</p>
              <p v-if="e.measures">处理措施　{{ e.measures }}</p>
              <p v-if="e.result">{{ e.result }}</p>
              <div class="heading"><span v-if="e.promisedDay">承诺完成 {{ e.promisedDay }}</span><span v-if="e.nextDay">当时设置提醒 {{ e.nextDay }}</span></div>
            </div>
          </div>
        </template>
      </component>
      <div v-if="pages > 1" class="controls">
        <button type="button" :disabled="query.page <= 1" @click="turn(query.page - 1)">上一页</button>
        {{ query.page }} / {{ pages }}
        <button type="button" :disabled="query.page >= pages" @click="turn(query.page + 1)">下一页</button>
      </div>
    </template>
  </UiSectionCard>
</template>

<style scoped>
.journal { font-size: 13px; overflow-wrap: anywhere; }
.body { width: 100%; min-width: 0; font-size: 13px; font-weight: 400; line-height: 1.6; }
.heading, .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; }
.heading a, strong { font-size: 14px; font-weight: 600; }
.heading a { color: var(--ft-primary-text); }
.entry { margin-top: 10px; border-top: 1px solid var(--ft-border); padding-top: 10px; }
p { margin: 6px 0; white-space: pre-wrap; }
button { font: inherit; padding: 7px 9px; border: 1px solid var(--ft-border); border-radius: 6px; background: var(--ft-card-bg); color: var(--ft-text); cursor: pointer; }
button[aria-pressed=true] { color: var(--ft-primary-text); background: var(--ft-primary-bg); border-color: var(--ft-primary); }
@media (max-width: 620px) { button { min-height: 40px; } .controls { gap: 6px; } }
</style>
