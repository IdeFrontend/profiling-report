<script setup lang="ts">
/**
 * Right-pane SASS listing: plain metrics table (no Sudu).
 * Columns from model: # · Address · Assembly · metricsColumns (compute stall set / emulate MVP).
 */
import { nextTick, ref } from 'vue';
import type { SourceFileModel } from '../../domain/types';
import { SOURCE_TAB_EDITOR_FONT } from './sourceFonts';
import SourceMetricsTable from './SourceMetricsTable.vue';

/** Match Sudu’s default line box for 12px monospace (~1.5× font size). */
const ROW_H = Math.round(SOURCE_TAB_EDITOR_FONT.size * 1.5);

defineProps<{
  file: SourceFileModel;
  locale?: string;
  currentLine?: number | null;
  correlatedLines?: number[];
  matchLines?: number[];
  /** When set, Assembly cells paint UI-43 substring chips for this query. */
  searchQuery?: string;
  dimZeroFor?: string | null;
}>();

const emit = defineEmits<{
  'update:currentLine': [line: number];
}>();

const tableRef = ref<{ scrollToLine: (line: number) => void } | null>(null);

function onRowClick(line: number) {
  emit('update:currentLine', line);
}

function setLine(line: number) {
  void nextTick(() => tableRef.value?.scrollToLine(line));
}

defineExpose({ setLine });
</script>

<template>
  <div
    class="pr-asm-table-pane"
    data-testid="asm-table-pane"
  >
    <SourceMetricsTable
      ref="tableRef"
      :file="file"
      :locale="locale"
      :current-line="currentLine ?? null"
      :correlated-lines="correlatedLines"
      :match-lines="matchLines"
      :search-query="searchQuery"
      :dim-zero-for="dimZeroFor"
      :row-height-css="ROW_H"
      :filler-rows="0"
      :show-header="true"
      :show-line-numbers="true"
      @row-click="onRowClick"
    />
  </div>
</template>

<style scoped>
.pr-asm-table-pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
}
</style>
