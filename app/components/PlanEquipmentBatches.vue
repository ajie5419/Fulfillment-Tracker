<script setup lang="ts">
import { MAX_BATCH, projectBody } from '#shared/project-center'
import type { ClientResponse } from '../utils/transport'

const props = defineProps<{ wo: string }>()
const emit = defineEmits<{ changed: [] }>()
const open = ref(false)
const busy = ref(false)
const error = ref('')
const data = ref<ClientResponse<'/api/projects/batches', 'GET'>>()
const selected = ref<number[]>([])
const batch = ref(1)
const rows = computed(() => {
  // Units without a serial or delivery history may not have a persisted row yet.
  const units = new Map(data.value?.units.map(u => [u.ordinal, u]))
  return Array.from({ length: data.value?.quantity ?? 0 }, (_, i) => ({
    ordinal: i + 1, unit: units.get(i + 1),
  }))
})

async function load() {
  if (busy.value) return
  open.value = true
  busy.value = true
  error.value = ''
  selected.value = []
  data.value = undefined
  try {
    data.value = await clientRequest('/api/projects/batches', { query: { workOrderNumber: props.wo } })
  } catch (e) {
    error.value = apiError(e)
  } finally {
    busy.value = false
  }
}

async function save() {
  if (busy.value || !data.value) return
  const parsed = projectBody.safeParse({
    workOrderNumber: props.wo, version: data.value.version,
    action: { type: 'PLAN_BATCH', units: selected.value, planBatch: batch.value },
  })
  if (!parsed.success) return message.warning('请勾选设备并填写有效的计划批次')
  busy.value = true
  try {
    await clientRequest('/api/projects', { method: 'POST', body: parsed.data })
    emit('changed')
    message.success(`已将 ${selected.value.length} 台设备设为第 ${batch.value} 批`)
  } catch (e) {
    message.error(apiError(e))
    return
  } finally {
    busy.value = false
  }
  await load()
}
</script>

<template>
  <a-button @click="load">设备分批</a-button>
  <a-modal v-model:open="open" :title="`设备分批 · ${wo}`" :footer="null" :closable="!busy" :mask-closable="!busy" :keyboard="!busy">
    <a-result v-if="error" status="error" :title="error">
      <template #extra><a-button @click="load">重试</a-button></template>
    </a-result>
    <a-spin v-else-if="!data" />
    <template v-else>
      <p class="muted">勾选同一批设备后设置批次。请先完成分批，再关联计划节点。已离厂设备、已关联总计划节点或采购需求的批次不可调整。</p>
      <p v-if="!rows.length" class="muted">当前工单暂无设备</p>
      <div class="devices">
        <a-checkbox
          v-for="{ ordinal, unit } in rows" :key="ordinal"
          :checked="selected.includes(ordinal)"
          :disabled="busy || !!unit?.departed || (selected.length >= MAX_BATCH && !selected.includes(ordinal))"
          @change="selected = selected.includes(ordinal) ? selected.filter(n => n !== ordinal) : [...selected, ordinal]"
        >
          {{ ordinal }} 号 · {{ unit?.serial || '待编出厂编号' }} · {{ unit?.planBatch ? `第 ${unit.planBatch} 批` : '未分批' }}
          {{ unit?.departed ? '（已离厂）' : '' }}
        </a-checkbox>
      </div>
      <div class="ft-toolbar">
        <span>已选 {{ selected.length }} / {{ rows.length }} 台</span>
        <UiRefreshButton :disabled="busy" @click="load" />
        <label>计划批次 <a-input-number v-model:value="batch" :min="1" :max="MAX_BATCH" :precision="0" :disabled="busy" /></label>
        <a-button type="primary" :loading="busy" :disabled="!selected.length || !batch" @click="save">设置批次</a-button>
      </div>
    </template>
  </a-modal>
</template>

<style scoped>
.devices {
  display: grid;
  gap: 12px;
  max-height: 45vh;
  overflow: auto;
  overflow-wrap: anywhere;
  margin-bottom: 16px;
}
.devices :deep(.ant-checkbox-wrapper) { margin-inline-start: 0; }
</style>
