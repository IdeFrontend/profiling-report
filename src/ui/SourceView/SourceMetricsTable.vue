<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type {
  SourceFileModel,
  SourceLineMetrics,
  SourceStallBreakdown,
} from '../../domain/types';
import { resolveLocale, t } from '../../i18n';
import { asmRuns, type AsmRun } from './asmHighlight';
import { SOURCE_TAB_MONO_FAMILY } from './sourceFonts';
import { sparseLayout } from './sourceDocument';
import { sourceColumnLabel, visibleMetricsColumns } from './sourceColumns';
import {
  ensureSourceColWidths,
  sourceColCanResize,
  SOURCE_COL_WIDTH_MIN,
  startSourceColBoundaryResize,
} from './sourceColumnResize';
import { colorForStallReason, colorForVfCallSegment, hoverColorForStall } from './simdStallColors';

/** Above this, mount only the viewport window (large emulate asm / sparse source). */
const VIRTUALIZE_AFTER = 300;
const ROW_OVERSCAN = 10;
/** jsdom / unmeasured scroll body. */
const FALLBACK_VIEWPORT_ROWS = 40;

const EMPTY_METRIC_VALUES: Record<string, null> = Object.freeze({});

const props = withDefaults(
  defineProps<{
    file: SourceFileModel;
    /** Current caret source line (1-based), or null. */
    currentLine: number | null;
    /**
     * Editor caret document row (1-based), including a blank gap row.
     * When set, the current highlight follows this row so a caret on a
     * skipped range stays on the same metrics row.
     */
    currentDocRow?: number | null;
    /** Extra lines to highlight (correlation). */
    correlatedLines?: number[];
    /** Search hits to mark (does not remove rows — keeps editor sync). */
    matchLines?: number[];
    /**
     * When set (SASS Assembly search), matching substrings in the Assembly
     * column use the CLA navy chip (`pr-field-match` / UI-43).
     */
    searchQuery?: string;
    /** When set, rows with a zero/empty value in this metric are dimmed. */
    dimZeroFor?: string | null;
    rowHeightCss: number;
    fillerRows?: number;
    fontFamily?: string | null;
    fontSizeCss?: number;
    /**
     * When false, only the scrollable body is rendered. Column titles live in a
     * sibling header row above the editor (Sudu standalone-sample layout) so
     * line 1 of code lines up with the first metrics row.
     */
    showHeader?: boolean;
    /** Leading `#` column (SASS table-only pane; Sudu owns line numbers on Source). */
    showLineNumbers?: boolean;
    /**
     * Diff plane tint per view line (1-based): `removed` or `modified` renders
     * `pr-src-metrics__row--<tone>` so the metrics row matches the code band beside it.
     */
    rowTones?: Record<number, string>;
    /**
     * Drop metric columns whose every row is empty (default). Source diff keeps
     * the full set so the two sides stay column-aligned.
     */
    hideEmptyColumns?: boolean;
    /**
     * Controlled column widths (px). When omitted the table keeps its own map
     * (Asm pane). Sudu pane passes a shared map so the external header stays aligned.
     */
    columnWidths?: Record<string, number> | null;
    locale?: string;
  }>(),
  {
    currentDocRow: null,
    correlatedLines: () => [],
    matchLines: () => [],
    searchQuery: '',
    dimZeroFor: null,
    fillerRows: 0,
    fontFamily: null,
    fontSizeCss: undefined,
    showHeader: true,
    showLineNumbers: false,
    hideEmptyColumns: true,
    columnWidths: null,
    rowTones: undefined,
    locale: undefined,
  },
);

const emit = defineEmits<{
  'row-click': [line: number];
  'update:columnWidths': [widths: Record<string, number>];
  /** Horizontal scroll of the body — Sudu external header mirrors this. */
  'scroll-left': [left: number];
  /** Measured body scrollbar gutter — Sudu external header reserves the same width. */
  'scroll-gutter': [width: number];
}>();

const tip = ref<{
  x: number;
  y: number;
  title: string;
  /** SIMD and VFCALL share the 1230 tip card; compute Sampling Stall keeps the pre-#379 card. */
  variant: 'simd' | 'compute' | 'vf';
  /** VFCALL title splits the dim label and the count (`Total Instructions Count:` / `100`). */
  titleValue?: string;
  /** Metric swatch only (1230 SIMD); tip % bars stay the shared blue fill. */
  rows: (SourceStallBreakdown & { swatchColor?: string })[];
} | null>(null);

/** Pointer gap; matches StatsAside / timeline hover tips. */
const TIP_OFFSET_PX = 12;
/**
 * Widest stall card (min-width 340 + padding). Right-pane Sampling Stall sits against the
 * viewport edge, so `clientX + 12` alone crops the box — flip like PR-STATS-041b.
 */
const TIP_MAX_W_PX = 380;

/**
 * Flip rather than run off the viewport. SASS metrics are on the right half of the Source
 * layout, so a one-sided `left/top` placement loses most of a 340px card off-screen.
 */
const tipStyle = computed(() => {
  const t = tip.value;
  if (!t) return {};
  const { x, y } = t;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const toTheRight = x + TIP_OFFSET_PX + TIP_MAX_W_PX <= vw;
  const below = y < vh / 2;
  return {
    left: toTheRight ? `${x + TIP_OFFSET_PX}px` : 'auto',
    right: toTheRight ? 'auto' : `${vw - x + TIP_OFFSET_PX}px`,
    top: below ? `${y + TIP_OFFSET_PX}px` : 'auto',
    bottom: below ? 'auto' : `${vh - y + TIP_OFFSET_PX}px`,
  };
});

const correlatedSet = computed(() => new Set(props.correlatedLines ?? []));
const matchSet = computed(() => new Set(props.matchLines ?? []));
/**
 * Tokenized Assembly cells, memoized by (query, text) so scrolling the virtual
 * window does not re-scan the listing. Cleared on file switch.
 */
const asmRunCache = new Map<string, AsmRun[]>();

/**
 * Metrics / listing columns. Source pane: Sudu owns `#` + source text, so this
 * table is metrics-only. SASS pane: full table including Address + Assembly
 * (no Sudu); optional leading `#` via `showLineNumbers`.
 * Columns whose every row is empty are not rendered (a numeric 0 is data).
 */
const columns = computed(() =>
  props.hideEmptyColumns ? visibleMetricsColumns(props.file) : props.file.metricsColumns,
);

const widthKeys = computed(() => {
  const ids = columns.value.map((c) => c.id);
  return props.showLineNumbers ? ['line', ...ids] : ids;
});

const localWidths = ref<Record<string, number>>(
  ensureSourceColWidths(widthKeys.value),
);

watch(
  widthKeys,
  (keys) => {
    localWidths.value = ensureSourceColWidths(keys, localWidths.value);
  },
);

const widths = computed(() =>
  ensureSourceColWidths(widthKeys.value, props.columnWidths ?? localWidths.value),
);

/**
 * Preferred px as a share of the total. Boundary drag trades width between
 * neighbors so the total (and every other divider) stays put.
 */
function colStyle(colId: string): { width: string; minWidth: string } {
  const keys = widthKeys.value;
  const total = keys.reduce((sum, id) => sum + (widths.value[id] ?? 100), 0) || 1;
  const px = widths.value[colId] ?? 100;
  return {
    width: `${(px / total) * 100}%`,
    minWidth: `${SOURCE_COL_WIDTH_MIN}px`,
  };
}

function setWidths(next: Record<string, number>) {
  if (props.columnWidths != null) {
    emit('update:columnWidths', next);
  } else {
    localWidths.value = next;
  }
}

let resizeSession: ReturnType<typeof startSourceColBoundaryResize> | null = null;

function endResizeSession() {
  if (!resizeSession) return;
  resizeSession.end();
  resizeSession = null;
  window.removeEventListener('pointermove', onResizeWindowMove);
  window.removeEventListener('pointerup', onResizeWindowUp);
  window.removeEventListener('pointercancel', onResizeWindowUp);
}

function onResizeWindowMove(e: PointerEvent) {
  resizeSession?.move(e.clientX);
}

function onResizeWindowUp() {
  endResizeSession();
}

function onResizePointerDown(colId: string, e: PointerEvent) {
  if (e.button !== 0) return;
  if (!sourceColCanResize(widthKeys.value, colId)) return;
  const el = e.currentTarget as HTMLElement;
  el.setPointerCapture?.(e.pointerId);
  const table = el.closest('table');
  endResizeSession();
  resizeSession = startSourceColBoundaryResize({
    startClientX: e.clientX,
    leftId: colId,
    ids: widthKeys.value,
    startWidths: widths.value,
    onChange: setWidths,
    trackWidthPx: table?.clientWidth,
  });
  window.addEventListener('pointermove', onResizeWindowMove);
  window.addEventListener('pointerup', onResizeWindowUp);
  window.addEventListener('pointercancel', onResizeWindowUp);
  e.preventDefault();
  e.stopPropagation();
}

function onResizePointerMove(e: PointerEvent) {
  resizeSession?.move(e.clientX);
}

function onResizePointerUp() {
  endResizeSession();
}

const headEl = ref<HTMLElement | null>(null);
const scrollEl = ref<HTMLElement | null>(null);
const scrollTop = ref(0);
const viewportHeight = ref(0);
/** Native scrollbar width in CSS px, 0 when the browser overlays or hides it. */
const scrollbarGutterW = ref(0);
const gutterMeasured = ref(false);
/** Stall tip inherits light `--pr-src-*` when teleported into `.pr-root`. */
const portalTarget = ref<string | HTMLElement>('body');
let bodyRo: ResizeObserver | null = null;

const rowH = computed(() => props.rowHeightCss || 20);

/** Dense asm uses `lines.length`; sparse emulate uses its collapsed document. */
const sparseRows = computed<number[] | null>(() =>
  props.file.sparse ? sparseLayout(props.file) : null,
);

const lineExtent = computed(() => {
  const sparse = sparseRows.value;
  if (sparse) return sparse.length;
  const n = props.file.lineCount;
  if (typeof n === 'number' && n > 0) return n;
  return props.file.lines.length;
});

const sparseMetrics = computed(() => {
  if (props.file.sparse) return true;
  const n = props.file.lineCount;
  return typeof n === 'number' && n > 0 && n !== props.file.lines.length;
});

const metricsByLine = computed(() => {
  const m = new Map<number, SourceLineMetrics>();
  for (const row of props.file.lines) m.set(row.line, row);
  return m;
});

const virtualize = computed(() => lineExtent.value > VIRTUALIZE_AFTER);

function placeholderRow(line: number): SourceLineMetrics {
  return { line, values: EMPTY_METRIC_VALUES };
}

function rowForLine(line: number): SourceLineMetrics {
  if (!sparseMetrics.value) {
    const dense = props.file.lines[line - 1];
    if (dense && dense.line === line) return dense;
  }
  return metricsByLine.value.get(line) ?? placeholderRow(line);
}

/** One rendered document row. `line` null marks a blank gap between source runs. */
interface TableRow {
  /** 1-based document row — scroll position and Vue key. */
  doc: number;
  /** Source line, or null for a blank gap row. */
  line: number | null;
  metrics: SourceLineMetrics | null;
}

const windowStart = computed(() => {
  const n = lineExtent.value;
  if (n === 0 || !virtualize.value) return 0;
  const raw = Math.floor(scrollTop.value / rowH.value) - ROW_OVERSCAN;
  return Math.max(0, Math.min(raw, n - 1));
});

const windowRows = computed<TableRow[]>(() => {
  const n = lineExtent.value;
  if (n === 0) return [] as TableRow[];
  const sparse = sparseRows.value;
  if (sparse == null && !virtualize.value && !sparseMetrics.value) {
    return props.file.lines.map((row) => ({ doc: row.line, line: row.line, metrics: row }));
  }
  const measured =
    viewportHeight.value > 0 ? Math.ceil(viewportHeight.value / rowH.value) : 0;
  const vp = Math.max(FALLBACK_VIEWPORT_ROWS, measured);
  const start = windowStart.value;
  const count = Math.min(n - start, virtualize.value ? vp + ROW_OVERSCAN * 2 : n);
  const out: TableRow[] = [];
  for (let i = 0; i < count; i++) {
    const index = start + i;
    const line = sparse ? (sparse[index] ?? 0) : index + 1;
    // Sparse metrics: a line with no metric row stays `null` (blank cells),
    // not a placeholder that paints empty bar tracks.
    const metrics =
      line > 0
        ? sparseMetrics.value
          ? (metricsByLine.value.get(line) ?? null)
          : rowForLine(line)
        : null;
    out.push(
      line > 0
        ? { doc: index + 1, line, metrics }
        : { doc: index + 1, line: null, metrics: null },
    );
  }
  return out;
});

const topPadPx = computed(() =>
  virtualize.value ? windowStart.value * rowH.value : 0,
);
const bottomPadPx = computed(() => {
  if (!virtualize.value) return 0;
  const shown = windowRows.value.length;
  return Math.max(0, (lineExtent.value - windowStart.value - shown) * rowH.value);
});

/** Maxima for `countBar` / `stackBar` fills (avoid O(n) per cell). `bar` is always a 0..1 fraction. */
const barMaxByCol = computed(() => {
  const maxes: Record<string, number> = {};
  for (const col of columns.value) {
    if (col.kind !== 'countBar' && col.kind !== 'stackBar') continue;
    let max = 1;
    for (const row of props.file.lines) {
      const n = row.values[col.id];
      if (typeof n === 'number' && Number.isFinite(n) && n > max) max = n;
    }
    maxes[col.id] = max;
  }
  return maxes;
});

/** File-wide sorted reason union so the same stall reason keeps one hue (UI-69). */
const stallReasonPalette = computed(() => {
  const set = new Set<string>();
  for (const row of props.file.lines) {
    for (const r of row.stallBreakdown ?? []) set.add(r.metric);
  }
  return [...set].sort((a, b) => a.localeCompare(b));
});

/** Sorted VFCALL segment names, used only past the four sketch hues. */
const vfReasonPalette = computed(() => {
  const set = new Set<string>();
  for (const row of props.file.lines) {
    for (const r of row.vfCallBreakdown ?? []) set.add(r.metric);
  }
  return [...set].sort((a, b) => a.localeCompare(b));
});

function breakdownFor(row: SourceLineMetrics | null, colId: string): SourceStallBreakdown[] {
  if (!row) return [];
  if (colId === 'vfCall') return row.vfCallBreakdown ?? [];
  return row.stallBreakdown ?? [];
}

function formatCount(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** VFCALL keeps the 2-decimal form unless that would hide a positive fraction. */
function formatVfCallCount(n: number): string {
  if (Number.isInteger(n)) return String(n);
  const rounded = Math.round(n * 100) / 100;
  if (rounded !== 0) return String(rounded);
  if (n === 0) return '0';
  const digits = Math.max(2, Math.ceil(-Math.log10(Math.abs(n))) + 1);
  return String(Number(n.toFixed(digits)));
}

function isBarKind(kind: string): boolean {
  return kind === 'bar' || kind === 'countBar' || kind === 'stackBar';
}

/** Zero / missing → no stub (1130 Source metrics). */
function hasBarValue(row: SourceLineMetrics | null, colId: string): boolean {
  const v = row?.values[colId];
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

function onBodyScroll() {
  const el = scrollEl.value;
  if (!el) return;
  scrollTop.value = el.scrollTop;
  const left = el.scrollLeft;
  if (headEl.value && headEl.value.scrollLeft !== left) headEl.value.scrollLeft = left;
  emit('scroll-left', left);
}

/** Parent (Sudu header) can mirror horizontal scroll into the body. */
function setScrollLeft(left: number) {
  const body = scrollEl.value;
  if (body && body.scrollLeft !== left) body.scrollLeft = left;
  const head = headEl.value;
  if (head && head.scrollLeft !== left) head.scrollLeft = left;
}

/** Bring a 1-based source line into view (works with the virtual window). */
function scrollToLine(line: number) {
  const el = scrollEl.value;
  if (!el) return;
  const sparse = sparseRows.value;
  if (sparse) {
    const row = sparse.indexOf(line) + 1;
    if (row < 1) return;
    scrollToDocRow(el, row);
    return;
  }
  if (line < 1 || line > lineExtent.value) return;
  scrollToDocRow(el, line);
}

function scrollToDocRow(el: HTMLElement, row: number) {
  const h = rowH.value;
  const top = (row - 1) * h;
  const view = el.clientHeight || viewportHeight.value || h * FALLBACK_VIEWPORT_ROWS;
  // One policy: place the line about a third down the viewport (no scrollIntoView).
  const next = Math.max(0, top - Math.floor(view / 3));
  if (Math.abs(el.scrollTop - next) >= 0.5) el.scrollTop = next;
  scrollTop.value = el.scrollTop;
}

/**
 * A browser that overlays or hides the scrollbar ignores `::-webkit-scrollbar`,
 * so the head reserve follows this measured gutter instead of the token.
 */
function measureGutter(el: HTMLElement) {
  const width = Math.max(0, el.offsetWidth - el.clientWidth);
  // Publish the first read even when it is 0; the diff head is unset until then.
  if (gutterMeasured.value && width === scrollbarGutterW.value) return;
  gutterMeasured.value = true;
  scrollbarGutterW.value = width;
  emit('scroll-gutter', width);
}

onMounted(() => {
  const root = scrollEl.value?.closest('.pr-root') ?? headEl.value?.closest('.pr-root');
  if (root instanceof HTMLElement) portalTarget.value = root;
  const el = scrollEl.value;
  if (!el || typeof ResizeObserver === 'undefined') return;
  bodyRo = new ResizeObserver(() => {
    viewportHeight.value = el.clientHeight;
    measureGutter(el);
  });
  bodyRo.observe(el);
  viewportHeight.value = el.clientHeight;
  measureGutter(el);
});

watch(
  () => props.file.id,
  () => {
    scrollTop.value = 0;
    asmRunCache.clear();
    if (scrollEl.value) scrollEl.value.scrollTop = 0;
  },
);

// Do not watch currentLine → scrollToLine. Editor clicks update currentLine while
// the pointer is still down; scrolling the metrics body would drive Sudu via
// setVScrollPos and steal the drag into a selection/reveal loop. Programmatic
// jumps call scrollToLine through AsmTablePane.setLine / Sudu reveal + vscroll sync.

onBeforeUnmount(() => {
  bodyRo?.disconnect();
  bodyRo = null;
  endResizeSession();
});

defineExpose({ setScrollLeft, scrollToLine });

function isTextCol(col: { id: string; kind: string }): boolean {
  return col.kind === 'text' || col.id === 'address' || col.id === 'assembly';
}

/**
 * Value metrics (bars + percent/number) share 16px outer / 12px between padding.
 * Text cols (Address / Assembly / #) stay on the default cell pad.
 */
function isValueMetricKind(kind: string): boolean {
  return (
    kind === 'bar' ||
    kind === 'countBar' ||
    kind === 'stackBar' ||
    kind === 'percent' ||
    kind === 'number'
  );
}

const valueMetricColIds = computed(() =>
  columns.value.filter((c) => isValueMetricKind(c.kind)).map((c) => c.id),
);

function valueMetricEdgeClass(colId: string): Record<string, boolean> {
  const ids = valueMetricColIds.value;
  const i = ids.indexOf(colId);
  if (i < 0) return {};
  return {
    'pr-src-metrics__metric--first': i === 0,
    'pr-src-metrics__metric--last': i === ids.length - 1,
  };
}

const colSpan = computed(() => columns.value.length + (props.showLineNumbers ? 1 : 0));

/** A diff-pane filler row: this side owns no source line, so it has no values. */
function isBlankRow(row: TableRow): boolean {
  return row.metrics != null && Object.keys(row.metrics.values).length === 0;
}

/** Diff tint class for this view line, or null on a plain table. */
function rowToneClass(row: TableRow): string | null {
  if (row.line == null) return null;
  const tone = props.rowTones?.[row.line];
  return tone ? `pr-src-metrics__row--${tone}` : null;
}

function isZeroMetric(row: SourceLineMetrics | null): boolean {
  const colId = props.dimZeroFor;
  if (!colId || !row) return false;
  const v = row.values[colId];
  return v == null || v === '' || v === 0;
}

function cellText(row: SourceLineMetrics | null, colId: string): string {
  const v = row?.values[colId];
  if (v == null) return '';
  if (typeof v === 'number') {
    const col = props.file.metricsColumns.find((c) => c.id === colId);
    // `bar` (0..1) and `percent` show `%`; countBar / number keep the absolute value.
    // Clamp so an out-of-contract pack (e.g. RelTime ticks) cannot paint `20000%`.
    if (col?.kind === 'percent' || col?.kind === 'bar') {
      return `${Math.round(Math.min(1, Math.max(0, v)) * 100)}%`;
    }
    return colId === 'vfCall' ? formatVfCallCount(v) : String(Math.round(v * 100) / 100);
  }
  return String(v);
}

/**
 * Assembly cell runs: instruction / type / operand colours (#299), plus the
 * UI-43 search chip when this row is a search hit.
 */
function assemblyRuns(row: SourceLineMetrics | null, line: number | null): AsmRun[] {
  const text = cellText(row, 'assembly');
  // Rows the line-level match set dropped (e.g. Address-only needles) stay plain.
  const query = line != null && matchSet.value.has(line) ? (props.searchQuery ?? '').trim() : '';
  const key = `${query}\u0000${text}`;
  let runs = asmRunCache.get(key);
  if (!runs) {
    if (asmRunCache.size >= 4000) asmRunCache.clear();
    runs = asmRuns(text, query);
    asmRunCache.set(key, runs);
  }
  return runs;
}

function barWidth(row: SourceLineMetrics | null, colId: string): number {
  const v = row?.values[colId];
  if (typeof v !== 'number' || v <= 0) return 0;
  const col = props.file.metricsColumns.find((c) => c.id === colId);
  if (col?.kind === 'bar') return Math.min(100, Math.max(0, v) * 100);
  if (col?.kind === 'countBar' || col?.kind === 'stackBar') {
    const max = barMaxByCol.value[colId] ?? 1;
    return Math.min(100, (v / max) * 100);
  }
  return 0;
}

function stackSegments(
  row: SourceLineMetrics | null,
  colId: string,
): { metric: string; widthPct: number; color: string; hoverColor: string }[] {
  const parts = breakdownFor(row, colId);
  if (!parts.length) return [];
  const totalWidth = barWidth(row, colId);
  if (totalWidth <= 0) return [];
  const sum = parts.reduce((s, r) => s + r.value, 0);
  if (sum <= 0) return [];
  const reasons = stallReasonPalette.value;
  const vfReasons = vfReasonPalette.value;
  return parts.map((r, i) => {
    const color =
      colId === 'vfCall'
        ? colorForVfCallSegment(i, r.metric, vfReasons)
        : colorForStallReason(r.metric, reasons);
    return {
      metric: r.metric,
      widthPct: (r.value / sum) * totalWidth,
      color,
      hoverColor: hoverColorForStall(color),
    };
  });
}

function showsStallTip(colId: string, row: SourceLineMetrics | null): boolean {
  if (colId === 'vfCall') return breakdownFor(row, colId).length > 0;
  return !!row?.stallBreakdown?.length && (colId === 'samplingStall' || colId === 'simdStallSampling');
}

function onStallEnter(e: MouseEvent, row: SourceLineMetrics | null, colId: string) {
  const parts = colId === 'vfCall' ? breakdownFor(row, colId) : (row?.stallBreakdown ?? []);
  if (!parts.length) return;
  const total = parts.reduce((s, r) => s + r.value, 0);
  const el = e.currentTarget instanceof HTMLElement ? e.currentTarget : null;
  const box = el?.getBoundingClientRect();
  // 1230: SIMD and VFCALL tips show swatches + Count + blue % bars.
  // Compute Sampling Stall keeps Value and the pre-#379 card.
  const variant = colId === 'vfCall' ? 'vf' : colId === 'simdStallSampling' ? 'simd' : 'compute';
  const palette = stallReasonPalette.value;
  const vfReasons = vfReasonPalette.value;
  const shown = row?.values[colId];
  const titleTotal = typeof shown === 'number' ? shown : total;
  const titleValue = colId === 'vfCall' ? formatVfCallCount(titleTotal) : formatCount(titleTotal);
  const en = resolveLocale(props.locale) === 'en';
  const sampleGap = en ? ' ' : '';
  // Raw pointer (or cell box) — `tipStyle` adds the offset and flips at the viewport edge.
  tip.value = {
    x: e.clientX || box?.right || 0,
    y: e.clientY || box?.top || 0,
    title:
      variant === 'vf'
        ? `${t('sourceTipTotalCount', props.locale)}${sampleGap}${titleValue}`
        : variant === 'compute'
          ? `${t('sourceTipTotalSample', props.locale)}${sampleGap}${total}`
          : `Total Sample Count: ${total}`,
    ...(variant === 'vf' ? { titleValue } : {}),
    variant,
    rows: parts.map((r, i) => ({
      ...r,
      ...(variant === 'simd'
        ? { swatchColor: colorForStallReason(r.metric, palette) }
        : variant === 'vf'
          ? { swatchColor: colorForVfCallSegment(i, r.metric, vfReasons) }
          : {}),
    })),
  };
}

function onStallLeave() {
  tip.value = null;
}

/** Hovered bar whose fill meets the count. `ink` = fill covers the label; `halo` = partial. */
const hoverLabel = ref<{ key: string; mode: 'ink' | 'halo' } | null>(null);

function barLabelKey(line: number | null, colId: string): string {
  return `${line ?? ''}:${colId}`;
}

function onMetricCellEnter(
  e: MouseEvent,
  line: number | null,
  metrics: SourceLineMetrics | null,
  colId: string,
) {
  hoverLabel.value = null;
  const cell = e.currentTarget;
  if (cell instanceof HTMLElement) {
    const label = cell.querySelector('.pr-src-metrics__bar-label');
    const fills = cell.querySelectorAll('.pr-src-metrics__bar-fill, .pr-src-metrics__bar-seg');
    if (label instanceof HTMLElement && fills.length > 0) {
      let right = -Infinity;
      fills.forEach((el) => {
        right = Math.max(right, el.getBoundingClientRect().right);
      });
      const box = label.getBoundingClientRect();
      if (right > box.left) {
        hoverLabel.value = {
          key: barLabelKey(line, colId),
          mode: right >= box.right ? 'ink' : 'halo',
        };
      }
    }
  }
  if (showsStallTip(colId, metrics)) onStallEnter(e, metrics, colId);
}

function onMetricCellLeave(metrics: SourceLineMetrics | null, colId: string) {
  hoverLabel.value = null;
  if (showsStallTip(colId, metrics)) onStallLeave();
}

function labelHoverClass(line: number | null, colId: string, mode: 'ink' | 'halo'): boolean {
  return hoverLabel.value?.key === barLabelKey(line, colId) && hoverLabel.value.mode === mode;
}

const styleVars = computed(() => {
  const s: Record<string, string> = {};
  if (props.rowHeightCss > 0) s['--pr-src-row-h'] = `${props.rowHeightCss}px`;
  if (props.fontSizeCss && props.fontSizeCss > 0) s['--pr-src-font-size'] = `${props.fontSizeCss}px`;
  s['--pr-src-font-family'] = props.fontFamily || SOURCE_TAB_MONO_FAMILY;
  // No measurement yet: omit the key so the head falls back to the token.
  if (gutterMeasured.value) s['--pr-scrollbar-gutter-w'] = `${scrollbarGutterW.value}px`;
  return s;
});
</script>

<template>
  <div
    class="pr-src-metrics"
    :class="{ 'pr-src-metrics--toned': rowTones }"
    :style="styleVars"
    data-testid="source-metrics"
  >
    <div
      v-if="showHeader"
      ref="headEl"
      class="pr-src-metrics__head"
      data-testid="source-metrics-head"
    >
      <table class="pr-src-metrics__table">
        <colgroup>
          <col
            v-if="showLineNumbers"
            class="pr-src-metrics__col--line"
            :style="colStyle('line')"
          >
          <col
            v-for="col in columns"
            :key="col.id"
            :class="`pr-src-metrics__col--${col.id}`"
            :style="colStyle(col.id)"
          >
        </colgroup>
        <thead>
          <tr>
            <th
              v-if="showLineNumbers"
              class="pr-src-metrics__line-th"
              title="#"
            >
              <span class="pr-src-metrics__th-label">#</span>
              <span
                v-if="sourceColCanResize(widthKeys, 'line')"
                class="pr-src-metrics__col-resize"
                data-testid="source-col-resize"
                data-col="line"
                role="separator"
                :aria-label="t('sourceResizeColumn', locale)"
                @pointerdown="onResizePointerDown('line', $event)"
                @pointermove="onResizePointerMove"
                @pointerup="onResizePointerUp"
                @pointercancel="onResizePointerUp"
              />
            </th>
            <th
              v-for="col in columns"
              :key="col.id"
              :title="sourceColumnLabel(col, locale)"
              :class="[
                {
                  'pr-src-metrics__left': isTextCol(col),
                  'pr-src-metrics__metric-pad': isValueMetricKind(col.kind),
                },
                isValueMetricKind(col.kind) ? valueMetricEdgeClass(col.id) : null,
              ]"
            >
              <span class="pr-src-metrics__th-label">{{ sourceColumnLabel(col, locale) }}</span>
              <span
                v-if="sourceColCanResize(widthKeys, col.id)"
                class="pr-src-metrics__col-resize"
                data-testid="source-col-resize"
                :data-col="col.id"
                role="separator"
                :aria-label="t('sourceResizeColumn', locale)"
                @pointerdown="onResizePointerDown(col.id, $event)"
                @pointermove="onResizePointerMove"
                @pointerup="onResizePointerUp"
                @pointercancel="onResizePointerUp"
              />
            </th>
          </tr>
        </thead>
      </table>
    </div>
    <div
      ref="scrollEl"
      class="pr-src-metrics__scroll"
      data-testid="source-metrics-scroll"
      role="region"
      :aria-label="t('sourceMetricsRegion', locale)"
      tabindex="0"
      @scroll.passive="onBodyScroll"
    >
      <table class="pr-src-metrics__table">
        <colgroup>
          <col
            v-if="showLineNumbers"
            class="pr-src-metrics__col--line"
            :style="colStyle('line')"
          >
          <col
            v-for="col in columns"
            :key="col.id"
            :class="`pr-src-metrics__col--${col.id}`"
            :style="colStyle(col.id)"
          >
        </colgroup>
        <tbody>
          <tr
            v-if="topPadPx > 0"
            class="pr-src-metrics__virt-pad"
            aria-hidden="true"
            :style="{ height: `${topPadPx}px` }"
          >
            <td :colspan="colSpan" />
          </tr>
          <tr
            v-for="row in windowRows"
            :key="row.doc"
            :data-line="row.line ?? undefined"
            :class="[
              rowToneClass(row),
              {
                'pr-src-metrics__row--current': currentDocRow != null
                  ? row.doc === currentDocRow
                  : row.line != null && currentLine === row.line,
                'pr-src-metrics__row--correlated': row.line != null && correlatedSet.has(row.line),
                'pr-src-metrics__row--match': row.line != null && matchSet.has(row.line),
                'pr-src-metrics__row--dim': isZeroMetric(row.metrics),
                'pr-src-metrics__row--gap': row.line == null,
                'pr-src-metrics__row--blank': isBlankRow(row),
              },
            ]"
            :style="{ height: `${rowHeightCss || 20}px` }"
            @click="row.line != null && emit('row-click', row.line)"
          >
            <td
              v-if="showLineNumbers"
              class="pr-src-metrics__line"
              data-col="line"
            >
              {{ row.line }}
            </td>
            <td
              v-for="col in columns"
              :key="col.id"
              :data-col="col.id"
              :class="[
                {
                  'pr-src-metrics__num': !isBarKind(col.kind) && !isTextCol(col),
                  'pr-src-metrics__text': isTextCol(col),
                  'pr-src-metrics__addr': col.id === 'address',
                  'pr-src-metrics__asm': col.id === 'assembly',
                  'pr-src-metrics__bar-cell': isBarKind(col.kind),
                  'pr-src-metrics__metric-pad': isValueMetricKind(col.kind),
                },
                isValueMetricKind(col.kind) ? valueMetricEdgeClass(col.id) : null,
              ]"
              @mouseenter="onMetricCellEnter($event, row.line, row.metrics, col.id)"
              @mouseleave="onMetricCellLeave(row.metrics, col.id)"
            >
              <template v-if="row.line == null" />
              <template v-else-if="col.kind === 'stackBar'">
                <!-- UI-69 / #379: stacked reason colors + total label; tip lists Count + %. -->
                <span
                  v-if="row.metrics != null && !isBlankRow(row) && hasBarValue(row.metrics, col.id)"
                  class="pr-src-metrics__bar"
                  data-testid="source-metric-stack-bar"
                >
                  <span class="pr-src-metrics__bar-track">
                    <span
                      v-for="seg in stackSegments(row.metrics, col.id)"
                      :key="seg.metric"
                      class="pr-src-metrics__bar-seg"
                      :title="col.id === 'vfCall' ? undefined : seg.metric"
                      :style="{
                        width: `${seg.widthPct}%`,
                        '--seg-color': seg.color,
                        '--seg-hover': seg.hoverColor,
                      }"
                    />
                  </span>
                  <span
                    class="pr-src-metrics__bar-label"
                    :class="{
                      'pr-src-metrics__bar-label--ink': labelHoverClass(row.line, col.id, 'ink'),
                      'pr-src-metrics__bar-label--halo': labelHoverClass(row.line, col.id, 'halo'),
                    }"
                  >{{ cellText(row.metrics, col.id) }}</span>
                </span>
              </template>
              <template v-else-if="isBarKind(col.kind)">
                <!-- 1130: left blue fill + right label; zero/missing stay blank. -->
                <span
                  v-if="row.metrics != null && !isBlankRow(row) && hasBarValue(row.metrics, col.id)"
                  class="pr-src-metrics__bar"
                  data-testid="source-metric-bar"
                >
                  <span class="pr-src-metrics__bar-track">
                    <span
                      class="pr-src-metrics__bar-fill"
                      :style="{ width: `${barWidth(row.metrics, col.id)}%` }"
                    />
                  </span>
                  <span
                    class="pr-src-metrics__bar-label"
                    :class="{
                      'pr-src-metrics__bar-label--ink': labelHoverClass(row.line, col.id, 'ink'),
                      'pr-src-metrics__bar-label--halo': labelHoverClass(row.line, col.id, 'halo'),
                    }"
                  >{{ cellText(row.metrics, col.id) }}</span>
                </span>
              </template>
              <template v-else-if="col.id === 'assembly'">
                <span
                  v-for="(part, i) in assemblyRuns(row.metrics, row.line)"
                  :key="i"
                  :class="[`pr-src-asm__tok--${part.kind}`, { 'pr-field-match': part.match }]"
                  :data-testid="part.match ? 'source-asm-match' : undefined"
                >{{ part.text }}</span>
              </template>
              <template v-else>
                {{ cellText(row.metrics, col.id) }}
              </template>
            </td>
          </tr>
          <tr
            v-if="bottomPadPx > 0"
            class="pr-src-metrics__virt-pad"
            aria-hidden="true"
            :style="{ height: `${bottomPadPx}px` }"
          >
            <td :colspan="colSpan" />
          </tr>
          <!-- Scroll extent only: match Sudu’s trailing blank lines as empty space (no ~ / hover). -->
          <tr
            v-if="(fillerRows ?? 0) > 0"
            class="pr-src-metrics__filler"
            aria-hidden="true"
            :style="{ height: `${(fillerRows ?? 0) * (rowHeightCss || 20)}px` }"
          >
            <td :colspan="colSpan" />
          </tr>
        </tbody>
      </table>
    </div>
    <!-- Teleport: pane `overflow` and stacking would still clip a fixed tip near the seam. -->
    <Teleport :to="portalTarget">
      <div
        v-if="tip"
        class="pr-src-metrics__tip"
        :class="{ 'pr-src-metrics__tip--simd': tip.variant === 'simd' || tip.variant === 'vf' }"
        data-testid="stall-tooltip"
        :data-tip-variant="tip.variant"
        role="tooltip"
        :style="tipStyle"
      >
        <div class="pr-src-metrics__tip-title">
          <template v-if="tip.variant === 'vf'">
            <span class="pr-src-metrics__tip-title-label">{{ t('sourceTipTotalCount', locale) }}</span>
            <span>{{ resolveLocale(locale) === 'en' ? ' ' : '' }}{{ tip.titleValue }}</span>
          </template>
          <template v-else>
            {{ tip.title }}
          </template>
        </div>
        <table class="pr-src-metrics__tip-table">
          <thead>
            <tr>
              <th class="pr-src-metrics__tip-th-metric">
                {{
                  tip.variant === 'vf'
                    ? t('sourceTipCategory', locale)
                    : tip.variant === 'compute'
                      ? t('sourceTipMetric', locale)
                      : 'Metric'
                }}
              </th>
              <th class="pr-src-metrics__tip-th-value">
                {{
                  tip.variant === 'compute'
                    ? t('sourceTipValue', locale)
                    : tip.variant === 'vf'
                      ? t('sourceTipCount', locale)
                      : 'Count'
                }}
              </th>
              <th class="pr-src-metrics__tip-th-pct">
                {{ tip.variant === 'simd' ? 'Percentage' : t('sourceTipPercentage', locale) }}
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="r in tip.rows"
              :key="r.metric"
            >
              <td class="pr-src-metrics__tip-metric">
                <span
                  v-if="r.swatchColor"
                  class="pr-src-metrics__tip-swatch"
                  :style="{ background: r.swatchColor }"
                  aria-hidden="true"
                />
                {{ r.metric }}
              </td>
              <td class="pr-src-metrics__tip-value">
                {{ tip.variant === 'vf' ? formatVfCallCount(r.value) : r.value }}
              </td>
              <td class="pr-src-metrics__tip-pct">
                <!-- 1230: tip % bars stay shared blue; reason hue is the metric swatch. -->
                <span class="pr-src-metrics__bar pr-src-metrics__tip-bar">
                  <span class="pr-src-metrics__bar-track">
                    <span
                      class="pr-src-metrics__bar-fill"
                      :style="{
                        width: `${Math.min(100, Math.max(0, r.percent))}%`,
                      }"
                    />
                  </span>
                  <span class="pr-src-metrics__bar-label">{{ r.percent.toFixed(2) }}%</span>
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.pr-src-metrics {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  height: 100%;
  --pr-src-row-h: 20px;
  --pr-src-font-size: 12px;
  --pr-src-font-family: monospace;
  /* Dark #1E1E1E / light white — tokens.css `--pr-src-bg-metrics`. */
  --table-bg: var(--pr-src-bg-metrics, #1e1e1e);
  background: var(--table-bg);
  color: var(--pr-src-text, #cccccc);
}

.pr-src-metrics__head {
  flex: 0 0 auto;
  /* Titles live in a ~20px row — never show a scrollbar here; body drives scrollLeft. */
  overflow: hidden;
  /* Reserve the body scrollbar width, or header and body columns drift by 12px.
     The measured gutter wins when the browser ignores `::-webkit-scrollbar`. */
  padding-inline-end: var(--pr-scrollbar-gutter-w, var(--pr-scrollbar-w));
  border-bottom: 1px solid var(--pr-src-border-soft, var(--pr-border-separator, #2a2a2a));
  background: var(--pr-src-bg-header, #2a2a2a);
  border-radius: 6px 6px 0 0;
}

.pr-src-metrics__scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: scroll;
  overflow-x: auto;
  scrollbar-gutter: stable;
  /* Rubber-band is a visual transform; scrollTop stays clamped, so editor sync cannot cancel it. */
  overscroll-behavior: none;
}

.pr-src-metrics__scroll::-webkit-scrollbar {
  width: var(--pr-scrollbar-w);
  height: var(--pr-scrollbar-w);
}

.pr-src-metrics__scroll::-webkit-scrollbar-track {
  background: transparent;
}

.pr-src-metrics__scroll::-webkit-scrollbar-thumb {
  background-color: rgb(107 106 107 / 50.2%);
  border: 1px solid transparent;
  background-clip: padding-box;
}

.pr-src-metrics__table {
  /* Fill the pane; preferred col widths share space (table-layout: fixed). */
  width: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-family: var(--pr-src-font-family);
  font-size: var(--pr-src-font-size);
  line-height: var(--pr-src-row-h);
  background: var(--table-bg);
}

.pr-src-metrics__table th,
.pr-src-metrics__table td {
  padding: 0 8px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.pr-src-metrics__head .pr-src-metrics__table {
  height: var(--pr-src-row-h);
}

.pr-src-metrics__table th {
  position: relative;
  color: var(--pr-src-label, #b3b3b3);
  /* v930-source: metric headers and values are left-aligned (not spreadsheet-right). */
  text-align: left;
  font-weight: 400;
  /* Smaller UI sans than the 12px mono body so ellipsis lands like the sketch
     ("Instructions Exec…", "Warp Occup…") rather than clipping mid-word earlier. */
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
  font-size: 11px;
  line-height: var(--pr-src-row-h);
  height: var(--pr-src-row-h);
  background: var(--pr-src-bg-header, #2a2a2a);
}

.pr-src-metrics__th-label {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  padding-right: 6px;
}

/* Navigate By target — the design keeps the header unmarked. */
.pr-src-metrics__col-resize {
  position: absolute;
  top: 0;
  right: -3px;
  z-index: 2;
  width: 7px;
  height: 100%;
  cursor: col-resize;
  touch-action: none;
  user-select: none;
}

/* Always-visible drag rail so the hit target isn't invisible until hover. */
.pr-src-metrics__col-resize::before {
  content: '';
  position: absolute;
  top: 2px;
  bottom: 2px;
  left: 50%;
  width: 1px;
  transform: translateX(-50%);
  background: var(--pr-src-resize-rail, #555555);
  pointer-events: none;
}

.pr-src-metrics__col-resize:hover,
.pr-src-metrics__col-resize:active {
  background: rgba(48, 120, 240, 0.2);
}

.pr-src-metrics__col-resize:hover::before,
.pr-src-metrics__col-resize:active::before {
  background: var(--pr-src-accent, #3078f0);
  width: 2px;
}

/* Widths come from inline col styles (resizable); classes remain for targeting. */

.pr-src-metrics__left {
  text-align: left !important;
}

.pr-src-metrics__line-th,
.pr-src-metrics__line {
  text-align: right;
  color: var(--pr-src-line-num, #858585);
  font-variant-numeric: tabular-nums;
  padding-right: 10px !important;
}

.pr-src-metrics__num {
  text-align: left;
  color: var(--pr-src-text, #cccccc);
  font-variant-numeric: tabular-nums;
}

.pr-src-metrics__text {
  text-align: left;
  color: var(--pr-src-text, #cccccc);
}

.pr-src-metrics__addr {
  /* Sketch addresses read as muted ink, not VS Code cyan. */
  color: var(--pr-src-label, #c1c1c1);
  font-variant-numeric: tabular-nums;
}

.pr-src-metrics__asm {
  color: var(--pr-asm-operand, #dfdfdf);
}

/*
 * Assembly syntax colours (#299 / UI-70). 1230 DesignSpec_CodeFontColorPalette
 * inks — registered in docs/ui/COLOR_TOKENS.md § Assembly syntax. A search hit
 * paints the UI-43 chip on top (see below).
 */
.pr-src-asm__tok--mnemonic {
  color: var(--pr-asm-mnemonic, #7eceb2);
}

.pr-src-asm__tok--type {
  color: var(--pr-asm-type, #a89ff9);
}

.pr-src-asm__tok--register {
  color: var(--pr-asm-register, #67afff);
}

.pr-src-asm__tok--number {
  color: var(--pr-asm-number, #36c18d);
}

.pr-src-asm__tok--operand {
  color: var(--pr-asm-operand, #dfdfdf);
}

.pr-src-asm__tok--punct {
  color: var(--pr-asm-punct, #777777);
}

/*
 * 1130 value-metric spacing (beats `.pr-src-metrics__table th, td { padding: 0 8px }`):
 * 16px from group edge to first/last, 12px between (6px + 6px). Includes percent/number.
 */
.pr-src-metrics__table th.pr-src-metrics__metric-pad,
.pr-src-metrics__table td.pr-src-metrics__metric-pad {
  padding: 0 6px;
}

.pr-src-metrics__table th.pr-src-metrics__metric-pad.pr-src-metrics__metric--first,
.pr-src-metrics__table td.pr-src-metrics__metric-pad.pr-src-metrics__metric--first {
  padding-left: 16px;
}

.pr-src-metrics__table th.pr-src-metrics__metric-pad.pr-src-metrics__metric--last,
.pr-src-metrics__table td.pr-src-metrics__metric-pad.pr-src-metrics__metric--last {
  padding-right: 16px;
}

.pr-src-metrics__bar-cell {
  text-align: left;
  min-width: 110px;
  /* No vertical padding — row height must match Sudu line height. */
  vertical-align: middle;
}

/* 1130 SourceCodeCompare: full-width track; label overlays with 8px right inset. */
.pr-src-metrics__bar {
  position: relative;
  display: block;
  width: 100%;
  height: 16px;
  box-sizing: border-box;
}

.pr-src-metrics__bar-track {
  display: flex;
  flex-direction: row;
  align-items: stretch;
  width: 100%;
  height: 16px;
  box-sizing: border-box;
  overflow: hidden;
  border-radius: 4px;
  border: 1px solid var(--pr-src-bar-track-border, rgba(255, 255, 255, 0.1));
}

.pr-src-metrics__bar-fill {
  display: block;
  height: 100%;
  border-radius: 4px 0 0 4px;
  background: var(--pr-src-bar-fill, #3f64ae);
  flex: 0 0 auto;
}

/* Same cell hover as the VFCALL stack: the blue metric bars lift to the sketch's light blue.
   Tip % bars reuse this fill but sit outside a bar cell, so they stay #3f64ae. */
.pr-src-metrics__bar-cell:hover .pr-src-metrics__bar-fill {
  background: #93ccff;
}

.pr-src-metrics__bar-seg {
  display: block;
  height: 100%;
  flex: 0 0 auto;
  background: var(--seg-color);
}

.pr-src-metrics__bar-cell:hover .pr-src-metrics__bar-seg {
  background: var(--seg-hover, var(--seg-color));
}

.pr-src-metrics__bar-label {
  position: absolute;
  top: 0;
  right: 8px;
  color: var(--pr-src-bar-label, #e6e6e6);
  font-size: 12px;
  line-height: 16px;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

/* A fill that covers the count needs dark ink. A fill that only clips it keeps
   the light ink and a dark halo, so the uncovered half stays readable. */
.pr-src-metrics__bar-label--ink {
  color: #1a1a1a;
}

.pr-src-metrics__bar-label--halo {
  text-shadow:
    0 0 2px #111,
    0 0 3px #111;
}

.pr-src-metrics__row--current td {
  background: var(--pr-src-row-current, #2a2a2a);
  color: var(--pr-src-text-strong, #ffffff);
  /* Keep the row line; Source/diff code planes use the Sudu band, while the
     metrics current row keeps its fill and row line with no left accent. */
  box-shadow: inset 0 -1px 0 var(--pr-src-border, #353535);
}

/* The plain plane keeps the #353535 row line and adds no left accent; Source/diff
   code planes use the Sudu band for the cursor cue. */
.pr-src-metrics__row--current td:first-child {
  box-shadow: inset 0 -1px 0 var(--pr-src-border, #353535);
}

/* One cursor marker per pane: the toned cell keeps the 0.08 line while the
   pane's caret band carries the code-plane cue. The plain plane keeps
   the border token. */
.pr-src-metrics--toned .pr-src-metrics__row--current td {
  box-shadow: inset 0 -1px 0 rgba(255, 255, 255, 0.08);
}

/* Toned first cell keeps the 0.08 line whatever the rule order. */
.pr-src-metrics--toned .pr-src-metrics__row--current td:first-child {
  box-shadow: inset 0 -1px 0 rgba(255, 255, 255, 0.08);
}

.pr-src-metrics__row--correlated td {
  background: var(--pr-src-row-correlated, #252830);
}

/* Match rows stay unmarked as a block — Assembly uses `pr-field-match` chips (UI-43). */

.pr-src-metrics__row--dim td {
  opacity: 0.35;
}

.pr-src-metrics__row--correlated.pr-src-metrics__row--current td {
  background: var(--pr-src-row-correlated-current, #2e323a);
}

tr {
  cursor: pointer;
}

tr:hover td {
  background: var(--pr-src-row-hover, #242424);
}

.pr-src-metrics__row--current:hover td {
  background: var(--pr-src-row-current-hover, #323232);
}

/* Diff plane: only tinted band states highlight; untinted rows stay flat. */
.pr-src-metrics--toned
  tbody
  tr:not(.pr-src-metrics__row--removed):not(.pr-src-metrics__row--added):not(
    .pr-src-metrics__row--modified
  ):not(.pr-src-metrics__row--current):hover
  td {
  background: transparent;
}

/* Diff plane: the metrics row repeats the code band it sits beside (SourceDiffPane). */
.pr-src-metrics__row--removed td,
.pr-src-metrics__row--removed:hover td {
  background: var(--pr-src-row-removed, #472628);
}

/* Current-only (added) band: muted green paired with theme index 15 `#224332`. */
.pr-src-metrics__row--added td,
.pr-src-metrics__row--added:hover td {
  background: var(--pr-src-row-added, #284728);
}

/*
 * 1130 row rule: border-bottom 1px solid rgba(255,255,255,0.05) on metric bars
 * only (# / Address / Assembly stay clear). Inset box-shadow so Sudu row height
 * is unchanged. Tinted and blank diff rows are excluded on this selector
 * so they stay unbroken (PR-DIFF-107 / PR-DIFF-111). A later
 * `box-shadow: none` is less specific than this rule and would not clear them.
 */
.pr-src-metrics__table
  tbody
  tr:not(.pr-src-metrics__virt-pad):not(.pr-src-metrics__filler):not(.pr-src-metrics__row--gap):not(
      .pr-src-metrics__row--removed
    ):not(.pr-src-metrics__row--added):not(.pr-src-metrics__row--modified):not(
      .pr-src-metrics__row--blank
    ):not(.pr-src-metrics__row--current)
  td.pr-src-metrics__bar-cell {
  box-shadow: inset 0 -1px 0 var(--pr-src-bar-track-border, rgba(255, 255, 255, 0.05));
}

/*
 * PR-SOURCE-039: 1px row line on tinted metrics rows only. Untinted text cells stay clear
 * (PR-DIFF-111); their bar cells keep the 1130 chrome line above. Blank spacer
 * rows skip it. The current row draws its own line and no left accent. The line is
 * inset so it does not add a pixel to the measured row height.
 */
.pr-src-metrics
  tbody
  tr[data-line]:not(.pr-src-metrics__row--blank):not(.pr-src-metrics__row--current):is(
    .pr-src-metrics__row--removed,
    .pr-src-metrics__row--added,
    .pr-src-metrics__row--modified
  )
  td {
  box-shadow: inset 0 -1px 0 var(--pr-src-bar-track-border, rgba(255, 255, 255, 0.08));
}

/* Diff plane: the modified band mirrors theme index 23 on the code plane. */
.pr-src-metrics__row--modified td,
.pr-src-metrics__row--modified:hover td {
  background: var(--pr-src-row-modified, #4a3924);
}

/* Diff plane: lighten/deepen the tint so Navigate By / click current stays
   visible over band fills (band rules above would otherwise win). */
.pr-src-metrics--toned tbody tr.pr-src-metrics__row--current td,
.pr-src-metrics--toned tbody tr.pr-src-metrics__row--current:hover td {
  background: var(--pr-src-row-current-toned, #3a3a3a);
}

.pr-src-metrics--toned
  tbody
  tr.pr-src-metrics__row--removed.pr-src-metrics__row--current
  td,
.pr-src-metrics--toned
  tbody
  tr.pr-src-metrics__row--removed.pr-src-metrics__row--current:hover
  td {
  background: var(--pr-src-row-removed-current, #794144);
}

.pr-src-metrics--toned
  tbody
  tr.pr-src-metrics__row--added.pr-src-metrics__row--current
  td,
.pr-src-metrics--toned
  tbody
  tr.pr-src-metrics__row--added.pr-src-metrics__row--current:hover
  td {
  background: var(--pr-src-row-added-current, #406c40);
}

.pr-src-metrics--toned
  tbody
  tr.pr-src-metrics__row--modified.pr-src-metrics__row--current
  td,
.pr-src-metrics--toned
  tbody
  tr.pr-src-metrics__row--modified.pr-src-metrics__row--current:hover
  td {
  background: var(--pr-src-row-modified-current, #705a3b);
}

.pr-src-metrics__filler,
.pr-src-metrics__filler td {
  pointer-events: none;
  cursor: default;
}

/* Gap is a sparse-run separator. A blank row is inert only on the toned diff
   plane; a plain Source blank row is a real line with no samples and emits
   row-click, so it keeps the pointer cursor. */
.pr-src-metrics__row--gap,
.pr-src-metrics__row--gap td,
.pr-src-metrics--toned .pr-src-metrics__row--blank,
.pr-src-metrics--toned .pr-src-metrics__row--blank td {
  cursor: default;
}

.pr-src-metrics__row--gap:hover td {
  background: transparent;
}

.pr-src-metrics__row--gap.pr-src-metrics__row--current td,
.pr-src-metrics__row--gap.pr-src-metrics__row--current:hover td {
  background: var(--pr-src-row-current, #2a2a2a);
}

.pr-src-metrics__filler:hover td {
  background: transparent;
}

/* Stall breakdown tip — v930-source: padded card, pill header row, solid bars.
   Teleported to body; z-index above Source chrome so a left-flipped tip stays visible.
   Default = compute Sampling Stall (UI-69 §6); `.pr-src-metrics__tip--simd` is 1230. */
.pr-src-metrics__tip {
  /* Teleported — inherit `.pr-root` tokens when portaled into it; dark fallbacks otherwise. */
  --table-bg: var(--pr-src-bg-metrics, #1e1e1e);
  position: fixed;
  z-index: 1000;
  min-width: 340px;
  padding: 16px;
  background: var(--pr-surface-raised, #2b2b2b);
  border: 1px solid var(--pr-toolbar-menu-border, #4a4a4a);
  border-radius: 10px;
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55);
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
  font-size: 12px;
  font-weight: 400;
  pointer-events: none;
  color: var(--pr-src-text, #e8e8e8);
}

.pr-src-metrics__tip--simd {
  background: var(--pr-surface-raised, #262626);
  border: 1px solid var(--pr-tip-border, rgba(255, 255, 255, 0.05));
  border-radius: 12px;
  box-shadow: 0 0 16px rgba(0, 0, 0, 0.2);
  color: var(--pr-text, #e6e6e6);
}

.pr-src-metrics__tip-title {
  margin: 0 0 12px;
  font-weight: 600;
  font-size: 13px;
  color: var(--pr-src-text-strong, #ffffff);
}

.pr-src-metrics__tip--simd .pr-src-metrics__tip-title {
  font-weight: 400;
  color: var(--pr-text, #e6e6e6);
}

.pr-src-metrics__tip-title-label {
  color: #b3b3b3;
}

.pr-src-metrics__tip-table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0 4px;
}

.pr-src-metrics__tip-table thead th {
  padding: 6px 12px;
  /* Raised strip vs tip card (`--pr-surface-raised`); not `--pr-src-bg-header` (darker than card). */
  color: var(--pr-src-label, #b3b3b3);
  font-weight: 400;
  background: var(--pr-surface-hover, #424242);
  border: none;
}

.pr-src-metrics__tip-table thead th:first-child {
  border-radius: 8px 0 0 8px;
}

.pr-src-metrics__tip-table thead th:last-child {
  border-radius: 0 8px 8px 0;
}

.pr-src-metrics__tip-th-metric,
.pr-src-metrics__tip-metric {
  text-align: left;
}

.pr-src-metrics__tip-th-value,
.pr-src-metrics__tip-value {
  text-align: left;
  font-variant-numeric: tabular-nums;
}

.pr-src-metrics__tip-th-pct {
  text-align: left;
}

.pr-src-metrics__tip-table tbody td {
  padding: 6px 12px;
  vertical-align: middle;
}

.pr-src-metrics__tip-metric {
  color: var(--pr-src-text, #e8e8e8);
  padding-right: 20px;
  white-space: nowrap;
}

.pr-src-metrics__tip--simd .pr-src-metrics__tip-metric,
.pr-src-metrics__tip--simd .pr-src-metrics__tip-value {
  color: var(--pr-text, #e6e6e6);
}

.pr-src-metrics__tip-swatch {
  display: inline-block;
  width: 10px;
  height: 10px;
  margin-right: 8px;
  border-radius: 2px;
  vertical-align: -1px;
}

.pr-src-metrics__tip-value {
  color: var(--pr-src-text, #e8e8e8);
  padding-left: 16px;
  padding-right: 20px;
}

.pr-src-metrics__tip-pct {
  min-width: 120px;
}

/* Wider than table cells so "46.32%" fits beside the fill. */
.pr-src-metrics__tip-bar {
  min-width: 96px;
}
</style>
