<script setup lang="ts">
import { FOLLOW_STATE_TEXT } from '#shared/follow-record'
import { FOLLOW_LABEL } from '#shared/board-follow'
import type { ClientResponse } from '../utils/transport'

type Row = ClientResponse<'/api/board-follow', 'GET'>['rows'][number]
const props = defineProps<{ row: Row; mobile?: boolean }>()
const route = useRoute()
const journal = (record: string) => ({ path: route.path, query: { ...route.query, view: 'journal', record, fromWeekly: route.query.view === 'weekly' ? '1' : undefined } })
const destination = computed(() => {
  const { target, project, id } = props.row
  if (target === 'issue') {
    return props.mobile
      ? { path: '/m/issues', query: { tab: 'all', workOrderNumber: project.id, id, returnTo: route.fullPath } }
      : { path: '/risks', query: { tab: 'issues', id, dept: '0', wo: project.id, returnTo: route.fullPath } }
  }
  return { path: props.mobile ? '/m/plan' : '/plan', query: { wo: project.id, node: target === 'node' ? id : undefined } }
})
</script>

<template>
  <div class="follow-content">
    <div class="headline">
      <NuxtLink :to="destination">{{ row.title }}</NuxtLink>
      <span v-if="row.delay" class="ft-text-late">{{ row.target === 'order' ? FOLLOW_LABEL.LATE : row.target === 'issue' ? '超期' : '自身晚' }} {{ row.delay }} 天</span>
    </div>
    <div class="context">
      <span v-if="row.target !== 'order' && row.project.name !== row.project.id">{{ row.project.name }}</span>
      <span v-if="mobile">{{ row.project.id }}</span><WoLink v-else :no="row.project.id" />
      <span v-if="row.dept">{{ row.dept.name }}</span>
      <span v-if="row.owners.length">{{ row.target === 'order' ? '项目经理 ' : '' }}{{ row.owners.map(o => o.name).join('、') }}</span>
      <span v-else>{{ row.target === 'order' ? '未指定项目经理' : '未指定负责人' }}</span>
    </div>
    <div class="context">
      <span>{{ row.kinds.map(k => FOLLOW_LABEL[k]).join(' · ') }}</span>
      <span v-if="row.date">{{ row.target === 'order' ? '合同交期' : row.target === 'issue' ? '要求解决' : '计划完成' }} {{ row.date }}</span>
      <span v-if="row.expected">预计 {{ row.expected }}</span>
      <span v-if="row.reason" class="ft-text-risk">{{ row.reason }}</span>
    </div>
    <div v-if="row.record || row.canFollow" class="context">
      <NuxtLink v-if="row.record" :to="journal(row.record.id)">
        {{ row.record.closed ? FOLLOW_STATE_TEXT.closed : FOLLOW_STATE_TEXT.open }} · 查看记录
        <span v-if="row.record.nextDay"> · 下次 {{ row.record.nextDay }}</span>
      </NuxtLink>
      <BoardFollowEditor v-else :subject="{ target: row.target, targetId: row.id, workOrderNumber: row.project.id, version: 0 }"
        @saved="navigateTo(journal($event))" />
    </div>
  </div>
</template>

<style scoped>
.follow-content { width: 100%; min-width: 0; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.headline, .context { display: flex; align-items: baseline; flex-wrap: wrap; gap: 2px 12px; line-height: 1.6; }
.headline { font-weight: 600; font-size: 14px; }
.context :deep(.editor) { width: 100%; }
.context a, .headline a { color: var(--ft-primary-text); }
.headline a:hover { text-decoration: underline; }
.context { margin-top: 3px; font-size: 13px; font-weight: 400; color: var(--ft-text-2); }
</style>
