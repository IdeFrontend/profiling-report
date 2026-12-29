<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { t, type MessageKey } from '../../../i18n';
import type { CsvTableModel } from '../../../domain/types';
import { formatDetailValue } from '../../../domain/detailValue';
import { highlightParts } from '../../searchHighlight';

const props = withDefaults(
  defineProps<{
    tables: CsvTableModel[];
    csvTexts?: Record<string, string>;
    locale?: string;
    showBlockSwitcher?: boolean;
    showViewAll?: boolean;
    selectedBlockId?: string;
  }>(),
  {
    csvTexts: () => ({}),
    locale: undefined,
    showBlockSwitcher: true,
    showViewAll: true,
    selectedBlockId: undefined,
  },
);

const emit = defineEmits<{
  'view-full-csv': [payload: { fileName: string; text: string }];
  'update:selectedBlockId': [id: string];
}>();

const activeFile = ref(props.tables[0]?.fileName ?? '');
const internalBlock = ref('');
const search = ref('');

watch(
  () => props.tables.map((t) => t.fileName).join('|'),
  () => {
    if (!props.tables.some((t) => t.fileName === activeFile.value)) {
      activeFile.value = props.tables[0]?.fileName ?? '';
    }
  },
  { immediate: true },
);

const activeTable = computed(
  () => props.tables.find((t) => t.fileName === activeFile.value) ?? null,
);

const selectedBlock = computed({
  get(): string {
    const ids = activeTable.value?.blockIds ?? [];
    const bound = props.selectedBlockId;
    if (bound != null && bound !== '' && ids.includes(bound)) return bound;
    if (internalBlock.value !== '' && ids.includes(internalBlock.value)) return internalBlock.value;
    return ids[0] ?? '';
  },
  set(v: string) {
    internalBlock.value = v;
    emit('update:selectedBlockId', v);
  },
});

const blockIds = computed(() => activeTable.value?.blockIds ?? []);

const showBlocks = computed(
  () => props.showBlockSwitcher && blockIds.value.length > 0,
);

/** DATA-33d: only for wide-row projection (one block row → many columns), not ArchDiagram EAV. */
const showViewAllButton = computed(
  () => props.showViewAll && !!activeTable.value && !isArchDiagramEav(activeTable.value),
);

const showActions = computed(() => showBlocks.value || showViewAllButton.value);

const CSV_TAB_LABEL_KEYS: Record<string, MessageKey> = {
  'PipeUtilization.csv': 'summaryCategoryPipeUtilization',
  'ArithmeticUtilization.csv': 'summaryCategoryArithmeticUtilization',
  'ResourceConflictRatio.csv': 'summaryCategoryResourceConflictRatio',
};

/** Product tab labels from `v930/compute-load-detail` / `v930/memory-load-detail`. */
function tabLabel(fileName: string): string {
  const key = CSV_TAB_LABEL_KEYS[fileName];
  if (key) return t(key, props.locale);
  const map: Record<string, string> = {
    'PipeUtilizationHist.csv': 'Pipe Utilization',
    'MemoryL0.csv': 'MemoryL0',
    'L2Cache.csv': 'L2Cache',
    'Memory.csv': 'MemoryL1',
    'MemoryUB.csv': 'MemoryUB',
  };
  return map[fileName] ?? fileName.replace(/\.csv$/i, '');
}

const activeRow = computed(() => {
  const table = activeTable.value;
  if (!table) return null;
  if (!selectedBlock.value) return table.rows[0] ?? null;
  return table.rows.find((r) => r['block_id'] === selectedBlock.value) ?? null;
});

/** ArchDiagramMetrics.csv is EAV (parameter name/value rows), not a wide metric row. */
function isArchDiagramEav(table: CsvTableModel): boolean {
  const lower = table.headers.map((h) => h.toLowerCase());
  return (
    lower.includes('archdiagramparametername') && lower.includes('archdiagramparametervalue')
  );
}

function eavParamValueFields(
  table: CsvTableModel,
  query: string,
): { header: string; value: string; parts: { text: string; match: boolean }[] }[] {
  const nameKey = table.headers.find((h) => h.toLowerCase() === 'archdiagramparametername');
  const valKey = table.headers.find((h) => h.toLowerCase() === 'archdiagramparametervalue');
  if (!nameKey || !valKey) return [];
  // Last row wins — same as topologyFromArchDiagramMetrics Map.set (gelu duplicates the set).
  const byName = new Map<string, string>();
  for (const row of table.rows) {
    const name = (row[nameKey] ?? '').trim();
    if (name) byName.set(name, row[valKey] ?? '');
  }
  const q = query.trim();
  const qLower = q.toLowerCase();
  return [...byName.entries()]
    .filter(([name]) => !qLower || name.toLowerCase().includes(qLower))
    .map(([header, value]) => ({
      header,
      value,
      parts: highlightParts(header, q),
    }));
}

const fields = computed(() => {
  const table = activeTable.value;
  if (!table) return [];
  const q = search.value.trim();
  if (isArchDiagramEav(table)) return eavParamValueFields(table, q);
  const row = activeRow.value;
  if (!row) return [];
  const headers = q
    ? table.headers.filter((h) => h.toLowerCase().includes(q.toLowerCase()))
    : table.headers;
  return headers.map((h) => ({
    header: h,
    value: row[h] ?? '',
    parts: highlightParts(h, q),
  }));
});

function onViewAll() {
  const name = activeFile.value;
  const text = props.csvTexts[name];
  if (!name || text == null) return;
  emit('view-full-csv', { fileName: name, text });
}
</script>

<template>
  <div
    class="pr-csv"
    data-testid="csv-field-list"
  >
    <div
      class="pr-csv__tabs"
      role="tablist"
      data-testid="csv-tabs"
    >
      <button
        v-for="table in tables"
        :key="table.fileName"
        type="button"
        role="tab"
        class="pr-csv__tab"
        :class="{ 'pr-csv__tab--active': table.fileName === activeFile }"
        :data-testid="`csv-tab-${table.fileName}`"
        :aria-selected="table.fileName === activeFile"
        @click="activeFile = table.fileName"
      >
        {{ tabLabel(table.fileName) }}
      </button>
    </div>

    <div class="pr-field-toolbar">
      <label class="pr-field-search">
        <span class="pr-field-sr">{{ t('searchLabel', locale) }}</span>
        <span
          class="pr-field-search-icon"
          aria-hidden="true"
        >
          <svg
            width="12"
            height="12"
            viewBox="0 0 12 12"
            fill="none"
          >
            <circle
              cx="5"
              cy="5"
              r="3.5"
              stroke="currentColor"
              stroke-width="1.2"
            />
            <path
              d="M7.8 7.8 L10.5 10.5"
              stroke="currentColor"
              stroke-width="1.2"
              stroke-linecap="round"
            />
          </svg>
        </span>
        <input
          v-model="search"
          data-testid="csv-search"
          type="search"
          :placeholder="t('searchPlaceholder', locale)"
        >
        <button
          v-if="search.trim().length > 0"
          type="button"
          class="pr-field-search-clear"
          data-testid="csv-search-clear"
          :aria-label="t('searchClear', locale)"
          @click.stop="search = ''"
        >
          ×
        </button>
      </label>
      <div
        v-if="showActions"
        class="pr-csv__actions"
      >
        <label
          v-if="showBlocks"
          class="pr-csv__block"
        >
          <span>{{ t('block', locale) }}</span>
          <select
            v-model="selectedBlock"
            class="pr-block-pill"
            data-testid="csv-block"
          >
            <option
              v-for="id in blockIds"
              :key="id"
              :value="id"
            >
              {{ id }}
            </option>
          </select>
        </label>
        <button
          v-if="showViewAllButton"
          type="button"
          class="pr-csv__view-all"
          data-testid="csv-view-all"
          :disabled="!csvTexts[activeFile]"
          @click="onViewAll"
        >
          {{ t('viewAll', locale) }}
        </button>
      </div>
    </div>

    <ul
      class="pr-csv__fields"
      data-testid="csv-fields"
    >
      <li
        v-for="field in fields"
        :key="field.header"
        class="pr-csv__field"
      >
        <span class="pr-csv__field-name">
          <span
            v-for="(part, i) in field.parts"
            :key="i"
            :class="{ 'pr-field-match': part.match }"
            :data-testid="part.match ? 'csv-field-match' : undefined"
          >{{ part.text }}</span>
        </span>
        <span class="pr-csv__field-value">{{ formatDetailValue(field.value) }}</span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.pr-csv {
  display: flex;
  flex-direction: column;
  gap: 0;
  min-height: 0;
  flex: 1 1 auto;
}

.pr-csv__tabs {
  display: flex;
  flex-wrap: nowrap;
  gap: 0;
  border-bottom: 1px solid var(--pr-divider, #3a3a3a);
  overflow-x: auto;
  scrollbar-width: none;
  flex-shrink: 0;
}

.pr-csv__tabs::-webkit-scrollbar {
  display: none;
}

.pr-csv__tab {
  appearance: none;
  border: 0;
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--pr-tab-inactive, #9a9a9a);
  font-size: 11px;
  padding: 6px 10px;
  margin-bottom: -1px;
  cursor: pointer;
  white-space: nowrap;
}

.pr-csv__tab:hover {
  color: var(--pr-text, #d0d0d0);
}

.pr-csv__tab--active {
  color: var(--pr-text, #ffffff);
  /* Ink underline (dark ≈ white; light primary) — not playhead blue. */
  border-bottom-color: var(--pr-text, #ffffff);
}

.pr-csv__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
}

.pr-csv__block {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--pr-text-muted, #b8b8b8);
}

.pr-csv__view-all {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--pr-axis-label, #c8c8c8);
  font-size: 12px;
  padding: 0;
  cursor: pointer;
}

.pr-csv__view-all:hover:not(:disabled) {
  text-decoration: underline;
}

.pr-csv__view-all:disabled {
  opacity: 0.4;
  cursor: default;
}

.pr-csv__fields {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0;
  flex: 1 1 auto;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  border-top: 1px solid var(--pr-divider, #333);
}

.pr-csv__field {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
  gap: 10px;
  font-size: 11px;
  padding: 5px 2px;
  border-bottom: 1px solid var(--pr-divider, #2e2e2e);
  line-height: 1.35;
}

.pr-csv__field-name {
  color: var(--pr-text-muted, #8e8e8e);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pr-csv__field-value {
  color: var(--pr-text, #e6e6e6);
  font-variant-numeric: tabular-nums;
  /* Details pages read value-first from the left edge (1130 diff-detail mockup). */
  text-align: left;
  word-break: break-all;
}
</style>
