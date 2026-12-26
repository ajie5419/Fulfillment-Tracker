<script setup lang="ts">
import type { PlanData } from '../composables/usePlanData'
import { batchLabel } from '#shared/batch-plan'
import { dayDiff } from '#shared/dates'
import { handoffLink } from '#shared/workbench'

type Batch = PlanData['batchProgress'][number]
defineProps<{ rows: Batch[]; mobile?: boolean; onKitPage?: boolean }>()

function delay(row: Batch) {
  return row.shipment && row.estimatedShipment && row.shipped < row.ordinals.length
    ? Math.max(0, dayDiff(row.shipment, row.estimatedShipment)) : 0
}
function state(row: Batch) {
  if (!row.ordinals.length) return { label: '待核对设备', tone: 'risk' } as const
  if (row.accepted === row.ordinals.length) return { label: '已验收', tone: 'done' } as const
  if (row.shipped === row.ordinals.length) return { label: '已离厂', tone: 'primary' } as const
  if (delay(row)) return { label: '预计晚 ' + delay(row) + ' 天', tone: 'late' } as const
  if (row.awaitingPlan) return { label: '待下发', tone: 'risk' } as const
  if (!row.total) return { label: '待关联清单', tone: 'none' } as const
  return row.ready ? { label: '已齐套', tone: 'done' } as const : { label: '未齐套', tone: 'risk' } as const
}
function stepText(step: Batch['next'][number]) {
  return step.owner + ' · ' + step.label + ' · ' + step.units.join('、') + ' 号设备' + (step.due ? ' · 截止 ' + step.due : '')
}
</script>

<template>
  <UiSectionCard title="分批履约" padding="tight" :flat="onKitPage">
    <UiListItem v-for="row in rows" :key="row.batch" :tone="state(row).tone" class="batch">
      <template #title>
        <strong>{{ batchLabel(row.batch) }}</strong>
        <UiStatusTag :tone="state(row).tone">{{ state(row).label }}</UiStatusTag>
        <span v-if="row.ordinals.length">{{ row.ordinals.join('、') }} 号设备</span>
      </template>
      <template #desc>
        <div class="facts">
          <span v-if="row.design">设计完成 {{ row.designed }}/{{ row.design }} 项</span>
          <span v-if="row.issueCount">已下发 {{ row.issueCount }} 份采购计划</span>
          <span>采购到货 {{ row.received }}/{{ row.materials }} 项</span>
          <span v-if="row.unpaid" class="late">提货款待付 {{ row.unpaid }} 笔</span>
          <span>自制件 {{ row.readyParts }}/{{ row.partCount }} 项</span>
          <span v-if="row.percent !== null">齐套 {{ row.percent }}%</span>
          <span v-if="row.assembly">计划组装完成 {{ row.assembly }}</span>
          <span v-if="row.assembly && row.assembled < row.ordinals.length" :class="{ late: row.estimatedAssembly && row.estimatedAssembly > row.assembly }">
            预计 {{ row.estimatedAssembly || '待核对' }}
          </span>
          <span>计划离厂 {{ row.shipment || '未排期' }}</span>
          <span v-if="row.shipment && row.shipped < row.ordinals.length" :class="{ late: delay(row) }">
            预计 {{ row.estimatedShipment || '待核对' }}
          </span>
        </div>
        <div class="facts secondary">
          <span>组装 {{ row.assembled }}</span><span>调试 {{ row.tested }}</span>
          <span v-if="row.inspectionRequired">出检合格 {{ row.inspected }}</span>
          <span>离厂 {{ row.shipped }}</span><span>验收 {{ row.accepted }}/{{ row.ordinals.length }} 台</span>
        </div>
      </template>
      <template #meta>
        <div v-if="row.missing[0] && row.shipped < row.ordinals.length" class="follow">
          <NuxtLink :to="handoffLink(row.missing[0].link, mobile)">
            {{ row.missing[0].name }} · {{ row.missing[0].owner }} · {{ row.missing[0].reason }}
          </NuxtLink>
          <details v-if="row.missing.length > 1">
            <summary>另有 {{ row.missing.length - 1 }} 项未就绪</summary>
            <NuxtLink v-for="(item, i) in row.missing.slice(1)" :key="i" :to="handoffLink(item.link, mobile)">
              {{ item.name }} · {{ item.owner }} · {{ item.reason }}
            </NuxtLink>
          </details>
        </div>
        <div v-for="step in row.next" :key="step.action" class="follow">
          <span v-if="onKitPage && step.action === 'KIT_CHECK'">{{ stepText(step) }}</span>
          <NuxtLink v-else :to="handoffLink(step.link, mobile)">{{ stepText(step) }}</NuxtLink>
        </div>
        <span v-if="row.ready && !row.next.length && row.shipped < row.ordinals.length">等前置节点完成后安排组装</span>
      </template>
    </UiListItem>
  </UiSectionCard>
</template>

<style scoped>
.batch { font-variant-numeric: tabular-nums; overflow-wrap: anywhere; line-height: 1.6; }
.facts { display: flex; flex-wrap: wrap; gap: 2px 14px; }
.secondary { color: var(--ft-text-2); }
.late { color: var(--ft-late-text); font-weight: 600; }
.follow a { display: block; color: var(--ft-primary); padding-block: 3px; }
.follow a:hover { text-decoration: underline; }
.follow summary { cursor: pointer; padding-block: 4px; }
@media (max-width: 600px) {
  .facts { gap: 2px 10px; }
  .follow a, .follow summary { padding-block: 7px; }
}
</style>
