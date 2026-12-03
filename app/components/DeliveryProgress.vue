<script setup lang="ts">
import { factoryDay } from '#shared/dates'
import { dayNum } from '#shared/gantt'
import type { StepMode } from '#shared/production'
import { completion, deliveryMatrix, type DeliveryRow, type MatrixCell } from '~/utils/delivery-matrix'
import type { TimelineEntry } from './OperationTimeline.vue'

const props = defineProps<{ wo: string; timeline: boolean; actions: Record<string, string> }>()
const emit = defineEmits<{ part: [id: string]; act: [id: string] }>()
const { data, error, pending, refresh } = await useApiFetch('/api/production/progress', {
  query: computed(() => ({ wo: props.wo || undefined })),
  default: () => ({ orders: [], parts: [] }),
})
defineExpose({ refresh })
const mode = ref<StepMode>()
const modes = Object.entries(MODE_TEXT).map(([value, label]) => ({ value, label }))
const today = factoryDay(new Date())
const matrix = computed(() => deliveryMatrix(data.value, mode.value ?? '', today))
const contract = computed(() => data.value.orders.find((o) => o.deliveryDate)?.deliveryDate)
const contractHint = computed(() => {
  if (!contract.value) return '未取得合同交期'
  const remaining = dayNum(contract.value) - dayNum(today)
  if (remaining === 0) return '今天交付'
  return remaining > 0 ? '距交付还有 ' + remaining + ' 天' : '已过合同交期 ' + Math.abs(remaining) + ' 天'
})
function totalText(row: DeliveryRow) {
  const result = row.total ?? completion(row.cells.values())
  return result == null ? '—' : result + '%'
}
const shown = (n: number | string | null | undefined) => (error.value || pending.value ? '—' : (n ?? '—'))
const expanded = ref(new Set<string>())
watch(
  matrix,
  (m) => {
    const first = m.groups[0]
    expanded.value = new Set(first ? [first.key, ...first.children.slice(0, 1).map((s) => s.key)] : [])
  },
  { immediate: true },
)
function toggle(key: string) {
  if (expanded.value.has(key)) expanded.value.delete(key)
  else expanded.value.add(key)
}
const flatRows = computed(() => {
  const list: { row: DeliveryRow; level: number }[] = []
  function append(row: DeliveryRow, level: number) {
    list.push({ row, level })
    if (expanded.value.has(row.key)) row.children.forEach((child) => append(child, level + 1))
  }
  matrix.value.groups.forEach((g) => append(g, 0))
  return list
})
function expandAll() {
  expanded.value = expanded.value.size
    ? new Set()
    : new Set(matrix.value.groups.flatMap((g) => [g.key, ...g.children.map((s) => s.key)]))
}
function status(c: MatrixCell) {
  if (c.closed) return { tone: 'done', text: '已完成' } as const
  if (c.openDue && c.openDue < today)
    return { tone: 'late', text: '逾期 ' + (dayNum(today) - dayNum(c.openDue)) + ' 天' } as const
  if (c.openDue === today) return { tone: 'risk', text: '今日截止' } as const
  if (c.blocked) return { tone: 'risk', text: '有异常' } as const
  return c.started ? ({ tone: 'primary', text: '进行中' } as const) : ({ tone: 'none', text: '待执行' } as const)
}
const selectedId = ref('')
const stepRows = computed(() =>
  data.value.parts.flatMap((part) =>
    part.steps.filter((s) => !mode.value || s.mode === mode.value).map((step) => ({ part, step })),
  ),
)
const current = computed(() => stepRows.value.find((r) => r.step.id === selectedId.value))
const entries = computed<TimelineEntry[]>(() =>
  stepRows.value.map(({ part, step }) => {
    const end = step.mode === 'EXTERNAL_OUTSOURCE' ? (step.promised ?? step.due) : step.due
    return {
      id: step.id,
      name: part.name + ' · ' + step.name,
      detail: step.team ?? part.workOrderNumber,
      start: step.start,
      end,
      status: STATUS_TEXT[step.status],
      tone: step.status === 'DONE' ? 'done' : end && end < today ? 'late' : step.status === 'PENDING' ? 'none' : 'primary',
    }
  }),
)
function select(row: DeliveryRow, cell?: MatrixCell) {
  if (!row.partId) return toggle(row.key)
  if (cell?.stepId) selectedId.value = cell.stepId
  else emit('part', row.partId)
}
</script>
<template>
  <div class="ft-page">
    <div class="metrics">
      <UiStatCard
        label="整体进度"
        :value="shown(matrix.progress)"
        unit="%"
        :ratio="matrix.progress == null ? null : matrix.progress / 100"
        tone="primary"
        :sub="matrix.bySet ? '按产品套数加权' : '按有记录的节点件数加权'"
      />
      <UiStatCard label="逾期节点" :value="shown(matrix.late)" unit="个" tone="late" sub="按产品和工序汇总" />
      <UiStatCard label="今日截止" :value="shown(matrix.dueToday)" unit="个" tone="risk" :sub="today" />
      <UiStatCard
        :label="wo ? '合同交期' : '最早合同交期'"
        :value="shown(contract)"
        :sub="!error && !pending ? contractHint : undefined"
      />
    </div>
    <UiSectionCard>
      <template #title>{{ timeline ? '工序时间线' : '工序进度表' }}</template>
      <template #extra
        ><div class="tools">
          <a-select v-model:value="mode" allow-clear placeholder="全部方式" :options="modes" style="width: 130px" />
          <a-button v-if="!timeline && matrix.groups.length" @click="expandAll">{{
            expanded.size ? '收起层级' : '展开层级'
          }}</a-button>
        </div></template
      >
      <a-result v-if="error" status="error" title="工序进度加载失败" :sub-title="apiError(error)"
        ><template #extra><a-button @click="refresh()">重试</a-button></template></a-result
      >
      <a-spin v-else :spinning="pending">
        <a-empty v-if="!matrix.groups.length" :description="mode ? '没有符合此执行方式的工件' : '还没有录入工件'"
          ><NuxtLink :to="{ path: '/parts', query: { wo: wo || undefined } }">前往工序编排</NuxtLink></a-empty
        >
        <template v-else-if="timeline"
          ><OperationTimeline
            v-if="entries.length"
            :entries="entries"
            :selected="selectedId"
            :contract="wo ? contract : null"
            @select="selectedId = $event" /><a-empty v-else description="工件尚未编排工序"
        /></template>
        <div v-else class="scroll">
          <table>
            <thead>
              <tr>
                <th>产品 / 套 / 部件</th>
                <th v-for="col in matrix.columns" :key="col.key">{{ col.title }}</th>
                <th>总进度</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="{ row, level } in flatRows" :key="row.key" :class="{ product: level === 0 }">
                <th scope="row">
                  <button class="name" :style="{ paddingLeft: level * 16 + 8 + 'px' }" @click="select(row)">
                    <span v-if="row.children.length">{{ expanded.has(row.key) ? '▾' : '▸' }}</span> {{ row.name
                    }}<small>{{ row.note }}</small>
                  </button>
                </th>
                <td v-for="col in matrix.columns" :key="col.key">
                  <template v-for="cell in [row.cells.get(col.key)]" :key="col.key">
                    <button
                      v-if="cell"
                      class="cell"
                      :class="[status(cell).tone, { picked: !!cell.stepId && selectedId === cell.stepId }]"
                      @click="select(row, cell)"
                    >
                      <b>{{ completion([cell]) }}%</b
                      ><span class="track"><i :style="{ width: completion([cell]) + '%' }" /></span
                      ><small v-if="!level"
                        >{{ cell.openDue || cell.due || '未排日期' }} · {{ status(cell).text }}</small
                      ></button
                    ><span v-else class="muted">—</span></template
                  >
                </td>
                <td class="total">{{ totalText(row) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </a-spin>
      <footer v-if="current && !error">
        <div>
          <b>{{ current.part.name }} · {{ current.step.name }}</b
          ><small
            >{{ [current.part.setLabel, current.step.team, current.step.owner].filter(Boolean).join(' · ') }}　已完成
            {{ current.step.done }} / {{ current.part.quantity }} 件</small
          >
        </div>
        <a-space
          ><a-button @click="$emit('part', current.part.id)">工序详情</a-button
          ><a-button v-if="actions[current.step.id]" type="primary" @click="$emit('act', current.step.id)">{{
            actions[current.step.id]
          }}</a-button></a-space
        >
      </footer>
    </UiSectionCard>
  </div>
</template>
<style scoped>
.metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
}
.tools,
footer {
  display: flex;
  gap: 10px;
  align-items: center;
  flex-wrap: wrap;
}
.scroll {
  overflow: auto;
}
table {
  border-collapse: collapse;
  width: 100%;
  font-variant-numeric: tabular-nums;
}
th,
td {
  border-bottom: 1px solid var(--ft-border);
  padding: 8px;
  text-align: left;
}
thead th {
  color: var(--ft-text-2);
  font-size: 12px;
  white-space: nowrap;
  background: var(--ft-fill);
}
tbody th {
  min-width: 164px;
}
td {
  min-width: 94px;
}
.product {
  background: var(--ft-fill);
}
button.name,
.cell {
  background: transparent;
  border: 0;
  color: inherit;
  cursor: pointer;
  text-align: left;
  font: inherit;
}
.cell {
  width: 100%;
  padding: 4px;
  border-radius: 5px;
}
.cell:hover,
.cell.picked {
  outline: 1px solid var(--ft-primary);
}
.cell small,
.name small,
footer small {
  display: block;
  margin-top: 4px;
  font-size: 11px;
  font-weight: 400;
  color: var(--ft-text-2);
}
.cell small {
  white-space: nowrap;
}
.cell b,
.total {
  font-weight: 650;
}
.track {
  display: block;
  height: 4px;
  margin: 4px 0;
  border-radius: 5px;
  background: var(--ft-border);
}
.track i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--ft-primary);
}
.done .track i {
  background: var(--ft-done);
}
.late .track i {
  background: var(--ft-late);
}
.late small {
  color: var(--ft-late-text);
}
.risk small {
  color: var(--ft-risk-text);
}
.muted {
  color: var(--ft-text-3);
}
footer {
  justify-content: space-between;
  border-top: 1px solid var(--ft-border);
  padding: 14px 0 0;
}
.total {
  color: var(--ft-primary-text);
}
@media (max-width: 900px) {
  .metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
