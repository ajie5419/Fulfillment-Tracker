<script setup lang="ts">
import { SYNC_PENDING } from '#shared/lifecycle'
import type { ClientResponse } from '../utils/transport'
import { MAX_BATCH, SITE_LIMIT, TEXT_LIMIT, projectBody, type ProjectAction } from '#shared/project-center'

type ArchiveDossier = ClientResponse<'/api/projects/archive', 'GET'>

const props = defineProps<{ dossier: ArchiveDossier }>()
const emit = defineEmits<{ changed: [] }>()

const selectedKeys = ref<number[]>([])
const busy = ref(false)
const actionType = ref<'siteNote' | 'accepted'>('accepted')
const actionDate = ref(props.dossier.today)
const siteNote = ref('')
const receiptFile = ref<File>()
const revokeReason = ref('')

watch(() => [props.dossier.workOrderNumber, props.dossier.version], () => {
  selectedKeys.value = []
  actionDate.value = props.dossier.today
  siteNote.value = ''
  receiptFile.value = undefined
  revokeReason.value = ''
})

const unitRows = computed(() =>
  Array.from({ length: Math.min(props.dossier.quantity, MAX_BATCH) }, (_, i) => {
    const ordinal = i + 1
    const u = props.dossier.units.find((x) => x.ordinal === ordinal)
    return { ordinal, u }
  }),
)

const awaitingUnits = computed(() => props.dossier.units.filter((u) => u.departed && !u.accepted))
const hasRevokableAcceptance = computed(() => props.dossier.units.some((u) => u.accepted))

const columns = [
  { title: '序号', key: 'ordinal', width: 72 },
  { title: '出厂编号', key: 'serial', width: 150 },
  { title: '出厂检验单号', key: 'inspected', width: 170 },
  { title: '装车离厂（批次）', key: 'departed', width: 170 },
  { title: '客户验收', key: 'accepted', width: 180 },
  { title: '现场进展', key: 'siteNote' },
]

function onPickReceipt(e: Event) {
  receiptFile.value = (e.target as HTMLInputElement).files?.[0]
}

async function runCommand(action: ProjectAction, okText: string) {
  if (busy.value) return
  busy.value = true
  try {
    const nextAction = { ...action }
    if (nextAction.type === 'EVENT' && nextAction.event === 'accepted') {
      if (!receiptFile.value) throw new Error('请选择客户验收单文件（PDF 或图片）')
      const fd = new FormData()
      fd.append('file', receiptFile.value)
      const uploaded = await clientRequest('/api/uploads', { method: 'POST', query: { kind: 'attachment' }, body: fd })
      nextAction.receipt = uploaded[0]?.id
    }
    const body = { workOrderNumber: props.dossier.workOrderNumber, version: props.dossier.version, action: nextAction }
    const parsed = projectBody.safeParse(body)
    if (!parsed.success) throw new Error(parsed.error.issues.map((i) => i.message).join('，'))
    const res = await clientRequest('/api/projects', { method: 'POST', body })
    message.success(res.syncPending ? SYNC_PENDING : okText)
    emit('changed')
  } catch (e) {
    message.error(apiError(e))
  } finally {
    busy.value = false
  }
}

async function submitAcceptance() {
  if (!selectedKeys.value.length) return message.warning('请先勾选已离厂的设备')
  if (actionType.value === 'siteNote' && !siteNote.value.trim()) return message.warning('请填写现场进展或未验收原因')
  await runCommand(
    {
      type: 'EVENT',
      event: actionType.value,
      units: selectedKeys.value,
      date: actionDate.value,
      note: actionType.value === 'siteNote' ? siteNote.value.trim() : '',
    },
    actionType.value === 'accepted' ? '已登记客户验收并归档验收单' : '已更新现场进展',
  )
}

async function submitRevokeAcceptance() {
  if (!selectedKeys.value.length) return message.warning('请勾选需要撤销验收的设备')
  if (!revokeReason.value.trim()) return message.warning('请填写撤销原因')
  await runCommand(
    { type: 'REVOKE_EVENT', event: 'accepted', units: selectedKeys.value, reason: revokeReason.value.trim() },
    '已撤销验收登记，设备退回待验收',
  )
}
</script>

<template>
  <div class="accept-pane">
    <UiSectionCard
      title="单台设备与现场验收台账"
      :sub="awaitingUnits.length ? `还有 ${awaitingUnits.length} 台已离厂待验收，勾选设备后可在下方登记现场进展或上传客户验收单` : '全部设备已完成交付记录；厂内组装、检验与离厂登记请前往「项目计划 → 综合排产与产能」'"
      padding="none"
    >
      <template #extra>
        <NuxtLink :to="{ path: '/plan', query: { tab: 'schedule', scheduleWo: dossier.workOrderNumber } }" class="no-print">
          <a-button size="small">去综合排产登记离厂/检验</a-button>
        </NuxtLink>
      </template>

      <a-table
        :columns="columns"
        :data-source="unitRows"
        row-key="ordinal"
        size="middle"
        :pagination="{ pageSize: 20, hideOnSinglePage: true }"
        :row-selection="dossier.rights.manage || dossier.rights.revoke ? {
          selectedRowKeys: selectedKeys,
          onChange: (keys: Array<string | number>) => { selectedKeys = keys.map(Number) },
        } : undefined"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'ordinal'"><b>{{ record.ordinal }} 号</b></template>
          <template v-else-if="column.key === 'serial'">
            <span class="mono">{{ record.u?.serial || '—' }}</span>
            <div v-if="record.u?.planBatch" class="sub">第 {{ record.u.planBatch }} 批</div>
          </template>
          <template v-else-if="column.key === 'inspected'">
            <div class="mono">{{ record.u?.inspected || '—' }}</div>
            <div v-if="record.u?.inspectionRef" class="sub mono">{{ record.u.inspectionRef }}</div>
          </template>
          <template v-else-if="column.key === 'departed'">
            <div class="mono">{{ record.u?.departed || '未离厂' }}</div>
            <div v-if="record.u?.batch" class="sub">{{ record.u.batch }}</div>
          </template>
          <template v-else-if="column.key === 'accepted'">
            <div class="mono">
              <UiStatusTag v-if="record.u?.accepted" tone="done">{{ record.u.accepted }}</UiStatusTag>
              <UiStatusTag v-else-if="record.u?.departed" tone="risk">待验收</UiStatusTag>
              <span v-else class="sub">—</span>
            </div>
            <a v-if="record.u?.receipt" :href="`/api/files/${record.u.receipt}`" target="_blank" rel="noopener" class="file-link">查看客户验收单</a>
          </template>
          <template v-else-if="column.key === 'siteNote'">
            <span v-if="record.u?.siteNote" class="note-text">{{ record.u.siteNote }}</span>
            <span v-else class="sub">—</span>
          </template>
        </template>
      </a-table>
    </UiSectionCard>

    <div v-if="selectedKeys.length && dossier.rights.manage" class="action-bar no-print">
      <div class="bar-head">
        <strong>已选 {{ selectedKeys.length }} 台设备（{{ selectedKeys.join('、') }} 号）</strong>
        <a-segmented
          v-model:value="actionType"
          size="small"
          :options="[
            { value: 'accepted', label: '上传客户验收单' },
            { value: 'siteNote', label: '登记现场进展' },
          ]"
        />
      </div>
      <div class="bar-inputs">
        <UiDatePicker v-model:value="actionDate" size="small" style="width: 145px" />
        <a-input
          v-if="actionType === 'siteNote'"
          v-model:value="siteNote"
          size="small"
          :maxlength="SITE_LIMIT"
          placeholder="填写现场安装调试进展或未验收原因"
          style="flex: 1; min-width: 240px"
        />
        <input v-else type="file" accept="application/pdf,image/png,image/jpeg,image/webp" @change="onPickReceipt" />
        <a-button size="small" type="primary" class="ft-btn-ink" :loading="busy" @click="submitAcceptance">
          {{ actionType === 'accepted' ? `确认验收 ${selectedKeys.length} 台` : '保存现场进展' }}
        </a-button>
      </div>
    </div>

    <details v-if="selectedKeys.length && dossier.rights.revoke && hasRevokableAcceptance" class="revoke-box no-print">
      <summary>误操作纠错：撤销已选设备的客户验收记录</summary>
      <div class="bar-inputs" style="margin-top: 8px">
        <a-input v-model:value="revokeReason" size="small" :maxlength="TEXT_LIMIT" placeholder="填写撤销验收原因" style="flex: 1; min-width: 220px" />
        <a-button size="small" danger :loading="busy" @click="submitRevokeAcceptance">撤销验收</a-button>
      </div>
    </details>
  </div>
</template>

<style scoped>
.accept-pane { display: flex; flex-direction: column; gap: 12px; }
.sub { font-size: 12px; color: var(--ft-text-3); }
.note-text { font-size: 12.5px; color: var(--ft-text-2); }
.mono { font-variant-numeric: tabular-nums; white-space: nowrap; }
.file-link { display: inline-block; margin-top: 2px; font-size: 12px; color: var(--ft-primary-text); }
.action-bar { display: flex; flex-direction: column; gap: 10px; padding: 14px 16px; border: 1px solid var(--ft-border); border-radius: 10px; background: var(--ft-card-bg); }
.bar-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.bar-inputs { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.revoke-box { padding: 10px 14px; border: 1px dashed var(--ft-border); border-radius: 8px; font-size: 12.5px; color: var(--ft-text-2); }
.revoke-box summary { cursor: pointer; }
@media print { .no-print { display: none !important; } }
</style>
