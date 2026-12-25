<script setup lang="ts">
import { BOARD_TASK_STATUS_TEXT, BOARD_TASK_STATUS_TONE, type BoardDetailKind } from '#shared/board-charts'
import { BUSINESS_DEPT_OPTIONS } from '#shared/business-depts'
import { DIRECTORY_PAGE_SIZE, type DeliveryFilter } from '#shared/board-directory'
import type { ClientResponse } from '../utils/transport'

type Row = ClientResponse<'/api/board-tasks', 'GET'>['rows'][number]
const props = defineProps<{
  kind: BoardDetailKind
  filters: { life?: import('#shared/lifecycle').LifeFilter; q: string; delivery: DeliveryFilter; mine: '0' | '1' }
  mobile?: boolean
}>()
const route = useRoute()
const router = useRouter()
const param = (key: string) => {
  const value = route.query[key]
  return typeof value === 'string' && value ? value : undefined
}
const fixed = computed(() => props.kind === 'UNFINISHED')
const query = computed(() => {
  const page = Number(param('taskPage'))
  return {
    ...(props.filters.life ? { life: props.filters.life } : {}), q: props.filters.q, mine: props.filters.mine, delivery: props.filters.delivery,
    kind: props.kind, project: param('taskWo'), dept: param('taskDept'), owner: param('taskOwner'),
    sort: param('taskSort') === 'asc' ? 'asc' : 'desc',
    page: page > 0 && Number.isSafeInteger(page * DIRECTORY_PAGE_SIZE) && Number.isInteger(page) ? page : 1,
    pageSize: DIRECTORY_PAGE_SIZE,
  }
})
const { data, status, error, refresh } = useApiFetch('/api/board-tasks', {
  query, key: computed(() => 'board-tasks:' + JSON.stringify(query.value)),
})
const ready = computed(() => status.value === 'success' && data.value?.page === query.value.page)
const pages = computed(() => Math.max(1, Math.ceil((data.value?.total ?? 0) / DIRECTORY_PAGE_SIZE)))
function change(changes: Record<string, string | undefined>) {
  return router.replace({ query: { ...route.query, taskPage: undefined, ...changes }, hash: route.hash })
}
function select(key: string, event: Event) {
  const value = (event.target as HTMLSelectElement).value || undefined
  return change({ [key]: value, ...(key === 'taskWo' || key === 'taskDept' ? { taskOwner: undefined } : {}) })
}
function turn(page: number) {
  return change({ taskPage: page > 1 ? String(page) : undefined })
}
watch([ready, pages], () => {
  if (ready.value && query.value.page > pages.value) void turn(pages.value)
}, { immediate: true })
function nodeLink(row: Row) {
  return props.mobile ? { path: '/m/plan', query: { wo: row.workOrderNumber, node: row.id } } : row.link
}
</script>

<template>
  <section class="task-details" :class="{ mobile }" aria-label="节点明细" :aria-busy="status === 'pending'">
    <div class="filters">
      <select v-if="!fixed" aria-label="项目" :value="query.project ?? ''" @change="select('taskWo', $event)">
        <option value="">全部项目</option>
        <option v-for="p in data?.projects" :key="p.id" :value="p.id">{{ p.name }} · {{ p.id }}</option>
      </select>
      <strong v-else>{{ data?.projects[0]?.name ?? query.project }}</strong>
      <select aria-label="责任部门" :value="query.dept ?? ''" @change="select('taskDept', $event)">
        <option value="">全部部门</option>
        <option v-for="d in BUSINESS_DEPT_OPTIONS" :key="d.value" :value="d.value">{{ d.label }}</option>
      </select>
      <select aria-label="负责人" :value="query.owner ?? ''" @change="select('taskOwner', $event)">
        <option value="">全部负责人</option>
        <option v-for="o in data?.owners" :key="o.id" :value="o.id">{{ o.name }}</option>
      </select>
      <select aria-label="延误天数排序" :value="query.sort" @change="select('taskSort', $event)">
        <option value="desc">延误多到少</option>
        <option value="asc">延误少到多</option>
      </select>
    </div>
    <div class="summary">
      <span aria-live="polite">共 {{ ready ? data?.total : '—' }} 项</span>
      <button v-if="(!fixed && query.project) || query.dept || query.owner" type="button"
        @click="change({ taskWo: fixed ? query.project : undefined, taskDept: undefined, taskOwner: undefined })">清空筛选</button>
    </div>
    <div v-if="error" role="alert">明细加载失败 · {{ apiError(error) }} <button type="button" @click="refresh()">重试</button></div>
    <p v-else-if="!ready">正在读取节点…</p>
    <p v-else-if="!data?.rows.length" class="ft-muted">暂无数据</p>
    <template v-else>
      <div :key="JSON.stringify(query)" class="results">
        <UiListItem v-for="row in data.rows" :key="row.id" :tone="BOARD_TASK_STATUS_TONE[row.status]">
          <template #title>
            <NuxtLink :to="nodeLink(row)" class="node">{{ row.code }} {{ row.name }}</NuxtLink>
            <UiStatusTag :tone="BOARD_TASK_STATUS_TONE[row.status]">{{ BOARD_TASK_STATUS_TEXT[row.status] }}</UiStatusTag>
            <b v-if="row.delayDays" class="ft-text-late">晚 {{ row.delayDays }} 天</b>
          </template>
          <template #desc>
            <span v-if="row.projectName !== row.workOrderNumber">{{ row.projectName }} · </span>
            <span v-if="mobile">{{ row.workOrderNumber }}</span><WoLink v-else :no="row.workOrderNumber" :node="row.id" />
            · {{ row.deptText }}
          </template>
          <template #meta>
            <div>计划 {{ row.planDate }}
              <template v-if="row.actualDate"> · 实际 {{ row.actualDate }}</template>
              <template v-else-if="row.expectedDate"> · 预计 {{ row.expectedDate }}</template>
              <template v-if="row.selfDelayDays && row.pushedBy"> · 自身晚 {{ row.selfDelayDays }} 天</template>
            </div>
            <div v-if="row.pushedBy">受「{{ row.pushedBy }}」影响</div>
            <div v-if="row.conflicts.length" class="ft-text-risk">{{ row.conflicts.join('。') }}</div>
            <div v-for="record in row.records" :key="record.kind + record.id" class="record">
              <NuxtLink :to="mobile ? record.mobileLink ?? nodeLink(row) : record.link">{{ record.kindText }} · {{ record.name }}</NuxtLink>
              <span>{{ record.owner?.name ?? '未指定负责人' }}</span>
            </div>
            <div v-if="!row.records.length">未指定负责人</div>
          </template>
        </UiListItem>
      </div>
      <div v-if="pages > 1" class="pager">
        <button type="button" :disabled="query.page <= 1" @click="turn(query.page - 1)">上一页</button>
        <span>{{ query.page }} / {{ pages }}</span>
        <button type="button" :disabled="query.page >= pages" @click="turn(query.page + 1)">下一页</button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.task-details { display: flex; flex-direction: column; max-height: calc(100dvh - 128px); min-width: 0; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; color: var(--ft-text); }
.mobile { height: 76dvh; padding: 12px 16px; box-sizing: border-box; }
.filters { display: grid; grid-template-columns: 2fr repeat(3, 1fr); gap: 8px; align-items: center; }
.filters > * { min-width: 0; max-width: 100%; }
select, button { color: var(--ft-text); background: var(--ft-card-bg); border: 1px solid var(--ft-border); border-radius: 6px; font: inherit; font-size: 13px; padding: 6px 8px; cursor: pointer; }
button:disabled { color: var(--ft-text-3); cursor: default; }
.summary, .pager, .record { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.summary { justify-content: space-between; color: var(--ft-text-2); font-size: 13px; padding: 10px 0; border-bottom: 1px solid var(--ft-border); }
.results { overflow-y: auto; overscroll-behavior: contain; min-height: 0; }
.record { margin-top: 4px; justify-content: space-between; }
.record a, .node { color: var(--ft-primary-text); }
.record a:hover, .node:hover { text-decoration: underline; }
.pager { justify-content: center; padding-top: 8px; border-top: 1px solid var(--ft-border); }
.mobile .filters { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.mobile select, .mobile button { min-height: 40px; }
@media (max-width: 640px) { .filters { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
