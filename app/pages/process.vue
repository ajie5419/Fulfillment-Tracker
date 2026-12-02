<script setup lang="ts">
/**
 * 工艺任务（工艺模块 10-27，zhao 定）：按部件（设计任务）跟踪料单、工艺两个状态。
 *   料单：未开始 → 编制中 → 已下发；已下发后要改先点"修改"（修改中），改完再下发。设计变更涉及已下发的料单时系统自动改成"修改中"。
 *   工艺：无 → 编制中 → 已下发；已下发后要改点"修改"回到编制中。
 * 极简平铺流水线清单：一行串起「设计图纸 → 料单 → 工艺」三段进度，右侧收拢主推进动作与更多菜单（撤回 / 变更记录）。
 * 只有工艺部、管理员能改（后端同样拦），其他人只读；下发时可以顺手建一张"工艺文件"发放单让车间签收（可选）。
 */
import { processReleaseBlockReason } from '#shared/process'

const route = useRoute()
const router = useRouter()
const { data: workOrders } = await useWorkOrders()
const { data: me } = await useMe()
const canEdit = computed(() => canDo(me.value, 'processDoc'))

const VIEWS = [
  { value: 'todo', label: '未完成' },
  { value: 'drafting', label: '编制中' },
  { value: 'revising', label: '修改中' },
  { value: 'issued', label: '已下发' },
  { value: 'all', label: '全部' },
] as const
/** 只由统计卡套用的视图：图纸已发、料单未开始 */
const CARD_VIEWS = ['waiting']
const viewOf = (v: unknown) => (VIEWS.some((x) => x.value === v) || CARD_VIEWS.includes(v as string) ? (v as string) : 'todo')
const filter = reactive({
  workOrderNumber: (route.query.wo as string) || undefined,
  view: viewOf(route.query.view),
  q: '',
})
const keyword = ref('')
let timer: ReturnType<typeof setTimeout> | undefined
watch(keyword, (v) => {
  clearTimeout(timer)
  timer = setTimeout(() => (filter.q = v.trim()), 300)
})
watch(
  () => [filter.workOrderNumber, filter.view],
  () => router.replace({ query: { ...route.query, wo: filter.workOrderNumber || undefined, view: filter.view } }),
)
// 地址栏 → 筛选（点提醒、全局搜索跳到本页时页面不会重建）
watch(
  () => [route.query.wo, route.query.view],
  ([wo, view]) => {
    if (((wo as string) || undefined) !== filter.workOrderNumber) filter.workOrderNumber = (wo as string) || undefined
    if (view !== undefined && viewOf(view) !== filter.view) filter.view = viewOf(view)
  },
)

const { data, pending, error, refresh } = await useApiFetch('/api/process', {
  query: computed(() => ({ workOrderNumber: filter.workOrderNumber, view: filter.view, q: filter.q || undefined })),
  default: () => ({ rows: [] as ProcessRow[], total: 0, stats: null as ProcessStats | null }),
})
const rows = computed(() => data.value.rows as ProcessRow[])
const stats = computed(() => data.value.stats as ProcessStats | null)
/** 加载失败时统计显示"—"，不显示 0（规范第 4 节第 8 条） */
const num = (n: number | undefined) => (error.value || n === undefined ? '—' : n)

const applyView = (view: string) => (filter.view = filter.view === view ? 'todo' : view)
const emptyText = computed(() => (filter.view === 'todo' ? '料单、工艺都已下发，没有要做的' : '没有记录'))

// ───── 改状态 ─────
const busy = ref(false)
/** 下发 / 修改：弹窗填备注（修改原因）；下发时可勾"同时建发放单" */
const acting = ref<{ row: ProcessRow; kind: ProcessKind; action: 'issue' | 'revise' } | null>(null)
const actNote = ref('')
const withRelease = ref(false)
function act(row: ProcessRow, kind: ProcessKind, action: ProcessAction) {
  const reason = processReleaseBlockReason(kind, action, !!row.drawingRelease)
  if (reason) { message.warning(reason); return }
  if (action === 'issue' || action === 'revise') {
    acting.value = { row, kind, action }
    actNote.value = ''
    withRelease.value = false
    return
  }
  if (action === 'reset') {
    Modal.confirm({
      title: `撤回${PROCESS_KIND_TEXT[kind]}：${row.componentName}？`,
      content: kind === 'MATERIAL' ? '回到"未开始"' : '回到"无"',
      okText: '撤回',
      onOk: () => send(row, kind, action),
    })
    return
  }
  send(row, kind, action)
}
async function send(row: ProcessRow, kind: ProcessKind, action: ProcessAction, note?: string) {
  busy.value = true
  try {
    const r = await processAction(row.id, { kind, action, note: note || null })
    message.success(`${row.componentName}：${PROCESS_KIND_TEXT[kind]}现在是"${r.statusText}"`)
    await refresh()
    return true
  } catch (e) {
    message.error(apiError(e))
    await refresh()
    return false
  } finally {
    busy.value = false
  }
}
async function submitAct() {
  const a = acting.value
  if (!a) return
  const ok = await send(a.row, a.kind, a.action, actNote.value.trim())
  if (!ok) return
  acting.value = null
  if (a.action === 'issue' && withRelease.value) openRelease(a.row, a.kind)
}

// ───── 顺手建发放单（工艺文件）─────
const prefill = ref<ReleasePrefill | null>(null)
const releaseOpen = ref(false)
function openRelease(row: ProcessRow, kind: ProcessKind) {
  prefill.value = processReleasePrefill(row, kind)
  releaseOpen.value = true
}

// ───── 变更记录 ─────
const logOf = ref<ProcessRow | null>(null)
const logs = ref<ProcessLog[]>([])
const logLoading = ref(false)
const logError = ref('')
async function openLogs(row: ProcessRow) {
  logOf.value = row
  logs.value = []
  logError.value = ''
  logLoading.value = true
  try {
    logs.value = (await fetchProcessLogs(row.id)).logs
  } catch (e) {
    logError.value = apiError(e)
  } finally {
    logLoading.value = false
  }
}
const logTone = (l: ProcessLog) => (l.toText === '修改中' ? 'late' : l.toText === '已下发' ? 'done' : l.toText === '编制中' ? 'primary' : 'none')

const partNames = (r: ProcessRow) => partsText(r.parts.map((p) => p.name))
const shortTime = (at: string | null) => (at ? timeText(at).slice(5, 16) : '')

interface RowButton {
  kind: ProcessKind
  action: ProcessAction
  label: string
  primary: boolean
  blockReason: string | null
}

/** 提取每行右侧主操作（优先展示料单/工艺的前进动作；撤回收进「更多」） */
function rowButtons(r: ProcessRow): RowButton[] {
  const matPrimary = (r.actions.material as ProcessAction[]).find((a) => a !== 'reset')
  const procPrimary = (r.actions.process as ProcessAction[]).find((a) => a !== 'reset')
  const list: RowButton[] = []
  const isForward = (a: ProcessAction | undefined) => a === 'start' || a === 'issue'
  const matIsInk = isForward(matPrimary)
  const procIsInk = !matIsInk && isForward(procPrimary)

  if (matPrimary) {
    list.push({
      kind: 'MATERIAL',
      action: matPrimary,
      label: actionLabel('MATERIAL', matPrimary),
      primary: matIsInk,
      blockReason: processReleaseBlockReason('MATERIAL', matPrimary, !!r.drawingRelease),
    })
  }
  if (procPrimary) {
    list.push({
      kind: 'PROCESS',
      action: procPrimary,
      label: actionLabel('PROCESS', procPrimary),
      primary: procIsInk,
      blockReason: processReleaseBlockReason('PROCESS', procPrimary, !!r.drawingRelease),
    })
  }
  return list
}

function resetActions(r: ProcessRow): { kind: ProcessKind; label: string }[] {
  const list: { kind: ProcessKind; label: string }[] = []
  if ((r.actions.material as ProcessAction[]).includes('reset')) list.push({ kind: 'MATERIAL', label: '撤回料单编制' })
  if ((r.actions.process as ProcessAction[]).includes('reset')) list.push({ kind: 'PROCESS', label: '撤回工艺编制' })
  return list
}
</script>

<template>
  <div>
  <div class="ft-page">
  <div class="ft-stats">
    <UiStatCard label="图纸已发、料单未开始" :value="num(stats?.waiting)" unit="个部件" tone="risk" accent icon="warn" clickable :active="filter.view === 'waiting'" sub="图纸已经发放，料单还没开始编" @click="applyView('waiting')" />
    <UiStatCard label="料单编制中" :value="num(stats?.drafting)" unit="个部件" tone="primary" accent icon="dot" clickable :active="filter.view === 'drafting'" @click="applyView('drafting')">
      <template #sub>工艺编制中 {{ num(stats?.processDrafting) }}</template>
    </UiStatCard>
    <UiStatCard label="料单 / 工艺修改中" :value="num(stats?.revising)" unit="个部件" tone="late" accent icon="alert" clickable :active="filter.view === 'revising'" sub="已下发后要改，含设计变更、发放单作废" @click="applyView('revising')" />
    <UiStatCard label="料单已下发" :value="num(stats?.materialIssued)" unit="个部件" tone="done" accent icon="check" clickable :active="filter.view === 'issued'" @click="applyView('issued')">
      <template #sub>工艺已下发 {{ num(stats?.processIssued) }} · 共 {{ num(stats?.total) }} 个部件</template>
    </UiStatCard>
  </div>

  <UiSectionCard tray>
    <div class="ft-toolbar">
      <a-segmented v-model:value="filter.view" :options="VIEWS.map((v) => ({ value: v.value, label: v.label }))" />
      <div class="ft-toolbar-right">
        <a-select
          v-model:value="filter.workOrderNumber"
          allow-clear
          show-search
          placeholder="全部工单"
          style="width: 168px"
          :options="workOrders.map((w) => ({ value: w.workOrderNumber, label: w.workOrderNumber }))"
        />
        <a-input-search v-model:value="keyword" allow-clear placeholder="部件 / 工单" style="width: 172px" />
        <UiRefreshButton @click="refresh()" />
      </div>
    </div>

    <div v-if="filter.view === 'waiting'" class="proc-banner">
      <span class="muted">只看图纸已经发放、料单还没开始的部件。</span>
      <button type="button" class="proc-link-btn" @click="applyView('waiting')">看全部未完成</button>
    </div>
    <p v-if="data.total > rows.length" class="warn proc-tip">共 {{ data.total }} 个部件，只显示前 {{ rows.length }} 个，请按工单筛选</p>
    <p v-if="!canEdit" class="muted proc-tip">只读：只有工艺部或管理员可以改料单、工艺状态。</p>

    <a-result v-if="error" status="error" title="加载失败" :sub-title="apiError(error)">
      <template #extra><a-button @click="refresh()">重试</a-button></template>
    </a-result>
    <a-spin v-else :spinning="pending">
      <a-empty v-if="!rows.length" :description="emptyText" />
      <div v-else class="proc-list">
        <div v-for="r in rows" :key="r.id" class="proc-row">
          <!-- 左：部件与工单身份 -->
          <div class="proc-id">
            <div class="proc-name-line">
              <span class="proc-name">{{ r.componentName }}</span>
              <NuxtLink
                v-if="r.planNode"
                :to="{ path: `/wo/${encodeURIComponent(r.workOrderNumber)}`, query: { tab: 'plan', node: r.planNode.id } }"
                class="proc-node-chip"
                :title="`${r.planNode.code ?? r.planNode.seq} ${r.planNode.name}`"
              >{{ r.planNode.code ?? r.planNode.seq }}</NuxtLink>
            </div>
            <div class="proc-sub">
              <WoLink :no="r.workOrderNumber" />
              <template v-if="r.planNode">
                <span class="proc-dot">·</span>
                <span class="proc-ellipsis">{{ r.planNode.name }}</span>
              </template>
              <span class="proc-dot">·</span>
              <span class="proc-ellipsis">{{ r.parts.length ? partNames(r) : '未关联工件' }}</span>
            </div>
          </div>

          <!-- 中：设计 → 料单 → 工艺三段微流水线 -->
          <div class="proc-pipe">
            <div class="proc-step">
              <div class="proc-step-l">
                <span class="proc-step-k">设计图纸</span>
                <NuxtLink v-if="r.drawingRelease" :to="`/releases?id=${encodeURIComponent(r.drawingRelease.id)}`" class="proc-step-v proc-link">{{ r.drawingRelease.releaseNo }}</NuxtLink>
                <NuxtLink v-else :to="`/drawings?id=${encodeURIComponent(r.id)}`" class="proc-step-v proc-link">{{ r.drawingStatusText }}</NuxtLink>
              </div>
              <UiStatusTag :tone="r.drawingRelease ? 'done' : 'none'">{{ r.drawingRelease ? '已发' : '未发' }}</UiStatusTag>
            </div>

            <span class="proc-arrow" aria-hidden="true">→</span>

            <div class="proc-step">
              <div class="proc-step-l">
                <span class="proc-step-k">料单<template v-if="r.materialByName"> · {{ r.materialByName }}</template></span>
                <span class="proc-step-v" :class="{ muted: !r.materialAt && r.materialStatus !== 'REVISING' }">
                  {{ r.materialAt ? shortTime(r.materialAt) : r.materialStatus === 'REVISING' ? '需重新下发' : '未开始' }}
                </span>
              </div>
              <UiStatusTag :tone="MATERIAL_TONE[r.materialStatus as MaterialStatusKey]">{{ r.materialStatusText }}</UiStatusTag>
            </div>

            <span class="proc-arrow" aria-hidden="true">→</span>

            <div class="proc-step">
              <div class="proc-step-l">
                <span class="proc-step-k">工艺<template v-if="r.processByName"> · {{ r.processByName }}</template></span>
                <span class="proc-step-v" :class="{ muted: !r.processAt }">
                  {{ r.processAt ? shortTime(r.processAt) : '未开始' }}
                </span>
              </div>
              <UiStatusTag :tone="PROCESS_TONE[r.processStatus as ProcessStatusKey]">{{ r.processStatusText }}</UiStatusTag>
            </div>
          </div>

          <!-- 右：核心动作 + 更多（撤回 / 记录） -->
          <div class="proc-ops">
            <a-button
              v-for="b in rowButtons(r)"
              :key="`${b.kind}-${b.action}`"
              size="small"
              :type="b.primary ? 'primary' : 'default'"
              :class="{ 'ft-btn-ink': b.primary }"
              :disabled="busy || !!b.blockReason"
              :title="b.blockReason || undefined"
              @click="act(r, b.kind, b.action)"
            >{{ b.label }}</a-button>

            <a-dropdown v-if="resetActions(r).length" trigger="click" placement="bottomRight">
              <a-button size="small" class="proc-more-btn" aria-label="更多操作">···</a-button>
              <template #overlay>
                <a-menu>
                  <a-menu-item v-for="ra in resetActions(r)" :key="ra.kind" :disabled="busy" @click="act(r, ra.kind, 'reset')">
                    {{ ra.label }}
                  </a-menu-item>
                  <a-menu-divider />
                  <a-menu-item key="logs" @click="openLogs(r)">变更记录</a-menu-item>
                </a-menu>
              </template>
            </a-dropdown>
            <a-button v-else size="small" type="text" class="proc-log-btn" @click="openLogs(r)">记录</a-button>
          </div>
        </div>
      </div>
    </a-spin>
  </UiSectionCard>
  </div>

  <ReleaseCreateModal :open="releaseOpen" :prefill="prefill" @close="releaseOpen = false" @done="releaseOpen = false" />

  <a-modal
    :open="!!acting"
    :title="acting ? `${actionLabel(acting.kind, acting.action)}：${acting.row.componentName}` : ''"
    :ok-text="acting?.action === 'issue' ? '下发' : acting?.kind === 'MATERIAL' ? '改为修改中' : '改回编制中'"
    :confirm-loading="busy"
    @ok="submitAct"
    @cancel="acting = null"
  >
    <a-form v-if="acting" layout="vertical">
      <p class="muted">{{ acting.row.workOrderNumber }} · {{ acting.row.drawingStatusText }}{{ acting.row.drawingRelease ? ` · 图纸已发 ${acting.row.drawingRelease.releaseNo}` : ' · 图纸还没发放' }}</p>
      <a-form-item :label="acting.action === 'revise' ? '修改原因（可选）' : '备注（可选）'">
        <a-textarea v-model:value="actNote" :maxlength="500" :auto-size="{ minRows: 2, maxRows: 4 }" :placeholder="acting.action === 'revise' ? '如：现场反馈下料尺寸不对' : '如：第一批，只含车架主梁'" />
      </a-form-item>
      <a-checkbox v-if="acting.action === 'issue'" v-model:checked="withRelease">同时建一张工艺文件发放单，让车间签收</a-checkbox>
      <p v-if="acting.action === 'revise' && acting.kind === 'MATERIAL'" class="muted">改完后再点"下发料单"。</p>
    </a-form>
  </a-modal>

  <a-drawer :open="!!logOf" width="520" :title="logOf ? `变更记录：${logOf.componentName}` : ''" @close="logOf = null">
    <a-spin :spinning="logLoading">
      <div v-if="logError" class="proc-banner">
        <span class="warn">{{ logError }}</span>
        <button type="button" class="proc-link-btn" @click="logOf && openLogs(logOf)">重试</button>
      </div>
      <p v-else-if="!logLoading && !logs.length" class="muted">还没有改过料单、工艺状态</p>
      <div v-else class="ft-well list">
        <UiListItem v-for="l in logs" :key="l.id" :tone="logTone(l)" compact>
          <template #title>{{ l.kindText }}：{{ l.fromText }} → {{ l.toText }}</template>
          <template #desc>
            {{ l.actorName }} · {{ timeText(l.createdAt) }}
            <template v-if="l.auto && l.release"> · 发放单 <NuxtLink :to="`/releases?id=${encodeURIComponent(l.release.id)}`">{{ l.release.releaseNo ?? '（已删除）' }}</NuxtLink> 自动回退</template>
          </template>
          <template v-if="l.note" #meta>{{ l.note }}</template>
        </UiListItem>
      </div>
    </a-spin>
  </a-drawer>
  </div>
</template>

<style scoped>
.muted { color: var(--ft-text-2); font-size: 12px; }
.warn { color: var(--ft-late-text); font-size: 12px; }
.proc-tip { margin: 0 0 10px; }

.proc-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}

.proc-link-btn {
  border: 0;
  background: transparent;
  padding: 0;
  font-size: 12px;
  color: var(--ft-primary);
  cursor: pointer;
}
.proc-link-btn:hover { text-decoration: underline; }

.proc-list {
  background: var(--ft-card-bg);
  border: 1px solid var(--card-border-subtle);
  border-radius: var(--card-radius-inner);
  overflow: hidden;
}

.proc-row {
  display: grid;
  grid-template-columns: minmax(220px, 268px) minmax(420px, 1fr) auto;
  gap: 16px;
  align-items: center;
  padding: 14px 18px;
  border-bottom: 1px solid var(--ft-border);
  transition: background-color 0.15s ease;
}
.proc-row:last-child { border-bottom: 0; }
.proc-row:hover { background: var(--ft-fill); }

.proc-id {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.proc-name-line {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.proc-name {
  font-size: 14px;
  font-weight: 600;
  color: var(--ft-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.proc-node-chip {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--ft-fill);
  border: 1px solid var(--ft-border);
  color: var(--ft-text-2);
  font-size: 11px;
  font-weight: 600;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  text-decoration: none;
}
.proc-node-chip:hover { color: var(--ft-primary); border-color: var(--ft-border-hover); }

.proc-sub {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--ft-text-2);
  min-width: 0;
}

.proc-dot { color: var(--ft-text-3); flex-shrink: 0; }
.proc-ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.proc-pipe {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.proc-step {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 11px;
  border-radius: 8px;
  background: var(--ft-tray-bg);
  border: 1px solid var(--card-border-subtle);
}

.proc-step-l {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.proc-step-k {
  font-size: 11px;
  color: var(--ft-text-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.proc-step-v {
  font-size: 12px;
  font-weight: 600;
  color: var(--ft-text);
  font-variant-numeric: tabular-nums;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.proc-link {
  color: var(--ft-primary);
  text-decoration: none;
}
.proc-link:hover { text-decoration: underline; }

.proc-arrow {
  color: var(--ft-text-3);
  font-size: 12px;
  flex-shrink: 0;
}

.proc-ops {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  flex-shrink: 0;
}

.proc-more-btn {
  min-width: 28px;
  padding-inline: 6px;
  color: var(--ft-text-2);
}

.proc-log-btn {
  color: var(--ft-text-2);
}

@media (max-width: 1120px) {
  .proc-row {
    grid-template-columns: 1fr;
    gap: 10px;
  }
  .proc-ops {
    justify-content: flex-start;
  }
}

@media (max-width: 720px) {
  .proc-pipe {
    flex-direction: column;
    align-items: stretch;
  }
  .proc-arrow { display: none; }
}
</style>
