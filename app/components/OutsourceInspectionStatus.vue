<script setup lang="ts">
import { OUTSOURCE_INSPECTION_LABEL } from '#shared/outsource-inspection'
import type { ClientResponse } from '../utils/transport'

defineProps<{ batches: ClientResponse<'/api/transit', 'GET'>[number]['inspectionBatches'] }>()
</script>

<template>
  <div class="inspection-batches">
    <span v-if="!batches.length" class="detail">暂无关联报检</span>
    <div v-for="batch in batches" :key="batch.id" class="batch">
      <span :class="{ failed: batch.status === 'FAILED', passed: batch.status === 'PASSED' }">
        {{ OUTSOURCE_INSPECTION_LABEL[batch.status] }}
        <template v-if="batch.status !== 'FAILED'">{{ batch.quantity }} 件</template>
        <template v-else-if="batch.failedQty !== null">{{ batch.failedQty }} 件</template>
        <template v-else>（数量待确认）</template>
      </span>
      <small v-if="batch.status === 'FAILED' && batch.failedQty === null" class="detail">本批报检 {{ batch.quantity }} 件</small>
      <small v-if="batch.status === 'FAILED' && batch.failedQty !== null && batch.failedQty < batch.quantity" class="detail">其余 {{ batch.quantity - batch.failedQty }} 件结果待确认</small>
      <small v-if="batch.requestNo" class="detail">{{ batch.requestNo }}</small>
    </div>
  </div>
</template>

<style scoped>
.inspection-batches, .batch { display: grid; }
.inspection-batches { gap: 6px; font-variant-numeric: tabular-nums; }
.batch { gap: 2px; }
.detail { color: var(--ft-text-2); font-size: 12px; overflow-wrap: anywhere; }
.failed { color: var(--ft-late-text); }
.passed { color: var(--ft-done-text); }
</style>
