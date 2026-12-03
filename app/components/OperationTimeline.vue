<script setup lang="ts">
import { dayNum, numDay, ganttRange } from '#shared/gantt'
import { factoryDay } from '#shared/dates'
import type { Tone } from '#shared/production'

export interface TimelineEntry {
  id: string
  name: string
  detail: string
  start: string | null
  end: string | null
  tone: Tone
  status: string
}
const props = defineProps<{ entries: TimelineEntry[]; selected?: string; contract?: string | null }>()
defineEmits<{ select: [id: string] }>()
const today = factoryDay(new Date())
const MAX_TICKS = 9
const range = computed(() =>
  ganttRange([today, props.contract, ...props.entries.flatMap((e) => [e.start, e.end])], today, 0, 6),
)
const span = computed(() => dayNum(range.value.end) - dayNum(range.value.start) + 1)
const left = (day: string) => ((dayNum(day) - dayNum(range.value.start)) / span.value) * 100
const ticks = computed(() => {
  const step = Math.ceil(span.value / MAX_TICKS)
  return Array.from({ length: Math.ceil(span.value / step) }, (_, i) => numDay(dayNum(range.value.start) + i * step))
})
function bar(e: TimelineEntry) {
  const start = e.start ?? e.end
  if (!start) return null
  const width = (Math.max(1, dayNum(e.end ?? start) - dayNum(start) + 1) / span.value) * 100
  return { left: left(start) + '%', width: width + '%' }
}
</script>
<template>
  <div class="schedule">
    <div class="timeline-head">
      <strong>工序 / 执行方</strong>
      <div class="axis">
        <span v-for="tick in ticks" :key="tick" :style="{ left: left(tick) + '%' }">{{ tick.slice(5) }}</span>
      </div>
    </div>
    <button
      v-for="e in entries"
      :key="e.id"
      type="button"
      class="timeline-row"
      :class="{ selected: selected === e.id }"
      :aria-pressed="selected === e.id"
      @click="$emit('select', e.id)"
    >
      <span class="rowname"
        ><b>{{ e.name }}</b
        ><small>{{ e.detail || '执行方未指定' }}</small></span
      >
      <span class="lane"
        ><i class="today" :style="{ left: left(today) + '%' }" /><i
          v-if="contract"
          class="contract"
          :style="{ left: left(contract) + '%' }"
        />
        <i v-if="bar(e)" class="bar" :class="e.tone" :style="bar(e) ?? undefined" />
        <small>{{ e.start || e.end ? [e.start, e.end].filter(Boolean).join(' 至 ') : '未排日期' }} · {{ e.status }}</small>
      </span>
    </button>
    <div class="key">
      <span>今天 {{ today }}</span
      ><span v-if="contract">合同交期 {{ contract }}</span>
    </div>
  </div>
</template>
<style scoped>
.schedule {
  min-width: 0;
  font-variant-numeric: tabular-nums;
}
.timeline-head,
.timeline-row {
  display: grid;
  grid-template-columns: minmax(110px, 26%) minmax(0, 1fr);
  width: 100%;
  text-align: left;
}
.timeline-head {
  background: var(--ft-fill);
  padding: 9px 0;
  color: var(--ft-text-2);
  font-size: 12px;
}
.timeline-head strong,
.rowname {
  padding: 0 12px;
}
.axis,
.lane {
  position: relative;
  min-width: 0;
  overflow: hidden;
  border-left: 1px solid var(--ft-border);
}
.axis span {
  position: absolute;
  font-size: 10px;
}
.timeline-row {
  border: 0;
  border-bottom: 1px solid var(--ft-border);
  background: var(--ft-card-bg);
  color: var(--ft-text);
  font: inherit;
  cursor: pointer;
}
.timeline-row.selected,
.timeline-row:hover {
  background: var(--ft-primary-bg);
}
.rowname,
.lane {
  min-height: 60px;
}
.rowname {
  display: flex;
  flex-direction: column;
  justify-content: center;
  overflow-wrap: anywhere;
}
.rowname small,
.lane small,
.key {
  font-size: 12px;
  color: var(--ft-text-2);
}
.lane small {
  position: absolute;
  left: 8px;
  bottom: 5px;
}
.bar {
  position: absolute;
  top: 13px;
  min-width: 3px;
  height: 9px;
  border-radius: 6px;
  background: var(--ft-none);
}
.bar.done {
  background: var(--ft-done);
}
.bar.late,
.bar.upstream {
  background: var(--ft-late);
}
.bar.primary {
  background: var(--ft-primary);
}
.bar.risk {
  background: var(--ft-risk);
}
.today,
.contract {
  position: absolute;
  inset-block: 0;
  border-left: 1px dashed var(--ft-primary);
}
.contract {
  border-color: var(--ft-risk);
}
.key {
  display: flex;
  justify-content: space-between;
  padding: 9px 12px;
}
.key span:first-child {
  color: var(--ft-primary-text);
}
</style>
