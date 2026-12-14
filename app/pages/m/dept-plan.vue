<script setup lang="ts">
import { NODE_STATE_TEXT } from '#shared/status'
import { showNodeDelay } from '#shared/plan'
import { isUnsplitDeptNode, splitTimeText, SPLIT_REASON_LIMIT } from '#shared/plan-split'
import { CONFIRM_TONE } from '~/utils/plan-status'

/**
 * 手机：部门计划（zhao 10-23）。和电脑端 /dept-plan 同一个接口：本部门在已发布项目计划里负责的节点，
 *   待接收：接收 / 退回（写原因）；执行中：看分解的任务、新增任务（名称 / 责任人 / 计划完成日）、任务负责人标完成。
 * 新建设计任务 / 采购行 / 装配节点、关联工序请到电脑端"部门计划"。?node= 定位节点（接收待办、提醒跳过来）。
 */
import { emptyDeptPlan, useDeptPlanFilter, type DeptPlanNode, type DeptPlanView } from '~/composables/useDeptPlanFilter'
type PlanTask = DeptPlanNode['tasks'][number]

definePageMeta({ layout: 'mobile' })
const route = useRoute()
const router = useRouter()
const q = (k: string) => (typeof route.query[k] === 'string' ? (route.query[k] as string) : undefined)
const dept = computed(() => q('dept'))
const focusId = computed(() => q('node'))

const { data, pending, error, refresh } = await useApiFetch<DeptPlanView>('/api/plan/dept', {
  query: computed(() => ({ dept: dept.value, node: focusId.value })),
  default: emptyDeptPlan,
})

const { tab, groups, conflicts, nodeLabels, locate, highlighted, emptyText, toggleUnsplit } = useDeptPlanFilter(data, true)
const mobileTab = computed({
  get: () => tab.value === 'unsplit' ? 'active' : tab.value,
  set: (value: DeptPlanNode['tab']) => { tab.value = value },
})
const cards = computed(() =>
  groups.value.flatMap(g => g.shown.map(node => ({ node, wo: g.workOrder.workOrderNumber, project: g.workOrder.projectName ?? g.workOrder.customerName }))),
)

// 部门切换（领导、项目部负责人、管理员）
const showDept = ref(false)
const deptColumns = computed(() => data.value.deptOptions.map((d) => ({ text: d.label, value: d.value })))
function onDept({ selectedValues }: { selectedValues: string[] }) {
  showDept.value = false
  router.replace({ query: { dept: selectedValues[0] } })
}

const busy = ref(false)
const send = clientRequest
async function run(fn: () => Promise<unknown>, ok: string) {
  busy.value = true
  try {
    await fn()
    showSuccessToast(ok)
    return true
  } catch (e) {
    showFailToast(apiError(e))
    return false
  } finally {
    busy.value = false
    // 接收/退回会关掉接收待办，菜单上的待接收数也要跟着刷新
    await Promise.all([refresh(), refreshReminders()])
  }
}
const accept = (n: DeptPlanNode) => run(() => send(`/api/plan/nodes/${n.id}/confirm`, { method: 'POST', body: {} }), '已接收，到"执行中"分解任务')

// 退回
const rejectNode = ref<DeptPlanNode | null>(null)
const rejectText = ref('')
function askReject(n: DeptPlanNode) {
  rejectNode.value = n
  rejectText.value = ''
}
async function submitReject() {
  const n = rejectNode.value
  if (!n) return
  if (!rejectText.value.trim()) return showFailToast('请写退回原因')
  if (await run(() => send(`/api/plan/nodes/${n.id}/reject`, { method: 'POST', body: { reason: rejectText.value } }), '已退回，项目经理会收到提醒')) rejectNode.value = null
}

// 新增任务
const { data: master } = await useMaster()
const taskNode = ref<DeptPlanNode | null>(null)
const splitOverdue = ref(false)
const taskForm = reactive({ splitReason: '', name: '', ownerId: '', planDate: '' })
const showOwner = ref(false)
const showDate = ref(false)
function openTask(n: DeptPlanNode) {
  taskNode.value = n
  splitOverdue.value = !!n.splitDeadline && Date.now() >= Date.parse(n.splitDeadline)
  Object.assign(taskForm, { splitReason: '', name: '', ownerId: '', planDate: n.planDate })
}
const ownerColumns = computed(() =>
  [...master.value.users]
    .sort((a, b) => Number(b.businessDept === taskNode.value?.dept) - Number(a.businessDept === taskNode.value?.dept))
    .map((u) => ({ text: `${u.name}（${u.department}）`, value: u.id })),
)
const ownerName = computed(() => master.value.users.find((u) => u.id === taskForm.ownerId)?.name ?? '')
function onOwner({ selectedValues }: { selectedValues: string[] }) {
  taskForm.ownerId = selectedValues[0] ?? ''
  showOwner.value = false
}
function onDate({ selectedValues }: { selectedValues: string[] }) {
  taskForm.planDate = selectedValues.join('-')
  showDate.value = false
}
const minDate = new Date(new Date().getFullYear() - 1, 0, 1)
const maxDate = new Date(new Date().getFullYear() + 3, 11, 31)
const taskLate = computed(() => !!taskNode.value && taskForm.planDate > taskNode.value.planDate)
async function saveTask() {
  const n = taskNode.value
  if (!n) return
  if (n.splitDeadline && Date.now() >= Date.parse(n.splitDeadline)) {
    splitOverdue.value = true
    if (!taskForm.splitReason.trim()) return showFailToast('已过分解截止时间，请填写追加原因')
  }
  if (!taskForm.name.trim()) return showFailToast('请填写任务名称')
  if (!taskForm.ownerId) return showFailToast('请选择责任人')
  if (await run(() => send(`/api/plan/nodes/${n.id}/tasks`, { method: 'POST', body: { name: taskForm.name, ownerId: taskForm.ownerId, planDate: taskForm.planDate, note: null, splitReason: taskForm.splitReason || undefined } }), '已新增，责任人会收到待办')) taskNode.value = null
}
/** 不传完成日，由服务端按工厂时区的今天记 */
const doneTask = (t: PlanTask) => run(() => send(`/api/plan/tasks/${t.id}/complete`, { method: 'POST', body: {} }), '已完成')

const CONFIRM_TYPE = { PENDING: 'warning', CONFIRMED: 'success', REJECTED: 'danger' } as const
const toneOf = (n: DeptPlanNode) => (n.done ? 'done' : n.dateConflict ? 'risk' : showNodeDelay(n) ? 'late' : n.confirmStatus ? CONFIRM_TONE[n.confirmStatus] : 'none')
const md = (d: string | null) => (d ? d.slice(5) : '')
</script>

<template>
  <div>
    <van-nav-bar :title="`部门计划${data.deptText ? ` · ${data.deptText}` : ''}`" left-arrow @click-left="navigateTo('/m')">
      <template v-if="data.deptOptions.length > 1" #right><span class="link" role="button" @click="showDept = true">换部门</span></template>
    </van-nav-bar>
    <van-tabs v-if="!pending && !error" v-model:active="mobileTab">
      <van-tab :title="`已退回（${data.summary.returned}）`" name="returned" />
      <van-tab :title="`待接收${data.summary.pending ? `（${data.summary.pending}）` : ''}`" name="pending" />
      <van-tab :title="`执行中${data.summary.active ? `（${data.summary.active}）` : ''}`" name="active" />
      <van-tab title="已完成" name="done" />
    </van-tabs>
    <div v-if="!pending && !error && mobileTab === 'active' && (tab === 'unsplit' || data.summary.unsplit || data.summary.overdueTasks)" class="m-hint split-filter" :class="tab === 'unsplit' ? 'info' : 'late'">
      <template v-if="tab === 'unsplit'">
        <span>已接收未分解 {{ data.summary.unsplit }} 个节点</span>
        <van-button size="small" plain type="primary" @click="toggleUnsplit">查看全部执行中</van-button>
      </template>
      <template v-else>
        <van-button v-if="data.summary.unsplit" size="small" plain type="primary" @click="toggleUnsplit">只看未分解（{{ data.summary.unsplit }}）</van-button>
        <span v-if="data.summary.overdueTasks">任务逾期 {{ data.summary.overdueTasks }} 项</span>
      </template>
    </div>
    <van-loading v-if="pending" class="m-center" />
    <van-empty v-else-if="error" image="error" :description="apiError(error)">
      <van-button size="small" type="primary" @click="refresh()">重试</van-button>
    </van-empty>
    <van-empty v-else-if="!data.deptOptions.length" description="你还没有对应的业务部门，请管理员在设置里配置部门对照" image-size="80" />
    <van-empty v-else-if="!cards.length" :description="emptyText" image-size="80" />
    <div v-else class="m-list">
      <PlanDateConflicts :key="tab" :conflicts="conflicts" :node-labels="nodeLabels" published @locate="locate" />
      <MCard v-for="c in cards" :id="`m-node-${c.node.id}`" :key="c.node.id" :tone="toneOf(c.node)" :class="{ focus: c.node.id === highlighted }">
        <div class="m-title name">{{ c.node.code }} {{ c.node.name }}</div>
        <div class="m-row">
          <van-tag v-if="c.node.dateConflict" type="warning">{{ NODE_STATE_TEXT.REVIEW }}</van-tag>
          <van-tag v-if="c.node.done" type="success">已完成</van-tag>
          <van-tag v-else-if="c.node.confirmStatus" :type="CONFIRM_TYPE[c.node.confirmStatus]">{{ c.node.confirmText }}</van-tag>
          <span class="wo">{{ c.wo }} {{ c.project ?? '' }}</span>
        </div>
        <div v-if="c.node.splitDeadline" class="m-muted small">分解截止 {{ splitTimeText(c.node.splitDeadline) }}</div>
        <div v-if="c.node.parentName" class="m-desc">{{ c.node.parentName }} 下</div>
        <div class="m-meta">
          <span>计划 {{ c.node.startDate && c.node.startDate !== c.node.planDate ? `${md(c.node.startDate)} ~ ` : '' }}{{ md(c.node.planDate) }}</span>
          <span v-if="showNodeDelay(c.node)" class="m-text-late">预计 {{ md(c.node.expectedDate) }}，晚 {{ c.node.delayDays }} 天</span>
          <span v-if="c.node.done">完成 {{ md(c.node.actualDate) }}</span>
        </div>
        <div v-if="c.node.confirmStatus === 'REJECTED' && c.node.rejectReason" class="m-desc m-text-late">退回：{{ c.node.rejectReason }}</div>

        <!-- 分解的任务 -->
        <div v-if="c.node.tab !== 'pending'" class="tasks">
          <div v-if="isUnsplitDeptNode(c.node)" class="m-muted small">待分解任务</div>
          <div v-for="t in c.node.tasks" :key="`${t.kind}:${t.id}`" class="task">
            <div class="task-main">
              <div>{{ t.name }}<span class="m-muted small">　{{ t.kind === 'task' ? (t.ownerName ?? '') : t.kindText }}</span></div>
              <div v-if="t.excluded" class="m-muted small">{{ t.statusText }}</div>
              <div v-else class="small" :class="{ 'm-text-late': (t.overdue || t.lateForNode) && !t.done }">
                {{ t.done ? `完成 ${md(t.doneDate)}` : `计划 ${md(t.planDate) || '未填'}` }}<template v-if="t.overdue && !t.done"> · 逾期</template><template v-else-if="t.lateForNode && !t.done"> · 晚于节点</template>
              </div>
            </div>
            <van-button v-if="t.canDone && !t.done" size="mini" type="primary" plain :loading="busy" @click="doneTask(t)">完成</van-button>
          </div>
        </div>

        <div class="m-foot-row">
          <span class="m-spacer" />
          <template v-if="c.node.tab === 'pending' && c.node.canConfirm">
            <van-button v-if="c.node.confirmStatus === 'PENDING'" size="small" :disabled="busy" @click="askReject(c.node)">退回</van-button>
            <van-button size="small" type="primary" :loading="busy" @click="accept(c.node)">{{ c.node.confirmStatus === 'REJECTED' ? '改为接收' : '接收' }}</van-button>
          </template>
          <span v-else-if="c.node.tab === 'pending'" class="m-muted small">等部门负责人接收</span>
          <van-button v-if="c.node.tab === 'active' && c.node.canSplit" size="small" type="primary" plain @click="openTask(c.node)">新增任务</van-button>
        </div>
      </MCard>
    </div>
    <p class="m-foot">新建设计任务、物料采购、装配节点和关联工序请到电脑端“部门计划”。</p>

    <van-popup v-model:show="showDept" position="bottom" round>
      <van-picker title="部门" :columns="deptColumns" :model-value="data.dept ? [data.dept] : []" @confirm="onDept" @cancel="showDept = false" />
    </van-popup>

    <van-dialog :show="!!rejectNode" :title="`退回：${rejectNode?.code ?? ''} ${rejectNode?.name ?? ''}`" show-cancel-button :before-close="(a: string) => (a === 'confirm' ? (submitReject(), false) : ((rejectNode = null), true))">
      <van-field v-model="rejectText" type="textarea" rows="3" maxlength="500" placeholder="做不到的原因（项目经理会收到提醒）" />
    </van-dialog>

    <van-popup :show="!!taskNode" position="bottom" round closeable @update:show="(v: boolean) => { if (!v) taskNode = null }">
      <div class="m-section">分解：{{ taskNode?.code }} {{ taskNode?.name }}</div>
      <van-cell-group inset>
        <van-field v-if="splitOverdue" v-model="taskForm.splitReason" label="追加原因" required type="textarea" :maxlength="SPLIT_REASON_LIMIT" />
        <van-field v-model="taskForm.name" label="任务名称" maxlength="191" placeholder="如：坡口加工" />
        <van-cell title="责任人" :value="ownerName || '请选择'" is-link @click="showOwner = true" />
        <van-cell title="计划完成日" :value="taskForm.planDate" is-link @click="showDate = true" />
      </van-cell-group>
      <div v-if="taskLate" class="m-hint late">晚于节点计划日 {{ taskNode?.planDate }}，可以保存，项目计划里会标红</div>
      <div class="m-submit"><van-button type="primary" block round :loading="busy" @click="saveTask">保存</van-button></div>
    </van-popup>
    <van-popup v-model:show="showOwner" position="bottom" round>
      <van-picker title="责任人" :columns="ownerColumns" :model-value="taskForm.ownerId ? [taskForm.ownerId] : []" @confirm="onOwner" @cancel="showOwner = false" />
    </van-popup>
    <van-popup v-model:show="showDate" position="bottom" round>
      <van-date-picker title="计划完成日" :model-value="taskForm.planDate.split('-')" :min-date="minDate" :max-date="maxDate" @confirm="onDate" @cancel="showDate = false" />
    </van-popup>
  </div>
</template>

<style scoped>
.wo { font-size: 13px; color: var(--ft-text-2); font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.name { margin-bottom: 6px; overflow-wrap: anywhere; }
.split-filter { align-items: center; justify-content: space-between; flex-wrap: wrap; }
.small { font-size: 12px; }
.link { color: var(--ft-primary); }
.focus { border-color: var(--ft-risk); }
.tasks { margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--ft-border); display: flex; flex-direction: column; gap: 6px; }
.task { display: flex; align-items: center; gap: 8px; }
.task-main { flex: 1; min-width: 0; }
</style>
