<script setup lang="ts">
import { EXECUTION_ACTIONS } from '#shared/purchases'
const props = defineProps<{ ids: string[] }>()
const emit = defineEmits<{ saved: [] }>()
const open = ref(false)
const busy = ref(false)
const action = ref<keyof typeof EXECUTION_ACTIONS>('CHECK')
const form = reactive({ supplier: '', number: '', terms: '', signed: '', total: undefined as number | undefined, unitPrice: undefined as number | undefined })
const date = ref('')
const tracking = ref('')
watch(() => props.ids, () => { open.value = false })
async function submit() {
  const ids = props.ids
  busy.value = true
  try {
    const kind = action.value
    if (kind === 'CONTRACT' && !form.total) return message.warning('请填写合同金额')
    const body = kind === 'CONTRACT' ? { ids, action: kind, ...form, total: form.total ?? 0, unitPrice: ids.length === 1 ? form.unitPrice : undefined }
      : kind === 'SEND' ? { ids, action: kind, date: date.value, tracking: tracking.value }
      : kind === 'EXPECT' ? { ids, action: kind, date: date.value } : { ids, action: kind }
    const result = await clientRequest('/api/purchases/execution', { method: 'POST', body })
    message.success('已更新 ' + result.count + ' 项')
    open.value = false
    emit('saved')
  } catch (e) { message.error(apiError(e)) } finally { busy.value = false }
}
</script>
<template>
  <a-button size="small" @click="open = true">批量更新</a-button>
  <a-modal v-model:open="open" :title="'采购执行 · 已选 ' + ids.length + ' 项'" :confirm-loading="busy" @ok="submit">
    <a-form layout="vertical">
      <a-form-item label="本次操作"><a-select v-model:value="action" :options="Object.entries(EXECUTION_ACTIONS).map(([value,label]) => ({value,label}))" /></a-form-item>
      <template v-if="action === 'CONTRACT'">
        <a-form-item label="合同编号"><a-input v-model:value="form.number" /></a-form-item>
        <a-form-item label="供应商"><a-input v-model:value="form.supplier" /></a-form-item>
        <a-form-item label="签订日期"><UiDatePicker v-model:value="form.signed" /></a-form-item>
        <a-form-item label="合同总额（元）"><a-input-number v-model:value="form.total" :precision="2" /></a-form-item>
        <a-form-item v-if="ids.length === 1" label="物料单价（元）"><a-input-number v-model:value="form.unitPrice" :precision="2" /></a-form-item>
        <a-form-item label="交货周期及付款条件"><a-input v-model:value="form.terms" placeholder="例如通知后 5 天内交货，全款提货" /></a-form-item>
      </template>
      <a-form-item v-if="action === 'SEND' || action === 'EXPECT'" :label="action === 'SEND' ? '实际发货日' : '预计到货日'"><UiDatePicker v-model:value="date" /></a-form-item>
      <a-form-item v-if="action === 'SEND'" label="物流信息"><a-input v-model:value="tracking" /></a-form-item>
    </a-form>
  </a-modal>
</template>
