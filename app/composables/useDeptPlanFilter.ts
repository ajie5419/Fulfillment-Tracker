import { computed, nextTick, ref, watch, type Ref } from 'vue'
import { isUnsplitDeptNode } from '#shared/plan-split'
import type { ClientResponse } from '../utils/transport'

export type DeptPlanView = ClientResponse<'/api/plan/dept', 'GET'>
export type DeptPlanNode = DeptPlanView['groups'][number]['nodes'][number]
type Filter = DeptPlanNode['tab'] | 'unsplit'

export function emptyDeptPlan(): DeptPlanView {
  return {
    dept: null, deptText: null, deptOptions: [], workOrderOptions: [], groups: [], focusNodeId: null,
    summary: { pending: 0, returned: 0, unsplit: 0, overdueTasks: 0, dueSoonTasks: 0, active: 0, done: 0 },
  }
}

const EMPTY_TEXT: Record<Filter, string> = {
  pending: '没有待接收的节点',
  returned: '没有已退回的节点',
  active: '没有执行中的节点',
  unsplit: '没有已接收未分解的节点',
  done: '还没有完成的节点',
}

/** “未分解”是执行中节点的子集，切换筛选不改变节点本身的业务状态。 */
export function useDeptPlanFilter(data: Ref<DeptPlanView>, mobile = false) {
  const tab = ref<Filter>('pending')
  // 电脑端刚接收的节点可以在原位分解，切换页签后恢复正常归类。
  const justAccepted = ref<string[]>([])
  watch(tab, () => { justAccepted.value = [] })

  let initialized = false
  let handledFocus: string | null = null
  watch(data, async (view) => {
    if (!view.dept) return
    if (!initialized) {
      initialized = true
      if (!view.summary.pending && view.summary.active) tab.value = 'active'
    }
    const id = view.focusNodeId
    if (id === handledFocus) return
    handledFocus = id
    if (!id) return
    const node = view.groups.flatMap(g => g.nodes).find(n => n.id === id)
    if (!node) return
    tab.value = node.tab
    await nextTick()
    if (import.meta.client) document.getElementById(`${mobile ? 'm-' : ''}node-${id}`)?.scrollIntoView({ block: 'center', behavior: mobile ? 'auto' : 'smooth' })
  }, { immediate: true })

  function matches(node: DeptPlanNode) {
    if (tab.value === 'unsplit') return isUnsplitDeptNode(node)
    return node.tab === tab.value || (tab.value === 'pending' && justAccepted.value.includes(node.id))
  }
  const groups = computed(() => data.value.groups
    .map(group => ({ ...group, shown: group.nodes.filter(matches) }))
    .filter(group => group.shown.length))
  // 只汇总当前页签中可见的部门节点，避免带入同一工单其他部门的问题。
  const conflicts = computed(() => groups.value.flatMap(g => g.shown.flatMap(n => n.dateConflicts ?? [])))
  const nodeLabels = computed(() => new Map(groups.value.flatMap(g => g.shown.map(n =>
    [n.id, `${g.workOrder.workOrderNumber} · ${n.code} ${n.name}`] as const))))
  const located = ref('')
  watch([tab, data], () => { located.value = '' })
  function locate(id: string) {
    located.value = id
    document.getElementById(`${mobile ? 'm-' : ''}node-${id}`)?.scrollIntoView({ block: 'center' })
  }
  const highlighted = computed(() => located.value || data.value.focusNodeId)
  const emptyText = computed(() => EMPTY_TEXT[tab.value])
  function toggleUnsplit() {
    tab.value = tab.value === 'unsplit' ? 'active' : 'unsplit'
  }
  return { tab, groups, emptyText, toggleUnsplit, justAccepted, conflicts, nodeLabels, locate, highlighted }
}
