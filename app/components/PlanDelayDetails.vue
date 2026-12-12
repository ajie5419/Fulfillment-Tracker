<script setup lang="ts">
import { computed, ref } from 'vue'
import { summarizePlanProgress } from '#shared/plan'
import { NODE_STATE_TEXT } from '#shared/status'
import type { PlanData } from '../composables/usePlanData'

/** 仅用于已发布计划，直接从各组明细取数量。 */
const props = defineProps<{ nodes: PlanData['nodes']; mobile?: boolean }>()
const categories = ['SOURCE', 'UPSTREAM', 'REVIEW'] as const
type Category = typeof categories[number]
const tone = { SOURCE: 'late', UPSTREAM: 'upstream', REVIEW: 'risk' } as const
const selected = ref<Category | null>(null)
const groups = computed(() => summarizePlanProgress(props.nodes, true).byState)
const visible = computed(() => categories.filter(key => groups.value[key].length))
const rows = computed(() => selected.value ? groups.value[selected.value] : [])
</script>

<template>
  <div v-if="visible.length" class="delay-details">
    <div class="choices">
      <button
        v-for="key in visible" :key="key" type="button" :aria-expanded="selected === key"
        @click="selected = selected === key ? null : key"
      >
        <van-tag v-if="mobile" size="large" :type="key === 'SOURCE' ? 'danger' : 'warning'">{{ NODE_STATE_TEXT[key] }} {{ groups[key].length }}</van-tag>
        <UiStatusTag v-else :tone="tone[key]">{{ NODE_STATE_TEXT[key] }} {{ groups[key].length }}</UiStatusTag>
        <span aria-hidden="true">{{ selected === key ? '▴' : '▾' }}</span>
      </button>
      <UiHelpTip v-if="!mobile" label="延误节点统计说明">只统计未完成的进度节点。日期冲突先列为待核实。节点自身晚于计划时计为源头延误，仅因前置或子节点顺延时计为受上游影响。节点延误不一定影响合同交期。</UiHelpTip>
    </div>
    <div v-if="selected && rows.length" class="ft-well list">
      <UiListItem v-for="n in rows" :key="n.id" :tone="tone[selected]" compact>
        <template #title>{{ n.code }} {{ n.name }} · {{ n.deptText }}</template>
        <template #desc>
          <template v-if="selected === 'REVIEW'">{{ n.dateConflicts.map(c => c.message).join('。') }}</template>
          <template v-else>
            计划 {{ n.planDate }} · 预计 {{ n.expectedDate }} ·
            <template v-if="selected === 'SOURCE'">自身晚 {{ n.selfDelayDays }} 天</template>
            <template v-else>顺延 {{ n.delayDays }} 天</template>
            <template v-if="n.pushedBy"> · 受 {{ n.pushedBy.code }} {{ n.pushedBy.name }} 影响</template>
          </template>
        </template>
      </UiListItem>
    </div>
  </div>
</template>

<style scoped>
.delay-details { flex: 1 0 100%; min-width: 0; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.choices { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 12px; }
.choices button { display: inline-flex; align-items: center; gap: 4px; padding: 4px 0; border: 0; background: transparent; color: var(--ft-text-2); cursor: pointer; }
.choices button:focus-visible { outline: 2px solid var(--ft-primary); outline-offset: 2px; }
.choices button[aria-expanded="true"] { color: var(--ft-primary-text); }
.list { margin-top: 6px; max-height: 40vh; overflow-y: auto; }
</style>
