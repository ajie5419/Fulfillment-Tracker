<script setup lang="ts">
import { FOLLOW_KINDS, FOLLOW_LABEL, FOLLOW_LEVELS, FOLLOW_SORTS, FOLLOW_WINDOW_DAYS } from '#shared/board-follow'
import { DELIVERY_FILTERS, DELIVERY_HORIZON_DAYS, DIRECTORY_PAGE_SIZE, DIRECTORY_SEARCH_LIMIT } from '#shared/board-directory'

defineProps<{ mobile?: boolean }>()
const emit = defineEmits<{ refresh: [] }>()
const route = useRoute()
const router = useRouter()
const param = (key: string) => {
  const value = route.query[key]
  return typeof value === 'string' && value ? value : undefined
}
const query = computed(() => {
  const page = Number(param('followPage'))
  return {
    q: param('followQ')?.slice(0, DIRECTORY_SEARCH_LIMIT) ?? '',
    delivery: DELIVERY_FILTERS.find(d => d === param('followDelivery')) ?? 'all',
    mine: param('followMine') === '1' ? '1' : '0',
    project: param('followProject'), dept: param('followDept'), owner: param('followOwner'),
    kind: FOLLOW_KINDS.find(k => k === param('followKind')),
    sort: FOLLOW_SORTS.find(s => s === param('followSort')) ?? 'priority',
    page: Number.isInteger(page) && page > 0 && Number.isSafeInteger(page * DIRECTORY_PAGE_SIZE) ? page : 1,
    pageSize: DIRECTORY_PAGE_SIZE,
  }
})
const { data, status, error, refresh } = useApiFetch('/api/board-follow', {
  query, key: computed(() => 'board-follow:' + JSON.stringify(query.value)),
})
defineExpose({ refresh })
const ready = computed(() => status.value === 'success' && data.value?.page === query.value.page)
const pages = computed(() => Math.max(1, Math.ceil((data.value?.total ?? 0) / DIRECTORY_PAGE_SIZE)))
const clear = {
  followPage: undefined, followProject: undefined, followDept: undefined, followOwner: undefined,
  followKind: undefined, followQ: undefined, followDelivery: undefined, followMine: undefined, followSort: undefined,
}
const directory = computed(() => ({ path: route.path, query: { ...route.query, ...clear, view: undefined }, hash: route.hash }))
function change(patch: Record<string, string | undefined>) {
  return router.replace({ query: { ...route.query, followPage: undefined, ...patch }, hash: route.hash })
}
function select(key: string, event: Event) {
  const value = (event.target as HTMLSelectElement).value || undefined
  return change({
    ...(key === 'followProject' ? { followDept: undefined, followOwner: undefined } : {}),
    ...(key === 'followDept' ? { followOwner: undefined } : {}),
    [key]: value,
  })
}
function turn(page: number) {
  return change({ followPage: page > 1 ? String(page) : undefined })
}
watch([ready, pages], () => {
  if (ready.value && query.value.page > pages.value) void turn(pages.value)
}, { immediate: true })
const deliveryText = computed(() => query.value.delivery === 'soon' ? DELIVERY_HORIZON_DAYS + ' 天内交付'
  : query.value.delivery === 'late' ? FOLLOW_LABEL.LATE : '计划风险')
</script>

<template>
  <UiSectionCard class="follow" :class="{ mobile }" padding="tight" :flat="mobile">
    <template #title>
      今天盯什么
      <UiHelpTip label="跟进清单统计说明">只看在做工单。即将到期按计划完成日计算，含今天共 {{ FOLLOW_WINDOW_DAYS }} 个自然日。同一节点可有多个原因，全部清单只列一次，取最高优先级。超期异常按本人可见范围统计。</UiHelpTip>
    </template>
    <template #extra>
      <NuxtLink :to="{ path: route.path, query: { ...route.query, view: 'journal' } }">跟进台账</NuxtLink>
      <NuxtLink :to="directory">返回目录</NuxtLink>
      <UiRefreshButton @click="mobile ? refresh() : emit('refresh')" />
    </template>
    <div class="follow-body">
      <div class="filters">
        <select aria-label="项目" :value="query.project ?? ''" @change="select('followProject', $event)">
          <option value="">全部项目</option>
          <option v-for="p in data?.projects" :key="p.id" :value="p.id">{{ p.name }} · {{ p.id }}</option>
        </select>
        <select aria-label="责任部门" :value="query.dept ?? ''" @change="select('followDept', $event)">
          <option value="">全部部门</option>
          <option v-for="d in data?.departments" :key="d.id" :value="d.id">{{ d.name }}</option>
        </select>
        <select aria-label="负责人" :value="query.owner ?? ''" @change="select('followOwner', $event)">
          <option value="">全部负责人</option>
          <option v-for="o in data?.owners" :key="o.id" :value="o.id">{{ o.name }}</option>
        </select>
        <select aria-label="跟进排序" :value="query.sort" @change="select('followSort', $event)">
          <option value="priority">优先级优先</option>
          <option value="date">日期从早到晚</option>
          <option value="delay">延误天数从多到少</option>
        </select>
        <label><input type="checkbox" :checked="query.mine === '1'" @change="change({ followMine: query.mine === '1' ? undefined : '1', followProject: undefined, followDept: undefined, followOwner: undefined })"> 我负责的项目</label>
        <button type="button" @click="change(clear)">重置</button>
      </div>
      <div v-if="query.q || query.delivery !== 'all'" class="inherited">
        <span>沿用目录筛选</span>
        <button v-if="query.q" type="button" @click="change({ ...clear, followDelivery: query.delivery, followMine: query.mine })">{{ query.q }} ×</button>
        <button v-if="query.delivery !== 'all'" type="button" @click="change({ ...clear, followQ: query.q, followMine: query.mine })">{{ deliveryText }} ×</button>
      </div>
      <div class="reasons" aria-label="跟进原因">
        <button type="button" :aria-pressed="!query.kind" @click="change({ followKind: undefined })">全部 <b>{{ ready ? data?.all : '—' }}</b></button>
        <button v-for="k in FOLLOW_KINDS" :key="k" type="button" :aria-pressed="query.kind === k"
          @click="change({ followKind: query.kind === k ? undefined : k })">{{ FOLLOW_LABEL[k] }} <b>{{ ready ? data?.counts[k] : '—' }}</b></button>
      </div>
      <div v-if="error" role="alert">跟进清单加载失败 · {{ apiError(error) }} <button type="button" @click="refresh()">重试</button></div>
      <p v-else-if="!ready" role="status">正在读取跟进事项…</p>
      <p v-else-if="!data?.rows.length" class="ft-muted">暂无数据</p>
      <template v-else>
        <div class="summary">{{ data.today }} · 共 {{ data.total }} 项 · 同一节点只列一次</div>
        <div v-if="mobile" class="mobile-rows">
          <MCard v-for="row in data.rows" :key="row.target + row.id" :tone="FOLLOW_LEVELS[row.priority]?.tone" :label="FOLLOW_LEVELS[row.priority]?.label">
            <BoardFollowContent :row="row" mobile />
          </MCard>
        </div>
        <template v-else>
          <UiListItem v-for="row in data.rows" :key="row.target + row.id" :tone="FOLLOW_LEVELS[row.priority]?.tone">
            <template #title><BoardFollowContent :row="row" /></template>
            <template #extra>{{ FOLLOW_LEVELS[row.priority]?.label }}</template>
          </UiListItem>
        </template>
        <div v-if="pages > 1" class="pager">
          <button type="button" :disabled="query.page <= 1" @click="turn(query.page - 1)">上一页</button>
          <span>{{ query.page }} / {{ pages }}</span>
          <button type="button" :disabled="query.page >= pages" @click="turn(query.page + 1)">下一页</button>
        </div>
      </template>
    </div>
  </UiSectionCard>
</template>

<style scoped>
.follow-body { min-width: 0; font-size: 13px; font-variant-numeric: tabular-nums; color: var(--ft-text); overflow-wrap: anywhere; }
.filters, .reasons { display: grid; gap: 8px; align-items: center; }
.filters { grid-template-columns: 2fr repeat(3, minmax(0, 1fr)) auto auto; }
.filters > * { min-width: 0; max-width: 100%; }
.reasons { margin: 12px 0; grid-template-columns: repeat(8, minmax(0, 1fr)); }
.reasons button { display: flex; justify-content: space-between; align-items: center; gap: 4px; height: 100%; }
button, select { font: inherit; border-radius: 6px; border: 1px solid var(--ft-border); background: var(--ft-card-bg); color: var(--ft-text); padding: 7px 9px; cursor: pointer; }
button[aria-pressed=true] { border-color: var(--ft-primary); color: var(--ft-primary-text); background: var(--ft-primary-bg); }
button:disabled { color: var(--ft-text-3); cursor: default; }
.summary { color: var(--ft-text-2); padding: 8px 0; }
.inherited, .pager { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
.pager { justify-content: center; }
.mobile-rows { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; }
.mobile button, .mobile select { min-height: 40px; }
@media (max-width: 1250px) { .reasons { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
@media (max-width: 960px) { .filters { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 620px) { .reasons { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
