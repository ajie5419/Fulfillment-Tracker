<script setup lang="ts">
import type { ClientResponse } from '~/utils/transport'
import { INCOMING_REVIEW_TEXT, needsIncomingReview } from '#shared/purchases'

const props = defineProps<{ workOrderNumber?: string }>()
const emit = defineEmits<{ changed: [] }>()
type Row = ClientResponse<'/api/purchases/incoming', 'GET'>[number]
type Choice = ClientResponse<'/api/purchases/incoming/:id', 'GET'>[number]
const { data, error, pending, refresh } = await useApiFetch('/api/purchases/incoming', {
  query: computed(() => ({ workOrderNumber: props.workOrderNumber })),
  default: () => [],
})
const open = ref(false)
const selected = ref<Row>()
const choices = ref<Choice[]>([])
const lineId = ref<string>()
const busy = ref(false)
const loading = ref(false)
const failed = ref('')
const page = ref(1)
const pageSize = ref(DEFAULT_TABLE_PAGE_SIZE)
const visible = computed(() => data.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
let request = 0
function reset() {
  request++
  selected.value = undefined
  lineId.value = undefined
  choices.value = []
  failed.value = ''
  loading.value = false
}
watch(() => props.workOrderNumber, () => { reset(); page.value = 1 })
watch(data, rows => { page.value = Math.min(page.value, Math.ceil(rows.length / pageSize.value) || 1) })
async function reload() {
  reset()
  await refresh()
}
defineExpose({ reload })
async function choose(row: Row) {
  reset()
  const current = request
  selected.value = row
  loading.value = true
  try {
    const lines = await clientRequest(`/api/purchases/incoming/${encodeURIComponent(row.id)}`)
    if (current === request) choices.value = lines
  } catch (e) {
    if (current === request) failed.value = apiError(e)
  } finally {
    if (current === request) loading.value = false
  }
}
const options = computed(() => choices.value.map(l => ({
  value: l.id,
  label: [l.exact ? '同名' : '名称不同', l.workOrderNumber, l.planBatch ? '第' + l.planBatch + '批' : '', l.materialName, l.qualifiedQty ? '已合格' + l.qualifiedQty : '', l.spec, l.quantity + (l.unit ?? ''), l.supplierName, dayText(l.needDate), l.id].filter(Boolean).join(' · '),
})))
const line = computed(() => choices.value.find(l => l.id === lineId.value))
async function submit(action: 'retry' | 'link' | 'dismiss') {
  const row = selected.value
  if (!row || busy.value || (action === 'link' && !line.value)) return
  busy.value = true
  try {
    const result = await clientRequest(`/api/purchases/incoming/${encodeURIComponent(row.id)}`, {
      method: 'POST', body: action === 'link' ? { action, lineId: line.value?.id ?? '' } : { action },
    })
    if (needsIncomingReview(result.result)) message.warning(INCOMING_REVIEW_TEXT[result.result] + '，请核对采购行')
    else message.success(result.result === 'MATCHED' ? '检验合格，已确认到货' : result.result === 'SKIPPED' ? '已移出待确认，采购状态未改变' : '已关联，将继续跟进检验结果')
    await reload()
    emit('changed')
  } catch (e) {
    message.error(apiError(e))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <a-button @click="open = true; reload()">待确认检验（{{ error || pending ? '—' : data.length }}）</a-button>
  <a-drawer :open="open" title="待确认进货检验" width="min(640px, 100vw)" :closable="!busy" :mask-closable="!busy" @close="open = false; reset()">
    <template #extra><UiRefreshButton :loading="pending || busy" @click="reload" /></template>
    <a-result v-if="error && !pending" status="error" title="检验记录加载失败">
      <template #extra><a-button @click="reload">重试</a-button></template>
    </a-result>
    <a-spin v-else-if="pending" />
    <a-empty v-else-if="!data.length" description="暂无待确认检验" />
    <div v-else-if="selected">
      <a-button size="small" :disabled="busy" @click="reset">返回列表</a-button>
      <UiListItem tone="risk">
        <template #title>{{ selected.partName }} · {{ selected.quantity }} 件</template>
        <template #desc>{{ selected.orders.join('、') }} · {{ selected.requestNo }} · {{ selected.supplierName || '未指定供应商' }}</template>
      </UiListItem>
      <a-alert v-if="failed" type="error" :message="failed">
        <template #action><a-button @click="choose(selected)">重试</a-button></template>
      </a-alert>
      <a-spin v-else-if="loading" />
      <a-space v-else direction="vertical" class="review">
        <span>选择采购行。关联后跟进检验，合格结案时自动确认到货。</span>
        <a-select v-model:value="lineId" class="review" show-search option-filter-prop="label" :options="options" :disabled="busy" placeholder="搜索工单、物料、规格或供应商" not-found-content="没有符合工单、供应商和登记日期的采购行" />
        <a-alert v-if="line" :type="line.exact ? 'info' : 'warning'" :message="options.find(o => o.value === lineId)?.label" />
        <a-space wrap>
          <a-popconfirm :title="line?.exact ? '确认关联这条采购行？' : '物料名称不同，请核实规格、数量和供应商。确认关联？'" :disabled="!line || busy" @confirm="submit('link')">
            <a-button type="primary" class="ft-btn-ink" :disabled="!line || busy">关联采购行</a-button>
          </a-popconfirm>
          <a-button :disabled="busy" @click="submit('retry')">重新匹配</a-button>
          <a-popconfirm v-if="selected.canDismiss" title="已在其他地方处理？移出后不再自动匹配，采购状态保持不变。" @confirm="submit('dismiss')">
            <a-button :disabled="busy">已另行处理</a-button>
          </a-popconfirm>
        </a-space>
      </a-space>
    </div>
    <template v-else>
      <UiListItem v-for="row in visible" :key="row.id" tone="risk">
        <template #title>{{ row.partName }} · {{ row.quantity }} 件</template>
        <template #desc>{{ row.orders.join('、') }} · {{ row.requestNo }} · {{ row.supplierName || '未指定供应商' }}</template>
        <template #meta>{{ INCOMING_REVIEW_TEXT[row.reason] }} · {{ dayText(row.submittedAt) }}</template>
        <template #extra><a-button size="small" @click="choose(row)">核对</a-button></template>
      </UiListItem>
      <UiListPager v-if="data.length > pageSize" :page="page" :page-size="pageSize" :total="data.length" @change="(p, size) => { page = p; pageSize = size }" />
    </template>
  </a-drawer>
</template>

<style scoped>
.review { width: 100%; overflow-wrap: anywhere; }
</style>
