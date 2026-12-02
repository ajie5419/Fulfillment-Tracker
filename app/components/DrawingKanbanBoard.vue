<script setup lang="ts">
/**
 * 设计任务四阶段看板视图（R11）：
 * 按「设计中 → 待客户确认 → 待图纸发放 → 已发放完成」四列并排展示。
 * 遵循前端设计规范：单层白底卡片 + 1px 中性灰细边框，不用左侧色条与多余彩色底块，用文字颜色表达临期/逾期状态。
 */
const props = defineProps<{
  rows: DrawingRow[]
  loading?: boolean
  canEditTask: boolean
  canRelease: boolean
}>()

const emit = defineEmits<{
  edit: [row: DrawingRow]
  act: [row: DrawingRow, kind: 'drawn' | 'confirm']
  release: [row: DrawingRow]
  undo: [row: DrawingRow, kind: 'drawn' | 'confirm']
  cancel: [row: DrawingRow]
}>()

type StageKey = 'PENDING' | 'READY' | 'DONE'

const STAGES: { key: StageKey; title: string; emptyText: string }[] = [
  { key: 'PENDING', title: '设计 / 编制中', emptyText: '暂无进行中的任务' },
  { key: 'READY', title: '待下发 / 待客户确认', emptyText: '完成设计或编制后流转至此' },
  { key: 'DONE', title: '已完成 / 已下发', emptyText: '暂无已完成的任务' },
]

function typeTone(r: DrawingRow) {
  if (r.taskType === 'PURCHASE_RAW') return 'raw'
  if (r.taskType === 'PURCHASE_OUTSOURCE') {
    if (r.subType === 'ELECTRICAL') return 'ele'
    if (r.subType === 'MECHANICAL') return 'mec'
    return 'hyd'
  }
  return 'draw'
}

function stageOf(r: DrawingRow): StageKey | null {
  if (r.status === 'CANCELLED') return null
  if (r.status === 'PENDING') return 'PENDING'
  if (r.status === 'DONE') return 'DONE'
  return 'READY'
}

const isWaitingConfirm = (r: DrawingRow) => Boolean(r.needsCustomerConfirm && !r.customerConfirmedDate)

function sortStageRows(list: DrawingRow[]): DrawingRow[] {
  return [...list].sort((a, b) => {
    const ua = a.overdue ? 2 : a.alertLevel === 'YELLOW' ? 1 : 0
    const ub = b.overdue ? 2 : b.alertLevel === 'YELLOW' ? 1 : 0
    if (ua !== ub) return ub - ua
    const da = dayText(a.planDate)
    const db = dayText(b.planDate)
    if (da !== db) return da.localeCompare(db)
    const ca = a.planNode?.code ?? String(a.planNode?.seq ?? '')
    const cb = b.planNode?.code ?? String(b.planNode?.seq ?? '')
    return ca.localeCompare(cb, undefined, { numeric: true })
  })
}

const columns = computed(() => {
  const buckets: Record<StageKey, DrawingRow[]> = {
    PENDING: [],
    READY: [],
    DONE: [],
  }
  for (const r of props.rows) {
    const s = stageOf(r)
    if (s) buckets[s].push(r)
  }
  return STAGES.map((st) => ({
    ...st,
    items: sortStageRows(buckets[st.key]),
  }))
})

function cardBadge(r: DrawingRow, stage: StageKey): { text: string; tone: 'late' | 'risk' | 'done' | 'primary' | 'none' } {
  if (stage === 'DONE') return { text: r.drawnDate ? `${shortDayText(r.drawnDate)} 完成` : '已完成', tone: 'done' }
  if (r.presentation.designOverdue) return { text: r.presentation.designWarning?.replace(/^设计\s*/, '') || '已逾期', tone: 'late' }
  if (r.presentation.designWarning) return { text: r.presentation.designWarning.replace(/^设计\s*/, ''), tone: 'risk' }
  if (stage === 'READY') {
    if (isWaitingConfirm(r)) return { text: r.presentation.customerOverdue ? '确认逾期' : '待客户确认', tone: r.presentation.customerOverdue ? 'late' : 'risk' }
    return { text: r.drawnDate ? `${shortDayText(r.drawnDate)} 完` : '待发放', tone: 'done' }
  }
  return { text: `${shortDayText(r.planDate)} 止`, tone: 'none' }
}

function hasMenu(r: DrawingRow): boolean {
  return Boolean(props.canEditTask || props.canRelease || r.permissions.undoDrawn)
}
</script>

<template>
  <a-spin :spinning="!!loading">
    <div class="kanban-board">
      <div v-for="col in columns" :key="col.key" class="board-col">
        <div class="col-head">
          <span class="col-title">{{ col.title }}</span>
          <span class="col-count">{{ col.items.length }}</span>
        </div>

        <div v-if="!col.items.length" class="col-empty">
          {{ col.emptyText }}
        </div>

        <div v-else class="col-cards">
          <div v-for="r in col.items" :key="r.id" class="k-card" :class="{ 'is-done': col.key === 'DONE' }">
            <div class="k-top">
              <div class="k-top-left">
                <span class="k-type-tag" :class="`tp-${typeTone(r)}`">{{ r.typeLabel }}</span>
                <span v-if="r.techGroupText" class="k-tech-tag">{{ r.techGroupText }}</span>
                <span class="k-pill" :class="`tone-${cardBadge(r, col.key).tone}`">{{ cardBadge(r, col.key).text }}</span>
              </div>
              <a-dropdown v-if="hasMenu(r)" placement="bottomRight">
                <button type="button" class="k-more-btn" aria-label="更多操作">···</button>
                <template #overlay>
                  <a-menu>
                    <a-menu-item v-if="canEditTask" key="edit" @click="emit('edit', r)">编辑任务</a-menu-item>
                    <a-menu-item v-if="r.status === 'DRAWN' && isWaitingConfirm(r) && canRelease" key="rel-early" @click="emit('release', r)">一键发放图纸</a-menu-item>
                    <a-menu-item v-if="r.permissions.release && r.status !== 'DRAWN' && canRelease" key="rel-again" @click="emit('release', r)">再发一版</a-menu-item>
                    <a-menu-item v-if="r.permissions.undoDrawn" key="undo-drawn" @click="emit('undo', r, 'drawn')">撤销设计完成</a-menu-item>
                    <a-menu-item v-if="r.customerConfirmedDate && canEditTask" key="undo-confirm" @click="emit('undo', r, 'confirm')">撤销客户确认</a-menu-item>
                    <a-menu-item v-if="canEditTask" key="cancel" :danger="r.status !== 'CANCELLED'" @click="emit('cancel', r)">
                      {{ r.status === 'CANCELLED' ? '恢复任务' : '取消任务' }}
                    </a-menu-item>
                  </a-menu>
                </template>
              </a-dropdown>
            </div>

            <div class="k-title-wrap">
              <button v-if="canEditTask" type="button" class="k-name-btn" @click="emit('edit', r)">{{ r.componentName }}</button>
              <span v-else class="k-name-text">{{ r.componentName }}</span>
              <span v-if="r.parts.length" class="k-parts-count" :title="r.parts.map((p) => p.name).join('、')">· {{ r.parts.length }} 件</span>
            </div>

            <div class="k-sub">
              <span class="wo-cap"><WoLink :no="r.workOrderNumber" /></span>
              <PlanNodeCell v-if="r.planNode" :work-order-number="r.workOrderNumber" :node="r.planNode" />
            </div>

            <div class="k-foot">
              <UiUserChip :name="r.ownerText" :muted="!r.ownerId" />

              <a-button
                v-if="col.key === 'PENDING' && r.permissions.markDrawn"
                size="small"
                class="k-act-btn"
                @click="emit('act', r, 'drawn')"
              >
                {{ isPurchasePlanTask(r.taskType) ? '编制完成' : '登记完成' }}
              </a-button>
              <a-button
                v-else-if="col.key === 'READY' && isWaitingConfirm(r) && r.permissions.confirm && canEditTask"
                size="small"
                class="k-act-btn pri"
                @click="emit('act', r, 'confirm')"
              >
                客户确认
              </a-button>
              <a-button
                v-else-if="col.key === 'READY' && r.status === 'DRAWN' && canRelease"
                size="small"
                class="k-act-btn pri"
                @click="emit('release', r)"
              >
                {{ isPurchasePlanTask(r.taskType) ? '下发计划 + 发放单' : '一键发放图纸' }}
              </a-button>
              <NuxtLink v-else-if="col.key === 'DONE' && r.purchasePlan" :to="`/purchase-plans/${encodeURIComponent(r.purchasePlan.id)}`" class="k-plan-link">
                查看采购计划 ↗
              </NuxtLink>
              <span v-else-if="col.key === 'DONE'" class="k-done-date">
                {{ r.drawnDate ? `${shortDayText(r.drawnDate)} 完成` : '已完成' }}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </a-spin>
</template>

<style scoped>
.kanban-board {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  padding: 2px 0;
}

.board-col {
  background: var(--ft-tray-bg);
  border: 1px solid var(--card-border);
  border-radius: var(--card-radius-inner);
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 360px;
  min-width: 0;
}

.col-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 4px 4px;
  font-size: 13px;
  font-weight: 600;
  color: var(--ft-text);
}

.col-title { color: var(--ft-text); }

.k-type-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}
.tp-draw { background: var(--ft-primary-bg); color: var(--ft-primary-text); }
.tp-hyd { background: var(--ft-primary-bg); color: var(--ft-primary-text); }
.tp-ele { background: var(--ft-risk-bg); color: var(--ft-risk-text); }
.tp-mec { background: var(--ft-indigo-bg); color: var(--ft-indigo-text); }
.tp-raw { background: var(--ft-none-bg); color: var(--ft-text-2); }

.k-tech-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  border-radius: 5px;
  font-size: 11px;
  font-weight: 500;
  background: var(--ft-fill);
  border: 1px solid var(--ft-border);
  color: var(--ft-text-2);
  white-space: nowrap;
}

.k-plan-link {
  font-size: 12px;
  font-weight: 500;
  color: var(--ft-primary);
  text-decoration: none;
  white-space: nowrap;
}
.k-plan-link:hover { text-decoration: underline; }

.k-sub {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.col-count {
  font-size: 11.5px;
  padding: 0 7px;
  height: 20px;
  line-height: 18px;
  border-radius: 999px;
  background: var(--card-surface-bg);
  border: 1px solid var(--card-hairline);
  color: var(--ft-text-2);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.col-empty {
  flex: 1;
  border: 1px dashed var(--ft-border);
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px 12px;
  text-align: center;
  color: var(--ft-text-3);
  font-size: 12px;
}

.col-cards { display: flex; flex-direction: column; gap: 8px; }

.k-card {
  background: var(--card-surface-bg);
  border: 1px solid var(--card-hairline);
  border-radius: 9px;
  box-shadow: var(--card-shadow);
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  min-width: 0;
  transition: border-color 0.14s, box-shadow 0.14s;
}
.k-card:hover { border-color: var(--ft-border-hover); box-shadow: var(--card-shadow-hover); }
.k-card.is-done { opacity: 0.78; }

.k-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.k-top-left { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
.wo-cap {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 5px;
  background: var(--ft-fill);
  border: 1px solid var(--card-hairline);
  font-size: 11.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.k-pill {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.tone-done { background: var(--ft-done-bg); color: var(--ft-done-text); }
.tone-late { background: var(--ft-late-bg); color: var(--ft-late-text); }
.tone-risk { background: var(--ft-risk-bg); color: var(--ft-risk-text); }
.tone-primary { background: var(--ft-primary-bg); color: var(--ft-primary-text); }
.tone-none { background: var(--ft-fill); color: var(--ft-text-3); }

.k-title-wrap { display: inline-flex; align-items: baseline; flex-wrap: wrap; gap: 4px; min-width: 0; }
.k-name-btn { padding: 0; border: 0; background: none; font: inherit; font-size: 14px; font-weight: 600; color: var(--ft-text); text-align: left; cursor: pointer; }
.k-name-btn:hover { color: var(--ft-primary); }
.k-name-text { font-size: 14px; font-weight: 600; color: var(--ft-text); }
.k-parts-count { font-size: 12px; color: var(--ft-text-3); }

.k-more-btn { padding: 0 5px; height: 22px; line-height: 20px; border: 1px solid transparent; border-radius: 5px; background: none; color: var(--ft-text-3); cursor: pointer; font-size: 13px; }
.k-more-btn:hover { background: var(--ft-fill); color: var(--ft-text); }

.k-sub { font-size: 12px; color: var(--ft-text-2); }
.k-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 8px; border-top: 1px solid var(--card-border-subtle); }
.k-act-btn { border-radius: 6px; font-size: 12px; font-weight: 500; }
.k-act-btn.pri { border-color: color-mix(in srgb, var(--ft-primary) 35%, transparent); background: var(--ft-primary-bg); color: var(--ft-primary-text); }
.k-done-date { font-size: 11.5px; color: var(--ft-text-3); font-variant-numeric: tabular-nums; }

@media (max-width: 960px) {
  .kanban-board { grid-template-columns: minmax(0, 1fr); }
  .board-col { min-height: 0; }
}
</style>
