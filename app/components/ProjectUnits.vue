<script setup lang="ts">
import type { ClientResponse } from '../utils/transport'
import {
  CODE_LIMIT,
  DEVICE_DETAIL_LIMIT,
  DEVICE_RECORD_KIND,
  EVENT_TEXT,
  FOCUS_KIND,
  FOCUS_LEVEL,
  MAX_BATCH,
  SITE_LIMIT,
  TEXT_LIMIT,
  type DeviceRecordKind,
  type FocusKind,
  type FocusLevel,
  type ProjectAction,
} from '#shared/project-center'

type Row = ClientResponse<'/api/projects', 'GET'>['rows'][number]
type HistoryItem = ClientResponse<'/api/projects/history', 'GET'>[number]

const props = defineProps<{ row: Row; canPlan: boolean; today: string; busy: boolean }>()
const emit = defineEmits<{ save: [a: ProjectAction, file?: File]; escalate: [wo: string, title: string] }>()

const profile = reactive({
  contract: props.row.contract || '',
  sales: props.row.sales || '',
  focus: props.row.focus || '',
  focusLevel: (props.row.focusLevel || '') as '' | FocusLevel,
  focusKind: (props.row.focusKind || '') as '' | FocusKind,
  nextAction: props.row.nextAction || '',
  nextFollow: props.row.nextFollow || '',
  decision: props.row.decision || '',
})

const selected = ref<number[]>([])
const planBatch = ref(1)
const serial = ref('')
const form = reactive({ assemblyMonth: '', shipmentPlan: '', acceptancePlan: '', reason: '', syncPlan: false })
const date = ref(props.today)
const note = ref('')
const file = ref<File>()

const revokeForm = reactive({
  event: 'accepted' as 'assembled' | 'tested' | 'departed' | 'accepted',
  reason: '',
})

const recordForm = reactive({
  kind: 'QUALITY' as DeviceRecordKind,
  detail: '',
})
const recordFile = ref<File>()

const historyRows = ref<HistoryItem[]>([])
const historyLoaded = ref(false)
const historyLoading = ref(false)
const historyError = ref('')

async function loadHistory() {
  if (historyLoaded.value || historyLoading.value) return
  historyLoading.value = true
  historyError.value = ''
  try {
    historyRows.value = await clientRequest('/api/projects/history', { query: { workOrderNumber: props.row.wo } })
    historyLoaded.value = true
  } catch (e) {
    historyError.value = apiError(e)
  } finally {
    historyLoading.value = false
  }
}

const events = computed(() =>
  Object.entries(EVENT_TEXT).filter(([k]) =>
    k === 'departed'
      ? props.row.rights.ship
      : k === 'assembled' || k === 'tested'
        ? props.row.rights.production
        : props.row.rights.manage,
  ),
)
const event = ref<keyof typeof EVENT_TEXT>(events.value[0]?.[0] as keyof typeof EVENT_TEXT)
const page = ref(1)
const size = 20
const devices = computed(() =>
  Array.from({ length: Math.max(0, Math.min(size, props.row.quantity - (page.value - 1) * size)) }, (_, i) => {
    const n = i + 1 + (page.value - 1) * size
    return {
      n,
      u: props.row.units.find((u) => u.ordinal === n),
      records: props.row.deviceRecords.filter((r) => r.ordinal === n),
    }
  }),
)

watch(selected, (v) => {
  const u = props.row.units.find((u) => u.ordinal === v[0])
  if (v.length === 1) {
    serial.value = u?.serial || ''
    Object.assign(form, {
      assemblyMonth: u?.assemblyMonth || '',
      shipmentPlan: u?.shipmentPlan || '',
      acceptancePlan: u?.acceptancePlan || '',
    })
  }
})

function attach(e: Event) {
  file.value = (e.target as HTMLInputElement).files?.[0]
}
function attachRecordFile(e: Event) {
  recordFile.value = (e.target as HTMLInputElement).files?.[0]
}

function submitProfile() {
  emit('save', {
    type: 'PROFILE',
    contract: profile.contract || null,
    sales: profile.sales,
    focus: profile.focus,
    nextAction: profile.nextAction,
    focusLevel: profile.focus ? profile.focusLevel || null : null,
    focusKind: profile.focus ? profile.focusKind || null : null,
    nextFollow: profile.focus ? profile.nextFollow || null : null,
    decision: profile.focus ? profile.decision || null : null,
  })
}

function submitRecord() {
  if (selected.value.length !== 1) return
  emit(
    'save',
    {
      type: 'DEVICE_RECORD',
      ordinal: Number(selected.value[0]),
      kind: recordForm.kind,
      detail: recordForm.detail,
    },
    recordFile.value,
  )
  recordForm.detail = ''
  recordFile.value = undefined
}
</script>

<template>
  <section class="units-panel">
    <details :open="!!row.focus">
      <summary>
        合同与重点关注 · {{ row.contract || '未录合同号' }} ·
        {{ row.focus ? `${row.focusLevelLabel || '重点'}：${row.focus}` : '普通项目' }}
      </summary>
      <p v-if="row.coordinatedAt" class="ft-muted">上次协调更新：{{ new Date(row.coordinatedAt).toLocaleString() }}</p>
      <form class="profile-grid" @submit.prevent="submitProfile">
        <label>合同编号<input v-model.trim="profile.contract" :maxlength="CODE_LIMIT" :disabled="!canPlan" /></label>
        <label>业务员<input v-model.trim="profile.sales" :maxlength="TEXT_LIMIT" :disabled="!canPlan" /></label>
        <label>
          关注等级
          <select v-model="profile.focusLevel" :disabled="!canPlan">
            <option value="">不设级别</option>
            <option v-for="(label, key) in FOCUS_LEVEL" :key="key" :value="key">{{ label }}</option>
          </select>
        </label>
        <label>
          重点类型
          <select v-model="profile.focusKind" :disabled="!canPlan">
            <option value="">未分类</option>
            <option v-for="(label, key) in FOCUS_KIND" :key="key" :value="key">{{ label }}</option>
          </select>
        </label>
        <label class="wide">
          重点关注原因
          <input v-model.trim="profile.focus" :maxlength="TEXT_LIMIT" :disabled="!canPlan" placeholder="填写原因即纳入重点项目，清空取消重点" />
        </label>
        <label class="wide">
          协调措施
          <input v-model.trim="profile.nextAction" :maxlength="TEXT_LIMIT" :disabled="!canPlan" placeholder="当前已安排的解决与协调措施" />
        </label>
        <label>
          下次跟进日期
          <input v-model="profile.nextFollow" type="date" :disabled="!canPlan" />
        </label>
        <label class="wide">
          需领导决策事项
          <input v-model.trim="profile.decision" :maxlength="TEXT_LIMIT" :disabled="!canPlan" placeholder="例：协调关键采购款 / 组装场地资源" />
        </label>
        <div class="profile-actions">
          <button v-if="canPlan" :disabled="busy" class="ft-btn-ink">保存档案</button>
          <button
            v-if="row.focus || row.decision"
            type="button"
            @click="emit('escalate', row.wo, row.decision || row.focus || `${row.wo} 重点协调`)"
          >
            转为卡滞督办
          </button>
        </div>
      </form>
    </details>

    <div v-if="row.planConflicts.length" class="conflict-box" role="alert">
      <strong>排产与合同交期冲突提醒：</strong>
      <span v-for="(c, idx) in row.planConflicts" :key="idx">{{ c }}；</span>
    </div>

    <details v-if="row.nodes.length">
      <summary>总计划 · {{ row.nodes.length }} 个节点</summary>
      <p v-for="(node, i) in row.nodes" :key="i" :class="{ warning: node.late }">
        {{ node.name }}　基准 {{ node.baseline || '—' }}　计划 {{ node.planned }}　预计 {{ node.expected || '—' }}　实际
        {{ node.actual || '未报' }}
      </p>
    </details>

    <details v-if="row.historyCount > 0" @toggle="(e) => (e.target as HTMLDetailsElement).open && loadHistory()">
      <summary>历史 Excel 导入佐证 · {{ row.historyCount }} 条</summary>
      <p v-if="historyLoading" class="ft-muted">正在加载历史台账记录…</p>
      <p v-else-if="historyError" role="alert" class="warning">{{ historyError }}</p>
      <p v-for="h in historyRows" :key="h.id" class="history-line">
        <UiStatusTag tone="none">{{ h.label }}</UiStatusTag>
        <span>{{ h.sheet }} 第 {{ h.row }} 行：{{ h.description }}</span>
      </p>
    </details>

    <p v-if="row.quantityConflict" class="warning">工单数量已变化，存在超出合同数量的设备，请核对。</p>
    <p>
      勾选设备批量操作 · 已选 {{ selected.length }} 台
      <button type="button" @click="selected = devices.map((d) => d.n)">本页全选</button>
      <button type="button" @click="selected = []">清空</button>
    </p>

    <div v-for="{ n, u, records } in devices" :key="n" class="device-block">
      <div class="device">
        <label>
          <input v-model="selected" type="checkbox" :value="n" :disabled="selected.length >= MAX_BATCH && !selected.includes(n)" />
          <strong>{{ n }} 号</strong> · {{ u?.serial || '待编出厂编号' }} <span v-if="u?.planBatch">计划第 {{ u.planBatch }} 批</span>
        </label>
        <span>组装 {{ u?.assemblyMonth || '未排' }} / {{ u?.assembled || '未报' }}　调试 {{ u?.tested || '未报' }}</span>
        <span>离厂 {{ u?.shipmentPlan || '未排' }} / {{ u?.departed || '未报' }} {{ u?.batch }}</span>
        <span>
          验收 {{ u?.acceptancePlan || '未排' }} / {{ u?.accepted || '未报' }}
          <a v-if="u?.receipt" :href="'/api/files/' + u.receipt" target="_blank" rel="noopener">客户验收单</a>
        </span>
        <span v-if="u?.siteNote">{{ u.siteNote }}</span>
      </div>
      <div v-if="records.length" class="record-list">
        <div v-for="rec in records" :key="rec.id" class="record-item">
          <UiStatusTag tone="none">{{ rec.kindLabel }}</UiStatusTag>
          <span>{{ rec.detail }}</span>
          <a v-if="rec.fileId" :href="'/api/files/' + rec.fileId" target="_blank" rel="noopener">查看附件</a>
          <span class="ft-muted">{{ rec.authorName }} · {{ new Date(rec.createdAt).toLocaleDateString() }}</span>
        </div>
      </div>
    </div>

    <div v-if="row.quantity > size">
      <button type="button" :disabled="page === 1" @click="page--">上页</button> {{ page }} / {{ Math.ceil(row.quantity / size) }}
      <button type="button" :disabled="page * size >= row.quantity" @click="page++">下页</button>
    </div>

    <template v-if="selected.length">
      <form v-if="canPlan && selected.length" @submit.prevent="emit('save', { type: 'PLAN_BATCH', units: selected, planBatch })">
        <label>计划批次<input v-model.number="planBatch" type="number" min="1" :max="MAX_BATCH" required /></label>
        <button :disabled="busy">设置批次</button>
      </form>
      <form
        v-if="row.rights.ship && selected.length === 1"
        @submit.prevent="emit('save', { type: 'SERIAL', ordinal: Number(selected[0]), serial })"
      >
        <label>出厂编号<input v-model.trim="serial" required :maxlength="CODE_LIMIT" /></label>
        <button :disabled="busy">保存编号</button>
      </form>

      <details v-if="canPlan">
        <summary>编制组装、发货和验收计划（支持联动总计划）</summary>
        <p class="ft-muted">所选设备采用同一组日期，空白表示取消该项排期。领导批准后生效。</p>
        <form
          @submit.prevent="
            emit('save', {
              type: 'SCHEDULE',
              units: selected,
              assemblyMonth: form.assemblyMonth || null,
              shipmentPlan: form.shipmentPlan || null,
              acceptancePlan: form.acceptancePlan || null,
              reason: form.reason,
              syncPlan: form.syncPlan,
            })
          "
        >
          <label>组装月份<input v-model="form.assemblyMonth" type="month" /></label>
          <label>计划离厂<input v-model="form.shipmentPlan" type="date" /></label>
          <label>计划验收<input v-model="form.acceptancePlan" type="date" /></label>
          <label>安排依据或变更原因<input v-model.trim="form.reason" required :maxlength="TEXT_LIMIT" /></label>
          <label class="inline-check">
            <input v-model="form.syncPlan" type="checkbox" /> 批准后同步调整已发布总计划中的生产节点日期
          </label>
          <button :disabled="busy" class="ft-btn-ink">提交排产审批</button>
        </form>
      </details>

      <form
        v-if="events.length"
        @submit.prevent="emit('save', { type: 'EVENT', units: selected, event, date, note }, event === 'accepted' ? file : undefined)"
      >
        <label>
          实际节点
          <select v-model="event" @change="note = ''">
            <option v-for="[k, v] in events" :key="k" :value="k">{{ v }}</option>
          </select>
        </label>
        <label>实际日期<input v-model="date" type="date" :max="today" required /></label>
        <label v-if="event === 'departed' || event === 'siteNote'">
          {{ event === 'departed' ? '离厂批次 / 运输信息' : '现场进展或未验收原因' }}
          <input v-model.trim="note" :maxlength="event === 'siteNote' ? SITE_LIMIT : TEXT_LIMIT" required />
        </label>
        <label v-if="event === 'accepted'">
          客户验收单
          <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" required @change="attach" />
        </label>
        <button :disabled="busy" class="ft-btn-ink">确认登记 {{ selected.length }} 台</button>
      </form>

      <details v-if="row.rights.archive && selected.length === 1">
        <summary>补充单台设备档案（质量整改 / 运输 / 出厂资料照片 / 验收闭环）</summary>
        <form @submit.prevent="submitRecord">
          <label>
            档案类别
            <select v-model="recordForm.kind">
              <option v-for="(label, key) in DEVICE_RECORD_KIND" :key="key" :value="key">{{ label }}</option>
            </select>
          </label>
          <label class="wide">
            记录详情
            <input v-model.trim="recordForm.detail" required :maxlength="DEVICE_DETAIL_LIMIT" placeholder="填写检验/整改结论、运输单号、出厂资料清单或遗留闭环说明" />
          </label>
          <label>
            附带照片 / PDF（可选）
            <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" @change="attachRecordFile" />
          </label>
          <button :disabled="busy">归档至 {{ selected[0] }} 号设备</button>
        </form>
      </details>

      <details v-if="row.rights.revoke">
        <summary>错误登记撤销纠错（需保留审计原因）</summary>
        <form @submit.prevent="emit('save', { type: 'REVOKE_EVENT', units: selected, event: revokeForm.event, reason: revokeForm.reason })">
          <label>
            撤销节点
            <select v-model="revokeForm.event">
              <option value="accepted">客户验收单</option>
              <option value="departed">装车离厂</option>
              <option value="tested">调试完成</option>
              <option value="assembled">组装完成</option>
            </select>
          </label>
          <label>
            纠错原因
            <input v-model.trim="revokeForm.reason" required :maxlength="TEXT_LIMIT" placeholder="说明误登记原因，将记入审计日志" />
          </label>
          <button :disabled="busy">确认撤销 {{ selected.length }} 台</button>
        </form>
      </details>
    </template>
  </section>
</template>

<style scoped>
.units-panel { display: grid; gap: 10px; }
.profile-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; align-items: end; }
.profile-grid label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--ft-text-2); }
.profile-grid label.wide { grid-column: 1 / -1; }
.profile-actions { grid-column: 1 / -1; display: flex; gap: 8px; }
.conflict-box { padding: 8px 12px; border: 1px solid var(--ft-border); border-radius: 8px; background: var(--ft-late-bg); color: var(--ft-late-text); font-size: 12px; }
.device-block { border-bottom: 1px solid var(--ft-border); padding-bottom: 8px; }
.device-block .device { border-bottom: none; padding-bottom: 4px; }
.record-list { display: grid; gap: 4px; padding-left: 20px; font-size: 12px; }
.record-item { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; color: var(--ft-text-2); }
.history-line { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; margin: 6px 0; }
.inline-check { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ft-text-2); }
@media (max-width: 720px) {
  .profile-grid { grid-template-columns: 1fr; }
}
</style>
