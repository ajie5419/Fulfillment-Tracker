<script setup lang="ts">
import type { ClientResponse } from '../utils/transport'

type ArchiveDossier = ClientResponse<'/api/projects/archive', 'GET'>

defineProps<{ dossier: ArchiveDossier }>()

function money(v: number | null) {
  if (v == null) return '—'
  return `¥${v.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}
</script>

<template>
  <div class="sections-stack">
    <!-- 质量与检验 + 设计变更 -->
    <div class="two-col">
      <UiSectionCard title="质量与检验履历" sub="QMS 报检一次合格率与单台出厂检验单号">
        <div class="metric-row">
          <div class="metric-box">
            <span class="m-label">一次合格率</span>
            <strong class="m-val mono" :class="{ late: dossier.quality.failedInspections > 0, done: dossier.quality.passRate === 100 }">
              {{ dossier.quality.passRate == null ? '—' : `${dossier.quality.passRate}%` }}
            </strong>
            <span class="m-sub mono">报检 {{ dossier.quality.totalInspections }} · 不合格 {{ dossier.quality.failedInspections }}</span>
          </div>
          <div class="metric-box">
            <span class="m-label">不合格 / 报废</span>
            <strong class="m-val mono" :class="{ late: dossier.quality.unqualifiedQty > 0 || dossier.quality.scrapIssues > 0 }">
              {{ dossier.quality.unqualifiedQty }} 件
            </strong>
            <span class="m-sub mono">质量异常 {{ dossier.quality.nonconformingIssues }} · 报废 {{ dossier.quality.scrapIssues }}</span>
          </div>
        </div>
        <div v-if="dossier.quality.unitInspections.length" class="mini-list">
          <div v-for="u in dossier.quality.unitInspections" :key="u.ordinal" class="mini-row mono">
            <span>{{ u.ordinal }} 号{{ u.serial ? `（${u.serial}）` : '' }}</span>
            <span>{{ u.inspected || '—' }}<template v-if="u.inspectionRef"> · 单号 {{ u.inspectionRef }}</template></span>
          </div>
        </div>
        <div v-else class="empty-tip">暂无单台出厂检验单号记录。</div>
      </UiSectionCard>

      <UiSectionCard title="设计变更统计" sub="设计变更发放次数与影响确认闭环">
        <template #extra>
          <span class="mono pill" :class="{ risk: dossier.changes.count > 0 }">
            共 {{ dossier.changes.count }} 次（已确认 {{ dossier.changes.confirmedCount }}）
          </span>
        </template>
        <div v-if="!dossier.changes.items.length" class="empty-tip done">项目执行期间无设计变更记录。</div>
        <div v-else class="mini-list">
          <div v-for="c in dossier.changes.items" :key="c.releaseNo" class="mini-block">
            <div class="mini-head">
              <strong>{{ c.releaseNo }}<template v-if="c.version"> ({{ c.version }})</template></strong>
              <UiStatusTag :tone="c.confirmedAt ? 'done' : 'risk'">{{ c.confirmedAt ? '已确认' : '待确认' }}</UiStatusTag>
              <span class="m-sub mono">{{ c.createdAt }}<template v-if="c.issuerName"> · {{ c.issuerName }}</template></span>
            </div>
            <div class="m-desc">{{ c.description }}</div>
          </div>
        </div>
      </UiSectionCard>
    </div>

    <!-- 采购与供应商 + 生产与外协 -->
    <div class="two-col">
      <UiSectionCard title="采购与供应商履约" sub="物料按期到货率、拖期供应商及合同付款概况">
        <div class="metric-row">
          <div class="metric-box">
            <span class="m-label">按期到货率</span>
            <strong class="m-val mono" :class="{ late: dossier.procurement.delayedLines > 0 }">
              {{ dossier.procurement.onTimeRate == null ? '—' : `${dossier.procurement.onTimeRate}%` }}
            </strong>
            <span class="m-sub mono">已到 {{ dossier.procurement.arrivedLines }}/{{ dossier.procurement.totalLines }} · 拖期 {{ dossier.procurement.delayedLines }}</span>
          </div>
          <div class="metric-box">
            <span class="m-label">合同 / 付款</span>
            <strong class="m-val mono">{{ dossier.procurement.contractCount }} 份 / {{ dossier.procurement.paidPaymentCount }}/{{ dossier.procurement.paymentCount }} 笔</strong>
            <span v-if="dossier.procurement.canSeeAmount" class="m-sub mono">
              合同 {{ money(dossier.procurement.contractTotal) }} · 实付 {{ money(dossier.procurement.paymentPaid) }}
            </span>
            <span v-else class="m-sub">金额仅授权角色可见</span>
          </div>
        </div>
        <div v-if="dossier.procurement.delayedSuppliers.length" class="chip-wrap">
          <UiStatusTag v-for="s in dossier.procurement.delayedSuppliers" :key="s.name" tone="late">
            {{ s.name }}：拖期 {{ s.delayedLines }} 项（最长 {{ s.maxDelayDays }} 天）
          </UiStatusTag>
        </div>
        <div v-else class="empty-tip done">无拖期供应商记录。</div>
      </UiSectionCard>

      <UiSectionCard title="生产制造与外协履历" sub="工件完工、总装齐套与外协返厂按期率">
        <div class="metric-row">
          <div class="metric-box">
            <span class="m-label">工件 / 工序 / 齐套</span>
            <strong class="m-val mono">{{ dossier.production.doneParts }}/{{ dossier.production.totalParts }} 件</strong>
            <span class="m-sub mono">工序 {{ dossier.production.doneSteps }}/{{ dossier.production.totalSteps }} · 齐套 {{ dossier.production.assemblyReady }}/{{ dossier.production.assemblyTotal }}</span>
          </div>
          <div class="metric-box">
            <span class="m-label">外协按期率</span>
            <strong class="m-val mono" :class="{ late: dossier.production.delayedOutsourceSteps > 0 }">
              {{ dossier.production.outsourceOnTimeRate == null ? '—' : `${dossier.production.outsourceOnTimeRate}%` }}
            </strong>
            <span class="m-sub mono">外协 {{ dossier.production.outsourceSteps }} 道 · 拖期 {{ dossier.production.delayedOutsourceSteps }}</span>
          </div>
        </div>
        <div v-if="dossier.production.delayedOutsourcers.length" class="chip-wrap">
          <UiStatusTag v-for="o in dossier.production.delayedOutsourcers" :key="o.name" tone="late">
            {{ o.name }}：拖期 {{ o.delayedSteps }} 道（最长 {{ o.maxDelayDays }} 天）
          </UiStatusTag>
        </div>
        <div v-else class="empty-tip done">无外协返厂拖期记录。</div>
      </UiSectionCard>
    </div>

    <!-- 计划版本与审批记录 + 项目参与人员 -->
    <div class="two-col">
      <UiSectionCard title="计划版本与审批轨迹" :sub="`提交 ${dossier.reviews.total} 次 · 批准 ${dossier.reviews.approved} · 退回 ${dossier.reviews.returned}`">
        <div v-if="!dossier.reviews.items.length" class="empty-tip">暂无计划或排产审批记录。</div>
        <div v-else class="mini-list">
          <div v-for="r in dossier.reviews.items" :key="r.id" class="mini-block">
            <div class="mini-head">
              <strong>{{ r.label }}</strong>
              <UiStatusTag :tone="r.state === 'APPROVED' ? 'done' : r.state === 'PENDING' ? 'risk' : 'none'">{{ r.stateLabel }}</UiStatusTag>
              <span class="m-sub mono">{{ r.submittedAt }} · {{ r.submittedByName }}</span>
            </div>
            <div v-if="r.decidedByName || r.comment" class="m-sub">
              {{ r.decidedByName }}<template v-if="r.decidedAt"> ({{ r.decidedAt }})</template><template v-if="r.comment">：{{ r.comment }}</template>
            </div>
          </div>
        </div>
      </UiSectionCard>

      <UiSectionCard title="项目参与人员" sub="自动汇总各环节实际经办与负责人员">
        <div v-if="!dossier.participants.length" class="empty-tip">暂无已关联经办人员记录。</div>
        <div v-else class="mini-list">
          <div v-for="p in dossier.participants" :key="p.role" class="mini-row">
            <span class="m-label">{{ p.role }}</span>
            <span class="p-names">{{ p.names.join('、') }}</span>
          </div>
        </div>
      </UiSectionCard>
    </div>
  </div>
</template>

<style scoped>
.sections-stack { display: flex; flex-direction: column; gap: 12px; }
.two-col { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 12px; }
.metric-row { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; margin-bottom: 10px; }
.metric-box { display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; background: var(--ft-fill); border: 1px solid var(--ft-border); border-radius: 8px; }
.m-label { font-size: 12px; color: var(--ft-text-2); }
.m-val { font-size: 14px; color: var(--ft-text); }
.m-sub { font-size: 12px; color: var(--ft-text-3); }
.m-desc { font-size: 12.5px; color: var(--ft-text-2); line-height: 1.45; }
.mono { font-variant-numeric: tabular-nums; }
.late { color: var(--ft-late-text); }
.done { color: var(--ft-done-text); }
.risk { color: var(--ft-risk-text); }
.pill { font-size: 12px; font-weight: 600; color: var(--ft-text-2); }
.chip-wrap { display: flex; flex-wrap: wrap; gap: 6px; }
.mini-list { display: flex; flex-direction: column; gap: 6px; }
.mini-row { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font-size: 12.5px; padding: 5px 8px; background: var(--ft-fill); border-radius: 6px; }
.mini-block { display: flex; flex-direction: column; gap: 3px; padding: 6px 8px; border: 1px solid var(--ft-border); border-radius: 6px; }
.mini-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12.5px; }
.p-names { color: var(--ft-text); text-align: right; }
.empty-tip { font-size: 12.5px; color: var(--ft-text-3); padding: 4px 0; }
</style>
