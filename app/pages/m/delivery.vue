<script setup lang="ts">
import { SYNC_PENDING } from '#shared/lifecycle'
import type { ClientResponse } from '../../utils/transport'
import { PROJECT_STATUS, PROJECT_STATUS_TONE, type ProjectAction, projectBody } from '#shared/project-center'
import { todayDay } from '#shared/dates'

definePageMeta({ layout: 'mobile' })
useHead({ title: '发货与验收' })

type Board = ClientResponse<'/api/projects', 'GET'>
type Row = Board['rows'][number]

const { data, pending, error, refresh } = await useApiFetch<Board>('/api/projects', { key: 'm-delivery-board' })
const route = useRoute()
const targetWo = computed(() => typeof route.query.wo === 'string' ? route.query.wo : '')
const search = ref(targetWo.value)
const activeWo = ref<string | null>(targetWo.value || null)
watch(targetWo, wo => { search.value = wo; activeWo.value = wo || null })
const busy = ref(false)

const rows = computed(() => data.value?.rows ?? [])
const filtered = computed(() => {
  const q = search.value.trim().toLowerCase()
  if (!q) return rows.value
  return rows.value.filter((r) => [r.wo, r.name, r.customer, r.contract].join(' ').toLowerCase().includes(q))
})
const selectedRow = computed(() => rows.value.find((r) => r.wo === activeWo.value) ?? null)

const toneOf = PROJECT_STATUS_TONE

async function save(row: Row, action: ProjectAction, file?: File) {
  if (busy.value) return
  busy.value = true
  try {
    const nextAction = { ...action }
    if (nextAction.type === 'EVENT' && nextAction.event === 'accepted') {
      if (!file) throw new Error('请选择客户验收单')
      const fd = new FormData()
      fd.append('file', file)
      const uploaded = await clientRequest('/api/uploads', { method: 'POST', query: { kind: 'attachment' }, body: fd })
      nextAction.receipt = uploaded[0]?.id
    } else if (nextAction.type === 'DEVICE_RECORD' && file) {
      const fd = new FormData()
      fd.append('file', file)
      const uploaded = await clientRequest('/api/uploads', { method: 'POST', query: { kind: 'attachment' }, body: fd })
      nextAction.fileId = uploaded[0]?.id
    }
    const body = { workOrderNumber: row.wo, version: row.version, action: nextAction }
    const parsed = projectBody.safeParse(body)
    if (!parsed.success) throw new Error(parsed.error.issues.map((i) => i.message).join('，'))
    const result = await clientRequest('/api/projects', { method: 'POST', body })
    showSuccessToast(result.syncPending ? SYNC_PENDING : '已保存')
    await refresh()
  } catch (e) {
    showFailToast(apiError(e))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="m-delivery">
    <van-nav-bar title="发货与验收" left-arrow right-text="刷新" @click-left="navigateTo('/m')" @click-right="refresh()" />
    <van-search v-model="search" placeholder="搜工单号、设备、客户、合同号" />

    <van-loading v-if="pending" class="m-center" />
    <van-empty v-else-if="error" image="error" description="发货验收数据加载失败" image-size="80">
      <van-button size="small" type="primary" @click="refresh()">重试</van-button>
    </van-empty>
    <van-empty v-else-if="!filtered.length" description="暂无工单记录" image-size="80" />

    <div v-else class="m-list">
      <MCard v-for="r in filtered.slice(0, 50)" :key="r.wo" :tone="toneOf[r.status]" @click="activeWo = activeWo === r.wo ? null : r.wo">
        <div class="m-row">
          <strong>{{ r.wo }}</strong>
          <UiStatusTag :tone="toneOf[r.status]">{{ PROJECT_STATUS[r.status] }}</UiStatusTag>
        </div>
        <div class="m-title">{{ r.name || r.customer }} · {{ r.quantity }} 台</div>
        <div class="m-meta">
          <span>交期 {{ r.due }}</span>
          <span>组装 {{ r.assembled }}/{{ r.quantity }}</span>
          <span>离厂 {{ r.shipped }}/{{ r.quantity }}</span>
          <span>验收 {{ r.accepted }}/{{ r.quantity }}</span>
        </div>
        <div v-if="activeWo === r.wo" class="m-units-wrap" @click.stop>
          <ProjectUnits
            :key="r.wo + ':' + r.version"
            :row="r"
            :can-plan="!!data?.canPlan"
            :today="data?.today ?? todayDay()"
            :busy="busy"
            @save="(a, file) => save(r, a, file)"
            @escalate="() => navigateTo(`/m/issue-new?wo=${encodeURIComponent(r.wo)}`)"
          />
        </div>
      </MCard>
    </div>
  </div>
</template>

<style scoped>
.m-delivery { padding-bottom: 24px; font-variant-numeric: tabular-nums; }
.m-units-wrap { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--ft-border); }
</style>
