<script setup lang="ts">
import { SYNC_PENDING } from '#shared/lifecycle'
import type { ClientResponse } from '../utils/transport'
import {
  CODE_LIMIT,
  DEVICE_DETAIL_LIMIT,
  DEVICE_RECORD_KIND,
  EVENT_TEXT,
  mayRegisterEvent,
  FOCUS_KIND,
  FOCUS_LEVEL,
  MAX_BATCH,
  SITE_LIMIT,
  TEXT_LIMIT,
  projectBody,
  type DeviceRecordKind,
  type FocusKind,
  type FocusLevel,
  type ProjectAction,
} from '#shared/project-center'

type Board = ClientResponse<'/api/projects', 'GET'>
type Row = Board['rows'][number]
type HistoryItem = ClientResponse<'/api/projects/history', 'GET'>[number]

const props = defineProps<{
  open: boolean
  row: Row | null
  canPlan: boolean
  today: string
}>()
const emit = defineEmits<{ close: []; changed: [] }>()

const activePane = ref<'overview' | 'units' | 'profile' | 'history'>('overview')
const busy = ref(false)
const selectedKeys = ref<number[]>([])
const issueModalOpen = ref(false)

const profile = reactive({
  contract: '',
  sales: '',
  focus: '',
  focusLevel: '' as '' | FocusLevel,
  focusKind: '' as '' | FocusKind,
  nextAction: '',
  nextFollow: '',
  decision: '',
})

const serialValue = ref('')
const eventForm = reactive({
  event: 'departed' as keyof typeof EVENT_TEXT,
  date: props.today,
  note: '',
})
const eventFile = ref<File>()

const recordForm = reactive({
  kind: 'QUALITY' as DeviceRecordKind,
  detail: '',
})
const recordFile = ref<File>()

const revokeForm = reactive({
  event: 'accepted' as 'assembled' | 'tested' | 'inspected' | 'departed' | 'accepted',
  reason: '',
})

const allowedEvents = computed(() => {
  const r = props.row
  if (!r) return []
  return (Object.entries(EVENT_TEXT) as Array<[keyof typeof EVENT_TEXT, string]>)
    .filter(([k]) => mayRegisterEvent(k, r.rights)).map(([value, label]) => ({ value, label }))
})

const historyRows = ref<HistoryItem[]>([])
const historyLoading = ref(false)
const historyError = ref('')

watch(
  () => [props.open, props.row?.wo, props.row?.version] as const,
  ([isOpen]) => {
    const r = props.row
    if (!isOpen || !r) return
    selectedKeys.value = []
    eventFile.value = undefined
    recordFile.value = undefined
    eventForm.date = props.today
    eventForm.note = ''
    Object.assign(profile, {
      contract: r.contract || '',
      sales: r.sales || '',
      focus: r.focus || '',
      focusLevel: (r.focusLevel || '') as '' | FocusLevel,
      focusKind: (r.focusKind || '') as '' | FocusKind,
      nextAction: r.nextAction || '',
      nextFollow: r.nextFollow || '',
      decision: r.decision || '',
    })
    const firstAllowed = allowedEvents.value[0]?.value
    if (firstAllowed) eventForm.event = firstAllowed
    if (activePane.value === 'history' && r.historyCount > 0) void loadHistory()
  },
  { immediate: true },
)

watch(activePane, (pane) => {
  if (pane === 'history' && props.row && props.row.historyCount > 0) void loadHistory()
})

watch(selectedKeys, (keys) => {
  if (keys.length === 1 && props.row) {
    const u = props.row.units.find((x) => x.ordinal === keys[0])
    serialValue.value = u?.serial || ''
  }
})



const unitRows = computed(() => {
  const r = props.row
  if (!r) return []
  return Array.from({ length: Math.min(r.quantity, MAX_BATCH) }, (_, i) => {
    const ordinal = i + 1
    const u = r.units.find((x) => x.ordinal === ordinal)
    const records = r.deviceRecords.filter((rec) => rec.ordinal === ordinal)
    return { ordinal, u, records }
  })
})

const columns = [
  { title: '序号', key: 'ordinal', width: 64 },
  { title: '出厂编号', key: 'serial', width: 130 },
  { title: '组装 / 调试', key: 'build', width: 150 },
  { title: '离厂（计划 / 实际）', key: 'ship', width: 185 },
  { title: '验收（计划 / 实际）', key: 'accept', width: 185 },
  { title: '档案 / 现场', key: 'records', width: 170 },
]

async function loadHistory() {
  if (!props.row || historyLoading.value) return
  historyLoading.value = true
  historyError.value = ''
  try {
    historyRows.value = await clientRequest('/api/projects/history', { query: { workOrderNumber: props.row.wo } })
  } catch (e) {
    historyError.value = apiError(e)
  } finally {
    historyLoading.value = false
  }
}

async function runCommand(action: ProjectAction, file?: File, okText = '已保存') {
  const r = props.row
  if (!r || busy.value) return
  busy.value = true
  try {
    const nextAction = { ...action }
    if (nextAction.type === 'EVENT' && nextAction.event === 'accepted') {
      if (!file) throw new Error('请选择客户验收单文件（PDF 或图片）')
      const fd = new FormData()
      fd.append('file', file)
      const uploaded = await clientRequest('/api/uploads', { method: 'POST', query: { kind: 'attachment' }, body: fd })
      nextAction.receipt = uploaded[0]?.id
    } else if (nextAction.type === 'DEVICE_RECORD' && file) {
      const fd = new FormData()
      fd.append('file', file)
      const uploaded = await clientRequest('/api/uploads', { method: 'POST', query: { kind: 'attachment' }, body: fd })
      nextAction.fileId = uploaded[0]?.id
    }
    const body = { workOrderNumber: r.wo, version: r.version, action: nextAction }
    const parsed = projectBody.safeParse(body)
    if (!parsed.success) throw new Error(parsed.error.issues.map((i) => i.message).join('，'))
    const result = await clientRequest('/api/projects', { method: 'POST', body })
    message.success(result.syncPending ? SYNC_PENDING : okText)
    emit('changed')
  } catch (e) {
    message.error(apiError(e))
  } finally {
    busy.value = false
  }
}

function submitProfile() {
  void runCommand(
    {
      type: 'PROFILE',
      contract: profile.contract || null,
      sales: profile.sales,
      focus: profile.focus,
      nextAction: profile.nextAction,
      focusLevel: profile.focus ? profile.focusLevel || null : null,
      focusKind: profile.focus ? profile.focusKind || null : null,
      nextFollow: profile.focus ? profile.nextFollow || null : null,
      decision: profile.focus ? profile.decision || null : null,
    },
    undefined,
    '合同与重点关注档案已保存',
  )
}

function submitSerial() {
  if (selectedKeys.value.length !== 1 || !serialValue.value.trim()) return message.warning('请填写出厂编号')
  void runCommand({ type: 'SERIAL', ordinal: Number(selectedKeys.value[0]), serial: serialValue.value.trim() }, undefined, '出厂编号已保存')
}

function submitEvent() {
  if (!selectedKeys.value.length) return message.warning('请先勾选至少一台设备')
  void runCommand(
    {
      type: 'EVENT',
      units: selectedKeys.value,
      event: eventForm.event,
      date: eventForm.date,
      note: eventForm.note.trim(),
    },
    eventForm.event === 'accepted' ? eventFile.value : undefined,
    `已登记 ${selectedKeys.value.length} 台设备`,
  )
}

function submitRecord() {
  if (selectedKeys.value.length !== 1 || !recordForm.detail.trim()) return message.warning('请填写单台档案记录详情')
  void runCommand(
    { type: 'DEVICE_RECORD', ordinal: Number(selectedKeys.value[0]), kind: recordForm.kind, detail: recordForm.detail.trim() },
    recordFile.value,
    '单台设备档案已归档',
  )
  recordForm.detail = ''
  recordFile.value = undefined
}

function submitRevoke() {
  if (!selectedKeys.value.length || !revokeForm.reason.trim()) return message.warning('请勾选设备并填写纠错原因')
  void runCommand(
    { type: 'REVOKE_EVENT', units: selectedKeys.value, event: revokeForm.event, reason: revokeForm.reason.trim() },
    undefined,
    '已撤销误登记并写入审计日志',
  )
  revokeForm.reason = ''
}

function onPickEventFile(e: Event) {
  eventFile.value = (e.target as HTMLInputElement).files?.[0]
}
function onPickRecordFile(e: Event) {
  recordFile.value = (e.target as HTMLInputElement).files?.[0]
}
</script>

<template>
  <a-drawer :open="open" width="min(900px, 100vw)" :title="row ? `${row.wo} · ${row.name || row.customer}（合同 ${row.quantity} 台）` : '设备与交付档案'" @close="emit('close')">
    <template #extra>
      <a-space v-if="row">
        <NuxtLink :to="`/wo/${encodeURIComponent(row.wo)}`"><a-button size="small">工单详情</a-button></NuxtLink>
        <NuxtLink :to="{ path: '/plan', query: { wo: row.wo } }"><a-button size="small">项目总计划</a-button></NuxtLink>
        <a-button size="small" @click="issueModalOpen = true">上报异常/卡滞</a-button>
      </a-space>
    </template>

    <template v-if="row">
      <div class="drawer-head">
        <a-segmented
          v-model:value="activePane"
          :options="[
            { value: 'overview', label: '履约全貌与资料' },
            { value: 'units', label: `现场验收与单台 (${row.quantity})` },
            { value: 'profile', label: row.focus ? '合同与重点关注 · 重点' : '合同与重点关注' },
            { value: 'history', label: `历史表格佐证 (${row.historyCount})` },
          ]"
        />
        <span class="meta-text">客户：{{ row.customer }} · 合同交期：{{ row.due }}</span>
      </div>

      <ProjectArchiveOverview v-if="activePane === 'overview'" :wo="row.wo" />

      <!-- 单台设备列表与批量操作 -->
      <div v-else-if="activePane === 'units'" class="pane-stack">
        <NuxtLink v-if="canPlan" :to="{ path: '/plan', query: { wo: row.wo } }">前往项目总计划设置设备分批</NuxtLink>
        <a-alert v-if="row.quantityConflict" type="warning" show-icon message="工单数量已变化，存在超出合同数量的设备记录，请核对。" />
        <a-alert v-if="row.planConflicts.length" type="error" show-icon :message="`排产与交期冲突：${row.planConflicts.join('；')}`" />

        <a-table
          :columns="columns"
          :data-source="unitRows"
          row-key="ordinal"
          size="small"
          :pagination="{ pageSize: 15, hideOnSinglePage: true }"
          :row-selection="{
            selectedRowKeys: selectedKeys,
            onChange: (keys: Array<string | number>) => { selectedKeys = keys.map(Number) },
          }"
        >
          <template #bodyCell="{ column, record }">
            <template v-if="column.key === 'ordinal'"><b>{{ record.ordinal }} 号</b></template>
            <template v-else-if="column.key === 'serial'">{{ record.u?.serial || '待编' }}<div v-if="record.u?.planBatch" class="sub">计划第 {{ record.u.planBatch }} 批</div></template>
            <template v-else-if="column.key === 'build'">
              <div class="mono">组装 {{ record.u?.assemblyMonth || '—' }} / {{ record.u?.assembled || '未报' }}</div>
              <div class="sub mono">调试 {{ record.u?.tested || '未报' }} · 出厂检验 {{ record.u?.inspected || '未报' }} {{ record.u?.inspectionRef }}</div>
            </template>
            <template v-else-if="column.key === 'ship'">
              <div class="mono">{{ record.u?.shipmentPlan || '未排' }} / {{ record.u?.departed || '未报' }}</div>
              <div v-if="record.u?.batch" class="sub">批次 {{ record.u.batch }}</div>
            </template>
            <template v-else-if="column.key === 'accept'">
              <div class="mono">{{ record.u?.acceptancePlan || '未排' }} / {{ record.u?.accepted || '未报' }}</div>
              <a v-if="record.u?.receipt" :href="`/api/files/${record.u.receipt}`" target="_blank" rel="noopener" class="file-link">查看验收单</a>
            </template>
            <template v-else-if="column.key === 'records'">
              <div v-if="record.u?.siteNote" class="sub">{{ record.u.siteNote }}</div>
              <div v-for="rec in record.records" :key="rec.id" class="rec-line">
                <UiStatusTag tone="none">{{ rec.kindLabel }}</UiStatusTag>
                <span>{{ rec.detail }}</span>
                <a v-if="rec.fileId" :href="`/api/files/${rec.fileId}`" target="_blank" rel="noopener">附件</a>
              </div>
              <span v-if="!record.u?.siteNote && !record.records.length" class="sub">—</span>
            </template>
          </template>
        </a-table>

        <div v-if="selectedKeys.length" class="ops-tray">
          <div class="ops-title">已选 {{ selectedKeys.length }} 台设备（{{ selectedKeys.join('、') }} 号）</div>

          <div v-if="row.rights.ship && selectedKeys.length === 1" class="ops-card">
            <span class="ops-label">维护出厂编号</span>
            <a-input v-model:value="serialValue" :maxlength="CODE_LIMIT" size="small" placeholder="输入全局唯一出厂编号" style="max-width: 240px" />
            <a-button size="small" :loading="busy" @click="submitSerial">保存编号</a-button>
          </div>

          <div v-if="allowedEvents.length" class="ops-card">
            <span class="ops-label">批量登记实绩</span>
            <a-select v-model:value="eventForm.event" :options="allowedEvents" size="small" style="width: 150px" @change="eventForm.note = ''" />
            <UiDatePicker v-model:value="eventForm.date" size="small" style="width: 140px" />
            <a-input
              v-if="eventForm.event === 'departed' || eventForm.event === 'siteNote' || eventForm.event === 'inspected'"
              v-model:value="eventForm.note"
              size="small"
              :maxlength="eventForm.event === 'siteNote' ? SITE_LIMIT : TEXT_LIMIT"
              :placeholder="eventForm.event === 'inspected' ? '出厂检验单号（必填）' : eventForm.event === 'departed' ? '离厂批次 / 运输信息（必填）' : '现场进展或未验收原因（必填）'"
              style="flex: 1; min-width: 180px"
            />
            <input v-if="eventForm.event === 'accepted'" type="file" accept="application/pdf,image/png,image/jpeg,image/webp" @change="onPickEventFile" />
            <a-button size="small" type="primary" class="ft-btn-ink" :loading="busy" @click="submitEvent">确认登记 {{ selectedKeys.length }} 台</a-button>
          </div>

          <div v-if="row.rights.archive && selectedKeys.length === 1" class="ops-card">
            <span class="ops-label">补充单台档案</span>
            <a-select
              v-model:value="recordForm.kind"
              size="small"
              style="width: 150px"
              :options="Object.entries(DEVICE_RECORD_KIND).map(([value, label]) => ({ value, label }))"
            />
            <a-input v-model:value="recordForm.detail" size="small" :maxlength="DEVICE_DETAIL_LIMIT" placeholder="质量整改、运输记录、出厂资料或验收闭环说明" style="flex: 1; min-width: 180px" />
            <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" @change="onPickRecordFile" />
            <a-button size="small" :loading="busy" @click="submitRecord">归档</a-button>
          </div>

          <div v-if="row.rights.revoke" class="ops-card">
            <span class="ops-label">错误登记撤销</span>
            <a-select
              v-model:value="revokeForm.event"
              size="small"
              style="width: 130px"
              :options="[
                { value: 'accepted', label: '客户验收单' },
                { value: 'departed', label: '装车离厂' },
                { value: 'inspected', label: '出厂检验合格' },
                { value: 'tested', label: '调试完成' },
                { value: 'assembled', label: '组装完成' },
              ]"
            />
            <a-input v-model:value="revokeForm.reason" size="small" :maxlength="TEXT_LIMIT" placeholder="填写误登记纠错原因（记入审计）" style="flex: 1; min-width: 180px" />
            <a-button size="small" danger :loading="busy" @click="submitRevoke">撤销 {{ selectedKeys.length }} 台</a-button>
          </div>
        </div>
        <p v-else class="sub">勾选上方任意一台或多台设备即可批量登记组装/调试/离厂/验收、补充单台档案或纠错撤销。</p>
      </div>

      <!-- 合同与重点关注档案 -->
      <div v-else-if="activePane === 'profile'" class="pane-stack">
        <p v-if="row.coordinatedAt" class="sub">上次协调更新：{{ new Date(row.coordinatedAt).toLocaleString() }}</p>
        <a-form layout="vertical" class="ft-modal-grid">
          <a-form-item label="合同编号">
            <a-input v-model:value="profile.contract" :maxlength="CODE_LIMIT" :disabled="!canPlan" placeholder="合同号（全局唯一）" />
          </a-form-item>
          <a-form-item label="业务员">
            <a-input v-model:value="profile.sales" :maxlength="TEXT_LIMIT" :disabled="!canPlan" />
          </a-form-item>
          <a-form-item label="重点关注等级">
            <a-select
              v-model:value="profile.focusLevel"
              allow-clear
              :disabled="!canPlan"
              placeholder="普通项目可留空"
              :options="Object.entries(FOCUS_LEVEL).map(([value, label]) => ({ value, label }))"
            />
          </a-form-item>
          <a-form-item label="重点关注分类">
            <a-select
              v-model:value="profile.focusKind"
              allow-clear
              :disabled="!canPlan"
              placeholder="选择重点分类"
              :options="Object.entries(FOCUS_KIND).map(([value, label]) => ({ value, label }))"
            />
          </a-form-item>
          <a-form-item label="重点关注原因（清空取消重点）" class="ft-modal-span2">
            <a-input v-model:value="profile.focus" :maxlength="TEXT_LIMIT" :disabled="!canPlan" placeholder="填写原因即纳入重点项目关注" />
          </a-form-item>
          <a-form-item label="当前协调措施" class="ft-modal-span2">
            <a-input v-model:value="profile.nextAction" :maxlength="TEXT_LIMIT" :disabled="!canPlan" />
          </a-form-item>
          <a-form-item label="下次跟进日期">
            <UiDatePicker v-model:value="profile.nextFollow" :disabled="!canPlan" style="width: 100%" />
          </a-form-item>
          <a-form-item label="需领导决策事项">
            <a-input v-model:value="profile.decision" :maxlength="TEXT_LIMIT" :disabled="!canPlan" placeholder="例：协调关键采购付款或组装资源" />
          </a-form-item>
        </a-form>
        <div class="profile-foot">
          <a-button v-if="canPlan" type="primary" class="ft-btn-ink" :loading="busy" @click="submitProfile">保存档案</a-button>
          <a-button @click="issueModalOpen = true">以此事项上报异常 / 督办</a-button>
        </div>
      </div>

      <!-- 历史 Excel 佐证 -->
      <div v-else class="pane-stack">
        <a-spin :spinning="historyLoading">
          <a-alert v-if="historyError" type="error" :message="historyError" />
          <a-empty v-else-if="!historyRows.length" description="该工单暂无导入的历史 Excel 佐证记录" />
          <UiListItem v-for="h in historyRows" :key="h.id" compact>
            <template #title>
              <UiStatusTag tone="none">{{ h.label }}</UiStatusTag>
              <span>{{ h.sheet }} · 第 {{ h.row }} 行</span>
            </template>
            <template #desc>{{ h.description }}</template>
          </UiListItem>
        </a-spin>
      </div>

      <IssueReportModal
        :open="issueModalOpen"
        :work-order-number="row.wo"
        :initial-description="row.decision || row.focus || ''"
        @close="issueModalOpen = false"
        @done="() => { issueModalOpen = false; emit('changed') }"
      />
    </template>
  </a-drawer>
</template>

<style scoped>
.drawer-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 14px; }
.meta-text { font-size: 12.5px; color: var(--ft-text-2); font-variant-numeric: tabular-nums; }
.pane-stack { display: flex; flex-direction: column; gap: 12px; font-variant-numeric: tabular-nums; }
.mono { font-variant-numeric: tabular-nums; font-size: 12.5px; }
.sub { font-size: 12px; color: var(--ft-text-3); margin: 0; }
.file-link { font-size: 12px; color: var(--ft-primary-text); }
.rec-line { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; font-size: 12px; margin-top: 2px; }
.ops-tray { background: var(--card-tray-bg); border: 1px solid var(--card-border); border-radius: var(--card-radius-outer); padding: 10px; display: flex; flex-direction: column; gap: 8px; }
.ops-title { font-size: 12.5px; font-weight: 600; color: var(--ft-text); }
.ops-card { background: var(--card-surface-bg); border: 1px solid var(--card-border); border-radius: var(--card-radius-inner); padding: 8px 10px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.ops-label { font-size: 12px; font-weight: 600; color: var(--ft-text-2); min-width: 78px; }
.profile-foot { display: flex; gap: 8px; }
</style>
