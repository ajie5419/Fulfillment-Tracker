<script setup lang="ts">
import { shanghaiDay } from '#shared/dates'
import type { ClientResponse } from '../utils/transport'
const open = ref(false)
const day = ref(shanghaiDay(new Date()))
const busy = ref(false)
const error = ref('')
const result = ref<ClientResponse<'/api/payments/daily','GET'>>()
const unpublished = computed(() => result.value?.rows.filter(r => !r.publishedAt).map(r => r.id) ?? [])
const total = computed(() => ((result.value?.rows ?? []).reduce((n,r) => n + Math.round(r.amount * 100),0)/100).toFixed(2))
async function load(publish = false) {
  if (busy.value) return
  const date = day.value
  const ids = unpublished.value
  busy.value = true
  result.value = undefined
  error.value = ''
  try {
    if (!date) return
    if (publish) {
      const saved = await clientRequest('/api/payments/daily', { method: 'POST', body: { date, ids } })
      message.success('已在系统内发布 ' + saved.count + ' 笔')
    }
    result.value = await clientRequest('/api/payments/daily', { query: { date } })
  } catch (e) { error.value = apiError(e) } finally { busy.value = false }
}
watch(day, () => load())
</script>
<template>
  <a-button @click="open = true; load()">每日实付</a-button>
  <a-modal v-model:open="open" title="每日实付 · 财务确认明细" :footer="null" width="820px">
    <a-space wrap>
      <UiDatePicker v-model:value="day" :disabled="busy" />
      <UiRefreshButton :loading="busy" @click="load()" />
      <span v-if="result">{{ result.rows.length }} 笔 · {{ total }} 元</span>
      <a-popconfirm v-if="result?.canPublish && unpublished.length" title="确认已核对所列的全部未发布明细？" @confirm="load(true)">
        <a-button type="primary">发布 {{ unpublished.length }} 笔</a-button>
      </a-popconfirm>
    </a-space>
    <a-alert v-if="error" type="error" :message="error" />
    <a-table v-else class="ft-table" size="small" :loading="busy" :data-source="result?.rows ?? []" row-key="id" :pagination="false">
      <a-table-column title="工单" data-index="wo" />
      <a-table-column title="供应商" data-index="suppliers" />
      <a-table-column title="批次 / 物料 / 合同" data-index="detail" />
      <a-table-column title="实付（元）" data-index="amount" />
      <a-table-column title="发布状态"><template #default="{record}"><UiStatusTag :tone="record.publishedAt ? 'done' : 'none'">{{ record.publishedAt ? '已发布' : '待发布' }}</UiStatusTag></template></a-table-column>
    </a-table>
  </a-modal>
</template>
