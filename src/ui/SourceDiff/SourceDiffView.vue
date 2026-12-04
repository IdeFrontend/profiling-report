<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';
import type { ITextDiffModel } from '@sudu-ide/code-review';
import type { SourceCorrelationModel, SourceFileModel } from '../../domain/types';
import { isMissingSourceEmbed } from '../../adapters/sourceCorrelation/resolveSourceFile';
import { t } from '../../i18n';
import {
  alignSourceLines,
  bindFlattenDiffOverlays,
  diffRowsFromModel,
  splitSourceLines,
  kindForRangeCell,
  textForSideDiff,
  type DiffRow,
  type DiffRangeLike,
} from './diffAlign';
import SourceDiffPane from './SourceDiffPane.vue';
import PrIcon from '../PrIcon.vue';
import { getSuduWorkerPool, loadSuduApi, type SuduApi, type SuduWorkerPool } from '../SourceView/suduRuntime';

const props = withDefaults(
  defineProps<{
    /** Current operator's source correlation — rendered in the left (focused) pane. */
    current: SourceCorrelationModel;
    /** Selected baseline operator's source correlation — rendered in the right pane. */
    baseline?: SourceCorrelationModel;
    locale?: string;
    suduWorkerUrl?: string;
    searchQuery?: string;
    /** The open report still has placeholder files a workspace pick can fill. */
    currentWorkspaceAvailable?: boolean;
    /** The baseline still has placeholder files a workspace pick can fill. */
    baselineWorkspaceAvailable?: boolean;
  }>(),
  {
    baseline: undefined,
    locale: undefined,
    suduWorkerUrl: '/sudu/worker.js',
    searchQuery: '',
    currentWorkspaceAvailable: false,
    baselineWorkspaceAvailable: false,
  },
);

const emit = defineEmits<{
  exit: [];
  'pick-current-workspace': [];
  'pick-baseline-workspace': [];
}>();

type PaneSide = 'left' | 'right';

const leftFileId = ref('');
const rightFileId = ref('');
/** Pane that owns the focus ring; the last pane the operator pressed. */
const activeSide = ref<PaneSide>('left');

const leftFiles = computed<SourceFileModel[]>(() => props.current.files);
const rightFiles = computed<SourceFileModel[]>(() => props.baseline?.files ?? []);
/** A missing baseline, or one without files, gets an explicit empty right pane. */
const baselineEmpty = computed(() => !props.baseline || props.baseline.files.length === 0);

const EMPTY_FILE: SourceFileModel = { id: '', path: '', metricsColumns: [], lines: [], text: '' };

function resolveFile(
  files: SourceFileModel[],
  id: string,
  path?: string,
  pathFirst = false,
): SourceFileModel {
  const byId = id ? files.find((f) => f.id === id) : undefined;
  const byPath = path ? files.find((f) => f.path === path) : undefined;
  if (pathFirst) return byPath ?? byId ?? files[0] ?? EMPTY_FILE;
  return byId ?? byPath ?? files[0] ?? EMPTY_FILE;
}

/** Keep both sides on the same file path when the baseline ships that path. */
function syncFileIds(keep: PaneSide): void {
  const left = props.current.files;
  const right = props.baseline?.files ?? [];
  if (keep === 'left' || !leftFileId.value) {
    const picked = resolveFile(left, leftFileId.value);
    leftFileId.value = picked.id;
    rightFileId.value = resolveFile(right, rightFileId.value, picked.path, true).id;
  } else {
    const picked = resolveFile(right, rightFileId.value);
    rightFileId.value = picked.id;
    leftFileId.value = resolveFile(left, leftFileId.value, picked.path, true).id;
  }
}

function fileSetKey(model: SourceCorrelationModel | undefined): string {
  return (model?.files ?? []).map((f) => `${f.id}\0${f.path}`).join('\n');
}

watch(
  () => `${fileSetKey(props.current)}\n${fileSetKey(props.baseline)}`,
  () => {
    // A new baseline must not yank the open report off the file the user picked.
    syncFileIds('left');
  },
  { immediate: true },
);

const leftFile = computed(() => resolveFile(leftFiles.value, leftFileId.value));
const rightFile = computed(() => resolveFile(rightFiles.value, rightFileId.value));

/** Navigate By is one shared metric across both panes; default to the first column. */
const metricColumns = computed(() =>
  leftFile.value.metricsColumns.length
    ? leftFile.value.metricsColumns
    : rightFile.value.metricsColumns,
);
const navigateBy = ref('');
watch(
  metricColumns,
  (columns) => {
    if (!columns.some((col) => col.id === navigateBy.value)) {
      navigateBy.value = columns[0]?.id ?? '';
    }
  },
  { immediate: true },
);

const leftLines = computed(() => (leftFile.value.text ? splitSourceLines(leftFile.value.text) : []));
const rightLines = computed(() => (rightFile.value.text ? splitSourceLines(rightFile.value.text) : []));

/** No baseline source: a plain left pane with no diff tint (PR-DIFF-216). */
function leftOnlyRows(lines: string[]): DiffRow[] {
  return lines.map((text, index) => ({
    kind: 'same' as const,
    leftLine: index + 1,
    rightLine: index + 1,
    leftText: text,
    rightText: text,
  }));
}

/** Blanked canvas side: keep its line count and pair rows by index, not by LCS. */
const PLAIN_ROW_RANGE: DiffRangeLike = { $fromL: 0, $lenL: 0, $fromR: 0, $lenR: 0, $type: 1 };
/** One row per padded line, with the kind the canvas diff gives that cell. */
function blankedSideRows(
  left: string[],
  right: string[],
  blankLeft: boolean,
  blankRight: boolean,
): DiffRow[] {
  const count = Math.max(left.length, right.length);
  return Array.from({ length: count }, (_, index) => {
    const hasLeft = index < left.length;
    const hasRight = index < right.length;
    const leftText = blankLeft ? '' : left[index] ?? '';
    const rightText = blankRight ? '' : right[index] ?? '';
    // Same mapping as library ranges; $type 1 is not an edition hunk, so only
    // presence and text decide the kind, matching the canvas.
    const kind = kindForRangeCell(PLAIN_ROW_RANGE, hasLeft, hasRight, leftText, rightText);
    return {
      kind,
      leftLine: hasLeft ? index + 1 : null,
      rightLine: hasRight ? index + 1 : null,
      leftText,
      rightText,
    };
  });
}

/** Rows from the library's own ranges once the worker diff lands. */
const modelRows = shallowRef<DiffRow[] | null>(null);

const rows = computed<DiffRow[]>(() => {
  if (baselineEmpty.value) return leftOnlyRows(leftLines.value);
  // A blanked placeholder side must stay on the same grid as the canvas; each
  // side blanks from its own placeholder, so two placeholders stay 'same'.
  const blankLeft = isMissingSourceEmbed(leftFile.value.text);
  const blankRight = isMissingSourceEmbed(rightFile.value.text);
  if (blankLeft || blankRight)
    return blankedSideRows(leftLines.value, rightLines.value, blankLeft, blankRight);
  return modelRows.value ?? alignSourceLines(leftLines.value, rightLines.value);
});

const rowsFromModel = computed(() => modelRows.value != null);

/** Unchanged rows stay: the compare chrome has no collapse control (Source has none). */
const displayRows = computed<DiffRow[]>(() => rows.value);

/** d.ts omits the runtime `dispose` that newDiffModel installs. */
type DiffModel = ITextDiffModel & { dispose?: () => void };

/** One pool and one diff model shared by both panes; SideDiff paints its own changes. */
const workers = shallowRef<SuduWorkerPool | null>(null);
const diffModel = shallowRef<DiffModel | null>(null);
let modelGeneration = 0;
let disposed = false;

/** SideDiff text; a placeholder keeps its row count but drops the banner. */
function canvasText(file: SourceFileModel): string {
  // A placeholder is not code: keep its row count but paint no text.
  if (isMissingSourceEmbed(file.text)) return splitSourceLines(file.text).map(() => '').join('\n');
  return textForSideDiff(file.text);
}

function buildDiffModel(api: SuduApi, pool: SuduWorkerPool): DiffModel {
  const leftText = canvasText(leftFile.value);
  // An empty baseline must not paint the whole file as removed.
  const rightText = baselineEmpty.value ? leftText : canvasText(rightFile.value);
  return api.newDiffModel(
    pool,
    leftText,
    rightText,
    { path: leftFile.value.path },
    { path: rightFile.value.path },
    leftFile.value.language ?? rightFile.value.language,
  );
}

/** Rebuild on text or language changes; the latest request wins. */
async function rebuildDiffModel(): Promise<void> {
  const generation = ++modelGeneration;
  modelRows.value = null;
  try {
    const api = await loadSuduApi();
    const pool = workers.value ?? (await getSuduWorkerPool(props.suduWorkerUrl));
    if (disposed || generation !== modelGeneration) return;
    workers.value = pool;
    const next = buildDiffModel(api, pool);
    // Line-only diff lands first; the post-lex token diff replaces $diffModel0.
    // The setter clears word overlays and reports that replacement, whose kinds
    // differ from the line-only pass. The callback only reads, so it cannot
    // re-enter the setter.
    bindFlattenDiffOverlays(next, () => {
      if (disposed || generation !== modelGeneration) return;
      modelRows.value = diffRowsFromModel(next, leftLines.value, rightLines.value);
    });
    const previous = diffModel.value;
    diffModel.value = next;
    // Panes apply the new model on the next flush; dispose the old one after that.
    if (previous) void nextTick(() => previous.dispose?.());
    void next
      .getLinesInfo()
      .then(() => {
        if (disposed || generation !== modelGeneration) return;
        modelRows.value = diffRowsFromModel(next, leftLines.value, rightLines.value);
      })
      .catch(() => {
        // The LCS rows stay when the worker diff fails.
      });
  } catch {
    // The metrics table still renders when Sudu is unavailable.
  }
}

watch(
  () => [
    leftFile.value.text,
    rightFile.value.text,
    leftFile.value.language,
    rightFile.value.language,
    baselineEmpty.value,
  ],
  () => {
    void rebuildDiffModel();
  },
);

const rootEl = ref<HTMLElement | null>(null);

function onWindowKeydown(event: KeyboardEvent): void {
  // An Escape that closes an IME composition or a higher layer is not ours.
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
  event.stopPropagation();
  emit('exit');
}

onMounted(() => {
  void rebuildDiffModel();
  // Entering compare removes the focused toolbar button, so focus starts on body.
  rootEl.value?.focus();
  window.addEventListener('keydown', onWindowKeydown);
});

onBeforeUnmount(() => {
  disposed = true;
  modelGeneration += 1;
  window.removeEventListener('keydown', onWindowKeydown);
});

// Child panes dispose their views first; the pool is process-cached and never disposed.
onUnmounted(() => {
  diffModel.value?.dispose?.();
  diffModel.value = null;
});

const leftPane = ref<InstanceType<typeof SourceDiffPane> | null>(null);
const rightPane = ref<InstanceType<typeof SourceDiffPane> | null>(null);
const sharedScroll = ref(0);

/** Mirror one pane's wheel into the other; the pane's own echo sentinel stops the bounce. */
function syncScroll(side: 'left' | 'right') {
  return (devicePos: number): void => {
    sharedScroll.value = devicePos;
    if (side === 'left') rightPane.value?.setScrollDevice(devicePos);
    else leftPane.value?.setScrollDevice(devicePos);
  };
}

watch(rightPane, (pane) => {
  // A zero seed is not a real offset: it would overwrite the pane's boot scroll.
  if (sharedScroll.value) pane?.setScrollDevice(sharedScroll.value);
});

/** Move both panes to a view row. */
function scrollToRow(index: number): void {
  const css = leftPane.value?.scrollToRow(index);
  const rightCss = rightPane.value?.scrollToRow(index);
  const applied = css ?? rightCss;
  if (applied != null) sharedScroll.value = applied;
}

/** Navigate By and search follow the focused pane, the way the Source tab does. */
const navCursor = ref(-1);
/** Row marked for the current view; survives a pane switch while navCursor follows focus. */
const markCursor = ref(-1);
/** Side line carried by the marked row, so the mark survives a row rebuild. */
const markLine = ref<number | null>(null);
const markSide = ref<PaneSide>('left');

function hasNavigateData(value: number | string | null | undefined): boolean {
  return typeof value === 'number' ? value !== 0 : value != null && value !== '';
}

function valuesByLine(file: SourceFileModel): Map<number, SourceFileModel['lines'][number]['values']> {
  const map = new Map<number, SourceFileModel['lines'][number]['values']>();
  for (const line of file.lines) map.set(line.line, line.values);
  return map;
}

const leftByLine = computed(() => valuesByLine(leftFile.value));
const rightByLine = computed(() => valuesByLine(rightFile.value));

function focusPane(side: PaneSide, event?: Event): void {
  // A metrics row click marks the shared current row; it must not move the focus.
  if (event?.target instanceof Element && event.target.closest('tr[data-line]')) return;
  if (side === 'right' && baselineEmpty.value) {
    activeSide.value = 'left';
    return;
  }
  activeSide.value = side;
}

watch(baselineEmpty, (empty) => {
  if (empty) activeSide.value = 'left';
});

function activeByLine(): Map<number, SourceFileModel['lines'][number]['values']> {
  return activeSide.value === 'right' ? rightByLine.value : leftByLine.value;
}

function activeSourceLine(row: DiffRow): number | null {
  return activeSide.value === 'right' ? row.rightLine : row.leftLine;
}

function activeSourceText(row: DiffRow): string {
  return activeSide.value === 'right' ? row.rightText : row.leftText;
}

function metricValue(line: number, column: string): number {
  const value = activeByLine().get(line)?.[column];
  return typeof value === 'number' ? value : 0;
}

watch([displayRows, navigateBy, activeSide], () => {
  navCursor.value = -1;
  searchCursor.value = -1;
});

watch(navigateBy, () => {
  markCursor.value = -1;
  markLine.value = null;
});

/** Keep the mark on the same side line; a line that left the row set clears it. */
watch(displayRows, (rows) => {
  const line = markLine.value;
  const key = markSide.value === 'left' ? 'leftLine' : 'rightLine';
  markCursor.value = line == null ? -1 : rows.findIndex((row) => row[key] === line);
  if (markCursor.value < 0) markLine.value = null;
});

/** A switch to another file must not carry the mark across. */
watch([leftFileId, rightFileId], () => {
  markCursor.value = -1;
  markLine.value = null;
});

/** View rows with Navigate By data in document order, on the focused pane. */
const dataRows = computed<number[]>(() => {
  const byLine = activeByLine();
  const column = navigateBy.value;
  return displayRows.value.flatMap((row, index) => {
    const line = activeSourceLine(row);
    return line != null && hasNavigateData(byLine.get(line)?.[column]) ? [index] : [];
  });
});

/** View rows with Navigate By data, ordered by value (Source tab's `hotLines`). */
function valueRows(desc: boolean): number[] {
  const rowsWithData = dataRows.value
    .map((index) => {
      const line = activeSourceLine(displayRows.value[index]!)!;
      return {
        index,
        line,
        value: metricValue(line, navigateBy.value),
      };
    })
    .sort((a, b) =>
      a.value !== b.value ? (desc ? b.value - a.value : a.value - b.value) : desc ? b.line - a.line : a.line - b.line,
    );
  return rowsWithData.map((entry) => entry.index);
}

function revealViewRow(index: number): void {
  scrollToRow(index);
}

/** Mark the Navigate By / click current row without scrolling. */
function markViewRow(index: number, side: PaneSide = activeSide.value): void {
  navCursor.value = index;
  markCursor.value = index;
  const row = displayRows.value[index];
  const left = row?.leftLine ?? null;
  const right = row?.rightLine ?? null;
  markSide.value = side === 'left' ? (left != null ? 'left' : 'right') : right != null ? 'right' : 'left';
  markLine.value = markSide.value === 'left' ? left : right;
}

/** Focus the active pane's canvas so Sudu draws the caret glyph on nav jumps. */
function focusActivePane(row1: number): void {
  const pane = activeSide.value === 'right' ? rightPane.value : leftPane.value;
  pane?.focusCurrentRow(row1);
}

function jumpToViewRow(index: number): void {
  markViewRow(index);
  revealViewRow(index);
  focusActivePane(index + 1);
}

/** 1-based view row for metrics current + SideDiff caret; null until Navigate By / click. */
const currentViewRow = computed(() => (markCursor.value >= 0 ? markCursor.value + 1 : null));

/**
 * Metrics or canvas click: mirror the row mark in both panes. A canvas click
 * may have scrolled its own pane at the viewport edge; a metrics click never
 * scrolls either plane.
 */
function onSelectViewRow(line1: number, side: PaneSide): void {
  markViewRow(Math.max(0, line1 - 1), side);
}

/** Next/previous data row in document order; does not wrap, the end stays. */
function stepDataRow(dir: 1 | -1): void {
  const rowsInOrder = dataRows.value;
  if (!rowsInOrder.length) return;
  let next: number;
  if (navCursor.value < 0) next = dir === 1 ? rowsInOrder[0]! : rowsInOrder[rowsInOrder.length - 1]!;
  else if (dir === 1) next = rowsInOrder.find((index) => index > navCursor.value) ?? navCursor.value;
  else {
    next = navCursor.value;
    for (let i = rowsInOrder.length - 1; i >= 0; i -= 1) {
      if (rowsInOrder[i]! < navCursor.value) {
        next = rowsInOrder[i]!;
        break;
      }
    }
  }
  if (next !== navCursor.value) jumpToViewRow(next);
}

/** Step along value order; a cursor outside the order starts at its first row. */
function stepValueRow(desc: boolean): void {
  const ordered = valueRows(desc);
  if (!ordered.length) return;
  const current = ordered.indexOf(navCursor.value);
  const next = current < 0 ? ordered[0]! : ordered[Math.min(current + 1, ordered.length - 1)]!;
  if (next !== navCursor.value) jumpToViewRow(next);
}

function goToExtreme(desc: boolean): void {
  const target = valueRows(desc)[0];
  if (target != null && target !== navCursor.value) jumpToViewRow(target);
}

const searchCursor = ref(-1);

/** Enter walks matches in the focused pane. The search cursor stays off Navigate By. */
function findSearch(dir: 1 | -1): void {
  const needle = props.searchQuery.trim().toLowerCase();
  if (!needle) return;
  const matches = displayRows.value.flatMap((row, index) =>
    activeSourceText(row).toLowerCase().includes(needle) ? [index] : [],
  );
  if (!matches.length) return;
  const current = matches.indexOf(searchCursor.value);
  const next =
    current < 0
      ? dir === 1
        ? matches[0]!
        : matches[matches.length - 1]!
      : matches[(current + dir + matches.length) % matches.length]!;
  searchCursor.value = next;
  revealViewRow(next);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
  event.stopPropagation();
  emit('exit');
}

defineExpose({
  findNext: () => stepDataRow(1),
  findPrev: () => stepDataRow(-1),
  navHighest: () => goToExtreme(true),
  navLowest: () => goToExtreme(false),
  sortAsc: () => stepValueRow(false),
  sortDesc: () => stepValueRow(true),
  findSearch,
});
</script>

<template>
  <div
    ref="rootEl"
    class="pr-src-diff"
    data-testid="source-diff-view"
    tabindex="-1"
    @keydown="onKeydown"
  >
    <div class="pr-src-diff__panes">
      <div
        class="pr-src-diff__pane pr-src-diff__pane--left"
        data-testid="source-diff-pane-host-left"
        @pointerdown="focusPane('left', $event)"
        @focusin="focusPane('left', $event)"
      >
        <SourceDiffPane
          ref="leftPane"
          :rows="displayRows"
          side="left"
          :focused="activeSide === 'left'"
          :metrics="leftFile"
          :files="leftFiles"
          :active-file-id="leftFileId"
          :locale="locale"
          :diff-model="diffModel"
          :workers="workers"
          :scroll-listener="syncScroll('left')"
          :search-query="searchQuery"
          :highlight-column="navigateBy"
          :current-view-row="currentViewRow"
          :rows-from-model="rowsFromModel"
          :workspace-available="currentWorkspaceAvailable"
          :workspace-title="t('sourceWorkspacePick', locale)"
          @pick-workspace="emit('pick-current-workspace')"
          @update:navigate-by="navigateBy = $event"
          @select-view-row="(line1) => onSelectViewRow(line1, 'left')"
          @select-file="
            (id) => {
              leftFileId = id;
              syncFileIds('left');
            }
          "
        />
      </div>
      <div
        class="pr-src-diff__pane"
        data-testid="source-diff-pane-host-right"
        @pointerdown="focusPane('right', $event)"
        @focusin="focusPane('right', $event)"
      >
        <SourceDiffPane
          v-if="!baselineEmpty"
          ref="rightPane"
          :rows="displayRows"
          side="right"
          :focused="activeSide === 'right'"
          :metrics="rightFile"
          :files="rightFiles"
          :active-file-id="rightFileId"
          :locale="locale"
          :diff-model="diffModel"
          :workers="workers"
          :scroll-listener="syncScroll('right')"
          :search-query="searchQuery"
          :highlight-column="navigateBy"
          :current-view-row="currentViewRow"
          :rows-from-model="rowsFromModel"
          :workspace-available="baselineWorkspaceAvailable"
          :workspace-title="t('sourceWorkspaceBaselinePick', locale)"
          @pick-workspace="emit('pick-baseline-workspace')"
          @update:navigate-by="navigateBy = $event"
          @select-view-row="(line1) => onSelectViewRow(line1, 'right')"
          @select-file="
            (id) => {
              rightFileId = id;
              syncFileIds('right');
            }
          "
        />
        <div
          v-else
          class="pr-src-diff__empty"
          data-testid="source-diff-baseline-empty"
        >
          <span class="pr-src-diff__empty-hint">{{ t('sourceDiffBaselineEmpty', locale) }}</span>
          <button
            v-if="baselineWorkspaceAvailable"
            type="button"
            class="pr-src-diff__empty-btn"
            data-testid="source-diff-workspace-right"
            :title="t('sourceDiffWorkspaceBaselineDisabled', locale)"
            :aria-label="t('sourceDiffWorkspaceBaselineDisabled', locale)"
            disabled
          >
            <PrIcon name="add-baseline" />
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.pr-src-diff {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  background: var(--pr-bg-deep, #1f1f1f);
}

.pr-src-diff:focus-visible {
  outline: 2px solid var(--pr-playhead, #3078f0);
  outline-offset: -2px;
}

.pr-src-diff__panes {
  box-sizing: border-box;
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  gap: 12px;
  padding: 0 12px;
  background: var(--pr-bg-deep, #1f1f1f);
}

.pr-src-diff__pane {
  display: flex;
  flex: 1 1 50%;
  min-width: 0;
  min-height: 0;
}

.pr-src-diff__empty {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-width: 0;
  min-height: 0;
  color: #999999;
  font-size: 12px;
}

.pr-src-diff__empty-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid #3c3c3c;
  border-radius: 4px;
  background: transparent;
  color: #666666;
  cursor: not-allowed;
}
</style>
