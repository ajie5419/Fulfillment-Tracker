<script setup lang="ts">
import { MCard, UiListItem } from '#components'
import { WEEKLY_LABEL, WEEKLY_SECTIONS } from '#shared/board-weekly'
import { DELIVERY_FILTERS, DELIVERY_HORIZON_DAYS, DIRECTORY_PAGE_SIZE, DIRECTORY_SEARCH_LIMIT } from '#shared/board-directory'
import { PLAN_STATUS_TEXT } from '#shared/plan'
import { NODE_STATE_TEXT } from '#shared/status'
import { FOLLOW_LABEL, FOLLOW_LEVELS } from '#shared/board-follow'

const props = defineProps<{ mobile?: boolean }>()
const emit = defineEmits<{ refresh: [] }>()
const route = useRoute()
const router = useRouter()
function param(key: string) {
  const value = route.query[key]
  return typeof value === 'string' && value ? value : undefined
}
const query = computed(() => {
  const page = Number(param('weekPage'))
  return {
    page: page > 0 && Number.isSafeInteger(page * DIRECTORY_PAGE_SIZE) ? page : 1, pageSize: DIRECTORY_PAGE_SIZE,
    section: WEEKLY_SECTIONS.find(k => k === param('weekSection')) ?? 'coordinate',
    q: param('weekQ')?.slice(0, DIRECTORY_SEARCH_LIMIT) ?? '',
    mine: param('weekMine') === '1' ? '1' : '0',
    delivery: DELIVERY_FILTERS.find(k => k === param('weekDelivery')) ?? 'all',
    project: param('weekProject'), manager: param('weekManager'), dept: param('weekDept'),
  }
})
const { data, status, error, refresh } = useApiFetch('/api/board-weekly', {
  query, key: computed(() => 'board-weekly:' + JSON.stringify(query.value)),
})
defineExpose({ refresh })
const ready = computed(() => status.value === 'success' && data.value?.page === query.value.page && data.value?.section === query.value.section)
const summary = computed(() => ready.value ? data.value?.summary : undefined)
const pages = computed(() => Math.max(1, Math.ceil((data.value?.total ?? 0) / DIRECTORY_PAGE_SIZE)))
const reset = { weekQ: undefined, weekDelivery: undefined, weekMine: undefined, weekManager: undefined, weekProject: undefined, weekDept: undefined, weekPage: undefined }
const directory = computed(() => ({ path: route.path, query: { ...route.query, ...reset, weekSection: undefined, view: undefined }, hash: route.hash }))
const plan = (wo: string, node?: string | null) => ({ path: props.mobile ? '/m/plan' : '/plan', query: { wo, node: node ?? undefined } })
function change(patch: Record<string, string | undefined>) {
  return router.replace({ query: { ...route.query, weekPage: undefined, ...patch }, hash: route.hash })
}
function select(key: string, event: Event) {
  return change({ [key]: (event.target as HTMLSelectElement).value || undefined })
}
function turn(page: number) {
  return change({ weekPage: page > 1 ? String(page) : undefined })
}
watch([ready, pages], () => {
  if (ready.value && query.value.page > pages.value) void turn(pages.value)
}, { immediate: true })
const deliveryText = computed(() => query.value.delivery === 'soon' ? DELIVERY_HORIZON_DAYS + ' 天内交付'
  : query.value.delivery === 'late' ? FOLLOW_LABEL.LATE : '计划风险')
const activeChips = computed(() => {
  const { project, manager, dept, q, delivery, mine } = query.value
  const chips: { key: string; text: string; clear: () => void }[] = []
  function add(key: string, text: string) {
    chips.push({ key, text, clear: () => change({ [key]: undefined }) })
  }
  if (project) add('weekProject', '项目 · ' + project)
  if (manager) add('weekManager', '项目经理 · ' + (data.value?.managers.find(m => m.id === manager)?.name ?? manager))
  if (dept) add('weekDept', '责任部门 · ' + (data.value?.departments.find(d => d.id === dept)?.name ?? dept))
  if (q) add('weekQ', '搜索 · ' + q)
  if (delivery !== 'all') add('weekDelivery', deliveryText.value)
  if (mine === '1') add('weekMine', '我负责的')
  return chips
})
const highlights = ['coordinate', 'added', 'completed'] as const
const otherSections = WEEKLY_SECTIONS.filter(k => k !== 'projects' && !highlights.some(key => key === k))
const eventList = computed(() => query.value.section === 'added' || query.value.section === 'cleared')
</script>

<template>
  <div class="weekly">
    <UiSectionCard padding="tight" :flat="mobile">
      <template #title>
        项目周报
        <UiHelpTip label="项目周报统计说明">上海时间周一至周日，按当前在做工单实时统计。整体进度与目录一致，草稿仅计入规模。周计划取已发布节点的当前计划日，实际完成按完成日，含跨周补做。延误按有权查看的源头节点与工单交期 W9 预警次数统计，部门筛选只计对应部门。待协调取跟进清单中除单纯即将到期以外的事项。</UiHelpTip>
      </template>
      <template #extra>
        <NuxtLink :to="directory">返回目录</NuxtLink>
        <UiRefreshButton @click="mobile ? refresh() : emit('refresh')" />
      </template>
      <div v-if="ready && data" class="period">{{ data.week.start }} 至 {{ data.week.end }} · 截至 {{ data.week.today }}</div>
      <div class="ft-toolbar">
        <select aria-label="项目" :value="query.project ?? ''" @change="select('weekProject', $event)">
          <option value="">全部项目</option>
          <option v-for="p in data?.projects" :key="p.id" :value="p.id">{{ p.name }} · {{ p.id }}</option>
        </select>
        <UiFilterButton :width="mobile ? 280 : 320" :count="activeChips.length" @clear="change(reset)">
          <label class="ft-filter-row">
            <span>项目经理</span>
            <select aria-label="项目经理" :value="query.manager ?? ''" @change="select('weekManager', $event)">
              <option value="">全部项目经理</option>
              <option v-for="m in data?.managers" :key="m.id" :value="m.id">{{ m.name }}</option>
            </select>
          </label>
          <label class="ft-filter-row">
            <span>责任部门</span>
            <select aria-label="责任部门" :value="query.dept ?? ''" @change="select('weekDept', $event)">
              <option value="">全部部门</option>
              <option v-for="d in data?.departments" :key="d.id" :value="d.id">{{ d.name }}</option>
            </select>
          </label>
        </UiFilterButton>
      </div>
      <UiFilterChips :items="activeChips" @clear-all="change(reset)" />
    </UiSectionCard>
    <div v-if="error" role="alert">周报加载失败 · {{ apiError(error) }} <button type="button" @click="refresh()">重试</button></div>
    <p v-else-if="!ready || !summary || !data" role="status">正在生成项目周报…</p>
    <p v-else-if="!summary.projects" class="ft-muted">暂无数据</p>
    <template v-else>
      <div class="stats">
        <UiStatCard label="整体完成率" clickable :active="query.section === 'projects'" @click="change({ weekSection: 'projects' })" :value="summary.total ? summary.percent + '%' : '—'"
          :ratio="summary.total ? summary.done / summary.total : null"
          :sub="summary.projects + ' 个项目 · ' + summary.done + '/' + summary.total + ' 项' + (summary.draft ? ' · 草稿 ' + summary.draft : '')" />
        <UiStatCard v-for="key in highlights" :key="key" :label="WEEKLY_LABEL[key]" :value="summary[key]"
          :tone="key === 'added' ? 'late' : key === 'coordinate' ? 'risk' : 'done'"
          :unit="key === 'added' ? '次' : '项'"
          clickable :active="key === query.section" @click="change({ weekSection: key })" />
        <details class="more" :open="otherSections.some(key => key === query.section)">
          <summary>更多指标</summary>
          <div class="other-sections">
            <button v-for="key in otherSections" :key="key" type="button" :aria-pressed="query.section === key"
              @click="change({ weekSection: key })">
              {{ WEEKLY_LABEL[key] }} {{ summary[key] }}{{ key === 'cleared' ? ' 次' : '' }}
              <span v-if="key === 'planned'"> · 已完成 {{ summary.met }}</span>
            </button>
          </div>
        </details>
      </div>
      <UiSectionCard :title="WEEKLY_LABEL[query.section]" padding="tight" :flat="mobile">
        <template #extra>共 {{ data.total }} {{ eventList ? '次' : query.section === 'projects' ? '个项目' : '项' }}</template>
        <p v-if="query.section === 'next'" class="ft-muted">{{ data.week.next }} 至 {{ data.week.nextEnd }}</p>
        <p v-if="!data.total" class="ft-muted">暂无数据
          <button v-if="query.section === 'coordinate'" type="button" @click="change({ weekSection: 'projects' })">查看项目履约</button>
        </p>
        <component :is="mobile ? MCard : UiListItem" v-for="p in data.projectRows" :key="p.wo"
          :tone="p.delivery?.late ? 'late' : p.delivery?.review ? 'risk' : 'primary'">
          <template #[mobile?'default':'title']>
            <div class="body">
              <div class="line"><NuxtLink :to="plan(p.wo)">{{ p.name }} · {{ p.wo }}</NuxtLink>
                <strong>{{ p.total ? p.percent + '%' : '—' }} · {{ p.done }}/{{ p.total }}</strong>
              </div>
              <div v-if="p.delivery" class="line">
                <span>{{ p.manager || '未指定项目经理' }}</span>
                <span>{{ PLAN_STATUS_TEXT[p.delivery.status] }}</span>
                <span>合同 {{ p.delivery.contract }}</span>
                <span v-if="p.delivery.review" class="ft-text-risk">{{ NODE_STATE_TEXT.REVIEW }}</span>
                <span v-else-if="p.delivery.expected" :class="{ 'ft-text-late': p.delivery.late }">预计 {{ p.delivery.expected }}</span>
              </div>
              <div class="line"><span>本周计划 {{ p.planned }} · 其中已完成 {{ p.met }}</span><span>实际完成 {{ p.completed }}</span>
                <span>预警新增 {{ p.added }} · 消除 {{ p.cleared }}</span><span>下周待完成 {{ p.next }}</span><span>待协调 {{ p.coordinate }}</span>
              </div>
            </div>
          </template>
        </component>
        <component :is="mobile ? MCard : UiListItem" v-for="d in data.details" :key="d.id"
          :tone="query.section === 'added' ? 'late' : query.section === 'cleared' || d.actual ? 'done' : 'primary'">
          <template #[mobile?'default':'title']>
            <div class="body">
              <div class="line"><NuxtLink :to="plan(d.wo, d.node)">{{ d.title }}</NuxtLink><strong v-if="eventList">{{ d.day }}</strong></div>
              <div class="line"><span>{{ d.project }} · {{ d.wo }}</span><span v-if="d.department">{{ d.department }}</span>
                <span>{{ d.node ? '计划' : '合同' }} {{ d.plan }}</span>
                <span v-if="d.actual">实际 {{ d.actual }}</span><span v-else-if="d.expected">预计 {{ d.expected }}</span>
              </div>
            </div>
          </template>
        </component>
        <component :is="mobile ? MCard : UiListItem" v-for="r in data.coordination" :key="r.target + r.id" :tone="FOLLOW_LEVELS[r.priority]?.tone">
          <template #[mobile?'default':'title']><BoardFollowContent :row="r" :today="data.week.today" :mobile="mobile" /></template>
        </component>
        <div v-if="pages > 1" class="pager">
          <button type="button" :disabled="query.page <= 1" @click="turn(query.page - 1)">上一页</button>
          {{ query.page }} / {{ pages }}
          <button type="button" :disabled="query.page >= pages" @click="turn(query.page + 1)">下一页</button>
        </div>
      </UiSectionCard>
    </template>
  </div>
</template>

<style scoped>
.weekly { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; font-size: 13px; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.period { color: var(--ft-text-2); margin-bottom: 10px; }
.ft-toolbar { justify-content: flex-start; }
.ft-toolbar select { flex: 1; max-width: 380px; }
.ft-filter-row { grid-template-columns: auto minmax(0, 1fr); }
.weekly :deep(.chip) { max-width: 100%; height: auto; min-height: 26px; }
.weekly :deep(.chip .x) { flex-shrink: 0; }
.more { grid-column: 1 / -1; }
.more summary { cursor: pointer; padding: 6px 0; color: var(--ft-primary-text); }
.other-sections { display: flex; flex-wrap: wrap; gap: 8px; }
.other-sections button[aria-pressed=true] { border-color: var(--ft-primary); color: var(--ft-primary-text); background: var(--ft-primary-bg); }
.stats { display: grid; gap: 10px; grid-template-columns: repeat(4, minmax(0, 1fr)); }
select, button { min-width: 0; font: inherit; cursor: pointer; padding: 7px 9px; background: var(--ft-card-bg); border-radius: 6px; color: var(--ft-text); border: 1px solid var(--ft-border); }
button:disabled { cursor: default; opacity: .5; }
.line, .pager { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 14px; }
.pager { margin-top: 12px; align-items: center; justify-content: center; }
.body { width: 100%; min-width: 0; line-height: 1.75; font-size: 13px; font-weight: 400; color: var(--ft-text-2); }
.line a, .line strong { color: var(--ft-primary-text); font-weight: 600; font-size: 14px; }
@media (max-width: 960px) { .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 620px) {
  select, button { min-height: 40px; }
  .stats { gap: 8px; }
  .stats :deep(.ft-stat) { padding: 12px; }
  .stats :deep(.ft-stat-head) { padding-bottom: 8px; gap: 4px; }
  .stats :deep(.ft-stat-label) { white-space: normal; }
  .stats :deep(.ft-stat-more) { display: none; }
}
</style>
