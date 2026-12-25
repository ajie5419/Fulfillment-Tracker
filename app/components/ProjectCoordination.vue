<script setup lang="ts">
import type { ClientResponse } from '../utils/transport'
import {
  COORDINATION_ACTION,
  COORDINATION_KIND,
  COORDINATION_NOTE,
  COORDINATION_STATE,
  COORDINATION_TITLE,
  type CaseState,
  type CoordinationBody,
} from '#shared/coordination'

const props = defineProps<{
  mobile?: boolean
  orders: Array<{ wo: string; name: string | null; customer: string }>
  prefillWo?: string
  prefillTitle?: string
  today: string
}>()
const emit = defineEmits<{ changed: [] }>()

type Board = ClientResponse<'/api/projects/coordination', 'GET'>
type CaseItem = Board['items'][number]

const { data, pending, error, refresh } = await useApiFetch<Board>('/api/projects/coordination')

const stateFilter = ref<'ALL' | CaseState>('ALL')
const categoryFilter = ref('')
const keyword = ref('')
const showCreate = ref(false)
const busy = ref(false)
const failure = ref('')
const success = ref('')

const createForm = reactive({
  title: '',
  category: 'PURCHASE' as keyof typeof COORDINATION_KIND,
  ownerId: '',
  deadline: props.today,
  note: '',
  impacts: [{ wo: '', unitsText: '', days: 0 }],
})

watch(
  () => [props.prefillWo, props.prefillTitle] as const,
  ([wo, title]) => {
    if (!wo) return
    showCreate.value = true
    createForm.impacts = [{ wo, unitsText: '', days: 0 }]
    if (title) createForm.title = title.slice(0, COORDINATION_TITLE)
  },
  { immediate: true },
)

const actionNotes = reactive<Record<string, string>>({})
const reassignOwner = reactive<Record<string, string>>({})
const reassignDeadline = reactive<Record<string, string>>({})

const items = computed(() => data.value?.items ?? [])
const filtered = computed(() => {
  const q = keyword.value.trim().toLowerCase()
  return items.value.filter((item) => {
    if (stateFilter.value !== 'ALL' && item.state !== stateFilter.value) return false
    if (categoryFilter.value && item.category !== categoryFilter.value) return false
    if (!q) return true
    const haystack = [
      item.title,
      item.categoryLabel,
      item.ownerName,
      item.departmentName,
      ...item.impacts.map((i) => `${i.wo} ${i.projectName ?? ''} ${i.customerName ?? ''}`),
    ]
      .join(' ')
      .toLowerCase()
    return haystack.includes(q)
  })
})

function addImpactRow() {
  createForm.impacts.push({ wo: '', unitsText: '', days: 0 })
}
function removeImpactRow(index: number) {
  if (createForm.impacts.length > 1) createForm.impacts.splice(index, 1)
}
function parseUnitList(text: string): number[] {
  const cleaned = text
    .split(/[,，、\s]+/)
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0)
  return [...new Set(cleaned)]
}

async function submitCreate() {
  if (busy.value) return
  busy.value = true
  failure.value = ''
  success.value = ''
  try {
    const impacts = createForm.impacts
      .filter((row) => row.wo.trim())
      .map((row) => ({ wo: row.wo.trim(), units: parseUnitList(row.unitsText), days: Math.max(0, Number(row.days) || 0) }))
    if (!impacts.length) throw new Error('请至少关联一个受影响工单')
    const body: CoordinationBody = {
      action: 'CREATE',
      title: createForm.title.trim(),
      category: createForm.category,
      ownerId: createForm.ownerId,
      deadline: createForm.deadline,
      impacts,
      note: createForm.note.trim(),
    }
    await clientRequest('/api/projects/coordination', { method: 'POST', body })
    showCreate.value = false
    createForm.title = ''
    createForm.note = ''
    createForm.impacts = [{ wo: '', unitsText: '', days: 0 }]
    success.value = '卡滞事项已上报并通知责任人'
    await refresh()
    emit('changed')
  } catch (e) {
    failure.value = apiError(e)
  } finally {
    busy.value = false
  }
}

async function runAction(item: CaseItem, action: Exclude<CoordinationBody['action'], 'CREATE'>) {
  if (busy.value) return
  const note = (actionNotes[item.id] ?? '').trim()
  if (!note) {
    failure.value = '请先填写处理说明、批示要求或验证意见'
    return
  }
  busy.value = true
  failure.value = ''
  success.value = ''
  try {
    const body: CoordinationBody =
      action === 'REASSIGN'
        ? {
            action: 'REASSIGN',
            id: item.id,
            version: item.version,
            note,
            ownerId: reassignOwner[item.id] || item.ownerId,
            deadline: reassignDeadline[item.id] || item.deadline,
          }
        : { action, id: item.id, version: item.version, note }
    await clientRequest('/api/projects/coordination', { method: 'POST', body })
    actionNotes[item.id] = ''
    success.value = `已执行：${COORDINATION_ACTION[action]}`
    await refresh()
    emit('changed')
  } catch (e) {
    failure.value = apiError(e)
  } finally {
    busy.value = false
  }
}

const levelTone = (level: CaseItem['level']) => (level === 'RED' ? 'late' : level === 'YELLOW' ? 'risk' : 'primary')
const levelLabel = (level: CaseItem['level']) => (level === 'RED' ? '红色督办' : level === 'YELLOW' ? '黄色催办' : '临期提醒')
const stateTone = (state: CaseState) => (state === 'CLOSED' ? 'done' : state === 'VERIFY' ? 'primary' : 'risk')
</script>

<template>
  <div class="coord-view">
    <UiSectionCard title="项目卡滞与协调督办" sub="支持跨工单、多设备影响归口；责任人反馈提交验证，独立验证人关闭，领导可批示督办。">
      <template #extra>
        <button v-if="data?.canCreate" type="button" class="ft-btn-ink" @click="showCreate = !showCreate">
          {{ showCreate ? '收起上报' : '＋ 上报项目卡滞' }}
        </button>
        <UiRefreshButton @click="refresh()" />
      </template>

      <div v-if="error && !pending" role="alert" class="coord-error">
        卡滞数据加载失败：{{ apiError(error) }}
        <button type="button" @click="refresh()">重试</button>
      </div>
      <p v-else-if="pending" class="ft-muted">正在读取项目卡滞与协调事项…</p>
      <template v-else-if="data">
        <div class="coord-stats">
          <UiStatCard label="活跃卡滞" :value="data.summary.open + data.summary.verify" unit="项" tone="risk" />
          <UiStatCard label="已超期 / 红灯" :value="data.summary.overdue" :sub="`红灯督办 ${data.summary.red} 项`" tone="late" />
          <UiStatCard label="影响项目 / 设备" :value="data.summary.affectedProjects" :sub="`涉及 ${data.summary.affectedUnits} 台设备`" />
          <UiStatCard
            label="卡滞解决率"
            :value="data.summary.resolutionRate === null ? '—' : data.summary.resolutionRate + '%'"
            :sub="`已闭环 ${data.summary.closed} / ${data.summary.total}`"
            tone="done"
          />
        </div>

        <p v-if="failure" role="alert" class="warning">{{ failure }}</p>
        <p v-if="success" role="status">{{ success }}</p>

        <div v-if="showCreate && data.canCreate" class="coord-create">
          <h4>新建跨项目卡滞 / 协调督办</h4>
          <form @submit.prevent="submitCreate">
            <label>
              卡滞类别
              <select v-model="createForm.category" required>
                <option v-for="(label, key) in COORDINATION_KIND" :key="key" :value="key">{{ label }}</option>
              </select>
            </label>
            <label class="wide">
              卡滞事项描述
              <input v-model.trim="createForm.title" required :maxlength="COORDINATION_TITLE" placeholder="例：液压泵站未付款导致 4 台无法组装" />
            </label>
            <label>
              责任人
              <select v-model="createForm.ownerId" required>
                <option value="">请选择责任人</option>
                <option v-for="u in data.owners" :key="u.id" :value="u.id">{{ u.name }}{{ u.department ? ' · ' + u.department : '' }}</option>
              </select>
            </label>
            <label>
              要求解决日期
              <input v-model="createForm.deadline" type="date" required />
            </label>
            <div class="impacts-box">
              <div class="impacts-head">
                <strong>影响项目与设备范围</strong>
                <button type="button" @click="addImpactRow">＋ 增加关联工单</button>
              </div>
              <div v-for="(imp, idx) in createForm.impacts" :key="idx" class="impact-row">
                <select v-model="imp.wo" required>
                  <option value="">选择工单</option>
                  <option v-for="o in orders" :key="o.wo" :value="o.wo">{{ o.wo }} · {{ o.name || o.customer }}</option>
                </select>
                <input v-model="imp.unitsText" placeholder="设备序号如 1,2（留空=整单）" />
                <label>预计延期(天)<input v-model.number="imp.days" type="number" min="0" max="3650" /></label>
                <button v-if="createForm.impacts.length > 1" type="button" @click="removeImpactRow(idx)">移除</button>
              </div>
            </div>
            <label class="wide">
              具体问题与协调要求
              <input v-model.trim="createForm.note" required :maxlength="COORDINATION_NOTE" placeholder="说明当前阻塞点、所需支持或初步措施" />
            </label>
            <button type="submit" :disabled="busy" class="ft-btn-ink">提交上报</button>
          </form>
        </div>

        <div v-if="data.categoryStats.length" class="cat-strip">
          <button
            type="button"
            class="cat-chip"
            :class="{ active: !categoryFilter }"
            @click="categoryFilter = ''"
          >
            全部分类 ({{ data.summary.total }})
          </button>
          <button
            v-for="c in data.categoryStats"
            :key="c.key"
            type="button"
            class="cat-chip"
            :class="{ active: categoryFilter === c.key }"
            @click="categoryFilter = categoryFilter === c.key ? '' : c.key"
          >
            {{ c.label }} · 活跃 {{ c.active }} / 已闭 {{ c.closed }}
          </button>
        </div>

        <form class="coord-toolbar" @submit.prevent>
          <select v-model="stateFilter">
            <option value="ALL">全部状态</option>
            <option v-for="(label, key) in COORDINATION_STATE" :key="key" :value="key">{{ label }}</option>
          </select>
          <input v-model.trim="keyword" type="search" placeholder="查卡滞标题、工单、责任人、部门" />
          <NuxtLink :to="mobile ? '/m/issues' : '/risks?tab=issues'">原异常管理模块</NuxtLink>
        </form>

        <p v-if="!filtered.length" class="ft-muted">当前筛选下暂无卡滞事项</p>
        <UiListItem
          v-for="item in filtered"
          :key="item.id"
          :tone="item.level === 'RED' ? 'late' : item.state === 'CLOSED' ? 'done' : 'risk'"
        >
          <template #title>
            <UiStatusTag tone="none">{{ item.categoryLabel }}</UiStatusTag>
            <strong>{{ item.title }}</strong>
            <UiStatusTag :tone="stateTone(item.state)">{{ item.stateLabel }}</UiStatusTag>
            <UiStatusTag v-if="item.level" :tone="levelTone(item.level)">{{ levelLabel(item.level) }}</UiStatusTag>
          </template>
          <template #desc>
            责任人：{{ item.ownerName }}（{{ item.departmentName || '未分配部门' }}）· 要求解决：{{ item.deadline }} · 已持续 {{ item.durationDays }} 天
            <span v-if="item.overdueDays > 0" class="warning"> · 超期 {{ item.overdueDays }} 天</span>
            · 影响 {{ item.totalImpactOrders }} 项工单 / {{ item.affectedUnits }} 台设备
            <span v-if="item.maxDelayDays > 0" class="warning"> · 预计影响交期 {{ item.maxDelayDays }} 天</span>
          </template>
          <template #meta>
            <div class="impact-tags">
              <span v-for="imp in item.impacts" :key="imp.wo" class="impact-pill">
                <WoLink :no="imp.wo" /> {{ imp.projectName || imp.customerName || '' }}
                （{{ imp.units.length ? imp.units.join('、') + ' 号' : `全单 ${imp.unitCount} 台` }}{{ imp.days ? `，延 ${imp.days} 天` : '' }}）
              </span>
            </div>

            <div v-if="item.actions.length" class="action-bar">
              <input
                v-model="actionNotes[item.id]"
                :maxlength="COORDINATION_NOTE"
                placeholder="填写处理进展、退回理由、验证说明或领导批示"
              />
              <template v-if="item.actions.includes('REASSIGN')">
                <select v-model="reassignOwner[item.id]">
                  <option value="">改派责任人({{ item.ownerName }})</option>
                  <option v-for="u in data.owners" :key="u.id" :value="u.id">{{ u.name }}</option>
                </select>
                <input v-model="reassignDeadline[item.id]" type="date" :placeholder="item.deadline" />
              </template>
              <button
                v-for="act in item.actions"
                :key="act"
                type="button"
                :disabled="busy"
                :class="{ 'ft-btn-ink': act === 'DIRECT' || act === 'CLOSE' || act === 'SUBMIT' }"
                @click="runAction(item, act)"
              >
                {{ COORDINATION_ACTION[act] }}
              </button>
            </div>

            <details class="coord-history">
              <summary>处理与督办记录 ({{ item.history.length }})</summary>
              <p v-for="h in item.history" :key="h.id">
                <strong>{{ h.actionLabel }}</strong> · {{ h.actorName }} · {{ new Date(h.createdAt).toLocaleString() }}：{{ h.note }}
              </p>
            </details>
          </template>
        </UiListItem>
      </template>
    </UiSectionCard>
  </div>
</template>

<style scoped>
.coord-view { display: grid; gap: 14px; font-variant-numeric: tabular-nums; }
.coord-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 12px; }
.coord-error { color: var(--ft-late-text); display: flex; align-items: center; gap: 10px; }
.coord-create { padding: 14px; border: 1px solid var(--ft-border); border-radius: 10px; background: var(--ft-fill); margin: 10px 0 14px; }
.coord-create h4 { margin: 0 0 10px; font-size: 14px; color: var(--ft-text); }
.coord-create form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin: 0; }
.coord-create label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--ft-text-2); }
.coord-create label.wide { grid-column: 1 / -1; }
.impacts-box { grid-column: 1 / -1; border: 1px solid var(--ft-border); border-radius: 8px; padding: 10px; background: var(--ft-card-bg); display: grid; gap: 8px; }
.impacts-head { display: flex; align-items: center; justify-content: space-between; }
.impact-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.cat-strip { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0; }
.cat-chip { font-size: 12px; padding: 4px 10px; border-radius: 999px; border: 1px solid var(--ft-border); background: var(--ft-card-bg); color: var(--ft-text-2); cursor: pointer; }
.cat-chip.active { background: var(--ft-text); color: var(--ft-card-bg); border-color: var(--ft-text); }
.coord-toolbar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin: 10px 0; }
.impact-tags { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0; }
.impact-pill { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border: 1px solid var(--ft-border); border-radius: 6px; background: var(--ft-fill); font-size: 12px; color: var(--ft-text-2); }
.action-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 8px 0; }
.action-bar input[type='text'], .action-bar input:not([type]) { flex: 1 1 240px; }
.coord-history { margin-top: 6px; font-size: 12px; color: var(--ft-text-2); }
.coord-history summary { cursor: pointer; }
@media (max-width: 960px) {
  .coord-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .coord-create form { grid-template-columns: 1fr; }
}
</style>
