<template>
  <span
    class="pr-pin"
    :class="{ 'pr-pin--filled': filled }"
    aria-hidden="true"
  />
</template>

<script setup lang="ts">
withDefaults(
  defineProps<{
    /** Solid fill (pinned / pin hover); outline when false. */
    filled?: boolean;
  }>(),
  { filled: false },
);
</script>

<style scoped>
/* 16×16 display; glyph from src/ui/icons/pushpin*.svg (PyPTO/DevUI). */
.pr-pin {
  box-sizing: border-box;
  flex: 0 0 16px;
  width: 16px;
  height: 16px;
  display: inline-block;
  color: var(--pr-chevron, #a8a8a8);
  background-color: currentColor;
  -webkit-mask: url('./icons/pushpin.svg') center / contain no-repeat;
  mask: url('./icons/pushpin.svg') center / contain no-repeat;
}

.pr-pin--filled {
  color: var(--pr-playhead, #4a90e2);
  -webkit-mask-image: url('./icons/pushpin-fill.svg');
  mask-image: url('./icons/pushpin-fill.svg');
}
</style>
