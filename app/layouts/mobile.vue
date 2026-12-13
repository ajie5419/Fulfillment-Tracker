<script setup lang="ts">
// 手机端主题（前端改版第二轮）：Vant 变量覆盖、卡片、状态色，见 assets/mobile.css
import '~/assets/mobile.css'

import { workbenchNavigation } from '#shared/workbench'

const { data: me } = await useMe()
const navigation = computed(() => workbenchNavigation(me.value))
// 原"在途""发出"并进"生产"（能开工 / 在做 / 在外）；发出登记页 /m/send 从"生产"里厂外工序的"发出"按钮进。
// "生产"不按角色隐藏：原"在途"人人可看，工序负责人可能在任何部门（要能点完工），没有操作权限的人只看到卡片、没有按钮。
</script>

<template>
  <div class="ft-m">
    <slot />
    <AppVersion class="mobile-version" />
    <van-tabbar route placeholder safe-area-inset-bottom>
      <van-tabbar-item to="/m" icon="home-o" replace>工作台</van-tabbar-item>
      <van-tabbar-item to="/m/work" icon="underway-o" replace>生产</van-tabbar-item>
      <van-tabbar-item to="/m/releases" icon="certificate" replace>签收</van-tabbar-item>
      <van-tabbar-item to="/m/issues" icon="warning-o" replace>{{ navigation.issueLabel }}</van-tabbar-item>
    </van-tabbar>
  </div>
</template>

<style scoped>
.ft-m { display: flex; flex-direction: column; }
.mobile-version {
  position: sticky;
  bottom: calc(var(--van-tabbar-height) + env(safe-area-inset-bottom, 0px));
  z-index: var(--van-tabbar-z-index);
  margin-top: auto;
  background: var(--ft-card-bg);
}
</style>
