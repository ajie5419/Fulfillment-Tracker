<script setup lang="ts">
/**
 * 采购执行阶段自由跳选浮层：
 * 分「签单前 / 生产发运 / 到货检验」三组展示 12 个阶段，支持自由跳选；
 * 选中「技术对接（TECH_ALIGNMENT）」时原地展开技术确认人选择，确认后自动反挂技术部待办。
 */
const props = defineProps<{
  row: PurchaseRow
  disabled?: boolean
  techUsers: { value: string; label: string }[]
}>()

const emit = defineEmits<{
  change: [payload: { stage: PurchaseStageKey; techOwnerId?: string | null }]
}>()

const open = ref(false)
const pickingTech = ref(false)
const selectedTechOwner = ref<string | undefined>(undefined)

watch(open, (v) => {
  if (v) {
    pickingTech.value = props.row.stage === 'TECH_ALIGNMENT'
    selectedTechOwner.value = props.row.techOwnerId ?? undefined
  }
})

function pickStage(stage: PurchaseStageKey) {
  if (props.row.qmsManaged && stage === 'SHIPPED') return message.info('请勾选物料，通过批量更新登记发货日和物流')
  if (props.row.qmsManaged && !(props.row.manualReconciliation && stage === 'QUALIFIED_STORED') && ['ARRIVED_UNINSPECTED','ARRIVED_INSPECTING','QUALIFIED_STORED','UNQUALIFIED_REWORK'].includes(stage)) return message.info('到货与检验由 QMS 更新')
  if (stage === 'TECH_ALIGNMENT') {
    pickingTech.value = true
    selectedTechOwner.value = props.row.techOwnerId ?? undefined
    return
  }
  open.value = false
  emit('change', { stage })
}

function submitTech() {
  open.value = false
  emit('change', { stage: 'TECH_ALIGNMENT', techOwnerId: selectedTechOwner.value ?? null })
}
</script>

<template>
  <a-popover v-if="!disabled" v-model:open="open" trigger="click" placement="bottomLeft" overlay-class-name="pur-stage-pop-wrap">
    <button type="button" class="stage-trigger" :class="`tone-${PURCHASE_STAGE_TONE[row.stage]}`">
      <span class="stage-dot" />
      <span>{{ row.stageText }}</span>
      <span class="stage-caret" aria-hidden="true">▾</span>
    </button>
    <template #content>
      <div class="stage-pop">
        <div v-for="g in PURCHASE_STAGE_GROUPS" :key="g.key" class="stage-group">
          <div class="stage-group-label">{{ g.label }}</div>
          <div class="stage-chips">
            <button
              v-for="s in g.stages"
              :key="s"
              type="button"
              class="stage-chip"
              :class="{
                active: (pickingTech ? 'TECH_ALIGNMENT' : row.stage) === s,
                done: s === 'QUALIFIED_STORED',
                fail: s === 'UNQUALIFIED_REWORK',
              }"
              @click="pickStage(s)"
            >{{ PURCHASE_STAGE_TEXT[s] }}</button>
          </div>
        </div>

        <div v-if="pickingTech" class="tech-box">
          <div class="tech-box-head">
            <strong>反挂技术部确认技术协议</strong>
            <span>自动推送待办给技术负责人，确认后推进至「合同签订」</span>
          </div>
          <div class="tech-box-row">
            <a-select
              v-model:value="selectedTechOwner"
              allow-clear
              show-search
              option-filter-prop="label"
              size="small"
              placeholder="默认技术部负责人"
              style="flex: 1"
              :options="techUsers"
            />
            <a-button size="small" type="primary" class="ft-btn-ink" @click="submitTech">确认推送</a-button>
          </div>
        </div>
      </div>
    </template>
  </a-popover>
  <span v-else class="stage-trigger readonly" :class="`tone-${PURCHASE_STAGE_TONE[row.stage]}`">
    <span class="stage-dot" />
    <span>{{ row.stageText }}</span>
  </span>
</template>

<style scoped>
.stage-trigger {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 9px;
  border-radius: 999px;
  border: 1px solid transparent;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: filter 0.15s ease;
}
.stage-trigger:hover:not(.readonly) { filter: brightness(0.96); }
.stage-trigger.readonly { cursor: default; }
.stage-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; flex-shrink: 0; }
.stage-caret { font-size: 10px; opacity: 0.65; }

.tone-none { background: var(--ft-none-bg); color: var(--ft-text-2); }
.tone-primary { background: var(--ft-primary-bg); color: var(--ft-primary-text); }
.tone-upstream { background: var(--ft-upstream-bg); color: var(--ft-upstream-text); }
.tone-risk { background: var(--ft-risk-bg); color: var(--ft-risk-text); }
.tone-indigo { background: var(--ft-indigo-bg); color: var(--ft-indigo-text); }
.tone-done { background: var(--ft-done-bg); color: var(--ft-done-text); }
.tone-late { background: var(--ft-late-bg); color: var(--ft-late-text); }

.stage-pop {
  width: 360px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.stage-group-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--ft-text-2);
  margin-bottom: 6px;
}

.stage-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.stage-chip {
  padding: 4px 10px;
  border-radius: 8px;
  border: 1px solid var(--ft-border);
  background: var(--ft-tray-bg);
  color: var(--ft-text);
  font-size: 12px;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}
.stage-chip:hover { border-color: var(--ft-border-hover); background: var(--ft-card-bg); }
.stage-chip.active {
  background: var(--btn-ink-surface);
  border-color: var(--btn-ink-surface);
  color: var(--ft-card-bg);
  font-weight: 600;
}
.stage-chip.done:not(.active) { background: var(--ft-done-bg); color: var(--ft-done-text); border-color: transparent; }
.stage-chip.fail:not(.active) { background: var(--ft-late-bg); color: var(--ft-late-text); border-color: transparent; }

.tech-box {
  padding: 10px 12px;
  border-radius: var(--card-radius-inner);
  background: var(--ft-upstream-bg);
  border: 1px solid var(--ft-border);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.tech-box-head {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 11.5px;
  color: var(--ft-upstream-text);
}
.tech-box-head strong { font-size: 12px; }

.tech-box-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
</style>
