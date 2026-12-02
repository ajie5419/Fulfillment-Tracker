<script setup lang="ts">
import { isPlanStartLate } from '#shared/plan-validation'
import { DRAWING_TASK_TYPE_TEXT, OUTSOURCE_DISCIPLINE_TEXT, TECH_GROUP_TEXT, inferTechGroup, type DrawingTaskTypeKey, type OutsourceDisciplineKey, type TechGroupKey } from '#shared/drawing'
/**
 * Edit task assignment, planned dates and optional links. Completion, customer
 * confirmation and cancellation are separate list actions; saving never changes cancellation.
 * presetNode：从工单详情"总计划"页签的节点"分解"打开时传入，新建时预选所属节点，日期默认取节点计划日。
 */
const props = defineProps<{ open: boolean; task: DrawingRow | null; workOrderNumber?: string; presetNode?: { id: string; planDate: string } | null }>()
const emit = defineEmits<{ close: []; done: [id: string] }>()

const { data: workOrders, error: ordersError, refresh: refreshOrders } = await useWorkOrders()
const { data: master, error: masterError, refresh: refreshMaster } = await useMaster()

const empty = () => ({
  workOrderNumber: undefined as string | undefined,
  componentName: '',
  taskType: 'DRAWING' as DrawingTaskTypeKey,
  subType: undefined as OutsourceDisciplineKey | undefined,
  techGroup: undefined as TechGroupKey | undefined,
  ownerId: undefined as string | undefined,
  planDate: undefined as string | undefined,
  startDate: undefined as string | undefined,
  planNodeId: null as string | null | undefined,
  needsCustomerConfirm: false,
  customerPlanDate: undefined as string | undefined,
  note: '',
})
const taskTypeOptions = Object.entries(DRAWING_TASK_TYPE_TEXT).map(([value, label]) => ({ value, label }))
const disciplineOptions = Object.entries(OUTSOURCE_DISCIPLINE_TEXT).map(([value, label]) => ({ value, label }))
const techGroupOptions = Object.entries(TECH_GROUP_TEXT).map(([value, label]) => ({ value, label }))
function inferWorkOrderTechGroup(woNo: string | undefined): TechGroupKey | undefined {
  if (!woNo) return undefined
  const w = workOrders.value.find((x) => x.workOrderNumber === woNo)
  return inferTechGroup(w?.division, w?.projectName) ?? undefined
}
const form = reactive(empty())
const saving = ref(false)
const editing = computed(() => !!props.task)
/** A save belongs to the form session that started it, even if the same ID is reopened. */
let formVersion = 0
let loadingForm = false

watch(
  [() => props.open, () => props.task?.id, () => props.workOrderNumber, () => props.presetNode?.id, () => props.presetNode?.planDate],
  ([open]) => {
    formVersion++
    saving.value = false
    if (!open) return
    loadingForm = true
    const t = props.task
    Object.assign(
      form,
      t
        ? {
            workOrderNumber: t.workOrderNumber,
            componentName: t.componentName,
            taskType: t.taskType ?? 'DRAWING',
            subType: t.subType ?? undefined,
            techGroup: t.techGroup ?? inferWorkOrderTechGroup(t.workOrderNumber),
            ownerId: t.ownerId ?? undefined,
            planDate: dayText(t.planDate),
            startDate: t.startDate ? dayText(t.startDate) : undefined,
            planNodeId: t.planNodeId,
            needsCustomerConfirm: t.needsCustomerConfirm,
            customerPlanDate: t.customerPlanDate ? dayText(t.customerPlanDate) : undefined,
            note: t.note ?? '',
          }
        : {
            ...empty(),
            workOrderNumber: props.workOrderNumber,
            techGroup: inferWorkOrderTechGroup(props.workOrderNumber),
            planNodeId: props.presetNode?.id ?? null,
            planDate: props.presetNode?.planDate,
          },
    )
    loadingForm = false
  },
  { immediate: true, flush: 'sync' },
)
onBeforeUnmount(() => { formVersion++ })

watch(
  () => form.workOrderNumber,
  (wo) => {
    if (loadingForm) return
    form.planNodeId = null
    form.techGroup = inferWorkOrderTechGroup(wo)
  },
  { flush: 'sync' },
)
/** 技术部的人排前面（按部门对照换算出的业务部门，班组、科室对到技术部的也算） */
const ownerOptions = computed(() =>
  [...master.value.users]
    .sort((a, b) => Number(b.businessDept === 'TECH') - Number(a.businessDept === 'TECH'))
    .map((u) => ({ value: u.id, label: `${u.name}（${u.department || '无部门'}）` })),
)
async function submit() {
  if (!props.open || saving.value) return
  const version = formVersion
  const task = props.task
  if (!form.workOrderNumber) return message.warning('请选择工单')
  if (!form.componentName.trim()) return message.warning('请填写任务名称')
  if (!form.planDate) return message.warning('请选择计划完成日')
  if (isPlanStartLate(form.startDate, form.planDate)) return message.warning('计划开始日不能晚于计划完成日')
  const body = {
    componentName: form.componentName.trim(),
    taskType: form.taskType,
    subType: form.taskType === 'PURCHASE_OUTSOURCE' ? (form.subType ?? null) : null,
    techGroup: form.techGroup ?? null,
    ownerId: form.ownerId ?? null,
    planDate: form.planDate,
    startDate: form.startDate ?? null,
    planNodeId: form.planNodeId ?? null,
    needsCustomerConfirm: form.needsCustomerConfirm,
    customerPlanDate: form.needsCustomerConfirm ? (form.customerPlanDate ?? null) : null,
    note: form.note.trim() || null,
  }
  saving.value = true
  try {
    if (task) {
      const r = await drawingSend(`/api/drawings/${task.id}`, 'PATCH', body)
      if (version !== formVersion) return
      message.success(drawingResultText(r, '已保存'))
      if (r.planWarning) message.warning(r.planWarning)
      emit('done', task.id)
    } else {
      const r = await drawingSend('/api/drawings', 'POST', { ...body, workOrderNumber: form.workOrderNumber })
      if (version !== formVersion) return
      message.success('已新建设计任务')
      if (r.planWarning) message.warning(r.planWarning)
      emit('done', r.id)
    }
  } catch (e) {
    if (version === formVersion) message.error(apiError(e))
  } finally {
    if (version === formVersion) saving.value = false
  }
}
</script>

<template>
  <a-modal :open="open" :title="editing ? '编辑设计任务' : '新建设计任务'" ok-text="保存" :confirm-loading="saving" :closable="!saving" :mask-closable="!saving" :cancel-button-props="{ disabled: saving }" width="640px" @ok="submit" @cancel="emit('close')">
    <a-form layout="vertical" class="ft-modal-stack">
      <a-alert v-if="ordersError || masterError" type="error" message="工单或负责人加载失败"><template #action><a-button @click="refreshOrders(); refreshMaster()">重试</a-button></template></a-alert>
      <div class="ft-modal-card">
        <div class="ft-modal-sec">任务与排期</div>
        <div class="ft-modal-grid form-grid">
          <a-form-item label="工单" required>
            <a-select
              v-model:value="form.workOrderNumber"
              :disabled="editing"
              show-search
              option-filter-prop="label"
              placeholder="选择工单"
              :options="workOrders.map((w) => ({ value: w.workOrderNumber, label: `${w.workOrderNumber}　${w.projectName ?? w.customerName}` }))"
            />
          </a-form-item>
          <a-form-item label="所属技术组">
            <a-select v-model:value="form.techGroup" allow-clear placeholder="按工单事业部自动带出" :options="techGroupOptions" />
          </a-form-item>
          <a-form-item label="任务类型" required class="ft-modal-span2">
            <a-segmented v-model:value="form.taskType" :options="taskTypeOptions" />
          </a-form-item>
          <a-form-item v-if="form.taskType === 'PURCHASE_OUTSOURCE'" label="外购件专业" class="ft-modal-span2">
            <a-segmented v-model:value="form.subType" :options="disciplineOptions" />
          </a-form-item>
          <a-form-item label="任务名称" required><a-input v-model:value="form.componentName" :maxlength="191" :placeholder="form.taskType === 'DRAWING' ? '如：车架结构总图' : form.taskType === 'PURCHASE_OUTSOURCE' ? '如：油缸及液压泵站清单' : '如：Q355B 钢板与型材清单'" /></a-form-item>
          <a-form-item label="设计负责人">
            <a-select v-model:value="form.ownerId" allow-clear show-search option-filter-prop="label" placeholder="不选 = 技术部负责人" :options="ownerOptions" />
          </a-form-item>
          <a-form-item label="计划开始日"><UiDatePicker v-model:value="form.startDate" style="width: 100%" /></a-form-item>
          <a-form-item required>
            <template #label>计划完成日 <UiHelpTip label="设计预警规则">未完成设计时，按系统设置在临近计划完成日预警；超过计划完成日提示逾期。</UiHelpTip></template>
            <UiDatePicker v-model:value="form.planDate" style="width: 100%" />
          </a-form-item>
        </div>
        <div class="confirmation-box">
          <a-checkbox v-model:checked="form.needsCustomerConfirm">需要客户确认</a-checkbox>
          <UiHelpTip label="设计完成与客户确认">登记设计完成后计入总计划节点进度；任务的图纸发放和客户确认继续单独跟踪。需要客户确认的任务，发放并确认后才进入“已完成”。</UiHelpTip>
          <a-form-item v-if="form.needsCustomerConfirm" label="客户确认计划日" class="confirmation-date">
            <UiDatePicker v-model:value="form.customerPlanDate" placeholder="未确定可暂不填" style="width: 100%" />
            <div v-if="isPlanStartLate(form.planDate, form.customerPlanDate)" class="warn">客户确认计划早于设计完成计划，请调整日期；此处用于设计成果确认。</div>
          </a-form-item>
        </div>
      </div>

      <div class="ft-modal-card">
        <div class="ft-modal-sec">关联信息</div>
        <a-form-item label="所属总计划节点">
          <PlanNodeSelect v-model:value="form.planNodeId" :work-order-number="form.workOrderNumber" :record-date="form.planDate" @pick="(d) => (form.planDate ||= d)" />
        </a-form-item>
        <a-form-item label="备注"><a-textarea v-model:value="form.note" :maxlength="500" :auto-size="{ minRows: 2, maxRows: 4 }" placeholder="补充任务要求（可选）" /></a-form-item>
      </div>
    </a-form>
  </a-modal>
</template>

<style scoped>
.confirmation-box { padding: 10px 12px; margin-top: 4px; background: var(--ft-fill); border: 1px solid var(--card-border-subtle); border-radius: 8px; }
.confirmation-date { margin: 10px 0 0; }
.warn { color: var(--ft-upstream-text); font-size: 12px; margin-top: 6px; }
</style>
