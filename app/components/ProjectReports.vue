<script setup lang="ts">
import { LEADER_COMMENT_LIMIT, REPORT_NOTE_LIMIT } from '#shared/project-center'
import type { ClientResponse } from '../utils/transport'
import { buildReportDocumentHtml, reportWorkbook } from '../utils/projectWorkbook'

const props = defineProps<{ today: string }>()
const day = ref(props.today)
const mode = ref<'week' | 'month'>('week')
const note = ref('')
const leaderComment = ref('')
const selected = ref('')
const data = ref<ClientResponse<'/api/projects/reports', 'GET'>>()
const error = ref('')
const busy = ref(false)

const activeSnapshot = computed(() => data.value?.history.find((h) => h.id === selected.value) ?? null)
const text = computed(() => activeSnapshot.value?.text ?? data.value?.text ?? '')
const activeAnalysis = computed(() => activeSnapshot.value?.analysis ?? data.value?.analysis ?? null)
const activeComment = computed(() => activeSnapshot.value?.leaderComment ?? null)

watch(activeSnapshot, (snap) => {
  leaderComment.value = snap?.leaderComment ?? ''
})

const historyOptions = computed(() => [
  { value: '', label: '实时核算（未归档）' },
  ...(data.value?.history ?? []).map((h) => ({
    value: h.id,
    label: `V${h.version} · ${h.ownerName} · ${new Date(h.created).toLocaleString()}${h.leaderComment ? ' [已批示]' : ''}`,
  })),
])

function switchMode() {
  resetPeriod()
  void load()
}
function resetPeriod() {
  data.value = undefined
  note.value = ''
  selected.value = ''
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
    if (archive) {
      note.value = ''
      message.success('已锁定本周期快照并归档')
    }
  } catch (e) {
    error.value = apiError(e)
    data.value = undefined
  } finally {
    busy.value = false
  }
}

async function saveLeaderComment() {
  if (!activeSnapshot.value || !leaderComment.value.trim() || busy.value) return
  busy.value = true
  error.value = ''
  try {
    await clientRequest('/api/projects/reports', {
      method: 'PATCH',
      body: { id: activeSnapshot.value.id, comment: leaderComment.value.trim() },
    })
    const keepId = activeSnapshot.value.id
    data.value = await clientRequest('/api/projects/reports', { query: { day: day.value, mode: mode.value } })
    selected.value = keepId
    message.success('领导批示已保存并通知报告编制人')
  } catch (e) {
    error.value = apiError(e)
  } finally {
    busy.value = false
  }
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function downloadTxt() {
  if (!data.value) return
  triggerDownload(new Blob(['\uFEFF', text.value], { type: 'text/plain;charset=utf-8' }), `${data.value.period}.txt`)
}

async function downloadExcel() {
  if (!data.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const bytes = await reportWorkbook(data.value.period, text.value, activeAnalysis.value, activeComment.value)
    triggerDownload(
      new Blob([new Uint8Array(bytes)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      `${data.value.period}-正式报表.xlsx`,
    )
  } catch (e) {
    error.value = apiError(e)
  } finally {
    busy.value = false
  }
}

function downloadWord() {
  if (!data.value) return
  const html = buildReportDocumentHtml(data.value.period, text.value, activeAnalysis.value, activeComment.value)
  triggerDownload(new Blob(['\uFEFF', html], { type: 'application/msword;charset=utf-8' }), `${data.value.period}-汇报.doc`)
}

function printPdf() {
  if (!data.value) return
  const html = buildReportDocumentHtml(data.value.period, text.value, activeAnalysis.value, activeComment.value)
  const win = window.open('', '_blank')
  if (!win) {
    error.value = '浏览器拦截了打印窗口，请允许弹窗后重试'
    return
  }
  win.document.write(html)
  win.document.close()
  win.focus()
  setTimeout(() => win.print(), 200)
}

onMounted(() => load())
</script>

<template>
  <div class="report-wrap">
    <UiSectionCard title="履约工作报告" sub="按所选日期所在自然周或自然月核算。归档后冻结当时全部指标与正文快照，支持领导在线批示。">
      <template #extra>
        <div class="report-tools">
          <a-segmented
            v-model:value="mode"
            size="small"
            :disabled="busy"
            :options="[
              { value: 'week', label: '周报' },
              { value: 'month', label: '月报' },
            ]"
            @change="switchMode"
          />
          <UiDatePicker v-model:value="day" size="small" :disabled="busy" style="width: 138px" @change="resetPeriod" />
          <a-button size="small" type="primary" class="ft-btn-ink" :loading="busy" @click="load()">生成报告</a-button>
          <a-select v-if="data" v-model:value="selected" size="small" :options="historyOptions" style="min-width: 220px" />
          <template v-if="data">
            <a-button size="small" :disabled="busy" @click="downloadExcel">导出 Excel</a-button>
            <a-button size="small" :disabled="busy" @click="downloadWord">导出 Word</a-button>
            <a-button size="small" :disabled="busy" @click="printPdf">打印 / PDF</a-button>
            <a-button size="small" :disabled="busy" @click="downloadTxt">文本</a-button>
          </template>
        </div>
      </template>

      <a-result v-if="error && !busy" status="error" title="报告生成失败" :sub-title="error">
        <template #extra><a-button type="primary" @click="load()">重试</a-button></template>
      </a-result>

      <a-spin v-else :spinning="busy && !data">
        <template v-if="data">
          <div v-if="activeComment" class="leader-box">
            <div class="leader-head">
              <UiStatusTag tone="late">领导批示</UiStatusTag>
              <span class="ft-muted">{{ activeSnapshot?.leaderName }} · {{ activeSnapshot?.leaderAt ? new Date(activeSnapshot.leaderAt).toLocaleString() : '' }}</span>
            </div>
            <p class="leader-text">{{ activeComment }}</p>
          </div>

          <div v-if="activeAnalysis?.cards.length" class="report-kpis">
            <UiStatCard v-for="c in activeAnalysis.cards" :key="c.label" :label="c.label" :value="c.value" :sub="c.sub" />
          </div>

          <div v-if="activeAnalysis?.trend.length" class="trend-card">
            <h4>近六月已离厂待验收积压趋势（台）</h4>
            <UiColumnChart :items="activeAnalysis.trend" highlight="risk" :height="140" />
          </div>

          <div v-if="activeAnalysis?.tables.length" class="tables-grid">
            <div v-for="tbl in activeAnalysis.tables" :key="tbl.title" class="table-box">
              <h4>{{ tbl.title }}</h4>
              <div class="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th v-for="col in tbl.columns" :key="col">{{ col }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="(r, idx) in tbl.rows" :key="idx">
                      <td v-for="(cell, cidx) in r" :key="cidx">{{ cell }}</td>
                    </tr>
                    <tr v-if="!tbl.rows.length">
                      <td :colspan="tbl.columns.length" class="ft-muted">暂无统计记录</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <details open class="narrative-box">
            <summary>完整十段汇报正文（{{ data.period }}）</summary>
            <pre class="narrative-pre">{{ text }}</pre>
          </details>

          <div v-if="!selected" class="archive-bar">
            <a-input v-model:value="note" :maxlength="REPORT_NOTE_LIMIT" placeholder="补充说明及需领导协调事项（选填）" style="flex: 1" />
            <a-button type="primary" class="ft-btn-ink" :loading="busy" @click="load(true)">锁定快照并归档</a-button>
          </div>

          <div v-else-if="data.canApprove" class="archive-bar">
            <a-input v-model:value="leaderComment" :maxlength="LEADER_COMMENT_LIMIT" placeholder="输入针对该归档版本的领导审阅批示..." style="flex: 1" />
            <a-button type="primary" class="ft-btn-ink" :loading="busy" @click="saveLeaderComment">保存领导批示</a-button>
          </div>
        </template>
      </a-spin>
    </UiSectionCard>
  </div>
</template>

<style scoped>
.report-wrap { display: flex; flex-direction: column; gap: 16px; font-variant-numeric: tabular-nums; }
.report-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.report-kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 14px; }
.trend-card { border: 1px solid var(--ft-border); border-radius: 10px; padding: 12px; background: var(--ft-card-bg); margin-bottom: 14px; }
.trend-card h4, .table-box h4 { margin: 0 0 8px; font-size: 13px; color: var(--ft-text); }
.tables-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-bottom: 14px; }
.table-box { border: 1px solid var(--ft-border); border-radius: 10px; padding: 12px; background: var(--ft-card-bg); min-width: 0; }
.table-scroll { overflow-x: auto; }
.table-box table { width: 100%; border-collapse: collapse; font-size: 12px; }
.table-box th, .table-box td { border-bottom: 1px solid var(--ft-border); padding: 6px 8px; text-align: left; white-space: nowrap; }
.table-box th { background: var(--ft-fill); color: var(--ft-text-2); font-weight: 600; }
.leader-box { border: 1px solid var(--ft-border); border-radius: 8px; padding: 10px 12px; background: var(--ft-risk-bg); margin-bottom: 14px; }
.leader-head { display: flex; align-items: center; gap: 8px; margin-bottom: 4px; }
.leader-text { margin: 0; color: var(--ft-text); }
.narrative-box { border: 1px solid var(--ft-border); border-radius: 10px; padding: 10px 12px; background: var(--ft-card-bg); }
.narrative-box summary { cursor: pointer; font-weight: 600; font-size: 13px; }
.narrative-pre { white-space: pre-wrap; font: inherit; line-height: 1.75; margin: 10px 0 0; color: var(--ft-text-2); }
.archive-bar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--ft-border); }
@media (max-width: 960px) {
  .report-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .tables-grid { grid-template-columns: 1fr; }
}
</style>
