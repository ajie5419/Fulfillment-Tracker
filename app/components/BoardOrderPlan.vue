<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { DAY_MS, todayDay } from '#shared/dates'
import { PLAN_STATUS_TEXT, planDisplayState, planProgressPercent, summarizePlanProgress } from '#shared/plan'
import { isDeliveryLate, nodeState, NODE_STATE_TEXT, phaseExecutionStatus } from '#shared/status'
import type { PlanData } from '../composables/usePlanData'
import type { GanttRange } from './BoardPlanBranch.vue'

const props = defineProps<{ wo: string; mobile?: boolean }>()
const { data, error, refresh } = useApiFetch<PlanData>('/api/plan', {
  key: 'board-plan:' + props.wo,
  query: { workOrderNumber: props.wo },
})
defineExpose({ refresh })

type Node = PlanData['nodes'][number]
const toMs = (d?: string | null) => (d ? Date.parse(`${d}T00:00:00Z`) : Number.NaN)

const state = computed(() => planDisplayState(data.value?.plan?.status, data.value?.nodes.length ?? 0))
const published = computed(() => state.value === 'PUBLISHED')

const groups = computed(() => {
  const phases = new Map<string, Node[]>()
  const children = new Map<string, Node[]>()
  for (const node of data.value?.nodes ?? []) {
    const collection = node.parentId ? children : phases
    const key = node.parentId ?? node.phase ?? ''
    const siblings = collection.get(key) ?? []
    siblings.push(node)
    collection.set(key, siblings)
  }
  return { phases, children }
})

const allNodes = computed(() => data.value?.nodes ?? [])
const totalProgress = computed(() => summarizePlanProgress(allNodes.value, published.value))
const sources = computed(() => [...totalProgress.value.byState.SOURCE]
  .sort((a, b) => Number(b.critical) - Number(a.critical) || b.selfDelayDays - a.selfDelayDays || a.seq - b.seq))

const path = computed(() => {
  const ids = new Set<string>()
  const nodes = new Map(data.value?.nodes.map((n) => [n.id, n]))
  let node = sources.value[0]
  let phase: string | undefined
  while (node && !ids.has(node.id)) {
    ids.add(node.id)
    phase = node.phase ?? ''
    node = node.parentId ? nodes.get(node.parentId) : undefined
  }
  return { ids, phase }
})

// ───── A：工期标尺 + 阶段里程碑统计 ─────
const ganttRange = computed<GanttRange | null>(() => {
  const msList: number[] = []
  for (const n of allNodes.value) {
    for (const d of [n.startDate, n.planDate, n.expectedDate, n.actualDate]) {
      const m = toMs(d)
      if (Number.isFinite(m)) msList.push(m)
    }
  }
  const deliveryMs = toMs(data.value?.workOrder.deliveryDate)
  if (Number.isFinite(deliveryMs)) msList.push(deliveryMs)
  if (!msList.length) return null
  const todayStr = todayDay()
  const todayMs = toMs(todayStr)
  const minMs = Math.min(...msList) - 2 * DAY_MS
  const maxMs = Math.max(...msList) + 4 * DAY_MS
  const spanMs = Math.max(DAY_MS, maxMs - minMs)
  const clamp = (m: number) => Math.max(0, Math.min(100, ((m - minMs) / spanMs) * 100))
  const ticks: number[] = []
  const start = new Date(minMs)
  const cur = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1))
  while (cur.getTime() <= maxMs) {
    const left = ((cur.getTime() - minMs) / spanMs) * 100
    if (left >= 0 && left <= 92) ticks.push(left)
    cur.setUTCMonth(cur.getUTCMonth() + 1)
  }
  return {
    minMs,
    spanMs,
    todayPct: Number.isFinite(todayMs) ? clamp(todayMs) : 0,
    duePct: Number.isFinite(deliveryMs) ? clamp(deliveryMs + DAY_MS) : null,
    ticks,
  }
})

const monthTicks = computed(() => {
  const g = ganttRange.value
  if (!g) return []
  const out: { label: string; left: number }[] = []
  const start = new Date(g.minMs)
  const endMs = g.minMs + g.spanMs
  const cur = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1))
  while (cur.getTime() <= endMs) {
    const left = ((cur.getTime() - g.minMs) / g.spanMs) * 100
    if (left >= 0 && left <= 92) {
      out.push({ label: `${cur.getUTCFullYear()}-${String(cur.getUTCMonth() + 1).padStart(2, '0')}`, left })
    }
    cur.setUTCMonth(cur.getUTCMonth() + 1)
  }
  return out
})

const conflictsOpen = ref(false)
watch(() => props.wo, () => { conflictsOpen.value = false })

const rulerStats = computed(() => {
  const nodes = allNodes.value
  const starts = nodes.map((n) => n.startDate ?? n.planDate).filter(Boolean).sort()
  const startDay = starts[0] ?? '—'
  const dueDay = data.value?.workOrder.deliveryDate || '—'
  const todayStr = todayDay()
  const sMs = toMs(starts[0])
  const dMs = toMs(data.value?.workOrder.deliveryDate)
  const tMs = toMs(todayStr)
  if (!Number.isFinite(sMs) || !Number.isFinite(dMs) || dMs <= sMs) return null
  const totalDays = Math.max(1, Math.round((dMs - sMs) / DAY_MS))
  const usedDays = Math.max(0, Math.round((tMs - sMs) / DAY_MS))
  const remainDays = Math.max(0, totalDays - usedDays)
  const overDays = Math.max(0, usedDays - totalDays)
  const usedPct = Math.max(0, Math.min(100, Math.round((usedDays / totalDays) * 100)))
  const donePct = totalProgress.value.pct
  const diff = donePct - usedPct
  const paceTone = diff >= 0 ? 'done' : diff <= -15 ? 'late' : 'risk'
  const paceText = diff > 3
    ? `节点完成 ${donePct}% · 领先工期进度（已过 ${usedPct}%）`
    : diff < -3
      ? `节点完成 ${donePct}% · 慢于工期进度（已过 ${usedPct}%）`
      : `节点完成 ${donePct}% · 与工期进度同步（已过 ${usedPct}%）`
  const bubbleShift = usedPct < 15 ? '0%' : usedPct > 85 ? '-100%' : '-50%'
  return { startDay, dueDay, todayStr, shortToday: todayStr.slice(5), totalDays, usedDays, remainDays, overDays, usedPct, donePct, paceTone, paceText, bubbleShift }
})

const phaseSummaries = computed(() => {
  const byPhase = new Map<string, Node[]>()
  for (const n of allNodes.value) {
    const key = n.phase ?? ''
    const list = byPhase.get(key) ?? []
    list.push(n)
    byPhase.set(key, list)
  }
  return [...groups.value.phases.entries()].map(([phase, roots]) => {
    const pool = byPhase.get(phase) ?? roots
    const { counted, done, total, pct, byState } = summarizePlanProgress(pool, published.value)
    const hasSource = byState.SOURCE.length > 0
    const hasUpstream = byState.UPSTREAM.length > 0
    const hasReview = byState.REVIEW.length > 0
    const tone = hasSource ? 'late' : hasUpstream || hasReview ? 'risk' : total > 0 && done === total ? 'done' : 'primary'
    const g = ganttRange.value
    let bar: { planLeft: number; planWidth: number; realWidth: number } | null = null
    if (g) {
      const pStarts = pool.map((n) => toMs(n.startDate ?? n.planDate)).filter(Number.isFinite)
      const pEnds = pool.map((n) => toMs(n.planDate)).filter(Number.isFinite)
      const rEnds = pool.map((n) => toMs(n.actualDate ?? (published.value && !n.dateConflict ? n.expectedDate : n.planDate))).filter(Number.isFinite)
      if (pStarts.length && pEnds.length) {
        const minS = Math.min(...pStarts)
        const maxP = Math.max(...pEnds) + DAY_MS
        const maxR = rEnds.length ? Math.max(...rEnds) + DAY_MS : maxP
        const left = ((minS - g.minMs) / g.spanMs) * 100
        bar = {
          planLeft: Math.max(0, left),
          planWidth: Math.max(1.5, ((maxP - minS) / g.spanMs) * 100),
          realWidth: Math.max(1.5, ((maxR - minS) / g.spanMs) * 100),
        }
      }
    }
    return {
      phase,
      roots,
      done,
      total,
      pct,
      tone,
      hasSource,
      hasUpstream,
      hasReview,
      execBadge: phaseExecutionStatus(counted, published.value),
      bar,
      deptText: roots[0]?.deptText ?? '',
    }
  })
})

const selectedPhase = ref<string | null>(null)
watch(() => props.wo, () => { selectedPhase.value = null })
const visiblePhases = computed(() =>
  selectedPhase.value == null ? phaseSummaries.value : phaseSummaries.value.filter((p) => p.phase === selectedPhase.value),
)

// ───── C：部门接力完成度 + 阻塞传导链 ─────
const deptRelay = computed(() => {
  const map = new Map<string, { dept: string; done: number; total: number; late: number }>()
  for (const n of totalProgress.value.counted) {
    const cur = map.get(n.dept) ?? { dept: n.deptText || '未分部门', done: 0, total: 0, late: 0 }
    cur.total += 1
    if (published.value && n.done) cur.done += 1
    const state = nodeState(n)
    if (published.value && (state === 'SOURCE' || state === 'UPSTREAM')) cur.late += 1
    map.set(n.dept, cur)
  }
  return [...map].map(([deptCode, d]) => ({
    ...d, deptCode,
    pct: planProgressPercent(d.done, d.total),
    tone: d.late > 0 ? 'risk' : d.done === d.total && d.total > 0 ? 'done' : 'primary',
  }))
})

const MAX_CHAIN_SUCCESSORS = 2
const blockedChain = computed(() => {
  const src = sources.value[0]
  if (!published.value || !src) return []
  const downstream = totalProgress.value.byState.UPSTREAM.filter(n => n.pushedBy?.code === src.code).slice(0, MAX_CHAIN_SUCCESSORS)
  return [src, ...downstream]
})
</script>

<template>
  <p v-if="error" role="alert">工单计划加载失败 · {{ apiError(error) }} <button @click="refresh()">重试</button></p>
  <p v-else-if="!data">正在读取总计划…</p>
  <div v-else class="progress-board">
    <!-- A1：工单摘要 + 双轨进度标尺（方案 1） -->
    <section class="root">
      <div class="heading">
        <div class="id-block">
          <div class="title-group">
            <h2>{{ data.workOrder.projectName || wo }}</h2>
            <NuxtLink :to="mobile ? { path: '/m/plan', query: { wo } } : '/wo/' + encodeURIComponent(wo)" class="wo-cap">{{ wo }}</NuxtLink>
            <NuxtLink :to="{ query: { ...$route?.query, view: 'journal', historyWo: wo } }">跟进记录</NuxtLink>
            <strong v-if="published && data.dateConflicts.length" class="state-pill risk">交期待核实</strong>
            <strong v-else-if="published && isDeliveryLate(data.deliveryDelayDays)" class="state-pill late">预计拖期 {{ data.deliveryDelayDays }} 天</strong>
            <strong v-else class="state-pill" :class="published && data.expectedDelivery ? 'done' : 'none'">{{ published && data.expectedDelivery ? '预计按期' : PLAN_STATUS_TEXT[state] }}</strong>
          </div>
          <div v-if="data.workOrder.customerName || data.workOrder.projectManagerName" class="sub-meta">
            <span v-if="data.workOrder.customerName">{{ data.workOrder.customerName }}</span>
            <span v-if="data.workOrder.customerName && data.workOrder.projectManagerName" class="sep">·</span>
            <span v-if="data.workOrder.projectManagerName">项目经理：{{ data.workOrder.projectManagerName }}</span>
          </div>
        </div>

        <div class="metric-dock">
          <div class="dock-cell">
            <span class="dk-label">合同交期</span>
            <span class="dk-val">{{ data.workOrder.deliveryDate || '—' }}</span>
          </div>
          <div class="dock-cell">
            <span class="dk-label">预计交期</span>
            <button
              v-if="published && data.dateConflicts.length"
              type="button"
              class="dk-val dk-btn risk"
              @click="conflictsOpen = !conflictsOpen"
            >
              待核实 <small>{{ conflictsOpen ? '▾' : '▸' }} {{ data.dateConflicts.length }}项冲突</small>
            </button>
            <span v-else class="dk-val" :class="{ late: published && isDeliveryLate(data.deliveryDelayDays) }">
              {{ published ? (data.expectedDelivery || '—') : '发布后计算' }}
            </span>
          </div>
          <div class="dock-cell">
            <span class="dk-label">节点完成</span>
            <span class="dk-val">
              {{ totalProgress.done }} / {{ totalProgress.total }}
              <span class="state-pill done">{{ totalProgress.pct }}%</span>
            </span>
          </div>
        </div>
      </div>

      <BatchProgressPanel v-if="published && data.batchProgress?.length" :rows="data.batchProgress" :mobile="mobile" />
      <PlanDelayDetails v-if="published" :key="wo" :nodes="data.nodes" :mobile="mobile" />
      <div v-if="conflictsOpen && data.dateConflicts.length" class="conflict-box" role="alert">
        <ul>
          <li v-for="c in data.dateConflicts" :key="c.nodeId + c.code + c.message">{{ c.message }}</li>
        </ul>
      </div>

      <div v-if="rulerStats" class="ruler">
        <div class="ruler-top">
          <span>工期与节点进度对照</span>
          <span class="pace-text" :class="`text-${rulerStats.paceTone}`">{{ rulerStats.paceText }}</span>
        </div>
        <div class="dual-stage">
          <div class="dual-track">
            <span class="dual-done" :class="`fill-${rulerStats.paceTone}`" :style="{ width: `${rulerStats.donePct}%` }" />
            <span class="dual-today-pin" :style="{ left: `${rulerStats.usedPct}%` }" />
            <span
              class="dual-today-bubble"
              :style="{ left: `${rulerStats.usedPct}%`, transform: `translateX(${rulerStats.bubbleShift})` }"
            >
              今天 {{ rulerStats.shortToday }} · 已过 {{ rulerStats.usedDays }}/{{ rulerStats.totalDays }} 天
            </span>
          </div>
        </div>
        <div class="ruler-foot">
          <span>开工 {{ rulerStats.startDay }}</span>
          <span v-if="rulerStats.overDays > 0" class="late">已超合同交期 <b>{{ rulerStats.overDays }} 天</b>（{{ rulerStats.dueDay }}）</span>
          <span v-else>距合同交期还剩 <b>{{ rulerStats.remainDays }} 天</b>（{{ rulerStats.dueDay }}）</span>
        </div>
      </div>
    </section>

    <template v-if="groups.phases.size">
      <!-- A2：横向阶段里程碑流水线 -->
      <div class="pipeline">
        <button
          v-for="(p, idx) in phaseSummaries"
          :key="p.phase"
          type="button"
          class="stage-card"
          :class="[`tone-${p.tone}`, { active: selectedPhase === p.phase }]"
          @click="selectedPhase = selectedPhase === p.phase ? null : p.phase"
        >
          <div class="st-top"><span>阶段 {{ idx + 1 }}</span><b :class="`text-${p.tone}`">{{ p.pct }}%</b></div>
          <div class="st-name" :title="p.phase">{{ p.phase || '计划节点' }}</div>
          <div class="st-bar"><i :class="`fill-${p.tone}`" :style="{ width: `${p.pct}%` }" /></div>
          <div class="st-foot">{{ p.done }}/{{ p.total }} · {{ p.hasSource ? NODE_STATE_TEXT.SOURCE : p.hasUpstream ? NODE_STATE_TEXT.UPSTREAM : p.hasReview ? NODE_STATE_TEXT.REVIEW : p.done === p.total && p.total > 0 ? NODE_STATE_TEXT.DONE : '推进中' }}</div>
        </button>
      </div>

      <!-- C：部门接力进度条 + 阻塞因果链（无阻塞时部门接力铺满双列，不留大块空白） -->
      <div class="relay-grid" :class="{ single: !sources[0] && !blockedChain.length }">
        <div class="tray">
          <div class="tray-head">
            <span>各部门接力完成度</span>
            <small v-if="published && !totalProgress.delayed && !data.dateConflicts.length && !isDeliveryLate(data.deliveryDelayDays)" class="ok-badge">✓ 暂无延误节点</small>
            <small v-else>按进度节点统计</small>
          </div>
          <div class="inset relay-list" :class="{ 'relay-cols': !sources[0] && !blockedChain.length }">
            <div v-for="d in deptRelay" :key="d.deptCode" class="dept-row">
              <span class="dept-name">{{ d.dept }}</span>
              <div class="dept-bar"><i :class="`fill-${d.tone}`" :style="{ width: `${d.pct}%` }" /></div>
              <span class="dept-cnt" :class="{ warn: d.late > 0 }">{{ d.done }}/{{ d.total }}</span>
            </div>
          </div>
        </div>

        <div v-if="sources[0] || blockedChain.length" class="tray">
          <div class="tray-head"><span>阻塞传导链</span><small>源头 → 下游影响</small></div>
          <div class="inset chain-box">
            <p v-if="sources[0]" class="reason">源头延误 · {{ sources[0].name }}，自身晚 {{ sources[0].selfDelayDays }} 天<span v-if="sources.length > 1">（共 {{ sources.length }} 个源头）</span></p>
            <div v-if="blockedChain.length" class="chain-row">
              <template v-for="(c, i) in blockedChain" :key="c.id">
                <span v-if="i > 0" class="arrow">→</span>
                <div class="cnode" :class="c.source ? 'late' : 'warn'">
                  <b>{{ c.code }} {{ c.name }}</b>
                  <small>{{ c.deptText }} · {{ c.source ? `晚 ${c.selfDelayDays} 天` : '顺延' }}</small>
                </div>
              </template>
            </div>
          </div>
        </div>
      </div>

      <!-- B：轻量级只读阶段甘特图（点击阶段展开子节点 & 任务） -->
      <div class="tray">
        <div class="tray-head">
          <span>阶段进度甘特图</span>
          <small>{{ selectedPhase ? `已筛选：${selectedPhase}（再点里程碑取消）` : '点击阶段展开子节点 · 蓝线=今天 · 红虚线=交期' }}</small>
        </div>
        <div class="inset">
          <div v-if="ganttRange" class="gantt-head">
            <div>阶段 / 节点</div>
            <div>责任部门</div>
            <div>状态</div>
            <div class="months">
              <span v-for="m in monthTicks" :key="m.label" class="tick" :style="{ left: `${m.left}%` }">{{ m.label }}</span>
            </div>
          </div>
          <details
            v-for="p in visiblePhases"
            :key="p.phase"
            class="phase"
            :open="selectedPhase === p.phase || path.phase === p.phase"
          >
            <summary>
              <div class="p-name"><b>{{ p.phase || '计划节点' }}</b> <small>{{ p.done }}/{{ p.total }}</small></div>
              <div class="p-dept">{{ p.deptText }}</div>
              <div>
                <span class="state-pill" :class="p.execBadge.tone">{{ p.execBadge.text }}</span>
              </div>
              <div v-if="ganttRange" class="p-gantt">
                <span v-for="m in monthTicks" :key="m.label" class="g-grid" :style="{ left: `${m.left}%` }" />
                <span class="g-today" :style="{ left: `${ganttRange.todayPct}%` }" />
                <span v-if="ganttRange.duePct != null" class="g-due" :style="{ left: `${ganttRange.duePct}%` }" />
                <template v-if="p.bar">
                  <span class="bar-plan" :style="{ left: `${p.bar.planLeft}%`, width: `${p.bar.planWidth}%` }" />
                  <span class="bar-real" :class="`fill-${p.execBadge.tone}`" :style="{ left: `${p.bar.planLeft}%`, width: `${p.bar.realWidth}%` }" />
                </template>
              </div>
            </summary>
            <div class="children">
              <BoardPlanBranch
                v-for="node in p.roots"
                :key="node.id"
                :node="node"
                :children="groups.children"
                :expanded="path.ids"
                :published="published"
                :gantt="ganttRange"
              />
            </div>
          </details>
        </div>
      </div>
    </template>
    <p v-else class="empty">该工单尚未编制总计划。</p>
  </div>
</template>

<style scoped>
.progress-board { display: flex; flex-direction: column; gap: 12px; }
.root { background: var(--card-surface-bg); border: 1px solid var(--card-border); border-radius: 14px; padding: 16px 20px; box-shadow: var(--card-shadow); display: flex; flex-direction: column; gap: 14px; }
.heading { display: flex; align-items: center; justify-content: space-between; gap: 14px; flex-wrap: wrap; }
.id-block { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.title-group { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
h2 { font-size: 18px; font-weight: 700; margin: 0; color: var(--ft-text); letter-spacing: -0.02em; }
.wo-cap { display: inline-flex; align-items: center; padding: 1px 8px; border-radius: 6px; background: var(--ft-fill); border: 1px solid var(--card-hairline); color: var(--ft-primary-text); font-weight: 600; font-size: 12px; font-variant-numeric: tabular-nums; }
.sub-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; font-size: 12px; color: var(--ft-text-3); }
.sep { color: var(--ft-border-hover); }

.metric-dock { display: inline-flex; align-items: stretch; flex-wrap: wrap; background: var(--ft-fill); border: 1px solid var(--card-hairline); border-radius: 10px; overflow: hidden; font-variant-numeric: tabular-nums; }
.dock-cell { display: flex; flex-direction: column; justify-content: center; gap: 2px; padding: 7px 14px; position: relative; }
.dock-cell + .dock-cell::before { content: ''; position: absolute; left: 0; top: 9px; bottom: 9px; width: 1px; background: var(--ft-border); }
.dk-label { font-size: 11px; color: var(--ft-text-3); line-height: 1.25; }
.dk-val { display: inline-flex; align-items: center; gap: 6px; font-size: 13.5px; font-weight: 600; color: var(--ft-text); line-height: 1.35; }
.dk-btn { padding: 0; border: 0; background: none; font: inherit; cursor: pointer; }
.dk-btn small { font-size: 11px; font-weight: 500; }
.risk { color: var(--ft-risk-text); }
.late, .reason { color: var(--ft-late-text); }

.conflict-box { padding: 8px 12px; background: var(--ft-risk-bg); border: 1px solid var(--ft-risk); border-radius: 8px; font-size: 12px; color: var(--ft-text-2); }
.conflict-box ul { margin: 0; padding-left: 16px; }

.ruler { padding-top: 12px; border-top: 1px solid var(--card-border-subtle); display: flex; flex-direction: column; gap: 8px; font-variant-numeric: tabular-nums; }
.ruler-top { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px; font-size: 11.5px; color: var(--ft-text-3); }
.pace-text { font-weight: 500; }
.dual-stage { padding-top: 22px; }
.dual-track { position: relative; height: 9px; border-radius: 999px; background: var(--ft-fill); border: 1px solid var(--ft-border); }
.dual-done { position: absolute; left: 0; top: -1px; bottom: -1px; border-radius: 999px; transition: width 0.25s ease; }
.dual-today-pin { position: absolute; top: -4px; bottom: -4px; width: 2px; border-radius: 2px; background: var(--ft-text); }
.dual-today-bubble { position: absolute; bottom: 15px; background: var(--ft-text); color: var(--ft-card-bg); font-size: 10.5px; font-weight: 500; padding: 2px 8px; border-radius: 6px; white-space: nowrap; pointer-events: none; }
.ruler-foot { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 6px; font-size: 11.5px; color: var(--ft-text-3); }
.ruler-foot b { color: var(--ft-text); font-weight: 600; }

.pipeline { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; }
.stage-card { text-align: left; background: var(--card-surface-bg); border: 1px solid var(--card-hairline); border-radius: 11px; padding: 10px 11px; box-shadow: var(--card-shadow); cursor: pointer; display: flex; flex-direction: column; gap: 6px; transition: border-color 0.14s, box-shadow 0.14s, transform 0.14s; }
.stage-card:hover { border-color: var(--ft-border-hover); box-shadow: var(--card-shadow-hover); transform: translateY(-1px); }
.stage-card.active { border-color: var(--ft-primary); box-shadow: 0 0 0 1px var(--ft-primary); }
.st-top { display: flex; justify-content: space-between; font-size: 11px; color: var(--ft-text-3); font-variant-numeric: tabular-nums; }
.st-name { font-size: 12.5px; font-weight: 600; color: var(--ft-text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.st-bar { height: 4px; border-radius: 999px; background: var(--ft-fill); overflow: hidden; }
.st-bar i { display: block; height: 100%; border-radius: 999px; }
.st-foot { font-size: 11px; color: var(--ft-text-3); font-variant-numeric: tabular-nums; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.fill-done { background: var(--ft-done); }
.fill-late { background: var(--ft-late); }
.fill-risk { background: var(--ft-risk); }
.fill-primary { background: var(--ft-primary); }
.fill-none { background: var(--ft-border-hover); }
.text-done { color: var(--ft-done-text); }
.text-late { color: var(--ft-late-text); }
.text-risk { color: var(--ft-risk-text); }
.text-primary { color: var(--ft-primary-text); }

.relay-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); gap: 12px; }
.relay-grid.single { grid-template-columns: minmax(0, 1fr); }
.tray { background: var(--card-tray-bg); border: 1px solid var(--card-border); border-radius: var(--card-radius-outer); padding: 8px 6px 6px; }
.tray-head { display: flex; justify-content: space-between; align-items: center; padding: 2px 8px 8px; font-size: 12.5px; font-weight: 600; color: var(--ft-text); }
.tray-head small { font-size: 11.5px; font-weight: 400; color: var(--ft-text-3); }
.tray-head .ok-badge { color: var(--ft-done-text); background: var(--ft-done-bg); padding: 1px 8px; border-radius: 999px; font-weight: 500; }
.inset { background: var(--card-surface-bg); border: 1px solid var(--card-hairline); border-radius: var(--card-radius-inner); box-shadow: var(--card-shadow); overflow: hidden; }

.relay-list { padding: 4px 12px; }
.relay-list.relay-cols { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 24px; }
.dept-row { display: flex; align-items: center; gap: 10px; padding: 7px 0; font-size: 12.5px; border-bottom: 1px solid var(--card-border-subtle); }
.relay-list:not(.relay-cols) .dept-row:last-child { border-bottom: none; }
.relay-list.relay-cols .dept-row:nth-last-child(-n+2) { border-bottom: none; }
.dept-name { width: 64px; flex: none; font-weight: 500; color: var(--ft-text); }
.dept-bar { flex: 1; height: 6px; border-radius: 999px; background: var(--ft-fill); overflow: hidden; }
.dept-bar i { display: block; height: 100%; border-radius: 999px; }
.dept-cnt { width: 42px; text-align: right; font-size: 12px; color: var(--ft-text-3); font-variant-numeric: tabular-nums; }
.dept-cnt.warn { color: var(--ft-risk-text); font-weight: 600; }

.chain-box { padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; min-height: 100%; }
.reason { margin: 0; font-size: 12.5px; font-weight: 500; }
.chain-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.cnode { background: var(--ft-fill); border: 1px solid var(--ft-border); border-radius: 8px; padding: 6px 10px; font-size: 12px; display: flex; flex-direction: column; gap: 2px; }
.cnode.late { background: var(--ft-late-bg); border-color: var(--ft-late); }
.cnode.warn { background: var(--ft-risk-bg); border-color: var(--ft-risk); }
.cnode small { color: var(--ft-text-2); font-size: 11px; }
.arrow { color: var(--ft-text-3); font-weight: 700; }
.clean-tip { font-size: 12.5px; color: var(--ft-text-3); padding: 8px 0; }

.gantt-head { display: grid; grid-template-columns: minmax(160px, 26%) 76px 128px minmax(180px, 1fr); gap: 8px; padding: 8px 12px; font-size: 11.5px; font-weight: 600; color: var(--ft-text-3); background: var(--ft-fill); border-bottom: 1px solid var(--card-border-subtle); }
.months { position: relative; height: 16px; }
.tick { position: absolute; top: 0; font-size: 11px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.phase { border-bottom: 1px solid var(--card-border-subtle); }
.phase:last-child { border-bottom: none; }
.phase > summary { display: grid; grid-template-columns: minmax(160px, 26%) 76px 128px minmax(180px, 1fr); align-items: center; gap: 8px; padding: 9px 12px; cursor: pointer; list-style: none; font-size: 13px; }
.phase > summary:hover { background: color-mix(in srgb, var(--ft-fill) 65%, transparent); }
.p-name { display: flex; align-items: center; gap: 6px; min-width: 0; }
.p-name::before { content: '▸'; font-size: 11px; color: var(--ft-text-3); }
.phase[open] > summary .p-name::before { content: '▾'; }
.p-name b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.p-name small { font-size: 11.5px; color: var(--ft-text-3); font-variant-numeric: tabular-nums; }
.p-dept { font-size: 12px; color: var(--ft-text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.p-gantt { position: relative; height: 18px; }
.g-grid { position: absolute; top: -9px; bottom: -9px; border-left: 1px solid var(--card-border-subtle); }
.g-today { position: absolute; top: -9px; bottom: -9px; width: 1.5px; background: var(--ft-primary); opacity: 0.55; }
.g-due { position: absolute; top: -9px; bottom: -9px; border-left: 1.5px dashed var(--ft-late); opacity: 0.6; }
.bar-plan { position: absolute; top: 3px; height: 12px; border-radius: 4px; background: var(--ft-fill); border: 1px solid var(--ft-border); }
.bar-real { position: absolute; top: 5px; height: 8px; border-radius: 4px; }

.state-pill { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 500; white-space: nowrap; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.state-pill.primary { background: var(--ft-primary-bg); color: var(--ft-primary-text); }
.state-pill.risk { background: var(--ft-risk-bg); color: var(--ft-risk-text); }
.state-pill.late { background: var(--ft-late-bg); color: var(--ft-late-text); }
.state-pill.done { background: var(--ft-done-bg); color: var(--ft-done-text); }
.state-pill.none { background: var(--ft-fill); color: var(--ft-text-2); }
.empty { text-align: center; margin-top: 24px; color: var(--ft-text-3); }

@media (max-width: 1120px) { .pipeline { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 900px) { .relay-grid, .relay-list.relay-cols { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 640px) { .pipeline { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 820px) {
  .gantt-head, .phase > summary { grid-template-columns: minmax(0, 1fr) auto; }
  .gantt-head > div:nth-child(2), .gantt-head > div:nth-child(4), .p-dept, .p-gantt { display: none; }
}
</style>
