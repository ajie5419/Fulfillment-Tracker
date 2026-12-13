<script setup lang="ts">
import { MCard, UiListItem } from '#components'
import { FOLLOW_STATES, FOLLOW_STATE_TEXT } from '#shared/follow-record'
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
    state: FOLLOW_STATES.find(s => s === route.query.journalState) ?? 'all',
  }
})
const { data, status, error, refresh } = useApiFetch('/api/board-records', {
  query, key: computed(() => 'board-records:' + JSON.stringify(query.value)),
})
defineExpose({ refresh })
const pages = computed(() => Math.max(1, Math.ceil((data.value?.total ?? 0) / DIRECTORY_PAGE_SIZE)))
const link = (patch: Record<string, string | undefined>) => ({ path: route.path, query: { ...route.query, ...patch } })
const list = computed(() => link({ record: undefined, historyPage: undefined }))
const follow = computed(() => link({ view: route.query.fromWeekly === '1' ? 'weekly' : 'follow', fromWeekly: undefined, record: undefined, historyPage: undefined, journalPage: undefined, journalState: undefined }))
function turn(page: number) {
  return router.replace(link({ [query.value.id ? 'historyPage' : 'journalPage']: page > 1 ? String(page) : undefined }))
}
watch([status, pages], () => {
  if (status.value === 'success' && query.value.page > pages.value) void turn(pages.value)
}, { immediate: true })
const time = new Intl.DateTimeFormat('zh-CN', { timeZone: FACTORY_TZ, dateStyle: 'medium', timeStyle: 'short' })
</script>

<template>
  <UiSectionCard :title="query.id ? '跟进历史' : '跟进台账'" :flat="mobile" padding="tight" class="journal">
    <template #extra>
      <NuxtLink v-if="query.id" :to="list">台账</NuxtLink>
      <NuxtLink :to="follow">{{ route.query.fromWeekly === '1' ? '返回周报' : '返回清单' }}</NuxtLink>
      <UiRefreshButton @click="refresh()" />
    </template>
    <div v-if="!query.id" class="controls">
      <button v-for="state in FOLLOW_STATES" :key="state" type="button" :aria-pressed="state === query.state"
        @click="router.replace(link({ journalState: state, journalPage: undefined }))">{{ FOLLOW_STATE_TEXT[state] }}</button>
    </div>
    <p v-if="error" role="alert">跟进记录加载失败 · {{ apiError(error) }} <button type="button" @click="refresh()">重试</button></p>
    <p v-else-if="status !== 'success'" role="status">正在读取记录…</p>
    <p v-else-if="!data?.rows.length" class="ft-muted">暂无数据</p>
    <template v-else>
      <p class="ft-muted">{{ query.id ? '按时间倒序，显示每次保存的内容' : '全部可查项目，包含已移出风险清单的事项' }} · 共 {{ data.total }} 条</p>
      <component :is="mobile ? MCard : UiListItem" v-for="row in data.rows" :key="row.id"
        :tone="row.closed ? 'done' : row.due ? 'late' : 'primary'">
        <template #[mobile?'default':'title']>
          <div class="body">
            <div class="heading">
              <strong v-if="query.id">{{ row.title }}</strong>
              <NuxtLink v-else :to="link({ record: row.id, historyPage: undefined })">{{ row.title }} · 查看历史</NuxtLink>
              <span :class="{ 'ft-text-late': row.due }">{{ row.closed ? FOLLOW_STATE_TEXT.closed : row.due ? FOLLOW_STATE_TEXT.due : FOLLOW_STATE_TEXT.open }}</span>
            </div>
            <p>{{ row.projectName }} · {{ row.workOrderNumber }}</p>
            <BoardFollowEditor v-if="query.id && row.canEdit && query.page === 1" :key="row.version"
              :subject="{ target: row.target, targetId: row.targetId, workOrderNumber: row.workOrderNumber, version: row.version }"
              :closed="row.closed" :promised="row.entries[0]?.promisedDay" :next="row.nextDay && row.nextDay >= data.today ? row.nextDay : null"
              :today="data.today" @saved="refresh()" />
            <div v-for="e in row.entries" :key="e.version" class="entry">
              <div class="ft-muted">第 {{ e.version }} 次 · {{ e.actor }} · {{ time.format(new Date(e.createdAt)) }} · {{ e.closed ? FOLLOW_STATE_TEXT.closed : FOLLOW_STATE_TEXT.open }}</div>
              <p v-if="e.communication">沟通情况　{{ e.communication }}</p>
              <p v-if="e.measures">处理措施　{{ e.measures }}</p>
              <p v-if="e.result">处理结果　{{ e.result }}</p>
              <div class="heading"><span v-if="e.promisedDay">承诺完成 {{ e.promisedDay }}</span><span v-if="e.nextDay">下次跟进 {{ e.nextDay }}</span></div>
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
