<script setup lang="ts">
import type { ClientResponse } from '~/utils/transport'
import { factoryDay } from '#shared/dates'
import { chainTones } from '#shared/production'
import type { TimelineEntry } from './OperationTimeline.vue'

type Part = ClientResponse<'/api/parts', 'GET'>[number]
type Plan = ClientResponse<'/api/plan/options', 'GET'>
const props = defineProps<{ part: Part; contract?: string | null; plan: Plan; planError: boolean; canEdit: boolean }>()
const emit = defineEmits<{ changed: []; manage: []; template: [] }>()
const { data: master, error: masterError, refresh: reloadMaster } = await useMaster()
const today = factoryDay(new Date())
const chosen = ref('')
const step = computed(
  () =>
    props.part.steps.find((s) => s.id === chosen.value) ??
    props.part.steps.find((s) => s.status !== 'DONE') ??
    props.part.steps[0],
)
const entries = computed<TimelineEntry[]>(() => {
  const tones = chainTones(props.part.steps, today)
  return props.part.steps.map((s, i) => ({
    id: s.id,
    name: s.seq + '　' + s.processName,
    detail: s.supplierName ?? s.ownerName ?? '',
    start: dayText(s.planStartDate) || null,
    end: dayText(s.dueDate) || null,
    status: STATUS_TEXT[s.status],
    tone: tones[i] === 'done' ? 'done' : tones[i] === 'current' ? 'primary' : tones[i] === 'todo' ? 'none' : 'late',
  }))
})
function values(s: Part['steps'][number]) {
  return {
    mode: s.mode,
    supplierId: s.supplierId ?? undefined,
    ownerId: s.ownerId ?? undefined,
    planStartDate: dayText(s.planStartDate) || undefined,
    dueDate: dayText(s.dueDate) || undefined,
    planNodeId: s.planNodeId ?? undefined,
  }
}
type Fields = ReturnType<typeof values>
const draft = ref<Fields>()
function reset() {
  draft.value = step.value && values(step.value)
}
watch(step, reset, { immediate: true })
const changes = computed(() => {
  const form = draft.value
  if (!step.value || !form) return {}
  const old = values(step.value)
  return Object.fromEntries(
    (Object.keys(old) as (keyof Fields)[]).filter((k) => (form[k] || undefined) !== old[k]).map((k) => [k, form[k] || null]),
  )
})
const dirty = computed(() => Object.keys(changes.value).length > 0)
const busy = ref(false)
async function save() {
  if (!step.value || !dirty.value || !props.canEdit || busy.value) return
  busy.value = true
  try {
    const res = await clientRequest(`/api/steps/${step.value.id}`, { method: 'PATCH', body: changes.value })
    message.success('编排已保存')
    if (res.planWarning) message.warning(res.planWarning)
    emit('changed')
  } catch (err) {
    message.error(apiError(err))
  } finally {
    busy.value = false
  }
}
const modes = Object.entries(MODE_TEXT).map(([value, label]) => ({ value, label }))
const suppliers = computed(() =>
  master.value.suppliers
    .filter((s) =>
      draft.value?.mode === 'SELF' ? s.kind === 'TEAM' : draft.value?.mode !== 'EXTERNAL_OUTSOURCE' || s.kind !== 'TEAM',
    )
    .map((s) => ({ value: s.id, label: s.label })),
)
const users = computed(() => master.value.users.map((u) => ({ value: u.id, label: u.name })))
const nodes = computed(() => props.plan.nodes.map((n) => ({ value: n.id, label: n.seq + '. ' + n.name })))
function changeMode(mode: StepModeKey) {
  if (!draft.value) return
  draft.value.mode = mode
  if (!suppliers.value.some((s) => s.value === draft.value?.supplierId)) draft.value.supplierId = undefined
}
</script>
<template>
  <div class="route-workspace">
    <div class="route-main">
      <header>
        <b>工序路线</b><span>{{ part.steps.length }} 道工序</span>
        <div class="push" />
        <a-button v-if="canEdit && !part.steps.length" @click="$emit('template')">套用模板</a-button
        ><a-button @click="$emit('manage')">{{ canEdit ? '管理工序' : '查看工序' }}</a-button>
      </header>
      <OperationTimeline
        v-if="entries.length"
        :entries="entries"
        :contract="contract"
        :selected="step?.id"
        @select="chosen = $event"
      />
      <a-empty v-else description="这个工件还没有工序" />
      <div class="conditions">
        <b>前置条件</b><span>关联图纸任务 {{ part.related.drawingsDone }} / {{ part.related.drawings }}</span
        ><span>关联采购已到货 {{ part.related.purchasesArrived }} / {{ part.related.purchases }}</span>
      </div>
    </div>
    <aside v-if="step && draft">
      <header>
        <b>{{ canEdit ? '编辑工序' : '工序详情' }}</b
        ><span>{{ step.seq }} / {{ part.steps.length }}</span>
      </header>
      <div class="body">
        <h3>
          {{ step.processName }}　<UiStatusTag :tone="entries.find((e) => e.id === step?.id)?.tone ?? 'none'">{{
            STATUS_TEXT[step.status]
          }}</UiStatusTag>
        </h3>
        <a-alert v-if="masterError" type="error" message="执行方和负责人加载失败"
          ><template #action><a-button size="small" @click="reloadMaster()">重试</a-button></template></a-alert
        >
        <fieldset :disabled="!canEdit || busy">
          <label
            >执行方式<a-select
              :value="draft.mode"
              :options="modes"
              :disabled="!canEdit || step.status !== 'PENDING' || busy"
              @change="(v: unknown) => changeMode(v as StepModeKey)"
          /></label>
          <label
            >{{ draft.mode === 'SELF' ? '执行班组' : '外协厂'
            }}<a-select
              v-model:value="draft.supplierId"
              allow-clear
              show-search
              option-filter-prop="label"
              placeholder="未指定"
              :disabled="!canEdit || !!masterError || busy"
              :options="suppliers"
          /></label>
          <label
            >负责人<a-select
              v-model:value="draft.ownerId"
              allow-clear
              show-search
              option-filter-prop="label"
              placeholder="未指定"
              :options="users"
              :disabled="!canEdit || !!masterError || busy"
          /></label>
          <label
            >应开工日<a-date-picker
              v-model:value="draft.planStartDate"
              value-format="YYYY-MM-DD"
              :disabled="!canEdit || busy"
          /></label>
          <label
            >要求完成日<a-date-picker v-model:value="draft.dueDate" value-format="YYYY-MM-DD" :disabled="!canEdit || busy"
          /></label>
          <label
            >所属总计划节点<a-select
              v-model:value="draft.planNodeId"
              :allow-clear="!plan.published"
              :options="nodes"
              :disabled="!canEdit || planError || !nodes.length || busy"
              placeholder="未挂节点"
          /></label>
        </fieldset>
        <div v-if="canEdit" class="buttons">
          <a-button :disabled="!dirty || busy" @click="reset">取消</a-button
          ><a-button type="primary" :disabled="!dirty" :loading="busy" @click="save">保存编排</a-button>
        </div>
      </div>
    </aside>
  </div>
</template>
<style scoped>
.route-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(240px, 30%);
  gap: 16px;
}
.route-main,
aside {
  border: 1px solid var(--ft-border);
  border-radius: var(--card-radius-inner);
  overflow: hidden;
  min-width: 0;
  background: var(--ft-card-bg);
}
header,
.conditions,
.buttons {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
header {
  padding: 14px 16px;
  border-bottom: 1px solid var(--ft-border);
}
header span,
.conditions {
  font-size: 12px;
  color: var(--ft-text-2);
}
.push {
  flex: 1;
}
.conditions {
  border-top: 1px solid var(--ft-border);
  padding: 12px;
}
.body {
  padding: 14px;
}
.body h3 {
  font-size: 17px;
  margin: 0 0 14px;
}
.body fieldset {
  padding: 0;
  border: 0;
  display: grid;
  gap: 10px;
}
.body label {
  display: grid;
  gap: 4px;
  font-size: 12px;
  color: var(--ft-text-2);
}
.buttons {
  margin-top: 16px;
  justify-content: flex-end;
}
@media (max-width: 990px) {
  .route-workspace {
    grid-template-columns: 1fr;
  }
  .body fieldset {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
