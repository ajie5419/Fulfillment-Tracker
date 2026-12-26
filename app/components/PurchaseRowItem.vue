<script setup lang="ts">
import { purchaseDelayText } from '#shared/purchases'
import { dayDiff } from '#shared/dates'

/**
 * 采购到货高密度单行组件（方案 2：交期与延期原因聚合浅底焦点槽）：
 * 左栏双排展示物料+数量/规格与供应商/负责人/节点；中栏圆角焦点槽锁死「需求 → 承诺 + 延误基准 + 延期原因/备注」；
 * 右中栏展示 12 阶段胶囊与联动提示，右栏放核心操作。
 */
const props = defineProps<{
  row: PurchaseRow
  checked: boolean
  canSelect: boolean
  canEdit: boolean
  canTechConfirm: boolean
  busy: boolean
  techUsers: { value: string; label: string }[]
}>()

const emit = defineEmits<{
  select: [checked: boolean]
  edit: []
  arrive: []
  undo: []
  remove: []
  comment: []
  stage: [payload: { stage: PurchaseStageKey; techOwnerId?: string | null }]
  techConfirm: []
}>()

const shortDate = (iso: string | null | undefined) => (iso ? dayText(iso).slice(5).replace('-', '.') : '')
const variance = computed(() => {
  const r = props.row
  if (r.status === 'CANCELLED') return { text: r.progressText, tone: 'risk' }
  if (r.lateDays) return { text: purchaseDelayText(r), tone: 'late' }
  if (r.status === 'ARRIVED') return { text: r.progressText, tone: 'ok' }
  if (r.forecastDate) {
    const days = dayDiff(dayText(r.needDate), dayText(r.forecastDate))
    return { text: days > 0 ? '预计晚 ' + days + ' 天' : '预计按期', tone: days > 0 ? 'risk' : 'ok' }
  }
  if (!r.promisedDate) return { text: r.shortage ? r.progressText : '', tone: 'risk' }
  const diff = dayDiff(dayText(r.needDate), dayText(r.promisedDate))
  if (diff > 0) return { text: `预计晚于需求 ${diff} 天`, tone: 'risk' }
  return { text: r.progressText, tone: r.shortage ? 'risk' : 'pending' }
})
const delaySummary = computed(() => {
  const r = props.row
  const parts = [r.delayReasonText, r.delayNote].filter(Boolean)
  return parts.length ? `原因：${parts.join(' · ')}` : ''
})
const hasPaidPayment = computed(() => props.row.payments.some((p) => p.status === 'PAID'))
const isUrgent = computed(() => {
  const r = props.row
  return r.status === 'OPEN' && (r.shortage || r.late || r.blockedByPayment || !r.promisedDate || r.alertLevel === 'RED' || r.alertLevel === 'YELLOW')
})
</script>

<template>
  <div
    class="pur-row"
    :class="{
      'is-done': row.status === 'ARRIVED',
      'is-rework': row.status === 'OPEN' && row.stage === 'UNQUALIFIED_REWORK',
      'is-cancelled': row.status === 'CANCELLED',
    }"
  >
    <a-checkbox :checked="checked" :disabled="!canSelect" @change="(e) => emit('select', e.target.checked)" />

    <!-- 左栏：物料+数量/规格 + 供应商/负责人/节点 -->
    <div class="pur-mat">
      <div class="pur-mat-top">
        <button v-if="canEdit" type="button" class="pur-name-btn" @click="emit('edit')">{{ row.materialName }}</button>
        <span v-else class="pur-name">{{ row.materialName }}</span>
        <UiStatusTag v-if="row.pickupPriority" tone="risk">提货顺序 {{ row.pickupPriority }}</UiStatusTag>
        <UiStatusTag v-if="row.awaitingDispatch" tone="late">已付未发</UiStatusTag>
        <span v-if="row.planBatch"> · 第 {{ row.planBatch }} 批</span>
        <span class="pur-qty">{{ qtyText(row) }}</span>
        <span v-if="row.reportedAt">报检 {{ dayText(row.reportedAt) }} · QMS 合格 {{ row.qualifiedQty }}/{{ row.quantity }}</span>
        <span v-if="row.spec" class="pur-spec" :title="row.spec">{{ row.spec }}</span>
        <UiAlertMark :level="row.alertLevel === 'RED' || row.late ? 'late' : row.alertLevel === 'YELLOW' ? 'risk' : null" />
      </div>
      <div class="pur-mat-bot" :title="[row.supplierName, row.ownerText, row.planNode ? `${row.planNode.seq} ${row.planNode.name}` : ''].filter(Boolean).join(' · ')">
        <span>{{ row.supplierName ?? '未填供应商' }}</span>
        <span class="pur-dot">·</span>
        <span>{{ row.ownerText }}</span>
        <a-popover v-if="row.contract" title="采购合同" trigger="click">
          <template #content>签订 {{ shortDate(row.contract.signed) }} · 总额 {{ row.contract.total }} 元 · 单价 {{ row.unitPrice ?? '未填' }}<br />{{ row.contract.terms }}</template>
          <button type="button" class="pur-name-btn">{{ row.contractNo }}</button>
        </a-popover>
        <span v-else-if="row.contractNo">{{ row.contractNo }}</span>
        <span v-if="row.dispatchedAt">发货 {{ row.dispatchedAt.slice(0,10) }} {{ row.tracking }}</span>
        <span v-else-if="row.notifiedAt">已通知供应商</span>
        <span v-else-if="row.readyAt">可提货</span>
        <span v-if="row.checkedAt">更新 {{ dayText(row.checkedAt) }}</span>
        <template v-if="row.planNode">
          <span class="pur-dot">·</span>
          <span class="pur-node">{{ row.planNode.seq }} {{ row.planNode.name }}</span>
        </template>
      </div>
    </div>

    <!-- 中栏：交期与延期原因聚合浅底焦点槽 -->
    <div class="pur-eta-slot" :class="{ 'is-late': variance.tone === 'late', 'is-risk': variance.tone === 'risk' }">
      <div class="pur-eta-top">
        <div class="pur-dates">
          <span class="pur-plan">需求 {{ shortDate(row.needDate) }}</span>
          <span class="pur-arrow" aria-hidden="true">→</span>
          <span v-if="row.status === 'ARRIVED' && row.arrivedDate" class="pur-prom done">已入库 {{ shortDate(row.arrivedDate) }}</span>
          <span v-else-if="row.promisedDate" class="pur-prom" :class="{ late: variance.tone === 'late' }">承诺 {{ shortDate(row.promisedDate) }}</span>
          <span v-else class="pur-prom risk">待填承诺日</span>
          <span v-if="row.forecastDate && row.status === 'OPEN'" :class="{ late: row.forecastDate > row.needDate }">预计 {{ shortDate(row.forecastDate) }}</span>
        </div>
        <span v-if="variance.text" class="pur-var" :class="variance.tone">{{ variance.text }}</span>
      </div>
      <div v-if="delaySummary || row.note || (variance.tone === 'late' && row.status === 'OPEN')" class="pur-eta-bot">
        <span v-if="delaySummary" class="pur-reason" :title="delaySummary">{{ delaySummary }}</span>
        <span v-else-if="row.note" class="pur-note" :title="row.note">{{ row.note }}</span>
        <span v-else class="pur-reason muted-warn">延期原因待补充</span>
      </div>
    </div>

    <!-- 右中栏：执行阶段 + 反挂/QMS/卡付款联动 -->
    <div class="pur-status">
      <div class="pur-status-top">
        <PurchaseStagePopover
          :row="row"
          :disabled="!canEdit || row.status === 'CANCELLED' || busy"
          :tech-users="techUsers"
          @change="(p) => emit('stage', p)"
        />
        <a-tag v-if="row.blockedByPayment && row.status === 'OPEN'" color="purple">卡付款</a-tag>
      </div>
      <div v-if="row.stage === 'TECH_ALIGNMENT' && row.status === 'OPEN'" class="pur-link-hint tech">
        ↪ 反挂技术部 · {{ row.techOwnerName ?? '技术部负责人' }}待确认
      </div>
      <div v-else-if="row.stage === 'ARRIVED_INSPECTING'" class="pur-link-hint qms">QMS 进货检验中</div>
      <div v-else-if="row.stage === 'UNQUALIFIED_REWORK'" class="pur-link-hint fail">检验不合格 · 退回返修</div>
      <div v-else-if="row.techConfirmedByName && row.status === 'OPEN'" class="pur-link-hint">技术协议已确认（{{ row.techConfirmedByName }}）</div>
      <div v-else-if="hasPaidPayment" class="pur-link-hint">已付款</div>
    </div>

    <!-- 右栏：核心操作 -->
    <div class="pur-ops">
      <a-button v-if="canTechConfirm" size="small" type="primary" class="ft-btn-ink" @click="emit('techConfirm')">确认技术协议</a-button>
      <a-button v-else-if="row.manualReconciliation && row.status === 'OPEN' && canEdit" size="small" :disabled="busy" @click="emit('arrive')">{{ row.qmsInspectionId ? '重新确认入库' : '核对数量入库' }}</a-button>
      <span v-else-if="row.qmsManaged && row.status === 'OPEN'" class="pur-link-hint">QMS 确认到货</span>
      <a-button
        v-else-if="canEdit && row.status === 'OPEN' && row.stage === 'SHIPPED'"
        size="small" type="primary" class="ft-btn-ink" :disabled="busy"
        @click="emit('stage', { stage: 'ARRIVED_UNINSPECTED' })"
      >到货未报检</a-button>
      <a-button
        v-else-if="canEdit && row.status === 'OPEN' && row.stage === 'UNQUALIFIED_REWORK'"
        size="small" type="primary" class="ft-btn-ink" :disabled="busy"
        @click="emit('stage', { stage: 'ARRIVED_INSPECTING' })"
      >重新报检</a-button>
      <a-button
        v-else-if="canEdit && row.status === 'OPEN'"
        size="small" :type="isUrgent ? 'primary' : 'default'" :class="{ 'ft-btn-ink': isUrgent }"
        @click="emit('arrive')"
      >合格入库</a-button>
      <a-button v-else-if="canEdit && row.status === 'ARRIVED'" size="small" type="text" class="pur-undo-btn" @click="emit('undo')">撤销</a-button>

      <a-dropdown trigger="click" placement="bottomRight">
        <a-button size="small" class="pur-more-btn" aria-label="更多操作">···</a-button>
        <template #overlay>
          <a-menu>
            <a-menu-item key="comment" @click="emit('comment')">留言</a-menu-item>
            <a-menu-item v-if="canEdit" key="edit" @click="emit('edit')">编辑 / 填原因</a-menu-item>
            <a-menu-divider v-if="canEdit" />
            <a-menu-item v-if="canEdit" key="del" danger @click="emit('remove')">删除</a-menu-item>
          </a-menu>
        </template>
      </a-dropdown>
    </div>
  </div>
</template>

<style scoped>
.pur-row {
  display: grid;
  grid-template-columns: auto minmax(220px, 1.15fr) minmax(300px, 1.45fr) minmax(175px, 0.95fr) auto;
  gap: 16px;
  align-items: center;
  padding: 11px 16px;
  border-bottom: 1px solid var(--ft-border);
  font-size: 13px;
  transition: background-color 0.15s ease;
}
.pur-row:last-child { border-bottom: 0; }
.pur-row:hover { background: var(--ft-fill); }
.pur-row.is-done { background: var(--ft-done-bg); box-shadow: inset 3px 0 0 var(--ft-done); }
.pur-row.is-rework { background: var(--ft-late-bg); box-shadow: inset 3px 0 0 var(--ft-late); }
.pur-row.is-cancelled { opacity: 0.62; }

.pur-mat { min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.pur-mat-top { display: flex; flex-wrap: wrap; align-items: baseline; gap: 7px; min-width: 0; }
.pur-name, .pur-name-btn { font-size: 14.5px; font-weight: 600; color: var(--ft-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pur-name-btn { border: 0; background: transparent; padding: 0; text-align: left; cursor: pointer; }
.pur-name-btn:hover { color: var(--ft-primary); }
.pur-name-btn:focus-visible { outline: 2px solid var(--ft-primary); outline-offset: 2px; border-radius: 3px; }
.pur-qty { font-size: 12.5px; font-weight: 600; color: var(--ft-text-2); flex-shrink: 0; }
.pur-spec { font-size: 11.5px; color: var(--ft-text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pur-mat-bot { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; color: var(--ft-text-3); overflow-wrap: anywhere; }
.pur-dot { color: var(--ft-border-hover); flex-shrink: 0; }
.pur-node { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.pur-eta-slot {
  min-width: 0;
  padding: 8px 12px;
  border-radius: var(--card-radius-inner);
  background: var(--ft-tray-bg);
  border: 1px solid var(--card-border-subtle);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.pur-eta-slot.is-late {
  background: var(--ft-late-bg);
  border-color: color-mix(in srgb, var(--ft-late) 26%, transparent);
}
.pur-eta-slot.is-risk {
  background: var(--ft-risk-bg);
  border-color: color-mix(in srgb, var(--ft-risk) 26%, transparent);
}

.pur-eta-top {
  flex-wrap: wrap;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.pur-dates {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-variant-numeric: tabular-nums;
}
.pur-plan { font-size: 13px; font-weight: 700; color: var(--ft-text); }
.pur-arrow { font-size: 11px; color: var(--ft-text-3); }
.pur-prom { font-size: 12.5px; font-weight: 600; color: var(--ft-text-2); }
.pur-prom.late { color: var(--ft-late-text); }
.pur-prom.done { color: var(--ft-done-text); }
.pur-prom.risk { color: var(--ft-risk-text); font-weight: 500; font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', sans-serif; }

.pur-var {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
}
.pur-var.late { background: var(--ft-card-bg); color: var(--ft-late-text); border: 1px solid color-mix(in srgb, var(--ft-late) 28%, transparent); }
.pur-var.pending { color: var(--ft-text-2); }
.pur-var.ok { background: var(--ft-done-bg); color: var(--ft-done-text); }
.pur-var.risk { background: var(--ft-card-bg); color: var(--ft-risk-text); border: 1px solid color-mix(in srgb, var(--ft-risk) 32%, transparent); }

.pur-eta-bot { font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pur-reason { color: var(--ft-late-text); font-weight: 500; }
.pur-reason.muted-warn { opacity: 0.78; font-weight: 400; }
.pur-note { color: var(--ft-text-2); }

.pur-status { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; min-width: 0; }
.pur-status-top { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.pur-status-top :deep(.ant-tag) { margin-inline-end: 0; }
.pur-link-hint { font-size: 11.5px; color: var(--ft-text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
.pur-link-hint.tech { color: var(--ft-upstream-text); font-weight: 500; }
.pur-link-hint.qms { color: var(--ft-primary-text); }
.pur-link-hint.fail { color: var(--ft-late-text); font-weight: 500; }

.pur-ops { display: flex; align-items: center; justify-content: flex-end; gap: 4px; flex-shrink: 0; }
.pur-undo-btn { color: var(--ft-text-2); padding-inline: 6px; }
.pur-more-btn { min-width: 26px; padding-inline: 5px; color: var(--ft-text-2); }

@media (max-width: 1080px) {
  .pur-row { grid-template-columns: auto 1fr auto; gap: 10px 12px; }
  .pur-eta-slot, .pur-status { grid-column: 2 / 4; }
}
</style>
