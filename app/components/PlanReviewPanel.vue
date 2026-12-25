<script setup lang="ts">
import { SYNC_PENDING } from '#shared/lifecycle'
import type { ClientResponse } from '../utils/transport'
import { TEXT_LIMIT } from '#shared/project-center'

type Board = ClientResponse<'/api/projects', 'GET'>
type ReviewItem = Board['reviews'][number]

const { data, pending, error, refresh } = await useApiFetch<Board>('/api/projects', { key: 'plan-review-board' })

const stateFilter = ref<'ALL' | 'PENDING' | 'DONE'>('PENDING')
const search = ref('')
const busy = ref(false)
const comments = reactive<Record<string, string>>({})

const allReviews = computed(() => data.value?.reviews ?? [])
const pendingCount = computed(() => allReviews.value.filter((r) => r.pending).length)
const approvedCount = computed(() => allReviews.value.filter((r) => !r.pending && r.state === '已批准').length)
const returnedCount = computed(() => allReviews.value.filter((r) => !r.pending && r.state === '已退回').length)

const visibleReviews = computed(() => {
  const q = search.value.trim().toLowerCase()
  return allReviews.value
    .filter((r) => {
      if (stateFilter.value === 'PENDING' && !r.pending) return false
      if (stateFilter.value === 'DONE' && r.pending) return false
      if (!q) return true
      return [r.wo, r.label, r.detail, r.author].join(' ').toLowerCase().includes(q)
    })
    .sort((a, b) => Number(b.pending) - Number(a.pending))
})

const stat = (n: number) => (pending.value || error.value ? '—' : n)

async function decide(item: ReviewItem, approve: boolean) {
  if (busy.value) return
  const comment = (comments[item.id] ?? '').trim()
  if (!approve && !comment) return message.warning('退回时请填写审批意见')
  const row = data.value?.rows.find((r) => r.wo === item.wo)
  if (!row) return message.error('工单记录不可用，请刷新')
  busy.value = true
  try {
    const result = await clientRequest('/api/projects', {
      method: 'POST',
      body: {
        workOrderNumber: row.wo,
        version: row.version,
        action: { type: 'REVIEW', id: item.id, approve, comment },
      },
    })
    message.success(result.syncPending ? SYNC_PENDING : approve ? '已批准并正式执行' : '已退回给编制人修改')
    comments[item.id] = ''
    await refresh()
  } catch (e) {
    message.error(apiError(e))
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="review-wrap">
    <div class="ft-stats cols-3">
      <UiStatCard label="待领导审批" :value="stat(pendingCount)" unit="项" tone="risk" clickable :active="stateFilter === 'PENDING'" @click="stateFilter = 'PENDING'" />
      <UiStatCard label="已批准执行" :value="stat(approvedCount)" unit="项" tone="done" clickable :active="stateFilter === 'DONE'" @click="stateFilter = 'DONE'" />
      <UiStatCard label="已退回修改" :value="stat(returnedCount)" unit="项" clickable :active="stateFilter === 'ALL'" @click="stateFilter = 'ALL'" />
    </div>

    <a-result v-if="error && !pending" status="error" title="计划审批记录加载失败" :sub-title="apiError(error)">
      <template #extra><a-button type="primary" @click="refresh()">重试</a-button></template>
    </a-result>

    <UiSectionCard v-else title="计划审批与版本记录" sub="变更审批期间原已发布计划继续执行，批准后正式生效并自动下发部门待办。">
      <template #extra>
        <div class="rev-tools">
          <a-segmented
            v-model:value="stateFilter"
            size="small"
            :options="[
              { value: 'PENDING', label: `待审批 ${stat(pendingCount)}` },
              { value: 'DONE', label: '已处理' },
              { value: 'ALL', label: '全部' },
            ]"
          />
          <a-input-search v-model:value="search" allow-clear placeholder="搜工单号、内容、提交人" size="small" style="width: 220px" />
          <UiRefreshButton @click="refresh()" />
        </div>
      </template>

      <a-spin :spinning="pending">
        <div v-if="!pending && !visibleReviews.length" class="empty-box">
          <a-empty :description="stateFilter === 'PENDING' ? '当前没有待审批的计划版本' : '暂无审批记录'" />
        </div>
        <UiListItem v-for="r in visibleReviews" :key="r.id" :tone="r.pending ? 'risk' : 'none'">
          <template #title>
            <WoLink :no="r.wo" />
            <strong>{{ r.label }}</strong>
            <UiStatusTag :tone="r.pending ? 'risk' : r.state === '已批准' ? 'done' : 'none'">{{ r.state }}</UiStatusTag>
          </template>
          <template #desc>
            <div class="rev-detail">{{ r.detail }}</div>
            <div class="rev-meta">
              {{ r.author }} 提交于 {{ new Date(r.submitted).toLocaleString() }}
              <template v-if="r.approver"> · {{ r.approver }} 处理{{ r.comment ? `：${r.comment}` : '' }}</template>
            </div>
            <div v-if="r.actionable" class="rev-actions">
              <a-input v-model:value="comments[r.id]" :maxlength="TEXT_LIMIT" size="small" placeholder="审批意见（退回必填）" style="max-width: 340px" />
              <a-button size="small" :disabled="busy" @click="decide(r, false)">退回</a-button>
              <a-button size="small" type="primary" class="ft-btn-ink" :loading="busy" @click="decide(r, true)">批准并执行</a-button>
            </div>
          </template>
          <template #extra>
            <NuxtLink :to="{ path: '/plan', query: { wo: r.wo } }"><a-button size="small">核对总计划</a-button></NuxtLink>
          </template>
        </UiListItem>
      </a-spin>
    </UiSectionCard>
  </div>
</template>

<style scoped>
.review-wrap { display: flex; flex-direction: column; gap: 16px; font-variant-numeric: tabular-nums; }
.rev-tools { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.rev-detail { color: var(--ft-text); font-size: 13px; margin-bottom: 4px; }
.rev-meta { font-size: 12px; color: var(--ft-text-3); }
.rev-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px; }
.empty-box { padding: 32px 16px; }
</style>
