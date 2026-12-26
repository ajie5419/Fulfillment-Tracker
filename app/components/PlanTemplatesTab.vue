<script setup lang="ts">
/**
 * 设置 →"总计划模板"（R14）：节点名称、顺序、责任部门、交期前天数；10-22 加阶段、工期、前置节点（按真实 MS Project 计划，多条线并行）、上级节点（子节点只一层）。项目部负责人、管理员可维护（接口也校验）。
 * 改模板不影响已经生成的总计划（生成时复制）。
 */
import type { BusinessDeptCode } from '#shared/business-depts'
import { BUSINESS_DEPT_OPTIONS } from '#shared/business-depts'

/** 编辑中的行：key 稳定（上下移动、删行时前置关系、上级跟着行走，不按位置错位）；preds、parent 存行 key，NONE = 没有前置 */
interface EditRow { key: number; name: string; dept: BusinessDeptCode; requiresProcess: boolean; completeOnPublish: boolean; daysBeforeDelivery: number; phase: string; durationDays: number | undefined; preds: number[]; parent: number | undefined }
const NONE = -1

const DEPTS = BUSINESS_DEPT_OPTIONS

const { data, refresh, pending } = await useApiFetch('/api/plan/templates', { default: () => [] })
type Tpl = NonNullable<typeof data.value>[number]
const send = clientRequest

const open = ref(false)
const saving = ref(false)
const editingId = ref<string | null>(null)
const form = reactive<{ name: string; description: string; nodes: EditRow[] }>({ name: '', description: '', nodes: [] })
let nextKey = 1
const blank = (from?: EditRow): EditRow => ({ key: nextKey++, name: '', dept: from?.dept ?? 'PROJECT', requiresProcess: from?.requiresProcess ?? true, completeOnPublish: false, daysBeforeDelivery: from?.daysBeforeDelivery ?? 0, phase: from?.phase ?? '', durationDays: undefined, preds: [], parent: undefined })

function edit(t: Tpl | null) {
  editingId.value = t?.id ?? null
  form.name = t?.name ?? ''
  form.description = t?.description ?? ''
  if (!t) form.nodes = [blank()]
  else {
    const keys = t.nodes.map(() => nextKey++)
    form.nodes = t.nodes.map((n, i) => ({
      key: keys[i] ?? nextKey++,
      name: n.name,
      dept: n.dept,
      requiresProcess: n.requiresProcess,
      completeOnPublish: n.completeOnPublish,
      daysBeforeDelivery: n.daysBeforeDelivery,
      phase: n.phase ?? '',
      durationDays: n.durationDays ?? undefined,
      preds: n.preds == null ? [] : n.preds.length ? n.preds.map((seq) => keys[seq - 1]).filter((k): k is number => k != null) : [NONE],
      parent: n.parent != null ? keys[n.parent - 1] : undefined,
    }))
  }
  open.value = true
}
const addRow = (i: number) => form.nodes.splice(i + 1, 0, blank(form.nodes[i]))
function removeRow(i: number) {
  const [gone] = form.nodes.splice(i, 1)
  if (!gone) return
  // 只等被删那一行的：改成"无前置"，不能变成空（空 = 默认等上一个，会凭空多出前置关系）
  for (const n of form.nodes) {
    // 上级被删了：变回一级节点
    if (n.parent === gone.key) n.parent = undefined
    if (!n.preds.includes(gone.key)) continue
    const rest = n.preds.filter((k) => k !== gone.key)
    n.preds = rest.length ? rest : [NONE]
  }
}
/** 前置下拉：其他行（按当前顺序号显示，不含自己的上级：上级要等子节点做完），外加"无前置" */
const predOptions = (row: EditRow) => [
  { value: NONE, label: '无前置' },
  ...form.nodes.filter((n) => n.key !== row.key && n.key !== row.parent).map((n) => ({ value: n.key, label: `#${form.nodes.indexOf(n) + 1} ${n.name || '（未命名）'}` })),
]
/** 上级下拉：排在前面的一级节点（子节点只有一层；自己有子节点时不能再挂到别人下面） */
const hasChildren = (row: EditRow) => form.nodes.some((n) => n.parent === row.key)
const parentOptions = (row: EditRow) =>
  form.nodes
    .slice(0, form.nodes.indexOf(row))
    .filter((n) => n.parent == null)
    .map((n) => ({ value: n.key, label: `#${form.nodes.indexOf(n) + 1} ${n.name || '（未命名）'}` }))
const parentRow = (row: EditRow) => (row.parent == null ? null : (form.nodes.find((n) => n.key === row.parent) ?? null))
/** 选了上级：前置里去掉上级 */
function onParent(row: EditRow, v: number | undefined) {
  row.parent = v
  if (v != null && row.preds.includes(v)) {
    const rest = row.preds.filter((k) => k !== v)
    row.preds = rest.length ? rest : [NONE]
  }
}
/** 选了"无前置"就只留它；选了别的就去掉"无前置" */
function onPreds(row: EditRow, v: number[]) {
  row.preds = v.at(-1) === NONE ? [NONE] : v.filter((k) => k !== NONE)
}
const phaseOptions = computed(() => [...new Set(form.nodes.map((n) => n.phase.trim()).filter(Boolean))].map((value) => ({ value })))
function move(i: number, d: -1 | 1) {
  const j = i + d
  if (j < 0 || j >= form.nodes.length) return
  const [x] = form.nodes.splice(i, 1)
  if (x) form.nodes.splice(j, 0, x)
}

async function save() {
  if (!form.name.trim()) return message.warning('请填写模板名称')
  if (!form.nodes.length) return message.warning('模板至少要有一个节点')
  if (form.nodes.some((n) => !n.name.trim())) return message.warning('请填写每个节点的名称')
  const pos0 = new Map(form.nodes.map((n, i) => [n.key, i]))
  const misplaced = form.nodes.find((n, i) => n.parent != null && (pos0.get(n.parent) ?? i) >= i)
  if (misplaced) return message.warning(`"${misplaced.name}"的上级要排在它前面，请调整顺序`)
  saving.value = true
  try {
    const pos = new Map(form.nodes.map((n, i) => [n.key, i + 1]))
    const nodes = form.nodes.map((n) => ({
      name: n.name,
      dept: n.dept,
      requiresProcess: n.requiresProcess,
      completeOnPublish: hasChildren(n) ? false : n.completeOnPublish,
      daysBeforeDelivery: n.daysBeforeDelivery,
      phase: n.phase.trim() || null,
      durationDays: n.durationDays || null,
      // 没选 = 默认上一个；"无前置" = []；其余换成当前顺序号
      preds: !n.preds.length ? null : n.preds[0] === NONE ? [] : n.preds.map((k) => pos.get(k)).filter((seq): seq is number => Boolean(seq)),
      parent: n.parent != null ? (pos.get(n.parent) ?? null) : null,
    }))
    const body = { name: form.name, description: form.description || null, nodes }
    if (editingId.value) await send(`/api/plan/templates/${editingId.value}`, { method: 'PUT', body })
    else await send('/api/plan/templates', { method: 'POST', body })
    message.success('已保存')
    open.value = false
    await refresh()
  } catch (e) {
    message.error(apiError(e))
  } finally {
    saving.value = false
  }
}

function remove(t: Tpl) {
  Modal.confirm({
    title: `删除模板"${t.name}"？`,
    content: '已经按这个模板生成的总计划不受影响',
    okType: 'danger',
    onOk: async () => {
      try {
        await send(`/api/plan/templates/${t.id}`, { method: 'DELETE' })
        message.success('已删除')
      } catch (e) {
        message.error(apiError(e))
      } finally {
        await refresh()
      }
    },
  })
}

const columns = [
  { title: '模板', key: 'name', width: 200 },
  { title: '节点（交期前天数 / 工期 / 前置）', key: 'nodes' },
  { title: '', key: 'ops', width: 130 },
]
</script>

<template>
  <div>
    <p class="muted">
      "项目计划"页"按模板生成"时，每个节点的计划日 = 工单交期 − 交期前天数；生成后可以逐个调整。改模板不影响已经生成的总计划。
    </p>
    <a-button type="primary" size="small" style="margin-bottom: 12px" @click="edit(null)">新建模板</a-button>
    <a-table :columns="columns" :data-source="data" :loading="pending" row-key="id" size="small" :pagination="false">
      <template #bodyCell="{ column, record }">
        <template v-if="column.key === 'name'">
          {{ record.name }}
          <div v-if="record.description" class="muted">{{ record.description }}</div>
        </template>
        <template v-else-if="column.key === 'nodes'">
          <template v-for="(n, i) in record.nodes" :key="n.seq">
            <div v-if="n.phase && n.phase !== record.nodes[i - 1]?.phase" class="phase">{{ n.phase }}</div>
            <a-tag class="node-tag" :class="{ child: n.parent }">
              <template v-if="n.parent">└ </template>{{ n.seq }}. {{ n.name }}（{{ n.deptText }}，交期前 {{ n.daysBeforeDelivery }} 天<template v-if="n.durationDays">，工期 {{ n.durationDays }} 天</template><template v-if="n.preds">，前置 {{ n.preds.length ? n.preds.map((p: number) => `#${p}`).join(' ') : '无' }}</template><template v-if="!n.requiresProcess">，不需工艺</template><template v-if="n.completeOnPublish">，发布即完成</template>）
            </a-tag>
          </template>
        </template>
        <template v-else-if="column.key === 'ops'">
          <a-space>
            <a-button size="small" @click="edit(record as Tpl)">编辑</a-button>
            <a-button size="small" danger @click="remove(record as Tpl)">删除</a-button>
          </a-space>
        </template>
      </template>
    </a-table>

    <a-modal v-model:open="open" :title="editingId ? '编辑总计划模板' : '新建总计划模板'" width="1120px" :confirm-loading="saving" @ok="save">
      <a-form layout="vertical">
        <a-form-item label="模板名称" required><a-input v-model:value="form.name" :maxlength="191" /></a-form-item>
        <a-form-item label="说明"><a-input v-model:value="form.description" :maxlength="500" /></a-form-item>
        <a-form-item>
          <template #label><span class="ft-title">节点（按顺序） <UiHelpTip label="模板工艺处理说明">勾选“需要工艺处理”的节点，其设计任务进入工艺工作台。生成计划时复制此设置；修改模板不会改变已有计划。</UiHelpTip></span></template>
          <p class="muted">
            完成日 = 交期 − 交期前天数（可以为负 = 交期后）；填了工期的，开始日 = 完成日 − 工期 + 1。前置不选 = 默认上一个节点（子节点默认没有前置）。
            选了上级的是子节点；上级是汇总行：生成计划时日期按子节点汇总（最早开始～最晚完成，上级自己填的天数、工期、前置不起作用），子节点都完成上级才算完成，阶段跟上级。
          </p>
          <div class="node-row head muted">
            <span class="seq">#</span><span style="width: 120px">阶段</span><span style="width: 130px">上级节点</span><span style="width: 150px">节点名称</span>
            <span style="width: 100px">责任部门</span><span style="width: 84px">交期前天数</span><span style="width: 72px">工期</span><span style="width: 180px">前置节点</span>
          </div>
          <div v-for="(n, i) in form.nodes" :key="n.key" class="node-row">
            <span class="seq">{{ i + 1 }}</span>
            <a-input v-if="parentRow(n)" :value="parentRow(n)?.phase" disabled title="子节点的阶段跟上级" style="width: 120px" aria-label="阶段（跟上级）" />
            <a-auto-complete v-else v-model:value="n.phase" :options="phaseOptions" placeholder="阶段" style="width: 120px" :maxlength="64" />
            <a-select
              :value="n.parent"
              :options="parentOptions(n)"
              allow-clear
              placeholder="一级节点"
              :disabled="hasChildren(n)"
              :title="hasChildren(n) ? '下面有子节点，不能再挂到别的节点下面' : ''"
              style="width: 130px"
              aria-label="上级节点"
              @change="(v: unknown) => onParent(n, v as number | undefined)"
            />
            <div class="node-name">
              <a-input v-model:value="n.name" placeholder="节点名称" :maxlength="191" />
              <a-checkbox v-model:checked="n.requiresProcess">需要工艺处理</a-checkbox>
              <a-checkbox v-if="!hasChildren(n)" v-model:checked="n.completeOnPublish">发布时自动完成</a-checkbox>
            </div>
            <a-select v-model:value="n.dept" :options="DEPTS" style="width: 100px" />
            <a-input-number v-model:value="n.daysBeforeDelivery" :min="-365" :max="2000" :precision="0" style="width: 84px" aria-label="交期前天数" />
            <a-input-number v-model:value="n.durationDays" :min="1" :max="2000" :precision="0" placeholder="天" style="width: 72px" aria-label="工期（天）" />
            <a-select
              :value="n.preds"
              mode="multiple"
              :options="predOptions(n)"
              option-filter-prop="label"
              :max-tag-count="2"
              :placeholder="n.parent != null ? '无' : '上一个'"
              style="width: 180px"
              aria-label="前置节点"
              @change="(v: unknown) => onPreds(n, v as number[])"
            />
            <a-button size="small" :disabled="i === 0" @click="move(i, -1)">↑</a-button>
            <a-button size="small" :disabled="i === form.nodes.length - 1" @click="move(i, 1)">↓</a-button>
            <a-button size="small" @click="addRow(i)">+</a-button>
            <a-button size="small" danger :disabled="form.nodes.length === 1" @click="removeRow(i)">−</a-button>
          </div>
        </a-form-item>
      </a-form>
    </a-modal>
  </div>
</template>

<style scoped>
.muted { color: var(--ft-text-2); font-size: 12px; }
.node-tag { margin-bottom: 4px; }
.node-tag.child { margin-left: 16px; }
.phase { font-size: 12px; font-weight: 600; color: var(--ft-text-2); margin: 4px 0 2px; }
.node-row.head { margin-bottom: 2px; flex-wrap: nowrap; }
.node-row { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; flex-wrap: wrap; }
.seq { width: 20px; text-align: right; color: var(--ft-text-3); }
.node-name { display: flex; flex-direction: column; gap: 4px; width: 150px; }
.node-name :deep(.ant-checkbox-wrapper) { font-size: 12px; }
</style>
