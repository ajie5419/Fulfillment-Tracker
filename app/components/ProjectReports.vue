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
const success = ref('')
const busy = ref(false)

const activeSnapshot = computed(() => data.value?.history.find((h) => h.id === selected.value) ?? null)
const text = computed(() => activeSnapshot.value?.text ?? data.value?.text ?? '')
const activeAnalysis = computed(() => activeSnapshot.value?.analysis ?? data.value?.analysis ?? null)
const activeComment = computed(() => activeSnapshot.value?.leaderComment ?? null)

watch(activeSnapshot, (snap) => {
  leaderComment.value = snap?.leaderComment ?? ''
})

function switchMode() {
  resetPeriod()
  void load()
}
function resetPeriod() {
  data.value = undefined
  note.value = ''
  selected.value = ''
  success.value = ''
}

async function load(archive = false) {
  if (!day.value || busy.value) return
  busy.value = true
  error.value = ''
  success.value = ''
  const query = { day: day.value, mode: mode.value }
  try {
    data.value = archive
      ? await clientRequest('/api/projects/reports', { method: 'POST', body: { ...query, note: note.value } })
      : await clientRequest('/api/projects/reports', { query })
    selected.value = archive ? (data.value.history[0]?.id ?? '') : ''
    if (archive) {
      note.value = ''
      success.value = '已归档本周期完整快照（含统计指标与正文）'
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
  success.value = ''
  try {
    await clientRequest('/api/projects/reports', {
      method: 'PATCH',
      body: { id: activeSnapshot.value.id, comment: leaderComment.value.trim() },
    })
    const keepId = activeSnapshot.value.id
    data.value = await clientRequest('/api/projects/reports', { query: { day: day.value, mode: mode.value } })
    selected.value = keepId
    success.value = '领导批示已保存并通知报告编制人'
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
    <UiSectionCard title="项目周报与月报" sub="按所选周期自动汇总环比、年度累计、履约趋势、事业部/部门执行率及卡滞排名。归档锁定历史快照，支持领导批示与多格式导出。">
      <form class="report-toolbar" @submit.prevent="load()">
        <select v-model="mode" :disabled="busy" @change="switchMode">
          <option value="week">周报</option>
          <option value="month">月报</option>
        </select>
        <input v-model="day" type="date" required :disabled="busy" @change="resetPeriod" />
        <button :disabled="busy" class="ft-btn-ink">生成报告</button>
        <select v-if="data" v-model="selected">
          <option value="">实时核算（未归档）</option>
          <option v-for="h in data.history" :key="h.id" :value="h.id">
            V{{ h.version }} · {{ h.ownerName }} · {{ new Date(h.created).toLocaleString() }}{{ h.leaderComment ? ' [已批示]' : '' }}
          </option>
        </select>
        <template v-if="data">
          <button type="button" :disabled="busy" @click="downloadExcel">导出 Excel</button>
          <button type="button" :disabled="busy" @click="downloadWord">导出 Word</button>
          <button type="button" :disabled="busy" @click="printPdf">打印 / PDF</button>
          <button type="button" :disabled="busy" @click="downloadTxt">下载文本</button>
        </template>
      </form>

      <p v-if="error" role="alert" class="warning">{{ error }}</p>
      <p v-if="success" role="status">{{ success }}</p>

      <template v-if="data">
        <div v-if="activeComment" class="leader-box">
          <strong>领导批示</strong>
          <span class="ft-muted">（{{ activeSnapshot?.leaderName }} · {{ activeSnapshot?.leaderAt ? new Date(activeSnapshot.leaderAt).toLocaleString() : '' }}）</span>
          <p>{{ activeComment }}</p>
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
          <pre>{{ text }}</pre>
        </details>

        <form v-if="!selected" class="archive-form" @submit.prevent="load(true)">
          <label class="wide">
            补充说明及需领导协调事项
            <input v-model.trim="note" :maxlength="REPORT_NOTE_LIMIT" placeholder="填写本期重点补充说明、会议决策请求等" />
          </label>
          <button :disabled="busy" class="ft-btn-ink">锁定当前快照并归档</button>
        </form>

        <form v-else-if="data.canApprove" class="archive-form" @submit.prevent="saveLeaderComment">
          <label class="wide">
            领导审阅批示（针对 V{{ activeSnapshot?.version }} 归档版本）
            <input v-model.trim="leaderComment" required :maxlength="LEADER_COMMENT_LIMIT" placeholder="输入批示意见，保存后通知项目部编制人" />
          </label>
          <button :disabled="busy" class="ft-btn-ink">保存领导批示</button>
        </form>
      </template>
    </UiSectionCard>
  </div>
</template>

<style scoped>
.report-wrap { display: grid; gap: 14px; font-variant-numeric: tabular-nums; }
.report-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 12px; }
.report-kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin: 12px 0; }
.trend-card { border: 1px solid var(--ft-border); border-radius: 10px; padding: 12px; background: var(--ft-card-bg); margin: 10px 0; }
.trend-card h4, .table-box h4 { margin: 0 0 8px; font-size: 13px; color: var(--ft-text); }
.tables-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin: 12px 0; }
.table-box { border: 1px solid var(--ft-border); border-radius: 10px; padding: 12px; background: var(--ft-card-bg); min-width: 0; }
.table-scroll { overflow-x: auto; }
.table-box table { width: 100%; border-collapse: collapse; font-size: 12px; }
.table-box th, .table-box td { border-bottom: 1px solid var(--ft-border); padding: 6px 8px; text-align: left; white-space: nowrap; }
.table-box th { background: var(--ft-fill); color: var(--ft-text-2); font-weight: 600; }
.leader-box { border: 1px solid var(--ft-border); border-radius: 8px; padding: 10px 12px; background: var(--ft-risk-bg); color: var(--ft-text); margin: 10px 0; }
.leader-box p { margin: 6px 0 0; color: var(--ft-text); }
.narrative-box { border: 1px solid var(--ft-border); border-radius: 10px; padding: 10px 12px; background: var(--ft-card-bg); margin-top: 12px; }
.narrative-box summary { cursor: pointer; font-weight: 600; font-size: 13px; }
.archive-form { display: flex; flex-wrap: wrap; align-items: end; gap: 10px; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--ft-border); }
.archive-form label.wide { flex: 1 1 320px; display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--ft-text-2); }
@media (max-width: 960px) {
  .report-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .tables-grid { grid-template-columns: 1fr; }
}
</style>
