<script setup lang="ts">
import { signerBody } from '#shared/project-center'
const { data: master, error: masterError, refresh: reload } = await useMaster()
const { data, error, refresh } = await useApiFetch('/api/settings/project-signers')
const plannerId = ref(''),
  leaderId = ref(''),
  busy = ref(false)
watch(
  data,
  (p) => {
    plannerId.value = p?.plannerId ?? ''
    leaderId.value = p?.leaderId ?? ''
  },
  { immediate: true },
)
const options = computed(() => master.value?.users.map((u) => ({ value: u.id, label: u.name + ' · ' + u.department })) ?? [])
function retry() {
  void refresh()
  void reload()
}
async function save() {
  const body = signerBody.safeParse({ plannerId: plannerId.value, leaderId: leaderId.value })
  if (!body.success) return message.warning('请选择不同的编制人和审批人')
  busy.value = true
  try {
    await clientRequest('/api/settings/project-signers', { method: 'POST', body: body.data })
    await refresh()
    message.success('计划分工已更新')
  } catch (e) {
    message.error(apiError(e))
  } finally {
    busy.value = false
  }
}
</script>
<template>
  <UiSectionCard
    title="项目计划分工"
    sub="未指定时由项目部或管理员编制，项目部负责人或分管领导审批。指定后仅限所选两人分别操作，工单可见范围保持不变。"
  >
    <a-alert v-if="error || masterError" type="error" message="人员配置加载失败"
      ><template #action><a-button @click="retry">重试</a-button></template></a-alert
    >
    <a-space v-else wrap>
      <a-select
        v-model:value="plannerId"
        aria-label="计划编制人"
        placeholder="计划编制人"
        show-search
        option-filter-prop="label"
        :options="options"
        style="width: 220px"
      />
      <a-select
        v-model:value="leaderId"
        aria-label="计划审批人"
        placeholder="计划审批人"
        show-search
        option-filter-prop="label"
        :options="options"
        style="width: 220px"
      />
      <a-button :loading="busy" @click="save">保存分工</a-button>
    </a-space></UiSectionCard
  >
</template>
