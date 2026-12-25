<script setup lang="ts">
import type { ClientResponse } from '../utils/transport'
import { PROJECT_STATUS, type ProjectStatus, DEFAULT_CAPACITY, rollingMonths, projectBody, TEXT_LIMIT, type ProjectAction } from '#shared/project-center'
import { projectWorkbook } from '../utils/projectWorkbook'
import { todayDay } from '#shared/dates'
defineProps<{ mobile?: boolean }>()
type Board = ClientResponse<'/api/projects', 'GET'>
type Row = Board['rows'][number]
const { data, pending, error, refresh } = await useApiFetch<Board>('/api/projects')
const route = useRoute(),
  router = useRouter()
const statusTone = {
  ACCEPTED: 'done', UNVERIFIED: 'none', LATE: 'late', RISK: 'risk',
  AWAITING_ACCEPTANCE: 'primary', PARTIAL: 'primary', ACTIVE: 'primary',
} as const satisfies Record<ProjectStatus, string>
const tabs = {
  ledger: '履约台账',
  schedule: '综合排产',
  delivery: '发货验收',
  blocks: '项目卡滞',
  missing: '到期待核实',
  focus: '重点项目',
  review: '计划审批',
  reports: '周报月报',
}
const tab = computed(() => (Object.hasOwn(tabs, String(route.query.view)) ? String(route.query.view) : 'ledger'))
const month = ref(todayDay().slice(0, 7)),
  search = ref(''),
  busy = ref(false),
  failure = ref(''),
  success = ref('')
const comments = reactive<Record<string, string>>({})
const rows = computed(() => data.value?.rows ?? [])
const selected = computed(() => rows.value.find((r) => r.wo === route.query.wo))
const filter = ref('')
const visible = computed(() =>
  rows.value.filter(
    (r) =>
      [r.wo, r.name, r.customer, r.contract, r.manager, r.division].join(' ').toLowerCase().includes(search.value.toLowerCase()) &&
      (tab.value !== 'missing' || r.missing?.length) &&
      (tab.value !== 'focus' || r.focus) &&
      (tab.value !== 'blocks' || r.blockers.length) &&
      (!filter.value || filter.value === r.status),
  ),
)
const page = ref(1),
  size = 40
watch([search, filter, tab], () => (page.value = 1))
const list = computed(() => visible.value.slice((page.value - 1) * size, page.value * size))
const months = computed(() => (month.value ? rollingMonths(month.value) : []))
const units = computed(() => rows.value.flatMap((r) => r.units))
const loads = computed(() =>
  months.value.map((m) => {
    const plan = units.value.filter((u) => u.assemblyMonth === m).length
    const actual = units.value.filter((u) => u.assembled?.startsWith(m)).length
    const capacity = data.value?.capacity.find((c) => c.month === m)?.units ?? DEFAULT_CAPACITY
    return { m, plan, actual, capacity }
  }),
)
const capacity = ref(DEFAULT_CAPACITY)
watch([month, () => loads.value[0]?.capacity], ([, n]) => (capacity.value = n ?? DEFAULT_CAPACITY), { immediate: true })
const queued = computed(() => data.value?.reviews.filter((r) => r.pending).length ?? 0)
const reviews = computed(
  () =>
    data.value?.reviews
      .filter((r) => r.wo.toLowerCase().includes(search.value.toLowerCase()))
      .sort((a, b) => Number(b.pending) - Number(a.pending)) ?? [],
)
function navigate(view: string, wo?: string) {
  failure.value = success.value = ''
  if (tab.value !== view) filter.value = ''
  void router.replace({ query: { ...route.query, view, wo } })
}
async function saveCapacity() {
  if (busy.value) return
  busy.value = true
  failure.value = success.value = ''
  try {
    const previous = data.value?.capacity.find((c) => c.month === month.value)?.units ?? null
    await clientRequest('/api/projects/capacity', { method: 'POST', body: { month: month.value, units: capacity.value, previous } })
    await refresh()
    success.value = '产能已更新'
  } catch (e) {
    failure.value = apiError(e)
  } finally {
    busy.value = false
  }
}
async function save(row: Row, action: ProjectAction, file?: File) {
  if (busy.value) return
  busy.value = true
  failure.value = success.value = ''
  try {
    const body = { workOrderNumber: row.wo, version: row.version, action }
    const parsed = projectBody.safeParse(body)
    if (!parsed.success) throw new Error(parsed.error.issues.map((i) => i.message).join('，'))
    if (action.type === 'EVENT' && action.event === 'accepted') {
      if (!file) throw new Error('请选择客户验收单')
      const form = new FormData()
      form.append('file', file)
      const result = await clientRequest('/api/uploads', { method: 'POST', query: { kind: 'attachment' }, body: form })
      action.receipt = result[0]?.id
    }
    await clientRequest('/api/projects', { method: 'POST', body })
    success.value = action.type === 'SCHEDULE' ? '排产已提交，等待领导批准' : '已保存'
    await refresh()
  } catch (e) {
    failure.value = apiError(e)
  } finally {
    busy.value = false
  }
}
async function download() {
  if (!data.value || busy.value) return
  busy.value = true
  failure.value = ''
  try {
    const bytes = await projectWorkbook(data.value, month.value || data.value.today.slice(0, 7))
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)]))
    const link = document.createElement('a')
    link.download = '项目履约-' + data.value.today + '.xlsx'
    link.href = url
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (e) {
    failure.value = apiError(e)
  } finally {
    busy.value = false
  }
}
function decide(r: Board['reviews'][number], approve: boolean) {
  const row = rows.value.find((o) => o.wo === r.wo)
  if (row) void save(row, { type: 'REVIEW', id: r.id, approve, comment: comments[r.id] || '' })
}
</script>
<template>
  <div class="project-center" :class="{ compact: mobile }">
    <van-nav-bar v-if="mobile" title="项目中心" left-arrow @click-left="navigateTo('/m')" @click-right="refresh()"
      ><template #right>刷新</template></van-nav-bar
    >
    <UiPageHero v-else title="项目中心" summary="按工单跟踪计划、设备交付和客户验收"
      ><template #actions><UiRefreshButton @click="refresh()" /></template
    ></UiPageHero>
    <p v-if="error" role="alert">项目数据加载失败 <button @click="refresh()">重试</button></p>
    <p v-else-if="pending">正在读取履约数据…</p>
    <template v-else-if="data">
      <div class="project-stats">
        <UiStatCard label="在手项目" :value="rows.filter((r) => !r.completed).length" unit="项" />
        <UiStatCard label="交付延期" :value="rows.filter((r) => r.delayed).length" tone="late" unit="项" />
        <UiStatCard label="待验收" :value="units.filter((u) => u.departed && !u.accepted).length" unit="台" />
        <UiStatCard label="可见卡滞" :value="rows.flatMap((r) => r.blockers).length" unit="条" />
      </div>
      <nav>
        <template v-for="(label, k) in tabs" :key="k"
          ><button
            v-if="!['review', 'reports'].includes(k) || data.canPlan || data.canApprove"
            :aria-current="tab === k ? 'page' : undefined"
            @click="navigate(k)"
          >
            {{ label }}{{ k === 'review' && queued ? ' (' + queued + ')' : '' }}
          </button></template
        >
      </nav>
      <p v-if="failure" role="alert">{{ failure }}</p>
      <p v-if="success" role="status">{{ success }}</p>
      <ProjectReports v-if="tab === 'reports'" :today="data.today" />
      <template v-else>
        <form @submit.prevent>
          <input v-model.trim="search" type="search" :placeholder="tab === 'review' ? '查工单号' : '工单、客户、设备、负责人'" />
          <select v-if="tab !== 'review'" v-model="filter">
            <option value="">全部状态</option>
            <option v-for="s in new Set(rows.map((r) => r.status))" :key="s" :value="s">{{ PROJECT_STATUS[s] }}</option>
          </select>
          <input v-if="tab === 'schedule' || tab === 'delivery'" v-model="month" type="month" />
          <button v-if="!mobile && tab !== 'review'" type="button" :disabled="busy" @click="download">导出全部可见台账</button>
          <NuxtLink v-if="tab === 'blocks'" :to="mobile ? '/m/issue-new' : '/risks?tab=issues'">上报与处理异常</NuxtLink>
        </form>
        <UiSectionCard v-if="tab === 'review'" title="计划审批与版本记录" sub="待审批版本不影响执行。批准总计划后自动下发部门待办。">
          <p v-if="!reviews.length">暂无审批记录</p>
          <UiListItem v-for="r in reviews" :key="r.id">
            <template #title>{{ r.wo }} · {{ r.label }} <UiStatusTag :tone="r.pending ? 'risk' : 'none'">{{ r.state }}</UiStatusTag></template>
            <template #desc>
            <p>{{ r.author }} 提交于 {{ new Date(r.submitted).toLocaleString() }}　{{ r.approver }} {{ r.comment }}</p>
            <p>{{ r.detail }}</p>
            <NuxtLink :to="{ path: mobile ? '/m/plan' : '/plan', query: { wo: r.wo } }">核对总计划</NuxtLink>
            <form v-if="r.actionable" @submit.prevent>
              <input v-model="comments[r.id]" :maxlength="TEXT_LIMIT" placeholder="审批意见，退回必填" /><button
                :disabled="busy"
                type="button"
                @click="decide(r, false)"
              >
                退回</button
              ><button type="button" :disabled="busy" @click="decide(r, true)">批准并执行</button>
            </form>
          </template></UiListItem></UiSectionCard
        >
        <template v-else>
          <UiSectionCard
            v-if="tab === 'schedule'"
            title="滚动组装负荷"
            :sub="
              data.limited
                ? '仅统计当前可见工单，非全厂负荷'
                : `按全部可见工单统计，筛选不改变负荷。默认每月上限 ${DEFAULT_CAPACITY} 台。`
            "
          >
            <div class="months">
              <div v-for="l in loads" :key="l.m">
                <strong>{{ l.m }}</strong>
                <p>计划 {{ l.plan }} / {{ l.capacity }} 台</p>
                <meter min="0" :max="Math.max(1, l.capacity, l.plan)" :value="l.plan" />
                <p :class="{ warning: l.plan > l.capacity }">
                  {{ l.plan > l.capacity ? '超出 ' + (l.plan - l.capacity) : '剩余 ' + (l.capacity - l.plan) }} 台 · 实际
                  {{ l.actual }}
                </p>
              </div>
            </div>
            <form v-if="data.canPlan && month" @submit.prevent="saveCapacity">
              <label>{{ month }} 月产能<input v-model.number="capacity" type="number" min="0" required /></label
              ><button :disabled="busy">保存产能</button>
            </form>
          </UiSectionCard>
          <UiSectionCard
            v-if="selected"
            :title="selected.wo + ' · ' + (selected.name || selected.customer)"
            :sub="selected.customer + ' · 合同 ' + selected.quantity + ' 台 · 交期 ' + selected.due"
          >
            <template #extra><button @click="navigate(tab)">收起</button></template>
            <NuxtLink :to="{ path: mobile ? '/m/plan' : '/plan', query: { wo: selected.wo } }">查看项目计划</NuxtLink>
            <ProjectUnits
              :key="selected.wo + ':' + selected.version"
              :row="selected"
              :can-plan="data.canPlan"
              :today="data.today"
              :busy="busy"
              @save="(a, file) => selected && save(selected, a, file)"
            />
          </UiSectionCard>
          <UiSectionCard
            :title="tabs[tab as keyof typeof tabs] + ' · ' + visible.length + ' 项'"
            :sub="tab === 'delivery' ? '按所选月份汇总计划与实际台数，未登记不代表未发生' : '选择工单查看设备、维护档案和登记进度'"
          >
            <p v-if="!visible.length">当前范围暂无记录</p>
            <UiListItem v-for="r in list" :key="r.wo" :tone="statusTone[r.status]">
              <template #title>
                <button @click="navigate(tab, r.wo)">{{ r.wo }}</button>
                <strong>{{ r.name }} · {{ r.quantity }} 台</strong>
                <UiStatusTag :tone="statusTone[r.status]">{{ PROJECT_STATUS[r.status] }}</UiStatusTag>
              </template>
              <template #desc>{{ r.customer }}　{{ r.manager || '未指定负责人' }}</template>
              <template #meta>
              <p v-if="r.missing?.length && tab !== 'missing'" class="warning">{{ r.missing.length }} 条记录到期待核实</p>
              <p v-if="r.focus">重点 · {{ r.focus }}　{{ r.nextAction }}</p>
              <template v-if="tab === 'missing'"
                ><p v-for="(item, i) in r.missing" :key="i" class="warning">{{ item }}</p></template
              >
              <template v-else-if="tab === 'blocks'"
                ><p v-for="b in r.blockers" :key="b.id">
                  <NuxtLink :to="{ path: mobile ? '/m/issues' : '/issues', query: { id: b.id } }">{{ b.title }}</NuxtLink> ·
                  {{ b.category }} · {{ b.owner || '待指派' }} · {{ b.deadline || '未定期限' }} · {{ b.state }}
                  {{ b.overdue ? '已逾期' : '' }}
                </p></template
              >
              <p v-else-if="tab === 'schedule'">
                <span v-for="m in months" :key="m">{{ m }}　{{ r.units.filter((u) => u.assemblyMonth === m).length }} 台　</span>
              </p>
              <p v-else-if="tab === 'delivery'">
                离厂计划 {{ r.units.filter((u) => u.shipmentPlan?.startsWith(month)).length }} / 实际
                {{ r.units.filter((u) => u.departed?.startsWith(month)).length }}　验收计划
                {{ r.units.filter((u) => u.acceptancePlan?.startsWith(month)).length }} / 实际
                {{ r.units.filter((u) => u.accepted?.startsWith(month)).length }}　累计待验收 {{ r.shipped - r.accepted }}
              </p>
              <template v-else
                ><p>
                  合同交期 {{ r.due }}　预计 {{ r.expected || '待核实' }}　设计 {{ r.design }}　采购到货 {{ r.purchase }}　工件
                  {{ r.production }}
                </p>
                <p>
                  组装 {{ r.assembled }} / {{ r.quantity }}　离厂 {{ r.shipped }} / {{ r.quantity }}　验收 {{ r.accepted }} /
                  {{ r.quantity }}　卡滞 {{ r.blockers.length }}
                </p></template
              >
            </template></UiListItem>
            <div v-if="visible.length > size">
              <button :disabled="page === 1" @click="page--">上页</button> {{ page }} / {{ Math.ceil(visible.length / size) }}
              <button :disabled="page * size >= visible.length" @click="page++">下页</button>
            </div>
          </UiSectionCard>
        </template></template
      ></template
    >
  </div>
</template>
<style>
.project-center {
  display: grid;
  gap: 16px;
  min-width: 0;
  font-variant-numeric: tabular-nums;
  color: var(--ft-text);
  overflow-wrap: anywhere;
}
.project-center.compact {
  padding: 10px;
}
.project-center .project-stats,
.project-center .months {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}
.project-center .months {
  grid-template-columns: repeat(6, minmax(0, 1fr));
}
.project-center meter {
  width: 100%;
  accent-color: var(--ft-primary);
}
.project-center nav,
.project-center form,
.project-center .device {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}
.project-center .device,
.project-center details {
  border-bottom: 1px solid var(--ft-border);
  padding: 12px 0;
}
.project-center .device {
  justify-content: space-between;
}
.project-center :is(button, select, input) {
  color: inherit;
  background: var(--ft-card-bg);
  border: 1px solid var(--ft-border);
  border-radius: 6px;
  padding: 6px 10px;
  max-width: 100%;
  min-width: 0;
}
.project-center label {
  max-width: 100%;
}
.project-center label input {
  margin-left: 4px;
}
.project-center :is(button, summary) {
  cursor: pointer;
}
.project-center button:disabled {
  opacity: 0.55;
}
.project-center button[aria-current],
.project-center form button:last-child {
  background: var(--ft-text);
  color: var(--ft-card-bg);
}
.project-center pre {
  white-space: pre-wrap;
  font: inherit;
  line-height: 1.8;
}
.project-center form {
  margin: 12px 0;
}
.project-center p {
  margin: 7px 0;
  color: var(--ft-text-2);
}
.project-center .warning,
.project-center [role='alert'] {
  color: var(--ft-late-text);
}
@media (max-width: 960px) {
  .project-center .project-stats,
  .project-center .months {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .project-center :is(button, select, input:not([type='checkbox'])) {
    min-height: 42px;
  }
  .project-center .device {
    align-items: start;
    flex-direction: column;
  }
  .project-center label input {
    display: block;
    margin: 0;
  }
}
</style>
