<script setup lang="ts">
import { FOLLOW_NOTE_LIMIT, followWrite, type FollowWrite } from '#shared/follow-record'

const props = defineProps<{
  subject: Pick<FollowWrite, 'target' | 'targetId' | 'workOrderNumber' | 'version'>
  closed?: boolean
  promised?: string | null
  next?: string | null
  today?: string
}>()
const emit = defineEmits<{ saved: [id: string] }>()
const editing = ref(false)
const busy = ref(false)
const error = ref('')
const form = reactive({ communication: '', measures: '', promisedDay: '', nextDay: '', result: '', close: false })
function start() {
  Object.assign(form, { communication: '', measures: '', promisedDay: props.promised ?? '', nextDay: props.next ?? '', result: '', close: false })
  editing.value = true
  error.value = ''
}
async function save() {
  if (busy.value) return
  const parsed = followWrite.safeParse({
    ...props.subject, communication: form.communication, measures: form.measures, result: form.result,
    promisedDay: form.promisedDay || null, nextDay: form.close ? null : form.nextDay || null,
    action: props.closed ? 'reopen' : form.close ? 'close' : 'save',
  })
  if (!parsed.success) {
    error.value = parsed.error.issues[0]?.message ?? '请检查填写内容'
    return
  }
  error.value = ''
  busy.value = true
  try {
    const saved = await apiFetch('/api/board-records', { method: 'POST', body: parsed.data })
    editing.value = false
    emit('saved', saved.id)
  } catch (e) {
    error.value = apiError(e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <button v-if="!editing" type="button" class="primary" @click="start">{{ closed ? '重新跟进' : subject.version ? '更新或关闭' : '记录跟进' }}</button>
  <form v-else class="editor" @submit.prevent="save">
    <label>沟通情况<textarea v-model="form.communication" rows="2" :maxlength="FOLLOW_NOTE_LIMIT" /></label>
    <label>处理措施<textarea v-model="form.measures" rows="2" :maxlength="FOLLOW_NOTE_LIMIT" /></label>
    <div class="dates">
      <label>承诺完成日期<input v-model="form.promisedDay" type="date"></label>
      <label v-if="!form.close">下次跟进日期<input v-model="form.nextDay" type="date" :min="today"></label>
    </div>
    <label>处理结果{{ form.close ? '（必填）' : '' }}<textarea v-model="form.result" rows="2" :maxlength="FOLLOW_NOTE_LIMIT" /></label>
    <label v-if="subject.version && !closed" class="check"><input v-model="form.close" type="checkbox"> 关闭本次跟进</label>
    <span class="ft-muted">{{ form.close ? '关闭后停止提醒，原业务状态保持不变。' : '设置下次跟进日期后，到期当天在你的工作台提醒一次。' }}</span>
    <span v-if="error" role="alert" class="ft-text-late">{{ error }}</span>
    <div class="actions">
      <button type="submit" class="primary" :disabled="busy">{{ busy ? '保存中…' : form.close ? '保存并关闭' : closed ? '保存并重新跟进' : '保存跟进' }}</button>
      <button type="button" :disabled="busy" @click="editing = false">取消</button>
    </div>
  </form>
</template>

<style scoped>
.editor { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; margin-top: 10px; font-size: 13px; font-weight: 400; max-width: 680px; }
label:not(.check) { display: grid; gap: 4px; min-width: 0; grid-template-columns: minmax(0, 1fr); }
.dates, .actions { display: flex; flex-wrap: wrap; gap: 10px; }
.dates label { flex: 1 1 170px; }
button, textarea, input[type=date] { background: var(--ft-card-bg); color: var(--ft-text); border: 1px solid var(--ft-border); border-radius: 6px; font: inherit; padding: 6px 10px; min-width: 0; }
textarea { resize: vertical; }
button { cursor: pointer; font-size: 13px; }
.primary { color: var(--ft-primary-text); background: var(--ft-primary-bg); border-color: var(--ft-primary); }
@media (max-width: 620px) { button, input[type=date] { min-height: 40px; } }
</style>
