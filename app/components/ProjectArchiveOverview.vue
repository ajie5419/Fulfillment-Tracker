<script setup lang="ts">
import type { ClientResponse } from '../utils/transport'
import {
  ARCHIVE_MATERIAL_KIND_TEXT,
  DELAY_REASON_SOURCE_TEXT,
  type ArchiveMaterialKind,
  type DelayReasonSource,
} from '#shared/project-archive'

type ArchiveDossier = ClientResponse<'/api/projects/archive', 'GET'>

const props = defineProps<{ wo: string }>()

const dossier = ref<ArchiveDossier | null>(null)
const loading = ref(false)
const loadError = ref('')
const reasonFilter = ref<'ALL' | DelayReasonSource>('ALL')
const materialFilter = ref<'ALL' | ArchiveMaterialKind>('ALL')

async function load() {
  if (!props.wo) return
  loading.value = true
  loadError.value = ''
  try {
    dossier.value = await clientRequest('/api/projects/archive', { query: { workOrderNumber: props.wo } })
  } catch (e) {
    loadError.value = apiError(e)
  } finally {
    loading.value = false
  }
}

watch(() => props.wo, () => {
  reasonFilter.value = 'ALL'
  materialFilter.value = 'ALL'
  void load()
}, { immediate: true })

const filteredReasons = computed(() => {
  const list = dossier.value?.delayReasons ?? []
  return reasonFilter.value === 'ALL' ? list : list.filter((r) => r.source === reasonFilter.value)
})

const filteredMaterials = computed(() => {
  const list = dossier.value?.materials ?? []
  return materialFilter.value === 'ALL' ? list : list.filter((m) => m.kind === materialFilter.value)
})

const varianceText = computed(() => {
  const v = dossier.value?.summary.deliveryVarianceDays
  if (v == null) return '—'
  if (v > 0) return `延期 ${v} 天`
  if (v < 0) return `提前 ${Math.abs(v)} 天`
  return '按期交付'
})

const varianceClass = computed(() => {
  const v = dossier.value?.summary.deliveryVarianceDays
  if (v == null) return ''
  if (v > 0) return 'late'
  return 'done'
})

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

const reasonOptions = [
  { value: 'ALL', label: '全部原因' },
  ...(Object.entries(DELAY_REASON_SOURCE_TEXT) as Array<[DelayReasonSource, string]>).map(([value, label]) => ({ value, label })),
]
const materialOptions = [
  { value: 'ALL', label: '全部资料' },
  ...(Object.entries(ARCHIVE_MATERIAL_KIND_TEXT) as Array<[ArchiveMaterialKind, string]>).map(([value, label]) => ({ value, label })),
]
</script>

<template>
  <div class="archive-overview">
    <a-result v-if="loadError && !loading" status="error" title="履约全貌加载失败" :sub-title="loadError">
      <template #extra><a-button type="primary" size="small" @click="load">重试</a-button></template>
    </a-result>

    <a-spin v-else :spinning="loading">
      <div v-if="dossier" class="archive-stack">
        <!-- 0. 归档完整性检查清单 -->
        <UiSectionCard title="归档完整性检查" sub="结项前自动核对单台编号、检验、离厂、验收单、异常闭环与技术资料">
          <template #extra>
            <span class="mono summary-pill" :class="dossier.checklist.readyCount === dossier.checklist.totalCount ? 'done' : 'risk'">
              已齐备 {{ dossier.checklist.readyCount }}/{{ dossier.checklist.totalCount }} 项
            </span>
          </template>
          <div class="check-grid">
            <div v-for="c in dossier.checklist.items" :key="c.key" class="check-item">
              <div class="check-head">
                <UiStatusTag :tone="c.done ? 'done' : 'risk'">{{ c.done ? '齐备' : '待补' }}</UiStatusTag>
                <span class="check-label">{{ c.label }}</span>
              </div>
              <span class="kv-sub mono">{{ c.detail }}</span>
            </div>
          </div>
        </UiSectionCard>

        <!-- 1. 履约时间与周期全貌 -->
        <UiSectionCard title="履约时间与周期" sub="启动、交期、离厂与验收归档全貌">
          <div class="kv-grid">
            <div class="kv-item">
              <span class="kv-label">启动时间</span>
              <strong class="kv-val mono">{{ dossier.summary.startedAt || '未启动' }}</strong>
              <span v-if="dossier.startSourceLabel" class="kv-sub">{{ dossier.startSourceLabel }}</span>
            </div>
            <div class="kv-item">
              <span class="kv-label">合同交期</span>
              <strong class="kv-val mono">{{ dossier.dueDate }}</strong>
              <span v-if="dossier.effectiveDate" class="kv-sub">生效 {{ dossier.effectiveDate }}</span>
            </div>
            <div class="kv-item">
              <span class="kv-label">离厂 / 验收完成</span>
              <strong class="kv-val mono">{{ dossier.summary.completedAt || dossier.summary.shippedAt || '进行中' }}</strong>
              <span class="kv-sub">
                离厂 {{ dossier.summary.shippedAt || '未发完' }} · 验收 {{ dossier.summary.completedAt || '未完结' }}
              </span>
            </div>
            <div class="kv-item">
              <span class="kv-label">履约周期 / 交期偏差</span>
              <strong class="kv-val mono" :class="varianceClass">{{ varianceText }}</strong>
              <span class="kv-sub">{{ dossier.summary.durationDays != null ? `历时 ${dossier.summary.durationDays} 天` : '暂无周期' }}</span>
            </div>
          </div>
        </UiSectionCard>

        <!-- 2. 延期率与延期部门 -->
        <UiSectionCard title="延期率与延期部门" sub="基于已发布总计划末级节点的实际/预计对比基线统计">
          <template #extra>
            <span class="mono summary-pill" :class="{ late: (dossier.summary.delayRate ?? 0) > 0 }">
              延期率 {{ dossier.summary.delayRate == null ? '—' : `${dossier.summary.delayRate}%` }}
              （{{ dossier.summary.delayedLeafNodes }}/{{ dossier.summary.totalLeafNodes }} 节点）
            </span>
          </template>

          <div v-if="!dossier.summary.totalLeafNodes" class="empty-tip">
            当前工单尚未发布总计划，暂无节点延期率统计。
          </div>
          <template v-else>
            <div v-if="dossier.summary.delayedDepts.length" class="dept-chips">
              <div v-for="d in dossier.summary.delayedDepts" :key="d.dept" class="dept-card">
                <span class="dept-name">{{ d.label }}</span>
                <span class="mono late">延期 {{ d.delayedNodes }}/{{ d.totalNodes }} 项（{{ d.delayRate }}%）</span>
                <span class="kv-sub">最长晚 {{ d.maxDelayDays }} 天</span>
              </div>
            </div>
            <div v-else class="empty-tip done">所有计划节点均按期推进或已完成，无延期部门。</div>

            <div v-if="dossier.delayedNodes.length" class="list-stack">
              <div v-for="n in dossier.delayedNodes" :key="n.id" class="detail-row">
                <div class="row-head">
                  <strong>{{ n.name }}</strong>
                  <UiStatusTag tone="late">{{ n.deptLabel }}</UiStatusTag>
                  <UiStatusTag v-if="n.isSource" tone="risk">源头延期</UiStatusTag>
                  <span class="mono late">晚 {{ n.delayDays }} 天</span>
                </div>
                <div class="kv-sub mono">
                  基准/计划 {{ n.baselineDate || n.planDate }} · {{ n.actualDate ? `实际完成 ${n.actualDate}` : `预计 ${n.expectedDate || '—'}` }}
                  <template v-if="n.rejectReason"> · 退回原因：{{ n.rejectReason }}</template>
                </div>
              </div>
            </div>
          </template>
        </UiSectionCard>

        <!-- 2.5 六大履约执行履历 -->
        <ProjectArchiveSections :dossier="dossier" />

        <!-- 3. 全过程延期原因汇总 -->
        <UiSectionCard title="延期原因全貌" sub="自动汇总计划调整、部门退回、采购延误、异常问题与项目卡滞记录">
          <template #extra>
            <a-select v-model:value="reasonFilter" size="small" :options="reasonOptions" style="width: 132px" />
          </template>
          <div v-if="!filteredReasons.length" class="empty-tip">暂无对应延期或异常原因记录。</div>
          <div v-else class="list-stack">
            <div v-for="(r, idx) in filteredReasons" :key="`${r.source}-${idx}`" class="detail-row">
              <div class="row-head">
                <UiStatusTag :tone="r.delayDays ? 'late' : 'none'">{{ r.sourceLabel }}</UiStatusTag>
                <UiStatusTag v-if="r.deptLabel" tone="primary">{{ r.deptLabel }}</UiStatusTag>
                <strong>{{ r.title }}</strong>
                <span v-if="r.delayDays" class="mono late">+{{ r.delayDays }} 天</span>
                <span v-if="r.statusLabel" class="kv-sub">{{ r.statusLabel }}</span>
              </div>
              <div class="reason-detail">{{ r.detail }}</div>
              <div class="kv-sub mono">{{ r.date }}<template v-if="r.actorName"> · {{ r.actorName }}</template></div>
            </div>
          </div>
        </UiSectionCard>

        <!-- 4. 执行过程所有资料与附件 -->
        <UiSectionCard title="项目执行过程资料" :sub="`图纸/工艺发放 ${dossier.counts.releases} · 客户验收单 ${dossier.counts.acceptanceReceipts} · 设备档案 ${dossier.counts.deviceFiles} · 异常附件 ${dossier.counts.issueFiles} · 历史佐证 ${dossier.counts.historySnapshots}`">
          <template #extra>
            <a-select v-model:value="materialFilter" size="small" :options="materialOptions" style="width: 132px" />
          </template>
          <div v-if="!filteredMaterials.length" class="empty-tip">当前筛选下暂无归档文件附件。</div>
          <div v-else class="list-stack">
            <div v-for="(m, idx) in filteredMaterials" :key="`${m.kind}-${m.fileId}-${idx}`" class="detail-row file-row">
              <div class="file-main">
                <div class="row-head">
                  <UiStatusTag tone="none">{{ m.kindLabel }}</UiStatusTag>
                  <span class="kv-sub">{{ m.category }}</span>
                  <strong>{{ m.title }}</strong>
                </div>
                <div class="kv-sub mono">{{ m.fileName }} · {{ formatSize(m.size) }} · {{ m.createdAt }}<template v-if="m.uploaderName"> · {{ m.uploaderName }}</template></div>
              </div>
              <a :href="`/api/files/${m.fileId}`" target="_blank" rel="noopener" class="file-link">查看 / 下载</a>
            </div>
          </div>
        </UiSectionCard>
      </div>
    </a-spin>
  </div>
</template>

<style scoped>
.archive-overview { font-variant-numeric: tabular-nums; }
.archive-stack { display: flex; flex-direction: column; gap: 12px; }
.kv-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: 10px; }
.kv-item { display: flex; flex-direction: column; gap: 3px; padding: 10px 12px; background: var(--ft-fill); border: 1px solid var(--ft-border); border-radius: 8px; }
.kv-label { font-size: 12px; color: var(--ft-text-2); }
.kv-val { font-size: 15px; color: var(--ft-text); }
.kv-sub { font-size: 12px; color: var(--ft-text-3); }
.mono { font-variant-numeric: tabular-nums; }
.late { color: var(--ft-late-text); }
.done { color: var(--ft-done-text); }
.risk { color: var(--ft-risk-text); }
.check-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 8px; }
.check-item { display: flex; flex-direction: column; gap: 4px; padding: 8px 10px; border: 1px solid var(--ft-border); border-radius: 8px; background: var(--ft-card-bg); }
.check-head { display: flex; align-items: center; gap: 6px; font-size: 13px; color: var(--ft-text); }
.check-label { font-weight: 500; }
.summary-pill { font-size: 12.5px; font-weight: 600; color: var(--ft-text-2); }
.dept-chips { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
.dept-card { display: flex; flex-direction: column; gap: 2px; padding: 8px 12px; border: 1px solid var(--ft-border); border-radius: 8px; background: var(--ft-card-bg); }
.dept-name { font-weight: 600; font-size: 13px; color: var(--ft-text); }
.list-stack { display: flex; flex-direction: column; gap: 8px; }
.detail-row { padding: 8px 10px; border: 1px solid var(--ft-border); border-radius: 8px; background: var(--ft-card-bg); display: flex; flex-direction: column; gap: 4px; }
.row-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 13px; color: var(--ft-text); }
.reason-detail { font-size: 12.5px; color: var(--ft-text-2); line-height: 1.5; }
.file-row { flex-direction: row; align-items: center; justify-content: space-between; gap: 12px; }
.file-main { min-width: 0; flex: 1; display: flex; flex-direction: column; gap: 4px; }
.file-link { flex: none; font-size: 12.5px; color: var(--ft-primary-text); white-space: nowrap; }
.empty-tip { font-size: 13px; color: var(--ft-text-3); padding: 6px 0; }
</style>
