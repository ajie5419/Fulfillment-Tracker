import { watch, ref, type Ref } from 'vue'
import type { PlanData, PlanAct } from './usePlanData'

/** GET /api/plan/templates 的一项 */
export interface PlanTemplateOption { id: string; name: string; nodes: unknown[] }

/** 总计划的按模板生成与发布（PlanEditor 拆分）：生成 / 发布都走确认框，再经 act 提交。 */
export function usePlanGeneration(options: { wo: Ref<string>; data: Ref<PlanData | null>; templates: Ref<PlanTemplateOption[]>; act: PlanAct }) {
  const { wo, data, templates, act } = options
  const templateId = ref<string | undefined>()
  watch(templates, (list) => (templateId.value ??= list[0]?.id), { immediate: true })
  function generate() {
    if (!templateId.value) return message.warning('请选择模板')
    const run = () => act(() => clientRequest('/api/plan/generate', { method: 'POST', body: { workOrderNumber: wo.value, templateId: templateId.value as string } }), (r) => `已生成 ${r.created} 个节点`)
    if (!data.value?.nodes.length) return run()
    Modal.confirm({ title: '按模板重新生成？', content: '现有节点会被替换，挂在上面的部门记录变成未挂', onOk: run })
  }

  function publish() {
    Modal.confirm({
      title: '提交总计划审批？',
      content: '领导批准后自动发布，当前计划日记为基线，各责任部门负责人在“部门计划”里接收本部门的节点、分解任务；之后改日期、加删节点都要写原因。已发布工单新建部门记录必须选所属节点。',
      onOk: () =>
        act(
          () => clientRequest('/api/plan/publish', { method: 'POST', body: { workOrderNumber: wo.value } }),
          '已提交，请在项目中心查看审批进度',
        ),
    })
  }

  function removeDraft() {
    Modal.confirm({
      title: '删除草稿总计划？',
      content: '将清空本工单所有草稿节点，并取消尚未审批的发布申请；已关联的部门记录会变为未挂节点，工单恢复为“未建计划”状态。',
      okText: '确认删除',
      okType: 'danger',
      onOk: () =>
        act(
          () => clientRequest('/api/plan', { method: 'DELETE', body: { workOrderNumber: wo.value } }),
          '已删除草稿计划',
        ),
    })
  }

  return { templateId, generate, publish, removeDraft }
}
