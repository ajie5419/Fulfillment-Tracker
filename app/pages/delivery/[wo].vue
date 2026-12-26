<script setup lang="ts">
import type { ClientResponse } from '../../utils/transport'
import {
  ARCHIVE_FOLDER_TEXT,
  DELAY_REASON_SOURCE_TEXT,
  type ArchiveFolderKey,
  type DelayReasonSource,
} from '#shared/project-archive'

type ArchiveDossier = ClientResponse<'/api/projects/archive', 'GET'>
type HistoryItem = ClientResponse<'/api/projects/history', 'GET'>[number]

const route = useRoute()
const router = useRouter()
const wo = computed(() => decodeURIComponent(String(route.params.wo ?? '')))

useHead({ title: computed(() => `${wo.value} · 归档与验收`) })

const { data: dossier, pending, error, refresh } = await useApiFetch<ArchiveDossier>('/api/projects/archive', {
  query: computed(() => ({ workOrderNumber: wo.value })),
  key: computed(() => `project-archive:${wo.value}`),
})

type DossierTab = 'review' | 'acceptance' | 'materials'
const TABS: DossierTab[] = ['review', 'acceptance', 'materials']
const activeTab = computed<DossierTab>({
  get: () => {
    if (TABS.includes(route.query.tab as DossierTab)) return route.query.tab as DossierTab
    const d = dossier.value
    if (d && d.units.some((u) => u.departed && !u.accepted)) return 'acceptance'
    return 'review'
  },
  set: (v) => void router.replace({ query: { ...route.query, tab: v } }),
})

const reasonFilter = ref<'ALL' | DelayReasonSource>('ALL')
const historyRows = ref<HistoryItem[]>([])
const historyLoading = ref(false)
const historyLoaded = ref(false)

async function loadHistory() {
  if (!wo.value || historyLoading.value || historyLoaded.value) return
  historyLoading.value = true
  try {
    historyRows.value = await clientRequest('/api/projects/history', { query: { workOrderNumber: wo.value } })
    historyLoaded.value = true
  } catch (e) {
    message.error(apiError(e))
  } finally {
    historyLoading.value = false
  }
}

watch(wo, () => {
  reasonFilter.value = 'ALL'
  historyRows.value = []
  historyLoaded.value = false
})

const filteredReasons = computed(() => {
  const list = dossier.value?.delayReasons ?? []
  return reasonFilter.value === 'ALL' ? list : list.filter((r) => r.source === reasonFilter.value)
})

const folderGroups = computed(() => {
  const list = dossier.value?.materials ?? []
  const keys: ArchiveFolderKey[] = ['ACCEPTANCE', 'DESIGN', 'PROCESS_QUALITY']
  return keys.map((key) => ({
    key,
    label: ARCHIVE_FOLDER_TEXT[key],
    items: list.filter((m) => m.folder === key),
  }))
})

const varianceText = computed(() => {
  const v = dossier.value?.summary.deliveryVarianceDays
  if (v == null) return '—'
  if (v > 0) return `延期 ${v} 天`
  if (v < 0) return `提前 ${Math.abs(v)} 天`
  return '按期交付'
})

const statusBadge = computed(() => {
  const d = dossier.value
  if (!d) return { text: '—', tone: 'none' as const }
  if (d.summary.completedAt) return { text: '已归档', tone: 'done' as const }
  if (d.units.some((u) => u.departed && !u.accepted)) return { text: '待验收', tone: 'risk' as const }
  return { text: '执行中', tone: 'primary' as const }
})

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function printDossier() {
  if (typeof window !== 'undefined') window.print()
}

const reasonOptions = [
  { value: 'ALL', label: '全部来源' },
  ...(Object.entries(DELAY_REASON_SOURCE_TEXT) as Array<[DelayReasonSource, string]>).map(([value, label]) => ({ value, label })),
]
</script>

<template>
  <div class="dossier-page">
    <div class="top-nav no-print">
      <NuxtLink to="/delivery"><a-button size="small">← 返回归档与验收</a-button></NuxtLink>
      <a-space size="small">
        <NuxtLink :to="`/wo/${encodeURIComponent(wo)}`"><a-button size="small">工单详情</a-button></NuxtLink>
        <NuxtLink :to="{ path: '/plan', query: { wo } }"><a-button size="small">项目总计划</a-button></NuxtLink>
        <a-button size="small" @click="printDossier">打印 / 存 PDF</a-button>
        <UiRefreshButton @click="refresh()" />
      </a-space>
    </div>

    <a-result v-if="error && !pending" status="error" title="项目档案加载失败" :sub-title="apiError(error)">
      <template #extra><a-button type="primary" @click="refresh()">重试</a-button></template>
    </a-result>

    <a-spin v-else :spinning="pending">
      <template v-if="dossier">
        <!-- 正式项目档案总览头 -->
        <section class="dossier-hero">
          <div class="hero-top">
            <div>
              <div class="hero-title">
                <h1>{{ dossier.projectName || dossier.workOrderNumber }}</h1>
                <UiStatusTag :tone="statusBadge.tone">{{ statusBadge.text }}</UiStatusTag>
              </div>
              <div class="hero-meta mono">
                <span>工单 {{ dossier.workOrderNumber }}</span>
                <span v-if="dossier.contract">合同 {{ dossier.contract }}</span>
                <span>客户 {{ dossier.customerName }}</span>
                <span>合同 {{ dossier.quantity }} 台</span>
                <span v-if="dossier.manager">项目经理 {{ dossier.manager }}</span>
                <span v-if="dossier.sales">销售 {{ dossier.sales }}</span>
              </div>
            </div>
            <div class="hero-due mono">
              <span class="meta-label">合同交期</span>
              <strong>{{ dossier.dueDate }}</strong>
            </div>
          </div>

          <div class="kpi-row">
            <div class="kpi-cell">
              <span class="meta-label">启动 → 离厂交付</span>
              <strong class="kpi-val mono">{{ dossier.summary.startedAt || '—' }} → {{ dossier.summary.shippedAt || '进行中' }}</strong>
              <span class="meta-sub mono">
                {{ dossier.startSourceLabel ? `启动口径：${dossier.startSourceLabel}` : '尚未启动' }}
                <template v-if="dossier.summary.durationDays != null"> · 历时 {{ dossier.summary.durationDays }} 天</template>
              </span>
            </div>
            <div class="kpi-cell">
              <span class="meta-label">交期偏差（按全部离厂）</span>
              <strong class="kpi-val mono" :class="{ late: (dossier.summary.deliveryVarianceDays ?? 0) > 0, done: dossier.summary.deliveryVarianceDays != null && dossier.summary.deliveryVarianceDays <= 0 }">
                {{ varianceText }}
              </strong>
              <span class="meta-sub mono">
                验收归档 {{ dossier.summary.completedAt || '未完成' }}
                <template v-if="dossier.summary.acceptanceLagDays != null">（离厂后 {{ dossier.summary.acceptanceLagDays }} 天）</template>
              </span>
            </div>
            <div class="kpi-cell">
              <span class="meta-label">源头延期率</span>
              <strong class="kpi-val mono" :class="{ late: (dossier.summary.sourceDelayRate ?? 0) > 0, done: dossier.summary.sourceDelayRate === 0 }">
                {{ dossier.summary.sourceDelayRate == null ? '—' : `${dossier.summary.sourceDelayRate}%` }}
              </strong>
              <span class="meta-sub mono">
                <template v-if="dossier.summary.totalLeafNodes">
                  源头 {{ dossier.summary.sourceDelayedNodes }} / 总延期 {{ dossier.summary.delayedLeafNodes }} / 共 {{ dossier.summary.totalLeafNodes }} 节点
                </template>
                <template v-else>尚未发布总计划</template>
              </span>
            </div>
            <div class="kpi-cell clickable" @click="activeTab = 'materials'">
              <span class="meta-label">归档资料齐备度</span>
              <strong class="kpi-val mono" :class="dossier.checklist.readyCount === dossier.checklist.totalCount ? 'done' : 'risk'">
                {{ dossier.checklist.readyCount }} / {{ dossier.checklist.totalCount }} 项
              </strong>
              <span class="meta-sub mono">资料附件 {{ dossier.materials.length }} 份 · 历史佐证 {{ dossier.counts.historySnapshots }} 条</span>
            </div>
          </div>
        </section>

        <!-- 三分页切换 -->
        <div class="tab-bar no-print">
          <a-segmented
            v-model:value="activeTab"
            :options="[
              { value: 'review', label: '履约复盘' },
              { value: 'acceptance', label: `设备与验收 (${dossier.quantity})` },
              { value: 'materials', label: `项目资料库 (${dossier.materials.length})` },
            ]"
          />
        </div>

        <!-- 页签 1：履约复盘 -->
        <div v-if="activeTab === 'review'" class="pane-stack">
          <UiSectionCard title="履约关键里程碑">
            <div class="milestone-rail">
              <div v-for="m in dossier.milestones" :key="m.key" class="ms-step" :class="{ done: m.done }">
                <span class="ms-dot" />
                <span class="ms-label">{{ m.label }}</span>
                <strong class="ms-date mono">{{ m.date || '—' }}</strong>
                <span class="meta-sub">{{ m.detail }}</span>
              </div>
            </div>
          </UiSectionCard>

          <UiSectionCard title="延期归责（仅计源头延期部门）" sub="因上游节点延误导致的下游顺延不计入下游部门源头责任">
            <div v-if="!dossier.summary.totalLeafNodes" class="empty-tip">当前工单未发布总计划，暂无节点延期归责数据。</div>
            <div v-else-if="!dossier.summary.delayedDepts.length" class="empty-tip done">各部门均无源头延期节点。</div>
            <div v-else class="dept-table">
              <div v-for="d in dossier.summary.delayedDepts" :key="d.dept" class="dept-row">
                <div class="dept-main">
                  <strong>{{ d.label }}</strong>
                  <UiStatusTag tone="late">源头延期 {{ d.sourceNodes }}/{{ d.totalNodes }} 项（{{ d.sourceDelayRate }}%）</UiStatusTag>
                  <span v-if="d.carriedNodes" class="meta-sub">另受上游顺延 {{ d.carriedNodes }} 项</span>
                </div>
                <span class="mono late">最长源头延误 {{ d.maxSourceDelayDays }} 天</span>
              </div>
            </div>

            <details v-if="dossier.delayedNodes.length" class="sub-details">
              <summary>查看 {{ dossier.delayedNodes.length }} 个延期节点明细（源头 {{ dossier.summary.sourceDelayedNodes }} 项）</summary>
              <div class="detail-list">
                <div v-for="n in dossier.delayedNodes" :key="n.id" class="detail-item">
                  <div class="item-head">
                    <strong>{{ n.name }}</strong>
                    <UiStatusTag :tone="n.isSource ? 'late' : 'none'">{{ n.deptLabel }} · {{ n.isSource ? '源头延期' : '受上游顺延' }}</UiStatusTag>
                    <span class="mono late">晚 {{ n.delayDays }} 天</span>
                  </div>
                  <div class="meta-sub mono">
                    基线/计划 {{ n.baselineDate || n.planDate }} · {{ n.actualDate ? `实际 ${n.actualDate}` : `预计 ${n.expectedDate || '—'}` }}
                    <template v-if="n.rejectReason"> · 退回原因：{{ n.rejectReason }}</template>
                  </div>
                </div>
              </div>
            </details>
          </UiSectionCard>

          <UiSectionCard title="全过程延期与异常原因" sub="自动汇总计划调整、部门退回、采购延误、异常问题与项目卡滞">
            <template #extra>
              <a-select v-model:value="reasonFilter" size="small" :options="reasonOptions" style="width: 132px" class="no-print" />
            </template>
            <div v-if="!filteredReasons.length" class="empty-tip">暂无对应延期或异常原因记录。</div>
            <div v-else class="detail-list">
              <div v-for="(r, idx) in filteredReasons" :key="`${r.source}-${idx}`" class="detail-item">
                <div class="item-head">
                  <UiStatusTag :tone="r.delayDays ? 'late' : 'none'">{{ r.sourceLabel }}</UiStatusTag>
                  <UiStatusTag v-if="r.deptLabel" tone="primary">{{ r.deptLabel }}</UiStatusTag>
                  <strong>{{ r.title }}</strong>
                  <span v-if="r.delayDays" class="mono late">+{{ r.delayDays }} 天</span>
                  <span v-if="r.statusLabel" class="meta-sub">{{ r.statusLabel }}</span>
                </div>
                <div class="item-desc">{{ r.detail }}</div>
                <div class="meta-sub mono">{{ r.date }}<template v-if="r.actorName"> · {{ r.actorName }}</template></div>
              </div>
            </div>
          </UiSectionCard>

          <UiSectionCard title="质量、变更与供应链执行摘要">
            <div class="exec-strip">
              <div class="exec-cell">
                <span class="meta-label">报检一次合格率</span>
                <strong class="mono">{{ dossier.quality.passRate == null ? '—' : `${dossier.quality.passRate}%` }}</strong>
                <span class="meta-sub mono">报检 {{ dossier.quality.totalInspections }} · 不合格 {{ dossier.quality.failedInspections }}</span>
              </div>
              <div class="exec-cell">
                <span class="meta-label">设计变更</span>
                <strong class="mono">{{ dossier.changes.count }} 次</strong>
                <span class="meta-sub mono">已确认 {{ dossier.changes.confirmedCount }} 次</span>
              </div>
              <div class="exec-cell">
                <span class="meta-label">采购按期到货率</span>
                <strong class="mono">{{ dossier.procurement.onTimeRate == null ? '—' : `${dossier.procurement.onTimeRate}%` }}</strong>
                <span class="meta-sub mono">已到 {{ dossier.procurement.arrivedLines }}/{{ dossier.procurement.totalLines }} · 拖期 {{ dossier.procurement.delayedLines }}</span>
              </div>
              <div class="exec-cell">
                <span class="meta-label">外协返厂按期率</span>
                <strong class="mono">{{ dossier.production.outsourceOnTimeRate == null ? '—' : `${dossier.production.outsourceOnTimeRate}%` }}</strong>
                <span class="meta-sub mono">齐套 {{ dossier.production.assemblyReady }}/{{ dossier.production.assemblyTotal }}</span>
              </div>
            </div>
            <details class="sub-details">
              <summary>展开完整执行履历（检验单号、拖期供应商/外协厂、计划审批轨迹与参与人员）</summary>
              <div style="margin-top: 12px">
                <ProjectArchiveSections :dossier="dossier" />
              </div>
            </details>
          </UiSectionCard>
        </div>

        <!-- 页签 2：设备与验收 -->
        <ArchiveAcceptancePane v-else-if="activeTab === 'acceptance'" :dossier="dossier" @changed="refresh()" />

        <!-- 页签 3：项目资料库 -->
        <div v-else class="pane-stack">
          <UiSectionCard title="归档完整性检查清单" :sub="`已齐备 ${dossier.checklist.readyCount} / ${dossier.checklist.totalCount} 项`">
            <div class="check-grid">
              <div v-for="c in dossier.checklist.items" :key="c.key" class="check-item">
                <UiStatusTag :tone="c.done ? 'done' : 'risk'">{{ c.done ? '齐备' : '待补' }}</UiStatusTag>
                <div class="check-body">
                  <strong>{{ c.label }}</strong>
                  <span class="meta-sub mono">{{ c.detail }}</span>
                </div>
              </div>
            </div>
          </UiSectionCard>

          <div class="folder-grid">
            <UiSectionCard v-for="fg in folderGroups" :key="fg.key" :title="`${fg.label} (${fg.items.length})`">
              <div v-if="!fg.items.length" class="empty-tip">该目录下暂无归档文件。</div>
              <div v-else class="detail-list">
                <div v-for="(m, idx) in fg.items" :key="`${m.fileId}-${idx}`" class="file-item">
                  <div class="file-info">
                    <div class="item-head">
                      <UiStatusTag tone="none">{{ m.category }}</UiStatusTag>
                      <strong>{{ m.title }}</strong>
                    </div>
                    <div class="meta-sub mono">{{ m.fileName }} · {{ formatSize(m.size) }} · {{ m.createdAt }}<template v-if="m.uploaderName"> · {{ m.uploaderName }}</template></div>
                  </div>
                  <a :href="`/api/files/${m.fileId}`" target="_blank" rel="noopener" class="file-link">查看 / 下载</a>
                </div>
              </div>
            </UiSectionCard>

            <UiSectionCard :title="`${ARCHIVE_FOLDER_TEXT.HISTORY} (${dossier.counts.historySnapshots})`">
              <div v-if="!dossier.counts.historySnapshots" class="empty-tip">暂无历史 Excel 台账佐证记录。</div>
              <template v-else>
                <a-button v-if="!historyLoaded" size="small" :loading="historyLoading" @click="loadHistory">展开查看 {{ dossier.counts.historySnapshots }} 条历史记录</a-button>
                <div v-else class="detail-list">
                  <div v-for="h in historyRows" :key="h.id" class="detail-item">
                    <div class="item-head">
                      <UiStatusTag tone="none">{{ h.label }}</UiStatusTag>
                      <strong>{{ h.sheet }}</strong>
                      <span class="meta-sub mono">第 {{ h.row }} 行</span>
                    </div>
                    <div class="meta-sub">{{ h.description }}</div>
                  </div>
                </div>
              </template>
            </UiSectionCard>
          </div>
        </div>
      </template>
    </a-spin>
  </div>
</template>

<style scoped>
.dossier-page { display: flex; flex-direction: column; gap: 16px; font-variant-numeric: tabular-nums; }
.top-nav { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
.dossier-hero { background: var(--ft-card-bg); border: 1px solid var(--ft-border); border-radius: var(--ft-card-radius); box-shadow: var(--ft-card-shadow); padding: 18px 20px; display: flex; flex-direction: column; gap: 16px; }
.hero-top { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 12px; }
.hero-title { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.hero-title h1 { margin: 0; font-size: 20px; font-weight: 600; color: var(--ft-text); }
.hero-meta { display: flex; flex-wrap: wrap; gap: 6px 14px; margin-top: 6px; font-size: 12.5px; color: var(--ft-text-2); }
.hero-due { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; }
.hero-due strong { font-size: 16px; color: var(--ft-text); }
.kpi-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 10px; }
.kpi-cell { display: flex; flex-direction: column; gap: 3px; padding: 12px 14px; background: var(--ft-fill); border: 1px solid var(--ft-border); border-radius: 10px; }
.kpi-cell.clickable { cursor: pointer; }
.kpi-cell.clickable:hover { border-color: var(--ft-primary); }
.kpi-val { font-size: 16px; color: var(--ft-text); }
.meta-label { font-size: 12px; color: var(--ft-text-2); }
.meta-sub { font-size: 12px; color: var(--ft-text-3); }
.tab-bar { display: flex; align-items: center; }
.pane-stack { display: flex; flex-direction: column; gap: 14px; }
.milestone-rail { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 10px; }
.ms-step { display: flex; flex-direction: column; gap: 3px; padding: 10px 12px; border: 1px solid var(--ft-border); border-radius: 8px; background: var(--ft-fill); }
.ms-step.done { background: var(--ft-card-bg); border-color: var(--ft-done); }
.ms-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--ft-border-hover); margin-bottom: 2px; }
.ms-step.done .ms-dot { background: var(--ft-done); }
.ms-label { font-size: 12px; color: var(--ft-text-2); }
.ms-date { font-size: 13.5px; color: var(--ft-text); }
.dept-table { display: flex; flex-direction: column; gap: 8px; }
.dept-row { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; padding: 10px 12px; border: 1px solid var(--ft-border); border-radius: 8px; background: var(--ft-card-bg); }
.dept-main { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; font-size: 13.5px; }
.sub-details { margin-top: 12px; font-size: 12.5px; color: var(--ft-text-2); }
.sub-details summary { cursor: pointer; font-weight: 500; color: var(--ft-primary-text); }
.detail-list { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
.detail-item { padding: 8px 10px; border: 1px solid var(--ft-border); border-radius: 8px; background: var(--ft-card-bg); display: flex; flex-direction: column; gap: 4px; }
.item-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 13px; color: var(--ft-text); }
.item-desc { font-size: 12.5px; color: var(--ft-text-2); line-height: 1.5; }
.exec-strip { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; }
.exec-cell { display: flex; flex-direction: column; gap: 3px; padding: 10px 12px; background: var(--ft-fill); border: 1px solid var(--ft-border); border-radius: 8px; }
.exec-cell strong { font-size: 15px; color: var(--ft-text); }
.check-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 8px; }
.check-item { display: flex; align-items: flex-start; gap: 8px; padding: 8px 10px; border: 1px solid var(--ft-border); border-radius: 8px; background: var(--ft-card-bg); }
.check-body { display: flex; flex-direction: column; gap: 2px; font-size: 13px; }
.folder-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(380px, 1fr)); gap: 14px; }
.file-item { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 10px; border: 1px solid var(--ft-border); border-radius: 8px; background: var(--ft-card-bg); }
.file-info { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 3px; }
.file-link { flex: none; font-size: 12.5px; color: var(--ft-primary-text); white-space: nowrap; }
.mono { font-variant-numeric: tabular-nums; }
.late { color: var(--ft-late-text); }
.done { color: var(--ft-done-text); }
.risk { color: var(--ft-risk-text); }
.empty-tip { font-size: 13px; color: var(--ft-text-3); padding: 4px 0; }
@media (max-width: 960px) { .milestone-rail { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media print {
  .no-print { display: none !important; }
  .dossier-hero { box-shadow: none; break-inside: avoid; }
  .kpi-cell, .ms-step, .dept-row, .detail-item, .check-item, .file-item { break-inside: avoid; }
  .folder-grid { grid-template-columns: 1fr; }
}
</style>
