<script setup lang="ts">
import { HISTORY_BATCH, HISTORY_BYTES, HISTORY_FILE_MB, HISTORY_TYPES, type HistoryEntry } from '#shared/project-history'
import { parseHistoryWorkbook, type ParsedHistoryPreview } from '../utils/projectHistoryImport'

const props = defineProps<{ workOrders: string[] }>()
const emit = defineEmits<{ imported: [] }>()

const kind = ref<HistoryEntry['kind']>('LEDGER')
const parsing = ref(false)
const importing = ref(false)
const error = ref('')
const resultMessage = ref('')
const preview = ref<ParsedHistoryPreview | null>(null)
const fileName = ref('')

async function onFile(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0]
  if (!file) return
  error.value = ''
  resultMessage.value = ''
  preview.value = null
  if (file.size > HISTORY_BYTES) {
    error.value = `文件不能超过 ${HISTORY_FILE_MB}MB`
    return
  }
  fileName.value = file.name
  parsing.value = true
  try {
    const buffer = await file.arrayBuffer()
    preview.value = await parseHistoryWorkbook(buffer, kind.value, props.workOrders)
  } catch (err) {
    error.value = apiError(err) || '解析表格失败，请确认为有效的 .xls 或 .xlsx 文件'
  } finally {
    parsing.value = false
  }
}

async function importAll() {
  if (!preview.value?.matched.length || importing.value) return
  importing.value = true
  error.value = ''
  resultMessage.value = ''
  try {
    let added = 0
    let skipped = 0
    const entries = preview.value.matched
    for (let i = 0; i < entries.length; i += HISTORY_BATCH) {
      const batch = entries.slice(i, i + HISTORY_BATCH)
      const res = await clientRequest('/api/projects/history', { method: 'POST', body: { entries: batch } })
      added += res.added
      skipped += res.skipped
    }
    resultMessage.value = `导入完成：新增 ${added} 条历史台账记录，跳过重复 ${skipped} 条。`
    emit('imported')
  } catch (err) {
    error.value = apiError(err)
  } finally {
    importing.value = false
  }
}
</script>

<template>
  <UiSectionCard
    title="历史 Excel 台账导入"
    sub="支持导入项目部原 .xls / .xlsx 表格（履约台账、排产计划、车辆工序、验收计划、采购执行历史）作为只读历史佐证，不覆盖线上计划与实绩。"
  >
    <form class="import-bar" @submit.prevent>
      <label>
        表格类型
        <select v-model="kind" @change="preview = null" :disabled="parsing || importing">
          <option v-for="(label, key) in HISTORY_TYPES" :key="key" :value="key">{{ label }}</option>
        </select>
      </label>
      <label>
        <span v-if="kind === 'PROCUREMENT'">仅归档采购执行记录，不计入实付、到货和齐套。工单冲突的行留待核实。</span>
        选择表格文件（≤ {{ HISTORY_FILE_MB }}MB）
        <input type="file" accept=".xls,.xlsx" :disabled="parsing || importing" @change="onFile" />
      </label>
      <button
        v-if="preview?.matched.length"
        type="button"
        class="ft-btn-ink"
        :disabled="importing"
        @click="importAll"
      >
        {{ importing ? '正在导入…' : `确认导入 ${preview.matched.length} 条匹配记录` }}
      </button>
    </form>

    <p v-if="parsing" class="ft-muted">正在解析 {{ fileName }} …</p>
    <p v-if="error" role="alert" class="warning">{{ error }}</p>
    <p v-if="resultMessage" role="status">{{ resultMessage }}</p>

    <template v-if="preview">
      <div class="import-stats">
        <UiStatCard label="工作表数" :value="preview.sheets.length" unit="个" />
        <UiStatCard label="匹配系统工单" :value="preview.matched.length" unit="条" tone="done" />
        <UiStatCard label="未匹配工单行" :value="preview.unmatched.length" unit="条" tone="risk" />
      </div>

      <details v-if="preview.matched.length" open class="preview-box">
        <summary>可导入预览（前 20 条，共 {{ preview.matched.length }} 条）</summary>
        <div v-for="(item, idx) in preview.matched.slice(0, 20)" :key="idx" class="preview-row">
          <WoLink :no="item.workOrderNumber" />
          <UiStatusTag tone="none">{{ item.sheet }} 第 {{ item.row }} 行</UiStatusTag>
          <span class="preview-desc">{{ item.description }}</span>
        </div>
      </details>

      <details v-if="preview.unmatched.length" class="preview-box">
        <summary>未匹配当前可见工单（前 20 条，共 {{ preview.unmatched.length }} 条，不会导入）</summary>
        <div v-for="(item, idx) in preview.unmatched.slice(0, 20)" :key="idx" class="preview-row">
          <UiStatusTag tone="risk">{{ item.candidate }}</UiStatusTag>
          <span>{{ item.sheet }} 第 {{ item.row }} 行</span>
          <span class="preview-desc">{{ item.summary }}</span>
        </div>
      </details>
    </template>
  </UiSectionCard>
</template>

<style scoped>
.import-bar { display: flex; flex-wrap: wrap; align-items: end; gap: 12px; margin-bottom: 12px; }
.import-bar label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--ft-text-2); }
.import-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin: 12px 0; }
.preview-box { margin-top: 10px; border: 1px solid var(--ft-border); border-radius: 8px; padding: 10px 12px; background: var(--ft-card-bg); }
.preview-box summary { cursor: pointer; font-weight: 600; font-size: 13px; }
.preview-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 6px 0; border-top: 1px solid var(--ft-border); font-size: 12px; }
.preview-desc { color: var(--ft-text-2); overflow-wrap: anywhere; }
@media (max-width: 720px) {
  .import-stats { grid-template-columns: 1fr; }
}
</style>
