<script setup lang="ts">
import { PURCHASE_PLAN_STATUS_TEXT, purchasePlanEditable } from '#shared/purchase-plans'
const route = useRoute()
const { data: me } = await useMe()
const id = computed(() => String(route.params.id))
const url = computed(() => `/api/purchase-plans/${id.value}` as const)
const { data: plan, error, pending, refresh } = await useApiFetch(url)
type Item = NonNullable<typeof plan.value>['items'][number]
const editable = computed(() => !!plan.value && !!me.value?.can.purchasePlan && purchasePlanEditable(plan.value.status))
// 动态明细路径的 PATCH / POST 共用表单；显式约束写请求，避免 Nitro 对联合路径进行递归推断。
const mutate = clientRequest
const busy = ref(false)
const headOpen = ref(false)
const itemOpen = ref(false)
const { data: master, error: masterError, refresh: refreshMaster } = await useMaster()
const buyers = computed(() => master.value.users.filter(u => u.businessDept === 'PURCHASE').map(u => ({ label: u.name, value: u.id })))
const selected = ref<string[]>([])
const buyer = ref<string>()
const allocations = ref<Array<{ batch: number; quantity: number; date: string }>>([])
const groups = computed(() => [...new Set(plan.value?.units?.map(u => u.planBatch).filter((n): n is number => n !== null))].sort((a,b) => a-b))
const requirement = (batch?: number) => (batch ? plan.value?.targets?.find(t => t.planBatch === batch) : plan.value?.targets?.[0])?.planDate.slice(0, 10)
function distribute() {
  const units = plan.value?.units ?? []
  const count = units.length
  let left = itemForm.quantity
  allocations.value = groups.value.map((batch,i) => {
    const quantity = i === groups.value.length - 1 ? left : Math.floor(itemForm.quantity * units.filter(u => u.planBatch === batch).length / count)
    left = Number((left - quantity).toFixed(3))
    return { batch, quantity, date: requirement(batch) ?? itemForm.needDate ?? '' }
  })
}
function printPlan() { window.print() }
watch(id, () => { selected.value = []; buyer.value = undefined })
const editingId = ref<string | null>(null)
const head = reactive({ title: '', category: '', planNodeId: null as string | null | undefined, note: '' })
const emptyItem = () => ({ standard: '', grade: '', material: '', brand: '', materialName: '', spec: '', quantity: 1, unit: '', needDate: undefined as string | undefined, partId: undefined as string | undefined, supplierName: '', note: '', sortOrder: 0 })
const itemForm = reactive(emptyItem())
const { data: parts, error: partError, refresh: refreshParts } = await useApiFetch('/api/parts', { query: computed(() => ({ workOrderNumber: plan.value?.workOrderNumber })), immediate: !!plan.value })
const conversionErrors = ref<{ itemId: string; error?: string }[]>([])
async function action(fn: () => Promise<unknown>) {
  busy.value = true
  try { await fn(); await refresh() } catch (err) { message.error(apiError(err)) } finally { busy.value = false }
}
function editHead() {
  if (!plan.value) return
  Object.assign(head, { title: plan.value.title, category: plan.value.category, planNodeId: plan.value.planNodeId, note: plan.value.note ?? '' }); headOpen.value = true
}
function editItem(item?: Item) {
  editingId.value = item?.id ?? null
  Object.assign(itemForm, item ? { standard: item.standard ?? '', grade: item.grade ?? '', material: item.material ?? '', brand: item.brand ?? '', materialName: item.materialName, spec: item.spec ?? '', quantity: item.quantity, unit: item.unit ?? '', needDate: item.needDate?.slice(0, 10) ?? undefined, partId: item.partId ?? undefined, supplierName: item.supplierName ?? '', note: item.note ?? '', sortOrder: item.sortOrder } : { ...emptyItem(), needDate: requirement(), sortOrder: plan.value?.items.length ?? 0 })
  allocations.value = item?.planBatch ? [{ batch: item.planBatch, quantity: item.quantity, date: requirement(item.planBatch) ?? itemForm.needDate ?? '' }] : []
  itemOpen.value = true
}
async function saveHead() { await action(async () => { await mutate(url.value, { method: 'PATCH', body: head }); headOpen.value = false }) }
async function saveItem() {
  if (allocations.value.length && (!allocations.value.some(x => x.quantity > 0) || allocations.value.some(x => x.quantity > 0 && !x.date))) return message.warning('请填写各批数量和需求日')
  await action(async () => { const body = { ...itemForm, allocations: allocations.value.filter(x => x.quantity > 0), needDate: itemForm.needDate ?? null, partId: itemForm.partId ?? null }; if (editingId.value) await mutate(`${url.value}/items/${editingId.value}`, { method: 'PATCH', body }); else await mutate(`${url.value}/items`, { method: 'POST', body }); itemOpen.value = false }) }
async function changeStatus(actionName: 'issue' | 'withdraw') {
  await action(async () => {
    const r = await mutate(`${url.value}/${actionName}`, { method: 'POST' })
    message.success(actionName === 'withdraw' ? '已撤回，可继续编辑后再下发；已转入的物料采购保留' : ('notified' in r && r.notified) ? `已下发，已通知 ${'notified' in r ? r.notified : 0} 位采购部负责人` : '已下发，但未设置采购部负责人，请到设置中指定')
  })
}
async function convert(itemId?: string) {
  await action(async () => {
    if (!buyer.value) return message.warning('请先选择采购员')
    const r = await mutate(`${url.value}/convert`, { method: 'POST', body: { buyerId: buyer.value, itemIds: itemId ? [itemId] : selected.value.length ? selected.value : undefined } })
    selected.value = []
    conversionErrors.value = r.results.filter(r => r.error)
    message.info(`成功转入 ${r.succeeded} 项，失败 ${r.failed} 项`)
  })
}
async function removeItem(itemId: string) { await action(() => mutate(`${url.value}/items/${itemId}`, { method: 'DELETE' })) }
const statusText = (item: Item) => !item.convertedLineId ? '未转入' : `已转物料采购 · ${{ OPEN: '待到货', ARRIVED: '已到货', CANCELLED: '已取消' }[item.convertedLine?.status ?? 'OPEN']}`
</script>
<template>
  <Teleport to="body">
    <section v-if="plan?.status === 'ISSUED'" class="plan-paper">
      <h2>{{ plan.title }} · {{ plan.workOrderNumber }}</h2>
      <p>控制号 {{ plan.id }}　V{{ plan.revision }}　下发 {{ plan.issuedAt?.slice(0,10) }}　{{ plan.note }}</p>
      <table><thead><tr><th>批次</th><th>物料 / 规格</th><th>标准 / 级别 / 材质 / 品牌</th><th>数量</th><th>需求日</th><th>备注</th></tr></thead>
      <tbody><tr v-for="i in plan.items" :key="i.id"><td>{{ i.planBatch || '共用' }}</td><td>{{ i.materialName }} {{ i.spec }}</td><td>{{ [i.standard,i.grade,i.material,i.brand].filter(Boolean).join(' / ') }}</td><td>{{ i.quantity }} {{ i.unit }}</td><td>{{ i.needDate?.slice(0,10) }}</td><td>{{ i.note }}</td></tr></tbody></table>
      <p>编制　　　　　　　　　审核　　　　　　　　　采购签收</p>
    </section>
  </Teleport>
  <div class="purchase-plans-page">
  <a-button style="margin-bottom: 16px" @click="navigateTo('/purchase-plans')">返回采购计划列表</a-button>
  <a-result v-if="error" status="error" title="采购计划加载失败"><template #extra><a-button @click="refresh()">重试</a-button></template></a-result>
  <a-spin v-else :spinning="pending">
    <template v-if="plan">
      <UiSectionCard :title="plan.title" :sub="`${plan.workOrderNumber} · ${plan.category || '未分类'} · ${plan.source === 'BOM_AUTO' ? 'BOM 自动带出' : '手工'}`">
        <template #extra><UiRefreshButton :loading="pending" @click="refresh()" /></template>
        <a-space wrap>
          <UiStatusTag :tone="plan.status === 'ISSUED' ? 'done' : 'none'">{{ PURCHASE_PLAN_STATUS_TEXT[plan.status] }}</UiStatusTag>
          <span>已转入 {{ plan.progress.converted }}/{{ plan.progress.total }}</span><span>已到货 {{ plan.progress.arrived }}/{{ plan.progress.total }}</span>
          <a-button v-if="editable" :disabled="busy" @click="editHead">编辑计划头</a-button>
          <a-popconfirm v-if="editable" title="确认下发？按项目部已发布的物料到货节点取需求日，共用物料取最早一批。未配置批次节点的旧计划沿用原规则。" @confirm="changeStatus('issue')"><a-button type="primary" :loading="busy">下发</a-button></a-popconfirm>
          <a-popconfirm v-if="plan.status === 'ISSUED' && me?.can.purchasePlan" title="撤回后可编辑，已经转入的物料采购保留，且不允许修改对应明细。" @confirm="changeStatus('withdraw')"><a-button :disabled="busy">撤回</a-button></a-popconfirm>
          <a-button v-if="plan.status === 'ISSUED'" @click="printPlan">打印采购计划 · V{{ plan.revision }}</a-button>
          <template v-if="plan.status === 'ISSUED' && me?.can.purchasePlanConvert">
            <a-alert v-if="masterError" type="error" message="人员加载失败"><template #action><a-button @click="refreshMaster()">重试</a-button></template></a-alert>
            <a-select v-else v-model:value="buyer" placeholder="选择采购员" style="width:160px" :options="buyers" />
            <a-button type="primary" :loading="busy" :disabled="!buyer || plan.progress.converted === plan.progress.total" @click="convert()">{{ selected.length ? '分配已选 ' + selected.length + ' 项' : '分配全部未分配项' }}</a-button>
          </template>
        </a-space>
        <div class="plan-meta muted">
          <span v-if="plan.planNode">节点：{{ plan.planNode.seq }}. {{ plan.planNode.name }}</span>
          <span>创建：{{ plan.createdBy }}</span>
          <span v-if="plan.issuedAt">下发：{{ plan.issuedAt.slice(0, 10) }}（{{ plan.issuedBy }}）</span>
        </div>
        <p v-if="plan.note" class="muted plan-note">{{ plan.note }}</p>
      </UiSectionCard>
      <UiSectionCard tray title="计划明细" style="margin-top: 16px">
        <template #extra><a-button v-if="editable" :disabled="busy" @click="editItem()">添加明细</a-button></template>
        <a-alert v-if="conversionErrors.length" type="error" message="以下明细转入失败，其余成功项已保留" style="margin-bottom: 12px"><template #description><p v-for="r in conversionErrors" :key="r.itemId">{{ plan.items.find(i => i.id === r.itemId)?.materialName ?? r.itemId }}：{{ r.error }}</p></template></a-alert>
        <div class="ft-well list">
          <UiListItem v-for="item in plan.items" :key="item.id" :tone="item.convertedLine?.status === 'ARRIVED' ? 'done' : 'none'">
            <template #title><a-checkbox v-if="plan.status === 'ISSUED' && me?.can.purchasePlanConvert && !item.convertedLineId" :checked="selected.includes(item.id)" @change="selected = selected.includes(item.id) ? selected.filter(i => i !== item.id) : [...selected, item.id]" /> {{ item.planBatch ? '第' + item.planBatch + '批 · ' : '' }}{{ item.materialName }} <span class="muted">{{ item.spec }}</span></template>
            <template #desc>
              <div>{{ item.quantity }} {{ item.unit }} · 需求日 {{ item.needDate?.slice(0, 10) || '待补齐' }}<template v-if="item.part?.name"> · 工件 {{ item.part.name }}</template><template v-if="item.supplierName"> · {{ item.supplierName }}</template></div>
              <div v-if="item.note">{{ item.note }}</div>
              <NuxtLink v-if="item.convertedLineId" :to="`/purchases?wo=${encodeURIComponent(plan.workOrderNumber)}&id=${item.convertedLineId}`">{{ statusText(item) }} {{ buyers.find(u => u.value === item.convertedLine?.buyerId)?.label }}</NuxtLink>
              <span v-else class="muted">未转入</span>
            </template>
            <template #extra><a-space wrap>
              <a-button v-if="editable && !item.convertedLineId" size="small" :disabled="busy" @click="editItem(item)">编辑</a-button>
              <a-popconfirm v-if="editable && !item.convertedLineId" title="删除这项明细？" @confirm="removeItem(item.id)"><a-button size="small" danger :disabled="busy">删除</a-button></a-popconfirm>
              <a-button v-if="plan.status === 'ISSUED' && me?.can.purchasePlanConvert && !item.convertedLineId" size="small" type="primary" :loading="busy" @click="convert(item.id)">分配此项</a-button>
            </a-space></template>
          </UiListItem>
          <p v-if="!plan.items.length" class="muted">暂无明细，请添加。</p>
        </div>
      </UiSectionCard>
    </template>
  </a-spin>
  <a-modal :open="headOpen" title="编辑采购计划" :confirm-loading="busy" @ok="saveHead" @cancel="headOpen = false">
    <a-form layout="vertical">
      <a-form-item label="标题" required><a-input v-model:value="head.title" :maxlength="191" /></a-form-item>
      <a-form-item label="类别"><a-input v-model:value="head.category" :maxlength="191" /></a-form-item>
      <a-form-item label="所属总计划节点"><PlanNodeSelect v-model:value="head.planNodeId" :work-order-number="plan?.workOrderNumber" /></a-form-item>
      <a-form-item label="备注"><a-textarea v-model:value="head.note" :maxlength="500" /></a-form-item>
    </a-form>
  </a-modal>
  <a-modal :open="itemOpen" :title="editingId ? '编辑明细' : '添加明细'" :confirm-loading="busy" @ok="saveItem" @cancel="itemOpen = false">
    <a-form layout="vertical">
      <a-form-item label="物料名称" required><a-input v-model:value="itemForm.materialName" :maxlength="191" /></a-form-item>
      <a-form-item label="规格型号"><a-input v-model:value="itemForm.spec" :maxlength="191" /></a-form-item>
      <a-space wrap><a-input v-model:value="itemForm.standard" placeholder="标准" /><a-input v-model:value="itemForm.grade" placeholder="级别" /><a-input v-model:value="itemForm.material" placeholder="材质" /><a-input v-model:value="itemForm.brand" placeholder="品牌" /></a-space>
      <a-form-item label="数量 / 单位" required><a-space><a-input-number v-model:value="itemForm.quantity" :min="0" :max="1e9" :precision="3" /><a-input v-model:value="itemForm.unit" placeholder="单位" :maxlength="20" /></a-space></a-form-item>
      <a-form-item v-if="!allocations.length" label="共用需求日"><span v-if="requirement()">{{ requirement() }} · 项目计划</span><UiDatePicker v-else v-model:value="itemForm.needDate" /></a-form-item>
      <a-form-item v-if="groups.length" label="分批后各批独立执行，合计应等于总需求">
        <a-button @click="distribute">按已分批设备台数分配</a-button>
        <div v-for="x in allocations" :key="x.batch">第 {{ x.batch }} 批 · {{ plan?.units.filter(u => u.planBatch === x.batch).map(u => u.serial || u.ordinal + '号').join('、') }}
          <a-input-number v-model:value="x.quantity" :min="0" :precision="3" /><span v-if="requirement(x.batch)"> {{ requirement(x.batch) }} · 项目计划</span><UiDatePicker v-else v-model:value="x.date" />
        </div>
      </a-form-item>
      <a-form-item label="工件（可空）"><a-alert v-if="partError" type="error" message="工件列表加载失败"><template #action><a-button size="small" @click="refreshParts()">重试</a-button></template></a-alert><a-select v-else v-model:value="itemForm.partId" allow-clear show-search option-filter-prop="label" :options="parts?.map(p => ({ value: p.id, label: p.drawingNo ? `${p.name}（${p.drawingNo}）` : p.name }))" /></a-form-item>
      <a-form-item label="供应商（手填）"><a-input v-model:value="itemForm.supplierName" :maxlength="191" /></a-form-item>
      <a-form-item label="排序（越小越靠前）"><a-input-number v-model:value="itemForm.sortOrder" :min="0" :max="100000" :precision="0" /></a-form-item>
      <a-form-item label="备注"><a-textarea v-model:value="itemForm.note" :maxlength="500" /></a-form-item>
    </a-form>
  </a-modal>
  </div>
</template>
<style scoped>
.plan-paper { display:none }
@media print {
  :global(body:has(.plan-paper) > #__nuxt) { display:none }
  .plan-paper { display:block }
  .plan-paper table { border-collapse:collapse; width:100%; font-size:10pt }
  .plan-paper tr { break-inside:avoid }
  .plan-paper td, .plan-paper th { border:1px solid currentColor; padding:4px; overflow-wrap:anywhere }
}
.muted { color: var(--ft-text-2); font-size: 13px; overflow-wrap: anywhere; }
.plan-meta { display: flex; flex-wrap: wrap; gap: 6px 16px; margin-top: 10px; font-variant-numeric: tabular-nums; }
.plan-note { margin: 6px 0 0; }
</style>
