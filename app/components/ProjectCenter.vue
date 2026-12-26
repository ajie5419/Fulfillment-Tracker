<script setup lang="ts">
import type { ClientResponse } from '../utils/transport'
import {
  DEFAULT_CAPACITY,
  PROJECT_STATUS,
  PROJECT_STATUS_TONE,
  TEXT_LIMIT,
  projectBody,
  rollingMonths,
  type ProjectAction,
} from '#shared/project-center'
import { projectWorkbook } from '../utils/projectWorkbook'
import { todayDay } from '#shared/dates'

defineProps<{ mobile?: boolean }>()
type Board = ClientResponse<'/api/projects', 'GET'>
type Row = Board['rows'][number]

const { data, pending, error, refresh } = await useApiFetch<Board>('/api/projects')
const route = useRoute()
const router = useRouter()

const statusTone = PROJECT_STATUS_TONE

const tabs = {
  ledger: '履约台账',
  schedule: '综合排产',
  delivery: '发货验收',
  coordination: '项目卡滞',
  missing: '到期待核实',
  focus: '重点项目',
  review: '计划审批',
  reports: '周报月报',
  import: '历史导入',
} as const

const tab = computed(() => {
  const raw = String(route.query.view || '')
  if (raw === 'blocks') return 'coordination'
  return Object.hasOwn(tabs, raw) ? raw : 'ledger'
})

const month = ref(todayDay().slice(0, 7))
const search = ref('')
const busy = ref(false)
const failure = ref('')
const success = ref('')
const comments = reactive<Record<string, string>>({})
const prefillCoord = reactive({ wo: '', title: '' })

const rows = computed(() => data.value?.rows ?? [])
const selected = computed(() => rows.value.find((r) => r.wo === route.query.wo))
const filter = ref('')
const visible = computed(() =>
  rows.value.filter(
    (r) =>
      [r.wo, r.name, r.customer, r.contract, r.manager, r.division].join(' ').toLowerCase().includes(search.value.toLowerCase()) &&
      (tab.value !== 'missing' || r.missing?.length) &&
      (tab.value !== 'focus' || r.focus) &&
      (!filter.value || filter.value === r.status),
  ),
)
const recommendedFocusRows = computed(() => rows.value.filter((r) => r.recommendedFocus))
const page = ref(1)
const size = 40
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
const activeCoordCount = computed(() => rows.value.reduce((s, r) => s + r.coordination.length, 0))
const reviews = computed(
  () =>
    data.value?.reviews
      .filter((r) => r.wo.toLowerCase().includes(search.value.toLowerCase()))
      .sort((a, b) => Number(b.pending) - Number(a.pending)) ?? [],
)
const statDisplay = (value: number) => (pending.value || error.value ? '—' : value)

function navigate(view: string, wo?: string) {
  failure.value = success.value = ''
  if (tab.value !== view) filter.value = ''
  void router.replace({ query: { ...route.query, view, wo } })
}

function escalateToCoordination(wo: string, title: string) {
  prefillCoord.wo = wo
  prefillCoord.title = title
  navigate('coordination')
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
    const nextAction = { ...action }
    if (nextAction.type === 'EVENT' && nextAction.event === 'accepted') {
      if (!file) throw new Error('请选择客户验收单')
      const form = new FormData()
      form.append('file', file)
      const result = await clientRequest('/api/uploads', { method: 'POST', query: { kind: 'attachment' }, body: form })
      nextAction.receipt = result[0]?.id
    } else if (nextAction.type === 'DEVICE_RECORD' && file) {
      const form = new FormData()
      form.append('file', file)
      const result = await clientRequest('/api/uploads', { method: 'POST', query: { kind: 'attachment' }, body: form })
      nextAction.fileId = result[0]?.id
    }
    const body = { workOrderNumber: row.wo, version: row.version, action: nextAction }
    const parsed = projectBody.safeParse(body)
    if (!parsed.success) throw new Error(parsed.error.issues.map((i) => i.message).join('，'))
    await clientRequest('/api/projects', { method: 'POST', body })
    success.value =
      nextAction.type === 'SCHEDULE'
        ? '排产已提交，等待领导批准'
        : nextAction.type === 'REVOKE_EVENT'
          ? '已撤销错误登记并记入审计日志'
          : nextAction.type === 'DEVICE_RECORD'
            ? '单台设备档案已归档'
            : '已保存'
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
    <van-nav-bar v-if="mobile" title="项目中心" left-arrow @click-left="navigateTo('/m')" @click-right="refresh()">
      <template #right>刷新</template>
    </van-nav-bar>
    <UiPageHero v-else title="项目中心" summary="全过程履约台账、设备排产、卡滞督办、验收归档与周月报">
      <template #actions><UiRefreshButton @click="refresh()" /></template>
    </UiPageHero>

    <div v-if="error && !pending" role="alert" class="load-error">
      项目数据加载失败：{{ apiError(error) }} <button type="button" @click="refresh()">重试</button>
    </div>
    <p v-else-if="pending">正在读取履约数据…</p>
    <template v-else-if="data">
      <div class="project-stats">
        <UiStatCard label="在手项目" :value="statDisplay(rows.filter((r) => !r.completed).length)" unit="项" />
        <UiStatCard label="交付延期" :value="statDisplay(rows.filter((r) => r.delayed).length)" tone="late" unit="项" />
        <UiStatCard label="已离厂待验收" :value="statDisplay(units.filter((u) => u.departed && !u.accepted).length)" unit="台" />
        <UiStatCard
          label="活跃卡滞 / 异常"
          :value="statDisplay(activeCoordCount + rows.flatMap((r) => r.blockers).length)"
          :sub="`独立卡滞 ${activeCoordCount} · 异常 ${rows.flatMap((r) => r.blockers).length}`"
          tone="risk"
        />
      </div>

      <nav>
        <template v-for="(label, k) in tabs" :key="k">
          <button
            v-if="
              (!['review', 'reports'].includes(k) || data.canPlan || data.canApprove) &&
              (k !== 'import' || data.canPlan)
            "
            type="button"
            :aria-current="tab === k ? 'page' : undefined"
            @click="navigate(k)"
          >
            {{ label }}{{ k === 'review' && queued ? ' (' + queued + ')' : '' }}
          </button>
        </template>
      </nav>

      <p v-if="failure" role="alert">{{ failure }}</p>
      <p v-if="success" role="status">{{ success }}</p>

      <ProjectReports v-if="tab === 'reports'" :today="data.today" />
      <ProjectCoordination
        v-else-if="tab === 'coordination'"
        :mobile="mobile"
        :today="data.today"
        :orders="rows.map((r) => ({ wo: r.wo, name: r.name, customer: r.customer }))"
        :prefill-wo="prefillCoord.wo"
        :prefill-title="prefillCoord.title"
        @changed="refresh()"
      />
      <ProjectHistoryImport
        v-else-if="tab === 'import'"
        :work-orders="rows.map((r) => r.wo)"
        @imported="refresh()"
      />
      <template v-else>
        <form @submit.prevent>
          <input v-model.trim="search" type="search" :placeholder="tab === 'review' ? '查工单号' : '工单、客户、设备、负责人'" />
          <select v-if="tab !== 'review'" v-model="filter">
            <option value="">全部状态</option>
            <option v-for="s in new Set(rows.map((r) => r.status))" :key="s" :value="s">{{ PROJECT_STATUS[s] }}</option>
          </select>
          <input v-if="tab === 'schedule' || tab === 'delivery'" v-model="month" type="month" />
          <button v-if="!mobile && tab !== 'review'" type="button" :disabled="busy" @click="download">导出全部可见台账</button>
        </form>

        <UiSectionCard v-if="tab === 'review'" title="计划审批与版本记录" sub="待审批版本不影响执行。批准总计划后自动下发部门待办。">
          <p v-if="!reviews.length">暂无审批记录</p>
          <UiListItem v-for="r in reviews" :key="r.id">
            <template #title>
              {{ r.wo }} · {{ r.label }}
              <UiStatusTag :tone="r.pending ? 'risk' : 'none'">{{ r.state }}</UiStatusTag>
            </template>
            <template #desc>
              <p>{{ r.author }} 提交于 {{ new Date(r.submitted).toLocaleString() }}　{{ r.approver }} {{ r.comment }}</p>
              <p>{{ r.detail }}</p>
              <NuxtLink :to="{ path: mobile ? '/m/plan' : '/plan', query: { wo: r.wo } }">核对总计划</NuxtLink>
              <form v-if="r.actionable" @submit.prevent>
                <input v-model="comments[r.id]" :maxlength="TEXT_LIMIT" placeholder="审批意见，退回必填" />
                <button :disabled="busy" type="button" @click="decide(r, false)">退回</button>
                <button type="button" :disabled="busy" class="ft-btn-ink" @click="decide(r, true)">批准并执行</button>
              </form>
            </template>
          </UiListItem>
        </UiSectionCard>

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
                  {{ l.plan > l.capacity ? '超出 ' + (l.plan - l.capacity) : '剩余 ' + (l.capacity - l.plan) }} 台 · 实际 {{ l.actual }}
                </p>
              </div>
            </div>
            <form v-if="data.canPlan && month" @submit.prevent="saveCapacity">
              <label>{{ month }} 月产能<input v-model.number="capacity" type="number" min="0" required /></label>
              <button :disabled="busy">保存产能</button>
            </form>
          </UiSectionCard>

          <UiSectionCard
            v-if="tab === 'missing' && data.deptTimeliness.length"
            title="各部门数据更新及时率"
            sub="区分实际未完成、已完成待核实与长期未更新，辅助定位数据维护滞后部门"
          >
            <div class="timeliness-grid">
              <div v-for="d in data.deptTimeliness" :key="d.dept" class="timeliness-card">
                <strong>{{ d.label }}</strong>
                <div class="timeliness-rate" :class="{ warning: d.rate < 80 }">{{ d.rate }}%</div>
                <span class="ft-muted">按期 {{ d.updatedOnTime }} / {{ d.totalDue }} · 长期未更 {{ d.staleCount }}</span>
              </div>
            </div>
          </UiSectionCard>

          <UiSectionCard
            v-if="tab === 'focus' && recommendedFocusRows.length"
            title="系统推荐重点关注（高风险项目）"
            sub="根据合同延期、超期卡滞、离厂超 30 天未验收或排产冲突自动识别"
          >
            <UiListItem v-for="r in recommendedFocusRows.slice(0, 10)" :key="r.wo" tone="risk">
              <template #title>
                <button type="button" @click="navigate('focus', r.wo)">{{ r.wo }}</button>
                <strong>{{ r.name || r.customer }}</strong>
                <UiStatusTag tone="risk">建议纳入重点</UiStatusTag>
              </template>
              <template #desc>
                {{ r.customer }} · 合同交期 {{ r.due }} · 推荐原因：{{ r.recommendedReasons.join('；') }}
              </template>
              <template #extra>
                <button type="button" @click="navigate('focus', r.wo)">维护重点档案</button>
              </template>
            </UiListItem>
          </UiSectionCard>

          <UiSectionCard
            v-if="selected"
            :title="selected.wo + ' · ' + (selected.name || selected.customer)"
            :sub="selected.customer + ' · 合同 ' + selected.quantity + ' 台 · 交期 ' + selected.due"
          >
            <template #extra><button type="button" @click="navigate(tab)">收起</button></template>
            <NuxtLink :to="{ path: mobile ? '/m/plan' : '/plan', query: { wo: selected.wo } }">查看项目计划</NuxtLink>
            <ProjectUnits
              :key="selected.wo + ':' + selected.version"
              :row="selected"
              :can-plan="data.canPlan"
              :today="data.today"
              :busy="busy"
              @save="(a, file) => selected && save(selected, a, file)"
              @escalate="escalateToCoordination"
            />
          </UiSectionCard>

          <UiSectionCard
            :title="tabs[tab as keyof typeof tabs] + ' · ' + visible.length + ' 项'"
            :sub="tab === 'delivery' ? '按所选月份汇总计划与实际台数，未登记不代表未发生' : '选择工单查看单台设备档案、维护计划和登记进度'"
          >
            <p v-if="!visible.length">当前范围暂无记录</p>
            <UiListItem v-for="r in list" :key="r.wo" :tone="statusTone[r.status]">
              <template #title>
                <button type="button" @click="navigate(tab, r.wo)">{{ r.wo }}</button>
                <strong>{{ r.name }} · {{ r.quantity }} 台</strong>
                <UiStatusTag :tone="statusTone[r.status]">{{ PROJECT_STATUS[r.status] }}</UiStatusTag>
                <UiStatusTag v-if="r.focusLevelLabel" tone="risk">{{ r.focusLevelLabel }}</UiStatusTag>
                <UiStatusTag v-if="r.focusKindLabel" tone="none">{{ r.focusKindLabel }}</UiStatusTag>
              </template>
              <template #desc>
                {{ r.customer }}　{{ r.division || '' }}　{{ r.manager || '未指定负责人' }}
                <span v-if="r.historyCount > 0" class="ft-muted"> · 含 {{ r.historyCount }} 条历史台账</span>
              </template>
              <template #meta>
                <p v-if="r.planConflicts.length" class="warning">排产冲突：{{ r.planConflicts[0] }}</p>
                <p v-if="r.missing?.length && tab !== 'missing'" class="warning">{{ r.missing.length }} 条记录到期待核实</p>
                <p v-if="r.focus">
                  重点 · {{ r.focus }}　措施：{{ r.nextAction || '待补充' }}
                  <span v-if="r.nextFollow">　下次跟进：{{ r.nextFollow }}</span>
                  <span v-if="r.decision" class="warning">　需领导决策：{{ r.decision }}</span>
                  <button
                    v-if="tab === 'focus'"
                    type="button"
                    class="inline-btn"
                    @click="escalateToCoordination(r.wo, r.decision || r.focus || `${r.wo} 重点协调`)"
                  >
                    转卡滞督办
                  </button>
                </p>
                <template v-if="tab === 'missing'">
                  <p v-for="(item, i) in r.missingItems" :key="i" class="warning">
                    <UiStatusTag :tone="item.kind === 'STALE' ? 'late' : 'risk'">{{ item.kindLabel }}</UiStatusTag>
                    {{ item.text }}
                  </p>
                </template>
                <p v-else-if="tab === 'schedule'">
                  <span v-for="m in months" :key="m">{{ m }}　{{ r.units.filter((u) => u.assemblyMonth === m).length }} 台　</span>
                </p>
                <p v-else-if="tab === 'delivery'">
                  离厂计划 {{ r.units.filter((u) => u.shipmentPlan?.startsWith(month)).length }} / 实际
                  {{ r.units.filter((u) => u.departed?.startsWith(month)).length }}　验收计划
                  {{ r.units.filter((u) => u.acceptancePlan?.startsWith(month)).length }} / 实际
                  {{ r.units.filter((u) => u.accepted?.startsWith(month)).length }}　累计待验收 {{ r.shipped - r.accepted }}
                </p>
                <template v-else>
                  <p>
                    合同交期 {{ r.due }}　预计 {{ r.expected || '待核实' }}　设计 {{ r.design }}　工艺 {{ r.process }}　采购
                    {{ r.purchase }}　齐套 {{ r.kitting }}　工件 {{ r.production }}
                  </p>
                  <p v-for="b in r.procurement" :key="b.batch ?? 'common'">
                    {{ b.batch ? '第' + b.batch + '批' : '未分批' }} · 物料入库 {{ b.progress }} · 可提货 {{ b.ready }}
                    <UiStatusTag v-if="b.pending" tone="late">已付未发 {{ b.pending }} 项</UiStatusTag>
                  </p>
                  <p>
                    组装 {{ r.assembled }}/{{ r.quantity }}　离厂 {{ r.shipped }}/{{ r.quantity }}　验收 {{ r.accepted }}/{{ r.quantity }}　质量记录
                    {{ r.qualityCount }}　卡滞 {{ r.coordination.length + r.blockers.length }}
                  </p>
                </template>
              </template>
            </UiListItem>
            <div v-if="visible.length > size">
              <button type="button" :disabled="page === 1" @click="page--">上页</button> {{ page }} / {{ Math.ceil(visible.length / size) }}
              <button type="button" :disabled="page * size >= visible.length" @click="page++">下页</button>
            </div>
          </UiSectionCard>
        </template>
      </template>
    </template>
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
.project-center .timeliness-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}
.project-center .timeliness-card {
  border: 1px solid var(--ft-border);
  border-radius: 8px;
  padding: 10px 12px;
  background: var(--ft-card-bg);
}
.project-center .timeliness-rate {
  font-size: 18px;
  font-weight: 600;
  margin: 4px 0;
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
.project-center .ft-btn-ink {
  background: var(--ft-text);
  color: var(--ft-card-bg);
}
.project-center .inline-btn {
  margin-left: 8px;
  padding: 2px 8px;
  font-size: 12px;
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
.project-center .load-error,
.project-center [role='alert'] {
  color: var(--ft-late-text);
}
@media (max-width: 960px) {
  .project-center .project-stats,
  .project-center .months,
  .project-center .timeliness-grid {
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
