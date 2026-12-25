<script setup lang="ts">
import type { ClientResponse } from '../utils/transport'

type Board = ClientResponse<'/api/projects', 'GET'>
const { data, pending, error, refresh } = await useApiFetch<Board>('/api/projects', { key: 'board-timeliness' })

const missingOrders = computed(() => (data.value?.rows ?? []).filter((r) => r.missingItems.length > 0))
const timeliness = computed(() => data.value?.deptTimeliness ?? [])
</script>

<template>
  <div class="timeliness-wrap">
    <UiSectionCard
      v-if="timeliness.length || missingOrders.length || error"
      title="到期待核实与部门数据更新及时率"
      sub="区分实际未完成、已完成待核实与长期未更新，避免把未填报误判为实际延期"
    >
      <template #extra>
        <UiRefreshButton @click="refresh()" />
      </template>

      <a-result v-if="error && !pending" status="error" title="及时率数据加载失败" :sub-title="apiError(error)">
        <template #extra><a-button size="small" @click="refresh()">重试</a-button></template>
      </a-result>

      <template v-else-if="data">
        <div v-if="timeliness.length" class="rate-grid">
          <div v-for="d in timeliness" :key="d.dept" class="rate-card">
            <div class="rate-dept">{{ d.label }}</div>
            <div class="rate-val" :class="{ late: d.rate < 80 }">{{ d.rate }}%</div>
            <div class="rate-sub">按期 {{ d.updatedOnTime }}/{{ d.totalDue }} · 长期未更 {{ d.staleCount }}</div>
          </div>
        </div>

        <div v-if="missingOrders.length" class="missing-list">
          <UiListItem v-for="r in missingOrders.slice(0, 20)" :key="r.wo" tone="risk" compact>
            <template #title>
              <WoLink :no="r.wo" />
              <strong>{{ r.name || r.customer }}</strong>
              <UiStatusTag tone="risk">{{ r.missingItems.length }} 项待核实</UiStatusTag>
            </template>
            <template #desc>
              <div v-for="(item, idx) in r.missingItems.slice(0, 4)" :key="idx" class="missing-line">
                <UiStatusTag :tone="item.kind === 'STALE' ? 'late' : 'risk'">{{ item.kindLabel }}</UiStatusTag>
                <span>{{ item.text }}</span>
              </div>
            </template>
            <template #extra>
              <NuxtLink :to="{ path: '/delivery', query: { wo: r.wo } }"><a-button size="small">核实登记</a-button></NuxtLink>
            </template>
          </UiListItem>
        </div>
      </template>
    </UiSectionCard>
  </div>
</template>

<style scoped>
.timeliness-wrap { margin-top: 16px; font-variant-numeric: tabular-nums; }
.rate-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-bottom: 12px; }
.rate-card { border: 1px solid var(--ft-border); border-radius: 8px; padding: 10px 12px; background: var(--ft-card-bg); }
.rate-dept { font-size: 12.5px; font-weight: 600; color: var(--ft-text); }
.rate-val { font-size: 18px; font-weight: 600; margin: 4px 0; color: var(--ft-text); }
.rate-val.late { color: var(--ft-late-text); }
.rate-sub { font-size: 12px; color: var(--ft-text-3); }
.missing-list { display: flex; flex-direction: column; }
.missing-line { display: flex; align-items: center; gap: 6px; margin-top: 4px; font-size: 12.5px; color: var(--ft-text-2); }
@media (max-width: 900px) { .rate-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
