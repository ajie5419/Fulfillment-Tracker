<script setup lang="ts">
import { computed } from 'vue'
import { nodeState, planNodeExecutionStatus } from '#shared/status'
import { isPlanProgressNode } from '#shared/plan'
import type { PlanData } from '../composables/usePlanData'

type Node = PlanData['nodes'][number]
export interface GanttRange {
  minMs: number
  spanMs: number
  todayPct: number
  duePct: number | null
  ticks?: number[]
}

const props = defineProps<{
  node: Node
  children: Map<string, Node[]>
  expanded: Set<string>
  published: boolean
  gantt?: GanttRange | null
}>()

function branchNodes(node: Node): Node[] {
  const nodes = isPlanProgressNode(node) ? [node] : []
  for (const child of props.children.get(node.id) ?? []) nodes.push(...branchNodes(child))
  return nodes
}
const execBadge = computed(() => planNodeExecutionStatus(props.node, props.published, props.node.childCount ? branchNodes(props.node) : undefined))
const DAY_MS = 86_400_000
const toMs = (d?: string | null) => (d ? Date.parse(`${d}T00:00:00Z`) : Number.NaN)
const pct = (ms: number, g: GanttRange) => Math.max(0, Math.min(100, ((ms - g.minMs) / g.spanMs) * 100))

const bars = computed(() => {
  const g = props.gantt
  if (!g) return null
  const pEnd = toMs(props.node.planDate)
  if (!Number.isFinite(pEnd)) return null
  const pStart = toMs(props.node.startDate)
  const sMs = Number.isFinite(pStart) ? pStart : pEnd
  const pLeft = pct(sMs, g)
  const pRight = pct(pEnd + DAY_MS, g)
  const realEndStr = props.node.actualDate ?? (props.published && !props.node.dateConflict ? props.node.expectedDate : props.node.planDate)
  const rEnd = toMs(realEndStr)
  const rRight = Number.isFinite(rEnd) ? pct(rEnd + DAY_MS, g) : pRight
  return {
    planStyle: { left: `${pLeft}%`, width: `${Math.max(1.2, pRight - pLeft)}%` },
    realStyle: { left: `${pLeft}%`, width: `${Math.max(1.2, rRight - pLeft)}%` },
  }
})
</script>

<template>
  <div class="item">
    <details :open="expanded.has(node.id)">
      <summary :class="{ source: published && isPlanProgressNode(node) && nodeState(node) === 'SOURCE' }">
        <div class="col-name">
          <i class="dot" :class="`dot-${execBadge.tone}`" aria-hidden="true" />
          <b class="node-name">{{ node.code }} {{ node.name }}</b>
        </div>
        <div class="col-dept">{{ node.deptText }}</div>
        <div class="col-state">
          <small class="state-pill" :class="`tone-${execBadge.tone}`">{{ execBadge.text }}</small>
        </div>
        <div v-if="gantt" class="col-gantt">
          <span v-for="(left, idx) in gantt.ticks ?? []" :key="idx" class="g-grid" :style="{ left: `${left}%` }" />
          <span class="g-today" :style="{ left: `${gantt.todayPct}%` }" />
          <span v-if="gantt.duePct != null" class="g-due" :style="{ left: `${gantt.duePct}%` }" />
          <template v-if="bars">
            <span class="bar-plan" :style="bars.planStyle" />
            <span class="bar-real" :class="`bar-${execBadge.tone}`" :style="bars.realStyle" />
          </template>
        </div>
      </summary>
      <div class="facts-wrap">
        <div class="facts-card">
          <div class="card-head">
            <div class="card-dates">
              <span v-if="node.planDate">计划完成<b>{{ node.planDate }}</b></span>
              <span v-if="node.actualDate">实际完成<b>{{ node.actualDate }}</b></span>
              <span v-else-if="published && node.expectedDate">预计完成<b>{{ node.dateConflict ? '待核实' : node.expectedDate }}</b></span>
            </div>
            <span v-if="published && !node.dateConflict && node.upstream && node.pushedBy" class="pushed">上游影响：{{ node.pushedBy.code }} {{ node.pushedBy.name }}</span>
          </div>
          <div v-for="task in node.tasks" :key="task.kind + task.id" class="task task-row">
            <div class="task-left">
              <NuxtLink :to="task.link">{{ task.name }} ↗</NuxtLink>
              <span class="task-pill">{{ task.statusText }}</span>
            </div>
            <div class="task-right">
              <span v-if="task.ownerName">{{ task.ownerName }}</span>
              <span v-if="task.ownerName && (task.doneDate || task.expectedDate)" class="sep">·</span>
              <span v-if="task.doneDate">实际 {{ task.doneDate }}</span>
              <span v-else-if="task.expectedDate">预计 {{ task.expectedDate }}</span>
            </div>
          </div>
        </div>
      </div>
      <div v-if="children.has(node.id)" class="nested">
        <BoardPlanBranch
          v-for="child in children.get(node.id)"
          :key="child.id"
          :node="child"
          :children="children"
          :expanded="expanded"
          :published="published"
          :gantt="gantt"
        />
      </div>
    </details>
  </div>
</template>

<style scoped>
.item { border-top: 1px solid var(--card-border-subtle); overflow-wrap: anywhere; }
summary {
  display: grid;
  grid-template-columns: minmax(160px, 26%) 76px 128px minmax(180px, 1fr);
  align-items: center;
  gap: 8px;
  cursor: pointer;
  padding: 7px 12px;
  list-style: none;
  transition: background-color 0.12s;
}
summary:hover { background: color-mix(in srgb, var(--ft-fill) 65%, transparent); }
.col-name { display: flex; align-items: center; gap: 6px; min-width: 0; padding-left: 14px; }
.node-name { font-size: 12.5px; font-weight: 500; color: var(--ft-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.col-dept { font-size: 12px; color: var(--ft-text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.col-state { display: flex; align-items: center; }
.col-gantt { position: relative; height: 18px; }
.g-grid { position: absolute; top: -8px; bottom: -8px; border-left: 1px solid var(--card-border-subtle); }
.g-today { position: absolute; top: -8px; bottom: -8px; width: 1.5px; background: var(--ft-primary); opacity: 0.55; }
.g-due { position: absolute; top: -8px; bottom: -8px; border-left: 1.5px dashed var(--ft-late); opacity: 0.6; }
.bar-plan { position: absolute; top: 3px; height: 12px; border-radius: 4px; background: var(--ft-fill); border: 1px solid var(--ft-border); }
.bar-real { position: absolute; top: 5px; height: 8px; border-radius: 4px; background: var(--ft-primary); }
.bar-done { background: var(--ft-done); }
.bar-late { background: var(--ft-late); }
.bar-risk { background: var(--ft-risk); }
.bar-primary { background: var(--ft-primary); }
.bar-none { background: var(--ft-border-hover); }

.dot { width: 6px; height: 6px; border-radius: 50%; flex: none; background: var(--ft-primary); }
.dot-done { background: var(--ft-done); }
.dot-late { background: var(--ft-late); }
.dot-risk { background: var(--ft-risk); }
.dot-primary { background: var(--ft-primary); }
.dot-none { background: var(--ft-text-3); }
.state-pill { display: inline-flex; align-items: center; padding: 1px 7px; border-radius: 999px; font-size: 11px; font-weight: 500; white-space: nowrap; max-width: 100%; overflow: hidden; text-overflow: ellipsis; background: var(--ft-fill); color: var(--ft-text-2); }
.tone-done { background: var(--ft-done-bg); color: var(--ft-done-text); }
.tone-late { background: var(--ft-late-bg); color: var(--ft-late-text); }
.tone-risk { background: var(--ft-risk-bg); color: var(--ft-risk-text); }
.tone-primary { background: var(--ft-primary-bg); color: var(--ft-primary-text); }
.tone-none { background: var(--ft-fill); color: var(--ft-text-2); }
.source { background: color-mix(in srgb, var(--ft-late-bg) 28%, transparent); }

.facts-wrap { padding: 6px 12px 10px 34px; background: color-mix(in srgb, var(--ft-fill) 55%, transparent); border-top: 1px solid var(--card-border-subtle); }
.facts-card { background: var(--card-surface-bg); border: 1px solid var(--card-hairline); border-radius: 8px; box-shadow: var(--card-shadow); overflow: hidden; font-size: 12px; font-variant-numeric: tabular-nums; }
.card-head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 14px; padding: 7px 12px; background: color-mix(in srgb, var(--ft-fill) 35%, var(--card-surface-bg)); }
.card-dates { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 14px; color: var(--ft-text-3); }
.card-dates b { color: var(--ft-text); font-weight: 600; margin-left: 4px; }
.pushed { color: var(--ft-risk-text); font-weight: 500; font-size: 11.5px; }
.task-row { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 12px; padding: 6px 12px; border-top: 1px solid var(--card-border-subtle); color: var(--ft-text-2); }
.task-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
.task-left a { color: var(--ft-primary-text); font-weight: 500; }
.task-pill { display: inline-flex; align-items: center; padding: 1px 7px; border-radius: 999px; font-size: 11px; font-weight: 500; background: var(--ft-fill); color: var(--ft-text-2); white-space: nowrap; }
.task-right { display: flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--ft-text-3); }
.sep { color: var(--ft-border-hover); }
.nested :deep(.col-name) { padding-left: 28px; }
.nested :deep(.facts-wrap) { padding-left: 48px; }

@media (max-width: 820px) {
  summary { grid-template-columns: minmax(0, 1fr) auto; padding-left: 16px; }
  .col-dept, .col-gantt { display: none; }
}
</style>
