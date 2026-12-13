<script setup lang="ts">
import { ISSUE_CATEGORY_TEXT, FOLLOW_NOTE_LIMIT, followWrite, type FollowWrite } from '#shared/follow-record'

const props = defineProps<{
  subject: Pick<FollowWrite, 'target' | 'targetId' | 'workOrderNumber' | 'version'>
  closed?: boolean
  previous?: string
  next?: string | null
  today?: string
}>()
const emit = defineEmits<{ saved: [id: string] }>()
const editing = ref(false)
const busy = ref(false)
const error = ref('')
const converting = ref(false)
const form = reactive({ communication: '', nextDay: '', category: '' })
function start(convert = false) {
  Object.assign(form, { communication: '', nextDay: props.next && (!props.today || props.next >= props.today) ? props.next : '', category: '' })
  converting.value = convert
  editing.value = true
  error.value = ''
}
async function save() {
  if (busy.value) return
  const parsed = followWrite.safeParse({
    ...props.subject, communication: form.communication,
    nextDay: converting.value ? null : form.nextDay || null,
    category: converting.value ? form.category || undefined : undefined,
    action: converting.value ? 'convert' : props.closed ? 'reopen' : 'save',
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
  <span v-if="!editing" class="actions">
    <button type="button" @click="start()">写备注</button>
    <button type="button" @click="start(true)">转为异常</button>
  </span>
  <form v-else class="editor" @submit.prevent="save">
    <label>备注<textarea v-model="form.communication" rows="2" :maxlength="FOLLOW_NOTE_LIMIT"
      :placeholder="converting ? '可选，自动带入事项名称' : '记录沟通情况'" /></label>
    <template v-if="converting">
      <label>异常分类
        <select v-model="form.category">
          <option value="">请选择分类</option>
          <option v-for="(label, code) in ISSUE_CATEGORY_TEXT" :key="code" :value="code">{{ label }}</option>
        </select>
      </label>
      <span v-if="!form.communication.trim() && previous">将带入上次备注 · {{ previous }}</span>
      <span class="ft-muted">将工单、事项和备注提交给异常处理，停止跟进提醒。</span>
    </template>
    <label v-else>下次提醒（可选）<input v-model="form.nextDay" type="date" :min="today"></label>
    <span v-if="error" role="alert" class="ft-text-late">{{ error }}</span>
    <div class="actions">
      <button type="submit" class="primary" :disabled="busy">{{ busy ? '提交中…' : converting ? '确认转异常' : '保存备注' }}</button>
      <button type="button" :disabled="busy" @click="converting = !converting; error = ''">{{ converting ? '返回备注' : '转为异常' }}</button>
      <button type="button" :disabled="busy" @click="editing = false">取消</button>
    </div>
  </form>
</template>

<style scoped>
.editor { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; margin-top: 10px; font-size: 13px; font-weight: 400; max-width: 680px; }
label { display: grid; gap: 4px; min-width: 0; grid-template-columns: minmax(0, 1fr); }
.actions { display: flex; flex-wrap: wrap; gap: 10px; }
button, textarea, select, input[type=date] { background: var(--ft-card-bg); color: var(--ft-text); border: 1px solid var(--ft-border); border-radius: 6px; font: inherit; padding: 6px 10px; min-width: 0; }
textarea { resize: vertical; }
button { cursor: pointer; font-size: 13px; }
.primary { color: var(--ft-primary-text); background: var(--ft-primary-bg); border-color: var(--ft-primary); }
@media (max-width: 620px) { button, select, input[type=date] { min-height: 40px; } }
</style>
