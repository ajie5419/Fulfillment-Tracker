<script setup lang="ts">
import { TEXT_LIMIT } from '#shared/project-center'
import type { ClientResponse } from '../utils/transport'
const props = defineProps<{ today: string }>()
const day = ref(props.today),
  mode = ref<'week' | 'month'>('week'),
  note = ref(''),
  selected = ref('')
const data = ref<ClientResponse<'/api/projects/reports', 'GET'>>()
const error = ref(''),
  busy = ref(false)
const text = computed(() => data.value?.history.find((h) => h.id === selected.value)?.text ?? data.value?.text ?? '')
function switchMode() {
  resetPeriod()
  void load()
}
function resetPeriod() {
  data.value = undefined
  note.value = selected.value = ''
}
async function load(archive = false) {
  if (!day.value || busy.value) return
  busy.value = true
  error.value = ''
  const query = { day: day.value, mode: mode.value }
  try {
    data.value = archive
      ? await clientRequest('/api/projects/reports', { method: 'POST', body: { ...query, note: note.value } })
      : await clientRequest('/api/projects/reports', { query })
    selected.value = archive ? (data.value.history[0]?.id ?? '') : ''
  } catch (e) {
    error.value = apiError(e)
    data.value = undefined
  } finally {
    busy.value = false
  }
}
function download() {
  const url = URL.createObjectURL(new Blob(['\uFEFF', text.value], { type: 'text/plain;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = data.value?.period + '.txt'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
onMounted(() => load())
</script>
<template>
  <UiSectionCard title="履约报告" sub="按所选日期所在自然周或月汇总。归档保留当时的数据，可重复生成不同版本。">
    <form @submit.prevent="load()">
      <select v-model="mode" :disabled="busy" @change="switchMode">
        <option value="week">周报</option>
        <option value="month">月报</option>
      </select>
      <input v-model="day" type="date" required :disabled="busy" @change="resetPeriod" />
      <button :disabled="busy">生成报告</button>
      <select v-if="data" v-model="selected">
        <option value="">当前数据</option>
        <option v-for="h in data.history" :key="h.id" :value="h.id">归档 {{ new Date(h.created).toLocaleString() }}</option>
      </select>
      <button v-if="data" type="button" @click="download">下载文本</button>
    </form>
    <p v-if="error" role="alert">{{ error }}</p>
    <pre v-if="data">{{ text }}</pre>
    <form v-if="data && !selected" @submit.prevent="load(true)">
      <label>补充说明及领导协调事项<input v-model="note" :maxlength="TEXT_LIMIT" /></label
      ><button :disabled="busy">重新核算并归档</button>
    </form>
  </UiSectionCard>
</template>
