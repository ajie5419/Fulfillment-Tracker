<script setup lang="ts">
/**
 * 发放签收（R9）：图纸、设计变更、工艺文件的发放单双栏工作台。
 * 左侧为单据列表，右侧原地展示签收详情并支持一键签收；拒收、确认变更影响、作废、完整 BOM 工件表可在完整抽屉中操作。
 * 顶部统计卡（全部 / 有人未签收 / 有拒收 / 待我签收）来自 GET /api/releases/stats，与列表同一范围、同一口径。
 */
import { factoryDateTimeText } from '#shared/workbench'

const route = useRoute()
const router = useRouter()
const requestFetch = useApiRequestFetch()
const { data: workOrders, pending: ordersPending, error: ordersError, refresh: refreshOrders } = await useWorkOrders()
const { data: me, error: meError, refresh: refreshMe } = await useMe()

const filter = reactive({
  workOrderNumber: (route.query.wo as string) || undefined,
  type: (route.query.type as string) || undefined,
  progress: (route.query.progress as string) || undefined,
  mine: (route.query.mine as string) || '',
})
const { data: rows, pending, error, refresh: refreshRows } = await useApiFetch('/api/releases', {
  query: computed(() => ({ ...filter, mine: filter.mine || undefined })),
  default: () => [],
})
const { data: stats, pending: statsPending, error: statsError, refresh: refreshStats } = await useApiFetch('/api/releases/stats', {
  query: computed(() => ({ workOrderNumber: filter.workOrderNumber, type: filter.type, mine: filter.mine || undefined })),
  default: () => null,
})
const { state } = useRequestState({ pending, error }, () => !rows.value.length)
const { displayStat } = useRequestState({ pending: statsPending, error: statsError }, () => !stats.value)

/** 点统计卡：套用签收进度筛选；再点一次取消 */
const applyProgress = (p: string | undefined) => (filter.progress = filter.progress === p ? undefined : p)

const activeId = ref<string | null>((route.query.id as string) || rows.value[0]?.id || null)
const drawerId = ref<string | null>(null)

watch(
  () => [filter.workOrderNumber, filter.type, filter.progress, filter.mine],
  () => router.replace({ query: { ...route.query, wo: filter.workOrderNumber || undefined, type: filter.type, progress: filter.progress, mine: filter.mine || undefined } }),
)
watch(
  () => route.query.id,
  (id) => {
    const v = (id as string) || null
    if (v && v !== activeId.value) activeId.value = v
  },
)
watch(
  () => rows.value,
  (list) => {
    if (!list.length) {
      if (!route.query.id) activeId.value = null
      return
    }
    if (!activeId.value || !list.some((r) => r.id === activeId.value)) {
      activeId.value = list[0]?.id ?? null
    }
  },
)

function selectRelease(id: string) {
  activeId.value = id
  if (import.meta.client) {
    router.replace({ query: { ...route.query, id } })
  }
}

// ───── 右侧原地详情加载 ─────
const detail = ref<ReleaseDetail | null>(null)
const detailLoading = ref(false)
const detailError = ref('')
const signing = ref(false)
let detailSeq = 0

async function loadDetail(id = activeId.value) {
  const seq = ++detailSeq
  detailError.value = ''
  if (!id) {
    detail.value = null
    detailLoading.value = false
    return
  }
  detailLoading.value = true
  try {
    const result = await fetchRelease(id, requestFetch)
    if (seq === detailSeq && activeId.value === id) detail.value = result
  } catch (e) {
    if (seq === detailSeq && activeId.value === id) {
      detail.value = null
      detailError.value = apiError(e)
    }
  } finally {
    if (seq === detailSeq) detailLoading.value = false
  }
}

watch(activeId, (id) => {
  void loadDetail(id)
}, { immediate: true })

onBeforeUnmount(() => {
  detailSeq++
})

async function refresh() {
  await Promise.all([refreshRows(), refreshStats()])
  if (activeId.value) await loadDetail(activeId.value)
}

async function quickSign() {
  const d = detail.value
  const receipt = d?.myReceipt
  if (!d?.permissions.sign || !receipt || signing.value) return
  signing.value = true
  try {
    await releasePost(`/api/receipts/${receipt.id}/sign`, {})
    message.success('已签收')
    await Promise.all([refresh(), refreshNuxtData(['todos', 'reminders'])])
  } catch (e) {
    message.error(apiError(e))
  } finally {
    signing.value = false
  }
}

const creating = ref(false)
async function created(id: string) {
  creating.value = false
  await refresh()
  selectRelease(id)
}

const typeOptions = Object.entries(RELEASE_TYPE_TEXT).map(([value, label]) => ({ value, label }))
const progressOptions = [
  { value: 'PENDING', label: '有人未签收' },
  { value: 'REJECTED', label: '有拒收' },
  { value: 'MINE_PENDING', label: '待我签收' },
  { value: 'VOID', label: '已作废' },
]
const extraFilterCount = computed(() => Number(!!filter.type) + Number(!!filter.progress))
function clearExtraFilters() {
  filter.type = undefined
  filter.progress = undefined
}
const filterChips = computed(() => {
  const items: { key: string; text: string; clear: () => void }[] = []
  if (filter.type) {
    const label = typeOptions.find((x) => x.value === filter.type)?.label ?? filter.type
    items.push({ key: 'type', text: `类型：${label}`, clear: () => { filter.type = undefined } })
  }
  if (filter.progress) {
    const label = progressOptions.find((x) => x.value === filter.progress)?.label ?? filter.progress
    items.push({ key: 'progress', text: `进度：${label}`, clear: () => { filter.progress = undefined } })
  }
  return items
})

function ratioTone(r: (typeof rows.value)[number]) {
  if (r.status === 'VOID') return 'void'
  if (r.counts.REJECTED > 0) return 'danger'
  if (r.total > 0 && r.counts.SIGNED === r.total) return 'ok'
  return 'warn'
}
</script>

<template>
  <div>
  <div class="ft-page">
  <div class="ft-stats">
    <UiStatCard label="发放单" :value="displayStat(stats?.all)" unit="张" tone="primary" accent icon="dot" clickable :active="!filter.progress" @click="filter.progress = undefined" />
    <UiStatCard label="有人未签收" :value="displayStat(stats?.pending)" unit="张" tone="risk" accent icon="warn" clickable :active="filter.progress === 'PENDING'" sub="超时触发预警" @click="applyProgress('PENDING')" />
    <UiStatCard label="有拒收" :value="displayStat(stats?.rejected)" unit="张" tone="late" accent icon="alert" clickable :active="filter.progress === 'REJECTED'" sub="需发放人处理" @click="applyProgress('REJECTED')" />
    <UiStatCard label="待我签收" :value="displayStat(stats?.minePending)" unit="张" tone="upstream" accent icon="warn" clickable :active="filter.progress === 'MINE_PENDING'" @click="applyProgress('MINE_PENDING')" />
  </div>
  <a-spin v-if="statsPending" />
  <a-alert v-else-if="statsError" type="error" message="发放统计加载失败" :description="apiError(statsError)"><template #action><a-button @click="refreshStats()">重试</a-button></template></a-alert>
  <a-alert v-if="ordersError" type="error" message="工单选项加载失败" :description="apiError(ordersError)"><template #action><a-button @click="refreshOrders()">重试</a-button></template></a-alert>
  <a-alert v-if="meError" type="error" message="用户权限加载失败" :description="apiError(meError)"><template #action><a-button @click="refreshMe()">重试</a-button></template></a-alert>

  <UiSectionCard tray>
    <div class="ft-toolbar">
      <a-segmented v-model:value="filter.mine" :options="[{ value: '', label: '全部' }, { value: 'received', label: '发给我的' }, { value: 'issued', label: '我发出的' }]" />
      <div class="ft-toolbar-right">
        <a-select
          v-model:value="filter.workOrderNumber"
          :loading="ordersPending" :disabled="!!ordersError"
          allow-clear
          show-search
          placeholder="全部工单"
          style="width: 168px"
          :options="workOrders.map((w) => ({ value: w.workOrderNumber, label: w.workOrderNumber }))"
        />
        <UiFilterButton :count="extraFilterCount" @clear="clearExtraFilters">
          <div class="ft-filter-row">
            <span class="ft-filter-label">单据类型</span>
            <a-select v-model:value="filter.type" allow-clear placeholder="全部类型" style="width: 100%" :options="typeOptions" />
          </div>
          <div class="ft-filter-row">
            <span class="ft-filter-label">签收进度</span>
            <a-select v-model:value="filter.progress" allow-clear placeholder="全部进度" style="width: 100%" :options="progressOptions" />
          </div>
        </UiFilterButton>
        <UiRefreshButton @click="refresh()" />
        <a-button v-if="canDo(me, 'release')" type="primary" class="ft-btn-ink" @click="creating = true">新建发放</a-button>
      </div>
    </div>
    <UiFilterChips :items="filterChips" @clear-all="clearExtraFilters" />

    <a-spin v-if="state === 'loading'" />
    <a-result v-else-if="state === 'error'" status="error" title="发放单加载失败" :sub-title="apiError(error)"><template #extra><a-button @click="refreshRows()">重试</a-button></template></a-result>
    <a-empty v-else-if="state === 'empty'" :description="filter.progress ? '没有符合条件的发放单' : '还没有发放单'" />

    <div v-else class="rel-split">
      <!-- 左侧：单据列表 -->
      <div class="rel-list">
        <div class="rel-list-head">
          <span>发放单（{{ rows.length }}）</span>
          <span class="muted">点选右侧查看签收</span>
        </div>
        <div class="rel-list-body">
          <button
            v-for="r in rows"
            :key="r.id"
            type="button"
            class="rel-item"
            :class="{ active: r.id === activeId, 'is-void': r.status === 'VOID' }"
            @click="selectRelease(r.id)"
          >
            <div class="rel-item-top">
              <div class="rel-item-id">
                <span class="rel-no">{{ r.releaseNo }}</span>
                <span v-if="r.version" class="rel-ver">{{ r.version }}</span>
              </div>
              <div class="rel-item-badges">
                <a-tag v-if="r.myStatus === 'PENDING'" color="orange">待我签收</a-tag>
                <span v-else class="rel-ratio" :class="ratioTone(r)">
                  <template v-if="r.status === 'VOID'">已作废</template>
                  <template v-else>{{ r.counts.SIGNED }}/{{ r.total }}</template>
                </span>
              </div>
            </div>
            <div class="rel-item-desc">{{ r.description }}</div>
            <div class="rel-item-meta">
              <span class="rel-wo">{{ r.workOrderNumber }}</span>
              <span class="rel-dot">·</span>
              <span>{{ r.typeText }}</span>
              <span v-if="r.heldSteps" class="rel-held">等变更 {{ r.heldSteps }}</span>
              <span class="rel-dot">·</span>
              <span>{{ r.issuerName }}</span>
              <span class="rel-time">{{ factoryDateTimeText(r.createdAt) }}</span>
            </div>
          </button>
        </div>
      </div>

      <!-- 右侧：原地签收详情 -->
      <div class="rel-detail">
        <div v-if="detailLoading && !detail" class="rel-detail-center">
          <a-spin />
        </div>
        <a-result v-else-if="detailError" status="error" title="发放单详情加载失败" :sub-title="detailError">
          <template #extra><a-button @click="loadDetail()">重试</a-button></template>
        </a-result>
        <a-empty v-else-if="!detail" description="在左侧选择一张发放单查看签收详情" />
        <a-spin v-else :spinning="detailLoading">
          <div class="rel-head">
            <div class="rel-head-main">
              <div class="rel-head-tags">
                <span class="rel-keycap">{{ detail.releaseNo }}</span>
                <a-tag :color="RELEASE_TYPE_COLOR[detail.type]">{{ detail.typeText }}</a-tag>
                <a-tag :color="PROGRESS_COLOR[detail.progressText]">{{ detail.progressText }}</a-tag>
                <span v-if="detail.version" class="rel-ver-pill">版本 {{ detail.version }}</span>
              </div>
              <div class="rel-detail-desc">{{ detail.description }}</div>
              <div class="rel-detail-meta">
                <WoLink :no="detail.workOrderNumber" />
                <span v-if="detail.projectName || detail.customerName" class="muted">{{ detail.projectName ?? detail.customerName }}</span>
                <span class="rel-dot">·</span>
                <span class="muted">发放人 {{ detail.issuerName }}</span>
                <span class="rel-dot">·</span>
                <span class="muted">{{ factoryDateTimeText(detail.createdAt) }}</span>
              </div>
            </div>
            <div class="rel-head-actions">
              <a-button v-if="detail.permissions.sign && detail.myReceipt" type="primary" class="ft-btn-ink" :loading="signing" @click="quickSign">确认签收</a-button>
              <a-button @click="drawerId = detail.id">完整抽屉</a-button>
            </div>
          </div>

          <a-alert v-if="detail.status === 'VOID'" type="warning" show-icon message="这张发放单已作废" class="rel-alert" />
          <a-alert v-else-if="detail.permissions.sign" type="info" show-icon message="待你签收；如需拒收请打开完整抽屉。" class="rel-alert" />
          <a-alert
            v-else-if="detail.myReceipt && detail.myReceipt.status !== 'PENDING'"
            :type="detail.myReceipt.status === 'SIGNED' ? 'success' : 'warning'"
            show-icon
            class="rel-alert"
            :message="`你已${RECEIPT_STATUS_TEXT[detail.myReceipt.status].replace('已', '')}（${timeText(detail.myReceipt.actedAt)}）${detail.myReceipt.reason ? `：${detail.myReceipt.reason}` : ''}`"
          />
          <a-alert
            v-if="detail.change?.needsConfirm && !detail.change.confirmedAt"
            type="warning"
            show-icon
            class="rel-alert"
            :message="detail.change.heldSteps ? `该设计变更关联 ${detail.change.heldSteps} 道未开工工序「等变更」中，请打开完整抽屉评估并确认变更影响。` : '该设计变更待确认影响，请打开完整抽屉处理。'"
          >
            <template #action>
              <a-button size="small" @click="drawerId = detail.id">去处理</a-button>
            </template>
          </a-alert>

          <div v-if="detail.bomFile || detail.parts.length || detail.attachments.length" class="rel-attach-box">
            <div v-if="detail.bomFile" class="rel-attach-row">
              <span class="rel-attach-label">BOM 表</span>
              <a :href="detail.bomFile.url">下载 BOM 表（Excel，{{ sizeText(detail.bomFile.size) }}）</a>
              <span class="muted">· 关联 {{ detail.parts.length }} 个工件</span>
            </div>
            <div v-else-if="detail.parts.length" class="rel-attach-row">
              <span class="rel-attach-label">关联工件</span>
              <div class="rel-parts-wrap">
                <a-tag v-for="p in detail.parts.slice(0, 8)" :key="p.id">{{ p.name }}<template v-if="p.drawingNo">（{{ p.drawingNo }}）</template></a-tag>
                <span v-if="detail.parts.length > 8" class="muted">等共 {{ detail.parts.length }} 个</span>
              </div>
            </div>
            <div v-if="detail.attachments.length" class="rel-attach-row">
              <span class="rel-attach-label">图纸附件</span>
              <div class="rel-files-wrap">
                <a v-for="(a, i) in detail.attachments" :key="a.id" :href="a.url" target="_blank" rel="noopener" class="rel-file-link">
                  <img v-if="isImage(a.mime)" :src="a.url" class="rel-thumb" :alt="`附件 ${i + 1}`" />
                  <span v-else class="rel-pdf-chip">PDF 附件 {{ i + 1 }}（{{ sizeText(a.size) }}）</span>
                </a>
              </div>
            </div>
          </div>

          <div class="rel-section-head">
            <span>签收记录</span>
            <span class="muted">
              已签 {{ detail.counts.SIGNED }} / 共 {{ detail.receipts.length }}
              <template v-if="detail.counts.REJECTED"> · 拒收 {{ detail.counts.REJECTED }}</template>
            </span>
          </div>
          <div class="rel-receipt-grid">
            <div v-for="rc in detail.receipts" :key="rc.id" class="rel-receipt-card">
              <div class="rel-rc-top">
                <span class="rel-rc-name">{{ rc.userName }}</span>
                <a-tag :color="RECEIPT_STATUS_COLOR[rc.status as ReceiptStatusKey]">{{ rc.statusText }}</a-tag>
              </div>
              <div class="rel-rc-sub">
                <span>{{ rc.department || '—' }}</span>
                <span>{{ rc.actedAt ? factoryDateTimeText(rc.actedAt) : '待签收' }}</span>
              </div>
              <div v-if="rc.reason" class="rel-rc-reason">{{ rc.reason }}</div>
            </div>
          </div>
        </a-spin>
      </div>
    </div>
  </UiSectionCard>
  </div>

  <ReleaseCreateModal :open="creating" :work-order-number="filter.workOrderNumber" @close="creating = false" @done="created" />
  <ReleaseDrawer :id="drawerId" @close="drawerId = null" @changed="refresh()" />
  </div>
</template>

<style scoped>
.muted { color: var(--ft-text-2); font-size: 12px; }

.rel-split {
  display: grid;
  grid-template-columns: minmax(320px, 410px) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}

.rel-list {
  background: var(--ft-card-bg);
  border: 1px solid var(--card-border-subtle);
  border-radius: var(--card-radius-inner);
  overflow: hidden;
}

.rel-list-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--ft-border);
  font-size: 13px;
  font-weight: 600;
  color: var(--ft-text);
}

.rel-list-body {
  display: flex;
  flex-direction: column;
  max-height: calc(100vh - 280px);
  overflow-y: auto;
}

.rel-item {
  width: 100%;
  text-align: left;
  background: transparent;
  border: 0;
  border-bottom: 1px solid var(--ft-border);
  padding: 13px 16px;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 6px;
  transition: background-color 0.15s ease;
}

.rel-item:last-child { border-bottom: 0; }
.rel-item:hover { background: var(--ft-fill); }
.rel-item.active {
  background: var(--ft-tray-bg);
  box-shadow: inset 3px 0 0 var(--btn-ink-surface);
}
.rel-item.is-void { opacity: 0.68; }

.rel-item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.rel-item-id {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.rel-no {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 13px;
  font-weight: 600;
  color: var(--ft-text);
}

.rel-ver {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--ft-fill);
  border: 1px solid var(--ft-border);
  color: var(--ft-text-2);
}

.rel-item-badges { flex-shrink: 0; }
.rel-item-badges :deep(.ant-tag) { margin-inline-end: 0; }

.rel-ratio {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.rel-ratio.ok { background: var(--ft-done-bg); color: var(--ft-done-text); }
.rel-ratio.warn { background: var(--ft-risk-bg); color: var(--ft-risk-text); }
.rel-ratio.danger { background: var(--ft-late-bg); color: var(--ft-late-text); }
.rel-ratio.void { background: var(--ft-none-bg); color: var(--ft-text-2); }

.rel-item-desc {
  font-size: 13px;
  line-height: 1.45;
  color: var(--ft-text);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.rel-item-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  font-size: 12px;
  color: var(--ft-text-2);
}

.rel-wo {
  color: var(--ft-primary);
  font-weight: 500;
}

.rel-held {
  color: var(--ft-risk-text);
  font-weight: 500;
}

.rel-dot { color: var(--ft-text-3); }
.rel-time { margin-left: auto; font-variant-numeric: tabular-nums; }

.rel-detail {
  background: var(--ft-card-bg);
  border: 1px solid var(--card-border-subtle);
  border-radius: var(--card-radius-inner);
  padding: 20px 22px;
  min-height: 360px;
}

.rel-detail-center {
  min-height: 280px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.rel-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--ft-border);
}

.rel-head-main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.rel-head-tags {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
.rel-head-tags :deep(.ant-tag) { margin-inline-end: 0; }

.rel-keycap {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 13px;
  font-weight: 600;
  color: var(--ft-text);
  padding: 2px 8px;
  border-radius: 6px;
  background: var(--ft-tray-bg);
  border: 1px solid var(--ft-border);
}

.rel-ver-pill {
  font-size: 12px;
  color: var(--ft-text-2);
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--ft-fill);
  border: 1px solid var(--ft-border);
}

.rel-detail-desc {
  font-size: 15px;
  font-weight: 500;
  line-height: 1.5;
  color: var(--ft-text);
  white-space: pre-wrap;
}

.rel-detail-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 12px;
}

.rel-head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.rel-alert { margin-top: 14px; }

.rel-attach-box {
  margin-top: 14px;
  padding: 12px 14px;
  border-radius: var(--card-radius-inner);
  background: var(--ft-tray-bg);
  border: 1px solid var(--ft-border);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.rel-attach-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  font-size: 13px;
}

.rel-attach-label {
  flex-shrink: 0;
  width: 60px;
  color: var(--ft-text-2);
  font-size: 12px;
  padding-top: 2px;
}

.rel-parts-wrap,
.rel-files-wrap {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.rel-file-link { text-decoration: none; }

.rel-thumb {
  width: 56px;
  height: 56px;
  object-fit: cover;
  border-radius: 6px;
  border: 1px solid var(--ft-border);
  display: block;
}

.rel-pdf-chip {
  display: inline-flex;
  align-items: center;
  padding: 3px 10px;
  border-radius: 6px;
  background: var(--ft-card-bg);
  border: 1px solid var(--ft-border);
  font-size: 12px;
  color: var(--ft-primary);
}

.rel-section-head {
  margin-top: 18px;
  margin-bottom: 10px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 600;
  color: var(--ft-text);
}

.rel-receipt-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(196px, 1fr));
  gap: 10px;
}

.rel-receipt-card {
  padding: 12px 14px;
  border-radius: var(--card-radius-inner);
  background: var(--ft-tray-bg);
  border: 1px solid var(--ft-border);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.rel-rc-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.rel-rc-top :deep(.ant-tag) { margin-inline-end: 0; }

.rel-rc-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--ft-text);
}

.rel-rc-sub {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12px;
  color: var(--ft-text-2);
  font-variant-numeric: tabular-nums;
}

.rel-rc-reason {
  font-size: 12px;
  color: var(--ft-late-text);
  padding-top: 4px;
  border-top: 1px dashed var(--ft-border);
}

@media (max-width: 960px) {
  .rel-split {
    grid-template-columns: 1fr;
  }
  .rel-list-body {
    max-height: 360px;
  }
  .rel-head {
    flex-direction: column;
  }
}
</style>
