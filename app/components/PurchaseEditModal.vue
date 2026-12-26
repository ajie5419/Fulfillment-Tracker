<script setup lang="ts">
import type { ClientOptions } from '../utils/transport'
import { isPurchaseQuantity, purchaseQuantityError, MAX_PURCHASE_QUANTITY, MIN_PURCHASE_QUANTITY, PURCHASE_QUANTITY_DECIMALS } from '#shared/purchase-quantity'
/**
 * 新建 / 编辑关键物料采购行（R10）：工单、工件（可空）、物料名称、规格、数量、单位、供应商（选 QMS 供应商或手填）、
 * 需求日、承诺到货日、所属总计划节点（R14，工单总计划已发布时必选）、采购负责人（不选 = 采购部负责人）、备注；编辑时还能填延误原因、取消 / 重新启用、改到货日。
 * presetNode：从工单详情"总计划"页签的节点"分解"打开时传入，新建时预选所属节点，日期默认取节点计划日。
 */
const props = defineProps<{ open: boolean; line: PurchaseRow | null; workOrderNumber?: string; presetNode?: { id: string; planDate: string; splitReason?: string } | null }>()
const emit = defineEmits<{ close: []; done: [id: string] }>()

const { data: workOrders } = await useWorkOrders()
const { data: master } = await useMaster()
const { data: me } = await useMe()

const empty = () => ({
  workOrderNumber: undefined as string | undefined,
  partId: undefined as string | undefined,
  materialName: '',
  spec: '',
  quantity: 1 as number | undefined,
  unit: '',
  supplier: '',
  needDate: undefined as string | undefined,
  promisedDate: undefined as string | undefined,
  arrivedDate: undefined as string | undefined,
  planNodeId: null as string | null | undefined,
  buyerId: undefined as string | undefined,
  note: '',
  delayReason: undefined as NonNullable<PurchaseRow['delayReason']> | undefined,
  delayNote: '',
  cancelled: false,
})
const form = reactive(empty())
const saving = ref(false)
const editing = computed(() => !!props.line)
/** 需求日为项目计划日期：编辑时仅项目经理 / 项目部 / 管理员可调整，普通采购员只读 */
const canEditNeedDate = computed(() => !editing.value || canDo(me.value, 'plan', { workOrderNumber: form.workOrderNumber }))
/** A save belongs to the form session that started it, even if the same ID is reopened. */
let formVersion = 0
let loadingForm = false

const { data: parts, refresh: refreshParts } = await useApiFetch('/api/parts', {
  query: computed(() => ({ workOrderNumber: form.workOrderNumber })),
  default: () => [],
  immediate: false,
  watch: false,
})

watch(
  [() => props.open, () => props.line?.id, () => props.workOrderNumber, () => props.presetNode?.id, () => props.presetNode?.planDate],
  ([open]) => {
    formVersion++
    saving.value = false
    if (!open) return
    loadingForm = true
    const l = props.line
    Object.assign(
      form,
      l
        ? {
            workOrderNumber: l.workOrderNumber,
            partId: l.partId ?? undefined,
            materialName: l.materialName,
            spec: l.spec ?? '',
            quantity: l.quantity ?? undefined,
            unit: l.unit ?? '',
            supplier: l.supplierName ?? '',
            needDate: dayText(l.needDate),
            promisedDate: l.promisedDate ? dayText(l.promisedDate) : undefined,
            arrivedDate: l.arrivedDate ? dayText(l.arrivedDate) : undefined,
            planNodeId: l.planNodeId,
            buyerId: l.buyerId ?? undefined,
            note: l.note ?? '',
            delayReason: l.delayReason ?? undefined,
            delayNote: l.delayNote ?? '',
            cancelled: l.status === 'CANCELLED',
          }
        : { ...empty(), workOrderNumber: props.workOrderNumber, planNodeId: props.presetNode?.id ?? null, needDate: props.presetNode?.planDate },
    )
    loadingForm = false
    if (form.workOrderNumber) refreshParts()
  },
  { immediate: true, flush: 'sync' },
)
onBeforeUnmount(() => { formVersion++ })

watch(
  () => form.workOrderNumber,
  (wo, old) => {
    parts.value = []
    if (loadingForm) return
    if (!editing.value && wo !== old) {
      form.partId = undefined
      form.planNodeId = null
    }
    if (wo) refreshParts()
  },
  { flush: 'sync' },
)
const partOptions = computed(() => (form.workOrderNumber ? parts.value : []).map((p) => ({ value: p.id, label: p.drawingNo ? `${p.name}（${p.drawingNo}）` : p.name })))
/** 关键物料供应商：QMS 供应商（不含厂内班组）；也可以手填 */
const qmsSuppliers = computed(() => master.value.suppliers.filter((s) => s.kind !== 'TEAM'))
const supplierOptions = computed(() => qmsSuppliers.value.filter((s) => !form.supplier || s.name.includes(form.supplier)).slice(0, 50).map((s) => ({ value: s.name })))
const matchedSupplier = computed(() => qmsSuppliers.value.find((s) => s.name === form.supplier.trim()) ?? null)
/** 采购部的人排前面（按部门对照换算出的业务部门） */
const buyerOptions = computed(() =>
  [...master.value.users]
    .sort((a, b) => Number(b.businessDept === 'PURCHASE') - Number(a.businessDept === 'PURCHASE'))
    .map((u) => ({ value: u.id, label: `${u.name}（${u.department || '无部门'}）` })),
)
/** 晚了（到货 / 今天晚于需求日或承诺日）才需要延误原因 */
const late = computed(() => {
  const today = dayAfter(0)
  const ref = props.line?.status === 'ARRIVED' ? form.arrivedDate : today
  if (!ref || !form.needDate) return false
  return ref > form.needDate || (!!form.promisedDate && ref > form.promisedDate)
})

async function submit() {
  if (!props.open || saving.value) return
  const version = formVersion
  const line = props.line
  if (!form.workOrderNumber) return message.warning('请选择工单')
  if (!form.materialName.trim()) return message.warning('请填写物料名称')
  if (!isPurchaseQuantity(form.quantity)) return message.warning(purchaseQuantityError(form.quantity))
  if (!form.needDate) return message.warning('请选择需求日')
  const supplier = matchedSupplier.value
  const body = {
    partId: form.partId ?? null,
    materialName: form.materialName.trim(),
    spec: form.spec.trim() || null,
    quantity: form.quantity,
    unit: form.unit.trim() || null,
    supplierId: supplier?.id ?? null,
    supplierName: supplier ? null : form.supplier.trim() || null,
    needDate: form.needDate,
    promisedDate: form.promisedDate ?? null,
    planNodeId: form.planNodeId ?? null,
    ...(props.presetNode?.id === form.planNodeId && props.presetNode?.splitReason ? { splitReason: props.presetNode.splitReason } : {}),
    buyerId: form.buyerId ?? null,
    note: form.note.trim() || null,
  } satisfies Omit<NonNullable<ClientOptions<'/api/purchases', 'POST'>['body']>, 'workOrderNumber'>
  saving.value = true
  try {
    if (line) {
      const patch: NonNullable<ClientOptions<`/api/purchases/${string}`, 'PATCH'>['body']> = {
        ...body, delayReason: form.delayReason ?? null, delayNote: form.delayNote.trim() || null,
      }
      // 供应商没改就不提交（原来关联的 QMS 供应商后来停用了，也不影响改别的）
      if (form.supplier.trim() === (line.supplierName ?? '')) {
        delete patch.supplierId
        delete patch.supplierName
      }
      if (!canEditNeedDate.value) delete patch.needDate
      if (line.status !== 'ARRIVED') patch.status = form.cancelled ? 'CANCELLED' : 'OPEN'
      else if (form.arrivedDate) patch.arrivedDate = form.arrivedDate
      const r = await purchaseSend(`/api/purchases/${line.id}`, 'PATCH', patch)
      if (version !== formVersion) return
      message.success('已保存')
      if (r?.planWarning) message.warning(r.planWarning)
      emit('done', line.id)
    } else {
      const r = await purchaseSend('/api/purchases', 'POST', { ...body, workOrderNumber: form.workOrderNumber, arrivedDate: form.arrivedDate ?? null })
      if (version !== formVersion) return
      message.success('已登记')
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
  <a-modal :open="open" :title="editing ? '编辑关键物料' : '登记关键物料'" ok-text="保存" :confirm-loading="saving" width="620px" @ok="submit" @cancel="emit('close')">
    <a-form layout="vertical" class="ft-modal-stack">
      <div class="ft-modal-card">
        <div class="ft-modal-sec">工单与计划节点</div>
        <div class="ft-modal-grid">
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
          <a-form-item label="所属总计划节点">
            <PlanNodeSelect v-model:value="form.planNodeId" :work-order-number="form.workOrderNumber" :record-date="form.promisedDate ?? form.needDate" @pick="(d) => (form.needDate ||= d)" />
          </a-form-item>
        </div>
      </div>

      <div class="ft-modal-card">
        <div class="ft-modal-sec">物料与数量</div>
        <div class="ft-modal-grid">
          <a-form-item label="物料名称" required class="ft-modal-span2">
            <a-input v-model:value="form.materialName" :maxlength="191" placeholder="如 回转支承（QMS 进货检验按名称自动确认到货）" />
          </a-form-item>
          <a-form-item label="规格型号">
            <a-input v-model:value="form.spec" :maxlength="191" placeholder="可选填" />
          </a-form-item>
          <a-form-item label="数量与单位" required>
            <div class="qty-combo">
              <a-input-number v-model:value="form.quantity" :min="MIN_PURCHASE_QUANTITY" :max="MAX_PURCHASE_QUANTITY" :precision="PURCHASE_QUANTITY_DECIMALS" :controls="false" style="flex: 1" />
              <a-input v-model:value="form.unit" :maxlength="20" placeholder="单位，如 台、t" style="width: 108px" />
            </div>
          </a-form-item>
        </div>
      </div>

      <div class="ft-modal-card">
        <div class="ft-modal-sec">交期与采购</div>
        <div class="ft-modal-grid">
          <a-form-item label="需求日（项目计划日期）" required>
            <UiDatePicker v-model:value="form.needDate" :disabled="!canEditNeedDate" style="width: 100%" />
            <div class="ft-modal-hint">{{ canEditNeedDate ? '项目计划日期；交期变动请填右侧承诺到货日' : '仅项目经理 / 项目部可调整，采购请填右侧承诺到货日' }}</div>
          </a-form-item>
          <a-form-item label="承诺到货日">
            <UiDatePicker v-model:value="form.promisedDate" placeholder="供应商承诺的日期（可早于或晚于计划日）" style="width: 100%" />
            <div class="ft-modal-hint">未填承诺日时，按预警规则在计划日前提醒</div>
          </a-form-item>
          <a-form-item label="供应商">
            <a-auto-complete v-model:value="form.supplier" :options="supplierOptions" placeholder="选 QMS 供应商，或直接填写名称" allow-clear />
            <div v-if="form.supplier.trim()" class="ft-modal-hint">{{ matchedSupplier ? '已关联 QMS 供应商（进货检验自动到货时核对）' : '手填供应商' }}</div>
          </a-form-item>
          <a-form-item label="采购负责人">
            <a-select v-model:value="form.buyerId" :disabled="line?.qmsManaged && !me?.can.purchasePlanConvert" :allow-clear="!line?.qmsManaged" show-search option-filter-prop="label" placeholder="不选 = 采购部负责人" :options="buyerOptions" />
          </a-form-item>
        </div>
      </div>

      <details class="ft-modal-fold" :open="editing || Boolean(form.partId || form.arrivedDate || form.note)">
        <summary><span>更多选填（关联工件 · 补录实际到货日 · 备注）</span></summary>
        <div class="ft-modal-fold-body">
          <div class="ft-modal-grid">
            <a-form-item label="用于工件">
              <a-select v-model:value="form.partId" allow-clear show-search option-filter-prop="label" :placeholder="form.workOrderNumber ? '可空；全部到货时发开工提醒' : '先选工单'" :options="partOptions" />
            </a-form-item>
            <a-form-item v-if="!editing || line?.status === 'ARRIVED'" label="实际到货日">
              <UiDatePicker v-model:value="form.arrivedDate" :allow-clear="!editing" placeholder="已经到了才填" style="width: 100%" />
              <div v-if="!editing" class="ft-modal-hint">仅用于补录已到货；之后到货请用“确认到货”</div>
            </a-form-item>
            <a-form-item label="备注" class="ft-modal-span2">
              <a-input v-model:value="form.note" :maxlength="500" placeholder="补充说明（可选）" />
            </a-form-item>
          </div>
        </div>
      </details>

      <div v-if="editing" class="ft-modal-card">
        <div class="ft-modal-sec">延误与跟踪状态</div>
        <a-form-item label="延误原因">
          <a-radio-group v-model:value="form.delayReason" :options="DELAY_REASON_OPTIONS" />
          <a-button v-if="form.delayReason" type="link" size="small" @click="form.delayReason = undefined">清除</a-button>
          <div class="ft-modal-hint">{{ late ? '已延误：请选原因，统计时“付款”和其他分开算' : '没有延误时不用填' }}</div>
        </a-form-item>
        <a-form-item v-if="form.delayReason" label="延误说明"><a-input v-model:value="form.delayNote" :maxlength="500" placeholder="如：预付款未付，供应商不发货" /></a-form-item>
        <a-form-item v-if="line?.status !== 'ARRIVED'" label="不再跟踪">
          <a-checkbox v-model:checked="form.cancelled">已取消（不再预警、不算缺料）</a-checkbox>
        </a-form-item>
      </div>
    </a-form>
  </a-modal>
</template>

<style scoped>
.qty-combo { display: flex; align-items: center; gap: 8px; }
</style>
