<script setup lang="ts">
import { computed } from 'vue'
import { PLAN_DATE_REVIEW, type PlanDateConflict } from '#shared/plan-schedule'

const props = defineProps<{
  conflicts: PlanDateConflict[]
  published?: boolean
  nodeLabels?: ReadonlyMap<string, string>
}>()
const emit = defineEmits<{ locate: [id: string] }>()
const nodes = computed(() => {
  const groups = new Map<string, PlanDateConflict[]>()
  for (const conflict of props.conflicts) {
    const list = groups.get(conflict.nodeId)
    if (list) list.push(conflict)
    else groups.set(conflict.nodeId, [conflict])
  }
  return Array.from(groups, ([id, issues]) => ({
    id, label: props.nodeLabels?.get(id) ?? issues[0]?.nodeName ?? id, issues,
  }))
})
const missingOnly = computed(() => props.conflicts.every(c => c.code === 'MISSING_START'))
const blockers = computed(() => props.conflicts.filter(c => c.blocksPublish).length)
</script>

<template>
  <section v-if="conflicts.length" class="date-conflicts" role="alert" aria-label="计划日期校验">
    <details>
      <summary>
        <strong>{{ nodes.length }} 个节点{{ missingOnly ? '缺少开始日期' : '存在日期问题' }}</strong>
        <span v-if="!published && blockers" class="blocking">{{ blockers }} 项阻止发布</span>
        <span v-else>交期待核实</span>
        <span class="view">查看原因</span>
      </summary>
      <p>{{ PLAN_DATE_REVIEW }} · 预计交期、拖期结论和余量暂不作为有效结论。<template v-if="!published">草稿可保存。<template v-if="blockers">请先解决阻断项再发布。</template></template></p>
      <ul>
        <li v-for="node in nodes" :key="node.id">
          <slot name="node" :id="node.id" :label="node.label">
            <button type="button" @click="emit('locate', node.id)">{{ node.label }} ›</button>
          </slot>
          <div v-for="(issue, index) in node.issues" :key="index">
            {{ issue.message }}<span v-if="!published && blockers && blockers < conflicts.length && issue.blocksPublish" class="blocking">（阻止发布）</span>
          </div>
        </li>
      </ul>
    </details>
  </section>
</template>

<style scoped>
.date-conflicts { padding: 10px 12px; border-radius: 8px; color: var(--ft-text); background: var(--ft-risk-bg); overflow-wrap: anywhere; font-size: 13px; line-height: 1.65; }
summary { cursor: pointer; color: var(--ft-risk-text); }
summary span { display: inline-block; margin-left: 8px; }
.blocking { color: var(--ft-late-text); }
.view, button { color: var(--ft-primary-text); }
button { padding: 4px 0; border: 0; background: none; font: inherit; font-weight: 600; cursor: pointer; text-align: left; overflow-wrap: anywhere; }
p { margin: 8px 0; color: var(--ft-text-2); }
ul { margin: 0; padding: 0; list-style: none; }
li + li { margin-top: 6px; border-top: 1px solid var(--ft-border); }
</style>
