<script setup lang="ts">
const { releaseVersion } = useAppConfig()
const { buildId } = useRuntimeConfig().app
</script>

<template>
  <small class="app-version" :title="`版本 v${releaseVersion} · 构建 ${buildId}`">
    v{{ releaseVersion }} · {{ buildId.slice(0, 8) }}
  </small>
</template>

<style scoped>
.app-version {
  display: block;
  flex: none;
  padding: 2px 12px;
  color: var(--ft-text-2);
  font-size: 12px;
  line-height: 18px;
  font-variant-numeric: tabular-nums;
}
</style>
