<script setup lang="ts">
import type { ClientResponse } from '../utils/transport'
import { SITE_LIMIT, EVENT_TEXT, TEXT_LIMIT, CODE_LIMIT, MAX_BATCH, type ProjectAction } from '#shared/project-center'
type Row = ClientResponse<'/api/projects', 'GET'>['rows'][number]
const props = defineProps<{ row: Row; canPlan: boolean; today: string; busy: boolean }>()
const emit = defineEmits<{ save: [a: ProjectAction, file?: File] }>()
const profile = reactive({
  contract: props.row.contract || '',
  sales: props.row.sales || '',
  focus: props.row.focus || '',
  nextAction: props.row.nextAction || '',
})
const selected = ref<number[]>([])
const serial = ref('')
const form = reactive({ assemblyMonth: '', shipmentPlan: '', acceptancePlan: '', reason: '' })
const date = ref(props.today),
  note = ref(''),
  file = ref<File>()
const events = computed(() =>
  Object.entries(EVENT_TEXT).filter(([k]) =>
    k === 'departed'
      ? props.row.rights.ship
      : k === 'assembled' || k === 'tested'
        ? props.row.rights.production
        : props.row.rights.manage,
  ),
)
const event = ref<keyof typeof EVENT_TEXT>(events.value[0]?.[0] as keyof typeof EVENT_TEXT)
const page = ref(1)
const size = 20
const devices = computed(() =>
  Array.from({ length: Math.max(0, Math.min(size, props.row.quantity - (page.value - 1) * size)) }, (_, i) => {
    const n = i + 1 + (page.value - 1) * size
    return { n, u: props.row.units.find((u) => u.ordinal === n) }
  }),
)
watch(selected, (v) => {
  const u = props.row.units.find((u) => u.ordinal === v[0])
  if (v.length === 1) {
    serial.value = u?.serial || ''
    Object.assign(form, {
      assemblyMonth: u?.assemblyMonth || '',
      shipmentPlan: u?.shipmentPlan || '',
      acceptancePlan: u?.acceptancePlan || '',
    })
  }
})
function attach(e: Event) {
  file.value = (e.target as HTMLInputElement).files?.[0]
}
</script>
<template>
  <section>
    <details :open="!!row.focus">
      <summary>合同与重点关注 · {{ row.contract || '未录合同号' }} · {{ row.focus || '普通项目' }}</summary>
      <form @submit.prevent="emit('save', { type: 'PROFILE', ...profile, contract: profile.contract || null })">
        <label>合同编号<input v-model.trim="profile.contract" :maxlength="CODE_LIMIT" :disabled="!canPlan" /></label>
        <label>业务员<input v-model.trim="profile.sales" :maxlength="TEXT_LIMIT" :disabled="!canPlan" /></label>
        <label
          >重点关注原因<input v-model.trim="profile.focus" :maxlength="TEXT_LIMIT" :disabled="!canPlan" placeholder="清空后取消重点"
        /></label>
        <label>协调措施<input v-model.trim="profile.nextAction" :maxlength="TEXT_LIMIT" :disabled="!canPlan" /></label>
        <button v-if="canPlan" :disabled="busy">保存档案</button>
      </form>
    </details>
    <details v-if="row.nodes.length">
      <summary>总计划 · {{ row.nodes.length }} 个节点</summary>
      <p v-for="(node, i) in row.nodes" :key="i" :class="{ warning: node.late }">
        {{ node.name }}　基准 {{ node.baseline || '—' }}　计划 {{ node.planned }}　预计 {{ node.expected || '—' }}　实际
        {{ node.actual || '未报' }}
      </p>
    </details>
    <p v-if="row.quantityConflict" class="warning">工单数量已变化，存在超出合同数量的设备，请核对。</p>
    <p>
      勾选设备批量操作 · 已选 {{ selected.length }} 台 <button @click="selected = devices.map((d) => d.n)">本页全选</button>
      <button @click="selected = []">清空</button>
    </p>
    <div v-for="{ n, u } in devices" :key="n" class="device">
      <label
        ><input v-model="selected" type="checkbox" :value="n" :disabled="selected.length >= MAX_BATCH && !selected.includes(n)" />
        {{ n }} 号 · {{ u?.serial || '待编出厂编号' }}</label
      >
      <span>组装 {{ u?.assemblyMonth || '未排' }} / {{ u?.assembled || '未报' }}　调试 {{ u?.tested || '未报' }}</span>
      <span>离厂 {{ u?.shipmentPlan || '未排' }} / {{ u?.departed || '未报' }} {{ u?.batch }}</span>
      <span
        >验收 {{ u?.acceptancePlan || '未排' }} / {{ u?.accepted || '未报' }}
        <a v-if="u?.receipt" :href="'/api/files/' + u.receipt" target="_blank" rel="noopener">客户验收单</a></span
      >
      <span v-if="u?.siteNote">{{ u.siteNote }}</span>
    </div>
    <div v-if="row.quantity > size">
      <button :disabled="page === 1" @click="page--">上页</button> {{ page }} / {{ Math.ceil(row.quantity / size) }}
      <button :disabled="page * size >= row.quantity" @click="page++">下页</button>
    </div>
    <template v-if="selected.length">
      <form
        v-if="row.rights.ship && selected.length === 1"
        @submit.prevent="emit('save', { type: 'SERIAL', ordinal: Number(selected[0]), serial })"
      >
        <label>出厂编号<input v-model.trim="serial" required :maxlength="CODE_LIMIT" /></label
        ><button :disabled="busy">保存编号</button>
      </form>
      <details v-if="canPlan">
        <summary>编制组装、发货和验收计划</summary>
        <p>所选设备采用同一组日期，空白表示取消该项排期。领导批准后生效。</p>
        <form
          @submit.prevent="
            emit('save', {
              type: 'SCHEDULE',
              units: selected,
              assemblyMonth: form.assemblyMonth || null,
              shipmentPlan: form.shipmentPlan || null,
              acceptancePlan: form.acceptancePlan || null,
              reason: form.reason,
            })
          "
        >
          <label>组装月份<input v-model="form.assemblyMonth" type="month" /></label>
          <label>计划离厂<input v-model="form.shipmentPlan" type="date" /></label>
          <label>计划验收<input v-model="form.acceptancePlan" type="date" /></label>
          <label>安排依据或变更原因<input v-model.trim="form.reason" required :maxlength="TEXT_LIMIT" /></label>
          <button :disabled="busy">提交排产审批</button>
        </form>
      </details>
      <form
        v-if="events.length"
        @submit.prevent="emit('save', { type: 'EVENT', units: selected, event, date, note }, event === 'accepted' ? file : undefined)"
      >
        <label
          >实际节点<select v-model="event" @change="note = ''">
            <option v-for="[k, v] in events" :key="k" :value="k">{{ v }}</option>
          </select></label
        >
        <label>实际日期<input v-model="date" type="date" :max="today" required /></label>
        <label v-if="event === 'departed' || event === 'siteNote'"
          >{{ event === 'departed' ? '离厂批次 / 运输信息' : '现场进展或未验收原因'
          }}<input v-model.trim="note" :maxlength="event === 'siteNote' ? SITE_LIMIT : TEXT_LIMIT" required
        /></label>
        <label v-if="event === 'accepted'"
          >客户验收单<input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" required @change="attach"
        /></label>
        <button :disabled="busy">确认登记 {{ selected.length }} 台</button>
      </form></template
    >
  </section>
</template>
