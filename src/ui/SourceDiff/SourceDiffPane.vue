<script lang="ts">
import { cssRowHeight } from '../SourceView/editorTableSync';
import { SOURCE_TAB_EDITOR_FONT } from '../SourceView/sourceFonts';

/**
 * Diff canvas themes — dark matches `--pr-src-bg-body` `#1a1a1a` + muted band
 * hexes; light matches 1230 Source / `--pr-src-row-*` pastels (#395).
 * Keys: 11 editor bg; 13/14 current-line; 15/17/23/24 band fills; 46–49 caret
 * band variants; 19/21 line numbers.
 */
type DiffEditorFont = {
  family: string;
  size: number;
  weight: number;
};

type DiffEditorTheme = {
  baseTheme: 'dark' | 'light';
  editorFont: DiffEditorFont;
  [key: number]: string | DiffEditorFont | 'dark' | 'light';
};

function buildDiffThemes(light: boolean): {
  idle: DiffEditorTheme;
  caret: DiffEditorTheme;
  blanked: DiffEditorTheme;
} {
  const editorFont = { ...SOURCE_TAB_EDITOR_FONT, size: 12 as const };
  if (light) {
    const bg = '#ffffff';
    const current = '#e8f0fe';
    const added = '#e8f5e8';
    const removed = '#fce8e8';
    const modified = '#f5eedc';
    const lineNum = '#999999';
    // Caret variants deepen the pastel so the marked row still reads on white.
    const base = {
      baseTheme: 'light' as const,
      editorFont,
      11: bg,
      15: added,
      17: removed,
      23: modified,
      24: modified,
      19: lineNum,
      21: lineNum,
    };
    const idle: DiffEditorTheme = {
      ...base,
      13: bg,
      14: bg,
      46: added,
      47: removed,
      48: modified,
      49: modified,
    };
    return {
      idle,
      caret: {
        ...base,
        13: current,
        14: current,
        46: '#d4ecd4',
        47: '#f5d0d0',
        48: '#ebe0c0',
        49: '#ebe0c0',
      },
      blanked: { ...idle, 19: bg, 21: bg },
    };
  }
  const bg = '#1a1a1a';
  const current = '#2a2a2a';
  const added = '#224332';
  const removed = '#432224';
  const modified = '#463520';
  const lineNum = '#575757';
  // Caret variants add 0x14 per channel so a marked diff row reads lighter.
  const base = {
    baseTheme: 'dark' as const,
    editorFont,
    11: bg,
    15: added,
    17: removed,
    23: modified,
    24: modified,
    19: lineNum,
    21: lineNum,
  };
  const idle: DiffEditorTheme = {
    ...base,
    13: bg,
    14: bg,
    46: added,
    47: removed,
    48: modified,
    49: modified,
  };
  return {
    idle,
    caret: {
      ...base,
      13: current,
      14: current,
      46: '#365746',
      47: '#573638',
      48: '#5a4934',
      49: '#5a4934',
    },
    blanked: { ...idle, 19: bg, 21: bg },
  };
}

interface DiffMeasurement {
  rowHeightCss: number;
  /** Window ratio this measurement was read at; a later zoom differs. */
  dpr: number;
  /** False when the frame cap returned the fallback; the next resize re-measures. */
  settled: boolean;
  fontSize: number;
  fontFamily: string | null;
}

/** SideDiff delivers the font on a later frame. A few frames is enough. */
const GEOMETRY_FRAMES = 8;

/** The geometry subset SideDiffView and EditorView both expose. */
interface GeometrySource {
  getLineHeight(): number;
  getDevicePixelRatio(): number;
  getFontSize(): number;
  getFontFamily(): string | null;
}

function fallbackMeasurement(dpr: number): DiffMeasurement {
  return {
    rowHeightCss: 18,
    dpr,
    settled: false,
    fontSize: SOURCE_TAB_EDITOR_FONT.size,
    fontFamily: SOURCE_TAB_EDITOR_FONT.family,
  };
}

/**
 * `lineHeight / dpr`, unrounded. A 17.5px row is 35 device px at ratio 2;
 * rounding it up to 18 makes every metrics row one device pixel taller than
 * the canvas line. The caller passes the line height it read on the frame it
 * accepted, so a stale pre-zoom height can never be measured again here.
 */
function measurementFrom(
  source: GeometrySource,
  lineHeight: number,
  settled: boolean,
): DiffMeasurement {
  const windowDpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const dpr = source.getDevicePixelRatio() || windowDpr;
  const deviceFont = source.getFontSize();
  const fallback = fallbackMeasurement(dpr);
  return {
    rowHeightCss: lineHeight > 0 ? cssRowHeight({ lineHeight, dpr }) : fallback.rowHeightCss,
    dpr,
    settled,
    // getFontSize() is device pixels; the gutter measures in CSS px (SuduCodePane divides too).
    fontSize: deviceFont > 0 ? deviceFont / (dpr || 1) : fallback.fontSize,
    fontFamily: source.getFontFamily() || fallback.fontFamily,
  };
}

/**
 * SideDiff reports a zero line height until its font resolves. A browser zoom
 * re-applies that font one frame later, so a positive read under a ratio that
 * just changed still describes the old ratio: settle only when the ratio is the
 * same as the previous frame's read. Cap at a few frames, then keep the 18px
 * fallback that the first paint already uses. A fired stop resolves that
 * fallback without reading the disposed source.
 */
function waitForGeometry(
  source: GeometrySource,
  stop?: () => boolean,
): Promise<DiffMeasurement> {
  return new Promise((resolve) => {
    let frames = 0;
    let lastDpr: number | null = null;
    const tick = () => {
      if (stop?.()) {
        const windowDpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
        resolve(fallbackMeasurement(windowDpr));
        return;
      }
      const lineHeight = source.getLineHeight();
      const dpr = source.getDevicePixelRatio();
      const stable = lineHeight > 0 && dpr === lastDpr;
      if (stable || frames >= GEOMETRY_FRAMES) {
        resolve(measurementFrom(source, lineHeight, stable));
        return;
      }
      lastDpr = dpr;
      frames += 1;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
</script>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  useId,
  watch,
} from 'vue';
import type { ITextDiffModel } from '@sudu-ide/code-review';
import type { SourceFileModel, SourceLineMetrics } from '../../domain/types';
import { isMissingSourceEmbed, withoutMissingSourceBanner } from '../../adapters/sourceCorrelation/resolveSourceFile';
import { t } from '../../i18n';
import { resolvePrRootPortal } from '../chromeTheme';
import {
  ensureSourceColWidths,
  sourceColCanResize,
  SOURCE_COL_WIDTH_MIN,
  startSourceColBoundaryResize,
} from '../SourceView/sourceColumnResize';
import SourceMetricsTable from '../SourceView/SourceMetricsTable.vue';
import SourcePillSelect, { type SourceSelectOption } from '../SourceView/SourcePillSelect.vue';
import PrIcon from '../PrIcon.vue';
import workspacePickIcon from '../SourceView/assets/835_5.svg';
import { cssScrollFromDevice, deviceScrollFromCss } from '../SourceView/editorTableSync';
import { matchRanges } from '../searchHighlight';
import { loadSuduApi, type SuduApi, type SuduWorkerPool } from '../SourceView/suduRuntime';
import { findSuduEditor, selectedTextFromSudu } from '../SourceView/suduSelection';
import { textForSideDiff, type DiffRow } from './diffAlign';

const props = withDefaults(
  defineProps<{
    rows: DiffRow[];
    side: 'left' | 'right';
    /** Source-line metrics for this side's file; values are looked up by source line. */
    metrics: SourceFileModel;
    locale?: string;
    /** Shared model for both panes; the parent rebuilds it when either file changes. */
    diffModel?: ITextDiffModel | null;
    /** Shared worker pool used to construct the native SideDiff view. */
    workers?: SuduWorkerPool | null;
    /** Sibling files offered by the pane header; defaults to `metrics` alone. */
    files?: SourceFileModel[];
    activeFileId?: string;
    /** Vertical scroll in device px, with the ratio it was produced at (parent mirrors it). */
    scrollListener?: (devicePos: number, dpr: number) => void;
    /** Metric column emphasized by Navigate By. */
    highlightColumn?: string | null;
    /**
     * 1-based aligned view row for metrics current + SideDiff caret.
     * Null until Navigate By or a row/canvas click.
     */
    currentViewRow?: number | null;
    /**
     * Where the current row change came from. `caret` means Sudu already moved
     * its caret, so the pane must not write it back and collapse a drag range.
     */
    currentViewRowOrigin?: 'caret' | 'table';
    /** True when the rows came from the library model; the pane keys its caret skip off its own blank side. */
    rowsFromModel?: boolean;
    /** Whether this pane owns the focus ring. */
    focused?: boolean;
    /** Paints case-insensitive matches on this side's source text. */
    searchQuery?: string;
    /** Show this side's workspace pick in the pane bar or the no-content card. */
    workspaceAvailable?: boolean;
    /** Accessible name / tooltip for the workspace pick control. */
    workspaceTitle?: string;
  }>(),
  {
    locale: undefined,
    diffModel: null,
    workers: null,
    files: undefined,
    activeFileId: undefined,
    scrollListener: undefined,
    highlightColumn: null,
    currentViewRow: null,
    currentViewRowOrigin: 'table',
    rowsFromModel: true,
    focused: false,
    searchQuery: '',
    workspaceAvailable: false,
    workspaceTitle: '',
  },
);

/** Blanked placeholder side: the gutter must not number rows the canvas hides. */
const blankedGutter = computed(() => isMissingSourceEmbed(props.metrics.text));
/** View row whose caret the canvas actually painted; null when no source line sits there. */
const paintedViewRow = ref<number | null>(null);
/** Last view row passed to applyCurrentViewRow, so a repeat writes nothing. */
let appliedRow: number | null | undefined;
/** View row whose caret theme the pane last wrote; null after an idle write. */
let caretThemeRow: number | null = null;

const emit = defineEmits<{
  'select-file': [id: string];
  'update:navigateBy': [id: string];
  'pick-workspace': [];
  /** 1-based view row and where the change came from. */
  'select-view-row': [line: number, origin: 'caret' | 'table'];
}>();

const domId = useId().replace(/:/g, '');
const containerId = `pr-src-diff-${domId}`;
const noContentHintId = `${containerId}-no-content-hint`;
const rootEl = ref<HTMLElement | null>(null);
/** Re-apply SideDiff theme when `.pr-root[data-theme]` flips. */
let themeAttrObserver: MutationObserver | null = null;
const reportThemeTick = ref(0);
function reportIsLight(): boolean {
  void reportThemeTick.value;
  return rootEl.value?.closest('.pr-root')?.getAttribute('data-theme') === 'light';
}
const diffThemes = computed(() => buildDiffThemes(reportIsLight()));
const idleTheme = computed(() =>
  blankedGutter.value ? diffThemes.value.blanked : diffThemes.value.idle,
);
const caretTheme = computed(() => diffThemes.value.caret);

function focusIsLocal(): boolean {
  const viewRoot = rootEl.value?.closest('.pr-src-diff') ?? rootEl.value;
  const active = document.activeElement;
  return active === viewRoot || (active != null && editorHost.value?.contains(active) === true);
}
/** No-content card, so a blanked side that held focus does not drop it to body. */
const noContentEl = ref<HTMLElement | null>(null);
const editorHost = ref<HTMLElement | null>(null);
const tableScrollEl = ref<HTMLElement | null>(null);
/** Metrics body scrollbar width in CSS px; null until a measurement arrives. */
const scrollbarGutterW = ref<number | null>(null);
/** Before the first measurement the CSS token supplies the reserve. */
const headStyle = computed(() =>
  scrollbarGutterW.value == null
    ? {}
    : { '--pr-scrollbar-gutter-w': `${scrollbarGutterW.value}px` },
);
const headMetricsEl = ref<HTMLElement | null>(null);
const loadError = ref<string | null>(null);
const rowH = ref(18);
const scrollCss = ref(0);
/** Placeholder side with no canvas text: the code plane shows a card instead. */
const noContentCard = computed(() => blankedGutter.value && loadError.value == null);
/** Last geometry the pane's own SideDiff view reported; boot and resize replace it. */
const measurement = ref<DiffMeasurement | null>(null);

/** Same formula as codereview.js: widest source line number + 5px, rounded half up. */
const gutterCss = computed(() => {
  const lineCount = props.metrics.lineCount ?? props.metrics.lines.length;
  const digits = String(Math.max(1, lineCount)).length;
  const ctx = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (!ctx) return 20;
  const size = measurement.value?.fontSize || SOURCE_TAB_EDITOR_FONT.size;
  const family = measurement.value?.fontFamily || SOURCE_TAB_EDITOR_FONT.family;
  ctx.font = `400 ${size}px ${family}`;
  return (ctx.measureText('0'.repeat(digits)).width + 5.5) | 0;
});

type SideDiffView = ReturnType<SuduApi['newSideDiff']>;

/** 1-based caret line Sudu reports; null before it has one. */
function sideDiffCaretLine(sideDiff: SideDiffView | null): number | null {
  if (!sideDiff) return null;
  const line = sideDiff.getCaretPos().lineNumber;
  return line > 0 ? line : null;
}

/**
 * setTheme may rebuild the code map data, but it paints nothing while the map
 * stays invisible; setCodeMapVisible(false) returns early once the flag is
 * false, so the re-hide after a theme write is a no-op.
 */
function applyTheme(sideDiff: SideDiffView, theme: Parameters<SideDiffView['setTheme']>[0]): void {
  sideDiff.setTheme(theme);
  sideDiff.setCodeMapVisible(false);
}

/** Write the caret theme for a row, or the idle theme for null, and track that row. */
function setRowTheme(sideDiff: SideDiffView, row1: number | null): void {
  applyTheme(sideDiff, row1 != null ? caretTheme.value : idleTheme.value);
  caretThemeRow = row1;
}

function applyModel(sideDiff: SideDiffView, model: ITextDiffModel): void {
  // setModel resets the notified caret line and reports it, so a file switch
  // would mark row 1; the caret write window drops that report.
  applyingCaret = true;
  try {
    sideDiff.setModel(model);
    sideDiff.setCodeMapVisible(false);
  } finally {
    applyingCaret = false;
  }
}

/**
 * Silent caret write. SideDiff scrolls a caret outside the viewport into view,
 * and its scroll listener would drag the metrics table with it; the pane owns
 * scrolling, so drop that notification and restore the offset.
 */
let applyingCaret = false;

function writeCaret(sideDiff: SideDiffView, docLine: number): void {
  const before = sideDiff.getVScrollPos();
  // setCaretPos keeps the passed column and clamps it to the line length, so
  // send the current column back. Those calls also clamp the canvas horizontal offset.
  // shortcut: no horizontal scroll getter or setter exists, so a write that
  // clamps the canvas horizontally cannot be undone; upgrade when a future
  // @sudu-ide/code-review release that exposes a horizontal offset appears.
  const column = sideDiff.getCaretPos().column;
  applyingCaret = true;
  try {
    // Sudu caret positions are 1-based, same as the diff rows' document lines.
    sideDiff.setCaretPos({ lineNumber: docLine, column });
    if (sideDiff.getVScrollPos() !== before) sideDiff.setVScrollPos(before);
  } finally {
    applyingCaret = false;
  }
}

/**
 * Silent caret for this side's document line for the aligned view row. Does not
 * scroll (table / Navigate By own that). The caret band marks the current line on
 * unchanged rows; a marked diff row reads lighter than its band in the caret theme.
 * View index ≠ document line when fillers sit above the row — map via sideLine.
 * The pane writes the caret here and reads it back after Sudu moves it on a
 * keypress or click.
 */
function setCaretViewRow(sideDiff: SideDiffView, viewRow1: number): boolean {
  const row = props.rows[viewRow1 - 1];
  const docLine = row ? sideLine(row) : null;
  // Filler on this side: no line is current here. Repaint the search matches so
  // they stay, and leave the sibling caret alone.
  if (docLine == null) {
    paintCanvasRanges();
    return false;
  }
  if (blankedGutter.value) {
    paintCanvasRanges();
    return false;
  }
  writeCaret(sideDiff, docLine);
  paintCanvasRanges();
  return true;
}

let view: SideDiffView | null = null;
/**
 * Document text last given to `setModel`. `metrics.text` updates before
 * `rebuildDiffModel` finishes, and ranges from that newer text must not land
 * on the document still on the canvas.
 */
let canvasText: string | null = null;
let suduApi: SuduApi | null = null;
let disposed = false;
let booting = false;
let resizeEpoch = 0;
/** Document caret at pointerdown (capture); mousedown skips emit if unchanged. */
let caretAtPointerDown: number | null = null;
/** Device px applied by the parent; its own scroll echo must not bounce back. */
let pendingEcho = -1;
/** CSS scrollTop just written by the editor or by setScrollCss. The browser
 *  reports it back asynchronously, after pendingEcho has already been cleared. */
let mirroredScrollTop: number | null = null;
/** Scroll requested before SideDiff has booted. Applied at the end of boot. */
let pendingScrollCss: number | null = null;
/** Device-px scroll and its producing ratio, requested before boot; boot converts once. */
let pendingScroll: { devicePos: number; dpr: number } | null = null;
/** Navigation row requested before boot; boot reveals it once row height is measured. */
let pendingScrollRow: number | null = null;
/** A pre-boot table scroll must emit at boot even when its adopted offset is zero. */
let preBootUserScroll = false;
/** Last scroll offsets observed from the metrics table; filters horizontal-only events. */
let lastTableScrollTop = 0;
let lastTableScrollLeft = 0;
/** Last device-px editor position observed or written; filters unchanged callbacks. */
let lastEditorScrollPos = 0;
/** Pointer gesture window: a moved press is a drag and must keep its selection. */
let pointerDown = false;
let pointerMoved = false;
let pointerButton: number | null = null;
let pointerIdAtDown: number | null = null;
/** This pane, not the sibling, received the press that the window release ends. */
let pointerPressed = false;

const copyMenu = ref<{ x: number; y: number } | null>(null);
/** Host copy of the live canvas selection, taken before the context menu opens. */
const copyMenuText = ref<string | null>(null);
const copyMenuEl = ref<HTMLElement | null>(null);
const copyMenuStyle = ref<Record<string, string>>({});

const fileOptions = computed<SourceSelectOption[]>(() => {
  const files = props.files?.length ? props.files : [props.metrics];
  return files.map((file) => ({
    id: file.id,
    label: file.path,
  }));
});
const activeFileId = computed(() => {
  const id = props.activeFileId ?? props.metrics.id;
  if (fileOptions.value.some((option) => option.id === id)) return id;
  return fileOptions.value[0]?.id ?? id;
});

function sideLine(row: DiffRow): number | null {
  return props.side === 'left' ? row.leftLine : row.rightLine;
}

const metricsByLine = computed(() => {
  const map = new Map<number, SourceLineMetrics>();
  for (const line of props.metrics.lines) map.set(line.line, line);
  return map;
});

/**
 * SourceMetricsTable looks values up by `line`, so feed it view rows and copy the
 * values of that row's source line. Filler rows carry no values.
 */
const viewMetrics = computed<SourceFileModel>(() => {
  // Drop lineCount so the table's extent is the view-row list, not the source file's.
  const metrics = { ...props.metrics };
  delete metrics.lineCount;
  return {
    ...metrics,
    lines: props.rows.map((row, index) => {
      const sourceLine = sideLine(row);
      const hit = sourceLine == null ? undefined : metricsByLine.value.get(sourceLine);
      // Only a spacer (this side has no source line) is an empty values object.
      // A real line with no sample still lists the columns so the capsule and
      // the row separator stay.
      const values = sourceLine == null
        ? {}
        : hit?.values ?? Object.fromEntries(props.metrics.metricsColumns.map((col) => [col.id, null]));
      return {
        line: index + 1,
        values,
        stallBreakdown: hit?.stallBreakdown,
        vfCallBreakdown: hit?.vfCallBreakdown,
      };
    }),
  };
});

/**
 * Design tint per view row, keyed by table line. A row this side lacks is a spacer on the
 * code plane, so it gets no tone either — the metrics plane must match the canvas band.
 * onlyLeft (current-only) → added green; onlyRight (baseline-only) → removed red.
 */
const rowTones = computed<Record<number, string>>(() => {
  const tones: Record<number, string> = {};
  props.rows.forEach((row, index) => {
    if (row.kind === 'same' || row.kind === '' || sideLine(row) == null) return;
    tones[index + 1] =
      row.kind === 'changed' ? 'modified' : row.kind === 'onlyLeft' ? 'added' : 'removed';
  });
  return tones;
});

/** Header columns reuse the body table's widths so labels sit over their values. */
const metricColumns = computed(() => props.metrics.metricsColumns);
const metricColIds = computed(() => metricColumns.value.map((col) => col.id));

/** Same value-metric set as SourceMetricsTable / SuduCodePane — 16px outer / 12px between. */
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
  metricColumns.value.filter((c) => isValueMetricKind(c.kind)).map((c) => c.id),
);

function valueMetricEdgeClass(colId: string): Record<string, boolean> {
  const ids = valueMetricColIds.value;
  const i = ids.indexOf(colId);
  if (i < 0) return {};
  return {
    'pr-src-diff-pane__metric-th--first': i === 0,
    'pr-src-diff-pane__metric-th--last': i === ids.length - 1,
  };
}

const metricColWidths = ref<Record<string, number>>(
  ensureSourceColWidths(metricColIds.value),
);
watch(
  metricColIds,
  (ids) => {
    metricColWidths.value = ensureSourceColWidths(ids, metricColWidths.value);
  },
  { deep: true },
);

const navigateOptions = computed<SourceSelectOption[]>(() =>
  metricColumns.value.map((col) => ({ id: col.id, label: col.label })),
);
const navigateValue = computed(() => {
  if (props.highlightColumn) return props.highlightColumn;
  return navigateOptions.value[0]?.id ?? '';
});

watch(
  () =>
    [
      props.focused,
      props.highlightColumn,
      navigateOptions.value.map((opt) => opt.id).join('\0'),
    ] as const,
  () => {
    if (!props.focused) return;
    const first = navigateOptions.value[0]?.id;
    if (!first) return;
    if (props.highlightColumn && navigateOptions.value.some((opt) => opt.id === props.highlightColumn)) {
      return;
    }
    emit('update:navigateBy', first);
  },
);

function metricColStyle(colId: string): { width: string; minWidth: string } {
  const ids = metricColIds.value;
  const total = ids.reduce((sum, id) => sum + (metricColWidths.value[id] ?? 100), 0) || 1;
  const px = metricColWidths.value[colId] ?? 100;
  return {
    width: `${(px / total) * 100}%`,
    minWidth: `${SOURCE_COL_WIDTH_MIN}px`,
  };
}

let metricResizeSession: ReturnType<typeof startSourceColBoundaryResize> | null = null;

function endMetricResizeSession() {
  if (!metricResizeSession) return;
  metricResizeSession.end();
  metricResizeSession = null;
  window.removeEventListener('pointermove', onMetricResizeWindowMove);
  window.removeEventListener('pointerup', onMetricResizeWindowUp);
  window.removeEventListener('pointercancel', onMetricResizeWindowUp);
}

function onMetricResizeWindowMove(e: PointerEvent) {
  if (e.buttons === 0) {
    endMetricResizeSession();
    return;
  }
  metricResizeSession?.move(e.clientX);
}

function onMetricResizeWindowUp() {
  endMetricResizeSession();
}

function onMetricColResizeDown(colId: string, e: PointerEvent) {
  if (e.button !== 0) return;
  if (!sourceColCanResize(metricColIds.value, colId)) return;
  const el = e.currentTarget as HTMLElement;
  el.setPointerCapture?.(e.pointerId);
  const table = el.closest('table');
  endMetricResizeSession();
  metricResizeSession = startSourceColBoundaryResize({
    startClientX: e.clientX,
    leftId: colId,
    ids: metricColIds.value,
    startWidths: metricColWidths.value,
    onChange: (next) => {
      metricColWidths.value = next;
    },
    trackWidthPx: table?.clientWidth,
  });
  window.addEventListener('pointermove', onMetricResizeWindowMove);
  window.addEventListener('pointerup', onMetricResizeWindowUp);
  window.addEventListener('pointercancel', onMetricResizeWindowUp);
  e.preventDefault();
}

/** Tell the sibling pane the same visual offset, in device px and the live ratio that produced it. */
function emitScrollDevice(css: number): void {
  const dpr = window.devicePixelRatio || 1;
  props.scrollListener?.(deviceScrollFromCss(css, dpr), dpr);
}

/** Parent-driven scroll in device px: back to CSS at the producing ratio, or seed boot. */
function setScrollDevice(devicePos: number, dpr = window.devicePixelRatio || 1): void {
  // A mirror seed supersedes an earlier pre-boot table scroll.
  preBootUserScroll = false;
  if (!view || !measurement.value) {
    pendingScroll = { devicePos, dpr };
    pendingScrollCss = null;
    pendingScrollRow = null;
    return;
  }
  setScrollCss(cssScrollFromDevice(devicePos, dpr));
}

function onEditorScroll(vScrollPos: number): void {
  // SideDiff reveals the caret before its own layout, so its internal height is still 0.
  // A caret write can reveal itself before the pane restored its own offset.
  if (applyingCaret) return;
  // An unchanged position is an echo or duplicate report, not an accepted scroll.
  if (vScrollPos === lastEditorScrollPos) return;
  // The guard holds while the editor has no height, so the boot offset cannot bounce.
  if (view && view.getEditorHeight() === 0) {
    // Drop the notification without clearing a held pre-boot jump or mirror seed.
    const applied = getScrollCss();
    const devicePos = deviceScrollFromCss(applied, window.devicePixelRatio || 1);
    pendingEcho = devicePos;
    lastEditorScrollPos = devicePos;
    view.setVScrollPos(devicePos);
    pendingEcho = -1;
    scrollCss.value = applied;
    return;
  }
  const dpr = window.devicePixelRatio || 1;
  const css = cssScrollFromDevice(vScrollPos, dpr);
  const scroll = tableScrollEl.value;
  if (scroll && Math.abs(scroll.scrollTop - css) >= 0.5) {
    scroll.scrollTop = css;
    mirroredScrollTop = scroll.scrollTop;
  }
  // The table clamps at its own scroll range; push the clamped offset back to the canvas.
  const applied = scroll ? scroll.scrollTop : css;
  const appliedDevice = deviceScrollFromCss(applied, dpr);
  if (applied !== css && appliedDevice !== vScrollPos) view?.setVScrollPos(appliedDevice);
  lastEditorScrollPos = appliedDevice;
  scrollCss.value = applied;
  if (vScrollPos === pendingEcho) return;
  // An accepted editor scroll wins over a pre-boot jump or mirror seed.
  preBootUserScroll = false;
  pendingScrollRow = null;
  pendingScrollCss = null;
  pendingScroll = null;
  emitScrollDevice(applied);
}

/** The body owns the horizontal scroll and emits it; the static head cannot scroll itself. */
function onMetricsScrollLeft(left: number): void {
  if (headMetricsEl.value && headMetricsEl.value.scrollLeft !== left) {
    headMetricsEl.value.scrollLeft = left;
  }
}

function onTableScroll(): void {
  const scroll = tableScrollEl.value;
  if (!scroll) return;
  const top = scroll.scrollTop;
  const left = scroll.scrollLeft;
  const verticalChanged = top !== lastTableScrollTop;
  const horizontalChanged = left !== lastTableScrollLeft;
  // A no-change event carries no user scroll; horizontal-only must not clear vertical state.
  if (!verticalChanged && !horizontalChanged) return;
  if (!verticalChanged) {
    lastTableScrollLeft = left;
    return;
  }
  if (verticalChanged) lastTableScrollTop = top;
  lastTableScrollLeft = left;
  if (!view) {
    // A user scroll before boot wins over a pre-boot jump or seed.
    pendingScrollRow = null;
    pendingScrollCss = null;
    pendingScroll = null;
    preBootUserScroll = true;
    return;
  }
  const dpr = window.devicePixelRatio || 1;
  if (mirroredScrollTop != null) {
    if (Math.abs(scroll.scrollTop - mirroredScrollTop) < 1) {
      mirroredScrollTop = null;
      return;
    }
    // Any other scroll is the user's; keep no sentinel that could swallow a later one.
    mirroredScrollTop = null;
  }
  const devicePos = deviceScrollFromCss(scroll.scrollTop, dpr);
  if (devicePos === pendingEcho) return;
  // An accepted user scroll wins over a pre-boot jump or mirror seed.
  preBootUserScroll = false;
  pendingScrollRow = null;
  pendingScrollCss = null;
  pendingScroll = null;
  pendingEcho = devicePos;
  lastEditorScrollPos = devicePos;
  view.setVScrollPos(devicePos);
  pendingEcho = -1;
  scrollCss.value = scroll.scrollTop;
  emitScrollDevice(scroll.scrollTop);
}

/** Bind the canvas document and remember the text those lines were built from. */
function bindDiffModel(model: ITextDiffModel | null | undefined): void {
  if (!view || !model) return;
  // setModel resets the document scroll and echoes 0; keep the pane's offset.
  const keep = getScrollCss();
  applyModel(view, model);
  canvasText = textForSideDiff(props.metrics.text);
  if (keep) {
    // Restoring the model offset must keep a pre-boot jump or mirror seed.
    const pendingRow = pendingScrollRow;
    const pendingCss = pendingScrollCss;
    const pendingDevice = pendingScroll;
    setScrollCss(keep);
    pendingScrollRow = pendingRow;
    pendingScrollCss = pendingCss;
    pendingScroll = pendingDevice;
  }
}

/**
 * Paint search matches on the document currently on the canvas. A newer
 * `metrics.text` is ignored until `bindDiffModel` runs. An empty query clears
 * the matches.
 */
function paintCanvasRanges(): void {
  if (!view || canvasText == null) return;
  const ranges = matchRanges(withoutMissingSourceBanner(canvasText), props.searchQuery ?? '');
  view.highlightRanges(ranges.length ? ranges : null);
}

/** Paint the current-row mark when Sudu already moved its caret for this row. */
function paintRowMark(viewRow1: number): boolean {
  const row = props.rows[viewRow1 - 1];
  paintCanvasRanges();
  return row != null && sideLine(row) != null && !blankedGutter.value;
}

/** True when this pane's own SideDiff caret already sits on the row's line. */
function caretAtViewRow(sideDiff: SideDiffView, row1: number): boolean {
  const row = props.rows[row1 - 1];
  const docLine = row ? sideLine(row) : null;
  return docLine != null && sideDiffCaretLine(sideDiff) === docLine;
}

/** Apply native caret + theme for the shared current view row (or hide when null). */
function applyCurrentViewRow(
  row1: number | null,
  origin: 'caret' | 'table' = 'table',
): void {
  if (!view) return;
  // A repeat writes nothing unless the row holds this pane's caret and the last
  // write was idle; a caret-origin row needs no caret write because Sudu moved it.
  const caretOnRow = row1 != null && caretAtViewRow(view, row1);
  if (
    row1 === appliedRow &&
    (row1 == null || (caretOnRow && caretThemeRow === row1))
  ) {
    return;
  }
  // Sudu paints a drag selection on its canvas. setTheme does not touch
  // $selection. setCaretPos keeps $startPos while the drag is active, moves only
  // $endPos and clears $isSelectionStarted, so the range collapses on the next
  // drag move, not at once. A held pointer writes no caret and no theme;
  // pointerup sets the theme for the marked row.
  if (pointerMoved) return;
  appliedRow = row1;
  if (row1 == null) {
    paintedViewRow.value = null;
    paintCanvasRanges();
    if (!pointerDown) setRowTheme(view, null);
    return;
  }
  // A held pointer or a changed caret-origin row paints only the mark: a caret
  // write would discard the drag range. An unchanged caret-origin row writes the
  // caret so both editors band it.
  const rowIsSame = props.rows[row1 - 1]?.kind === 'same';
  const writeRow = !pointerDown && !caretOnRow && (origin === 'table' || rowIsSame);
  const painted = writeRow ? setCaretViewRow(view, row1) : paintRowMark(row1);
  paintedViewRow.value = painted ? row1 : null;
  // A changed caret-origin row must not light the line this pane's caret still
  // sits on: only a row that holds this pane's caret gets the theme.
  const themeRow = painted && (origin === 'table' || caretOnRow || writeRow) ? row1 : null;
  // Skip the theme where the caret write was skipped: a press must not repaint
  // under the held button, and a table row that already holds this pane's caret
  // needs no write once the caret theme is on it.
  if (pointerDown || (caretOnRow && caretThemeRow === row1)) {
    return;
  }
  // A filler row owns no line on this side, so keep the idle theme: the caret
  // theme would light the line the caret was left on.
  setRowTheme(view, themeRow);
}

/**
 * Navigation jump: focus this canvas, then write the caret for the jumped row.
 * Sudu paints the caret glyph only while the canvas has focus.
 */
function focusCurrentRow(row1?: number): void {
  if (!view || blankedGutter.value) return;
  view.focus();
  if (row1 != null) applyCurrentViewRow(row1);
}

/** Metrics row click marks both panes through select-view-row and never scrolls either plane. A filler row has no source line on this side, so this metrics plane deliberately ignores the click (PR-DIFF-234). The canvas path emits the click too; the parent ignores a row with no line on this side. */
function onRowClick(line: number): void {
  // A blanked side has no caret; forwarding would paint the sibling's real line.
  if (blankedGutter.value) return;
  const row = props.rows[line - 1];
  if (!row || sideLine(row) == null) return;
  emit('select-view-row', line, 'table');
}

/** Scroll only when the row sits outside the visible table area, so one caret step never jumps. */
function revealViewRowIfOutside(line: number): void {
  const scroll = tableScrollEl.value;
  if (!scroll) return;
  const top = (line - 1) * rowH.value;
  const viewTop = scroll.scrollTop;
  // clientHeight is 0 until layout; then no row is visible and the scroll below applies.
  if (top >= viewTop && top + rowH.value <= viewTop + scroll.clientHeight) return;
  const css = top < viewTop ? top : Math.max(0, top + rowH.value - scroll.clientHeight);
  setScrollCss(css);
  // setScrollCss swallows its own table echo, so the sibling pane must be told directly.
  emitScrollDevice(getScrollCss());
}

/** Map a 1-based document line to its aligned view row, mark it, scroll only at the edge. */
function markDocLine(docLine: number): void {
  const viewIndex = props.rows.findIndex((r) => sideLine(r) === docLine);
  if (viewIndex < 0) return;
  revealViewRowIfOutside(viewIndex + 1);
  // Before the model lands ranges, the parent rejects row marks for baseline views.
  if (props.rowsFromModel) applyCurrentViewRow(viewIndex + 1, 'caret');
  emit('select-view-row', viewIndex + 1, 'caret');
}

/**
 * SideDiff caret listener. It reports every caret line change: arrow keys, a
 * horizontal key that wraps the caret to another row, Home/End, clicks and
 * drags. A write from setCaretViewRow echoes here; applyingCaret drops it so the
 * parent's currentViewRow change cannot mark a second row.
 */
function onCaretLine(lineNumber: number): void {
  if (disposed || applyingCaret) return;
  markDocLine(lineNumber);
}

/** Capture document caret before SideDiff's canvas mousedown moves it. */
function onEditorPointerDownCapture(event: PointerEvent): void {
  if (event.button !== 0 && event.button !== 2) return;
  // The right button opens the Copy menu. Snapshot the selected text now, before
  // the menu opens; Sudu keeps the selection because its mousedown handler skips
  // every non-left button.
  if (event.button === 2) copyMenuText.value = suduSelectionText();
  if (pointerPressed) return;
  pointerDown = true;
  pointerPressed = true;
  pointerButton = event.button;
  pointerIdAtDown = event.pointerId;
  pointerMoved = false;
  if (!view) return;
  caretAtPointerDown = sideDiffCaretLine(view);
}

/** SideDiff paints a drag selection itself; a moved press marks the drag window. */
function onEditorPointerMove(event: PointerEvent): void {
  if (event.pointerId !== undefined && event.pointerId !== pointerIdAtDown) return;
  // A released button reports a move with no buttons held; only a live press drags.
  const buttonBits = [1, 4, 2];
  const held = pointerButton != null && (event.buttons & (buttonBits[pointerButton] ?? 0)) !== 0;
  if (pointerDown && pointerButton === 0 && held) pointerMoved = true;
  // The same move means the release handler was missed: end the press.
  else if (pointerDown && !held) {
    pointerDown = false;
    pointerPressed = false;
    pointerMoved = false;
    appliedRow = undefined;
    pointerButton = null;
    pointerIdAtDown = null;
    const row1 = props.currentViewRow ?? null;
    appliedRow = row1;
    const row = row1 == null ? null : props.rows[row1 - 1];
    const painted = row != null && sideLine(row) != null && !blankedGutter.value;
    paintedViewRow.value = painted ? row1 : null;
    paintCanvasRanges();
    if (view) setRowTheme(view, painted && row1 != null && caretAtViewRow(view, row1) ? row1 : null);
  }
}

function onEditorPointerUp(event: PointerEvent): void {
  if (event.pointerId !== undefined && event.pointerId !== pointerIdAtDown) return;
  if (event.type !== 'pointercancel' && pointerButton != null && event.button !== undefined && event.button !== pointerButton) return;
  const pressed = pointerPressed;
  pointerPressed = false;
  const dragged = pointerMoved;
  pointerDown = false;
  pointerMoved = false;
  pointerButton = null;
  pointerIdAtDown = null;
  // The window listener also hears a release from the sibling pane; that pane owns the paint.
  if (!pressed) return;
  if (!view) return;
  if (!dragged) {
    // A held pointer skipped the theme, so a plain click paints the caret row now.
    // A click that leaves the caret static (code map, gutter, scrollbar) marks a
    // row this pane's caret does not sit on, so that row keeps the idle theme.
    const row1 = paintedViewRow.value;
    setRowTheme(view, row1 != null && caretAtViewRow(view, row1) ? row1 : null);
    return;
  }
  // The drag window dropped the shared mark change, so repaint only this pane's
  // caret theme for the row it moved to. A caret write would collapse the range.
  const row1 = props.currentViewRow ?? null;
  appliedRow = row1;
  const row = row1 == null ? null : props.rows[row1 - 1];
  const painted = row != null && sideLine(row) != null && !blankedGutter.value;
  paintedViewRow.value = painted ? row1 : null;
  paintCanvasRanges();
  setRowTheme(view, painted && row1 != null && caretAtViewRow(view, row1) ? row1 : null);
}

/** View row under the pointer. The canvas paints at `lineHeight * i - scroll`, so add the scroll. */
function viewRowAtPointer(event: MouseEvent): number | null {
  const row = Math.floor((event.offsetY + getScrollCss()) / rowH.value) + 1;
  return row >= 1 && row <= props.rows.length ? row : null;
}

/**
 * Canvas click. SideDiff moves the caret in its own canvas mousedown listener,
 * which runs before this host listener on bubble, so a text-row click already
 * reads the clicked document line. A click that leaves the caret unchanged (gutter,
 * filler row, the blank band below the last row, or the row the caret already sits
 * on) marks the pointer's row instead.
 * Scroll both planes only when the marked row sits outside the visible table area.
 */
function onEditorMouseDown(event: MouseEvent): void {
  if (event.button !== 0 || !view) return;
  const docLine = sideDiffCaretLine(view);
  if (docLine == null) return;
  // The caret did not move, so this click hit a gutter, a filler row, the blank
  // band below the last row, or the row the caret already sits on: mark the
  // pointer's row, not the stale caret line.
  // Boot / unmarked still emits so a first click on line 1 marks.
  if (caretAtPointerDown != null && docLine === caretAtPointerDown) {
    const clicked = viewRowAtPointer(event);
    if (clicked == null) return;
    // A filler row has no line on this side: emit the click, but never scroll back.
    const row = props.rows[clicked - 1];
    if (row && sideLine(row) != null) revealViewRowIfOutside(clicked);
    emit('select-view-row', clicked, 'caret');
    return;
  }
  markDocLine(docLine);
}

/**
 * Sudu SideDiff does not expose a stable editor field: `$editor0` to `$editor6`
 * are field names of different TeaVM classes and `$editor7` is an editor method.
 * A library field rename therefore breaks a pinned index, so walk for the node
 * that owns `$model`, then hand `selectedTextFromSudu` that editor and the
 * document text this pane set, so a canvas drag reads back as a string.
 */
function suduSelectionText(): string | null {
  if (!view || canvasText == null || blankedGutter.value) return null;
  const editor = findSuduEditor(view);
  if (!editor) return null;
  return selectedTextFromSudu({ getText: () => canvasText ?? '', $editor0: editor });
}

function onEditorContextMenu(event: MouseEvent): void {
  copyMenu.value = { x: event.clientX, y: event.clientY };
  copyMenuStyle.value = {
    position: 'fixed',
    left: `${event.clientX}px`,
    top: `${event.clientY}px`,
  };
  void nextTick(() => clampCopyMenu(event.clientX, event.clientY));
}

function clampCopyMenu(x: number, y: number): void {
  const el = copyMenuEl.value;
  if (!el) return;
  const { width, height } = el.getBoundingClientRect();
  const left = Math.max(
    4,
    Math.min(x + width > window.innerWidth ? x - width : x, window.innerWidth - width - 4),
  );
  const top = Math.max(
    4,
    Math.min(y + height > window.innerHeight ? y - height : y, window.innerHeight - height - 4),
  );
  copyMenuStyle.value = { position: 'fixed', left: `${left}px`, top: `${top}px` };
}

function closeCopyMenu(): void {
  // Any close drops the right-press snapshot, so a later Ctrl+C reads the live range.
  copyMenuText.value = null;
  copyMenu.value = null;
}

function onCopyMenuPointerDown(event: PointerEvent): void {
  if (!copyMenu.value) return;
  const node = event.target as Node | null;
  if (node && copyMenuEl.value?.contains(node)) return;
  closeCopyMenu();
}

function onCopyMenuKeydown(event: KeyboardEvent): void {
  if (!copyMenu.value || event.key !== 'Escape') return;
  event.preventDefault();
  closeCopyMenu();
}

/** Write the Sudu drag selection. A caret with no range leaves the clipboard alone. */
function copySelection(text?: string): void {
  // The menu writes what the right-press snapshotted; Ctrl+C passes its one live read.
  writeClipboard(copyMenuText.value ?? text ?? suduSelectionText());
}

function writeClipboard(text: string | null): void {
  closeCopyMenu();
  if (!text) return;
  const write = navigator.clipboard?.writeText?.bind(navigator.clipboard);
  if (write) {
    void write(text).catch(() => fallbackCopy(text));
    return;
  }
  fallbackCopy(text);
}

/** Same clipboard fallback as SuduCodePane; that pane stays untouched (PR-DIFF-237). */
function fallbackCopy(text: string): void {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  document.body.appendChild(ta);
  ta.select();
  try {
    document.execCommand('copy');
  } finally {
    ta.remove();
  }
}

function onEditorKeyDown(event: KeyboardEvent): void {
  if (
    !(event.ctrlKey || event.metaKey) ||
    event.shiftKey ||
    event.altKey ||
    // Match the physical key: a Cyrillic or Greek layout sends key 'с', code stays 'KeyC'.
    event.code !== 'KeyC'
  ) return;
  const text = suduSelectionText();
  if (text == null) return;
  event.preventDefault();
  copySelection(text);
}

watch(copyMenu, (open) => {
  if (open) {
    document.addEventListener('pointerdown', onCopyMenuPointerDown, true);
    document.addEventListener('keydown', onCopyMenuKeydown, true);
    window.addEventListener('scroll', closeCopyMenu, true);
    return;
  }
  document.removeEventListener('pointerdown', onCopyMenuPointerDown, true);
  document.removeEventListener('keydown', onCopyMenuKeydown, true);
  window.removeEventListener('scroll', closeCopyMenu, true);
}, { flush: 'sync' });

function bindTableScroll(): void {
  if (tableScrollEl.value) return;
  tableScrollEl.value =
    rootEl.value?.querySelector<HTMLElement>('[data-testid="source-metrics-scroll"]') ?? null;
  if (tableScrollEl.value) {
    lastTableScrollTop = tableScrollEl.value.scrollTop;
    lastTableScrollLeft = tableScrollEl.value.scrollLeft;
    tableScrollEl.value.addEventListener('scroll', onTableScroll);
  }
}

/** The metrics table owns the gutter measurement; the head mirrors its value. */
function onTableGutter(width: number): void {
  scrollbarGutterW.value = width;
}

let focusAfterBoot: Element | null | undefined;

async function boot(): Promise<void> {
  if (blankedGutter.value) return;
  if (booting || view || disposed) return;
  if (!props.workers) return;
  booting = true;
  try {
    const api = await loadSuduApi();
    if (disposed || !editorHost.value || !props.workers || blankedGutter.value) return;
    suduApi = api;
    editorHost.value.id = containerId;
    view = api.newSideDiff(
      {
        containerId,
        workers: props.workers,
        theme: idleTheme.value,
        readonly: true,
        // Keep the language parser so both sides keep syntax colors.
        disableParser: false,
      },
      props.side === 'left',
    );
    // Hide the code map through the public API; theme and model writes never make it visible again.
    view.setCodeMapVisible(false);
    if (props.diffModel) bindDiffModel(props.diffModel);
    // Match SuduCodePane: metrics table is the scroll chrome; hide the canvas bar.
    view.setVScrollVisible(false);
    view.setCaretListener(onCaretLine);
    view.setVScrollListener(onEditorScroll);
    bindTableScroll();
    // The diff view paints the same font as this table, so read its geometry
    // instead of measuring a second editor.
    const current = view;
    const measured = await waitForGeometry(current, () => disposed || view !== current);
    if (disposed || view !== current) return;
    measurement.value = measured;
    rowH.value = measured.rowHeightCss;
    // A wheel over the metrics table before SideDiff booted is a real user scroll.
    // The seed carries its producing ratio: a zoom without a resize event must not
    // reinterpret the device offset at the live ratio.
    const pendingRow = pendingScrollRow;
    const pendingBase =
      pendingScrollCss ??
      (pendingScroll ? cssScrollFromDevice(pendingScroll.devicePos, pendingScroll.dpr) : null);
    const seeded = pendingBase != null || pendingRow != null;
    const initial =
      (pendingRow != null
        ? revealTargetCss(pendingRow, tableScrollEl.value, pendingBase ?? undefined)
        : null) ??
      pendingBase ??
      (tableScrollEl.value ? getScrollCss() : null);
    const userScrolledBeforeBoot = preBootUserScroll;
    preBootUserScroll = false;
    pendingScroll = null;
    pendingScrollCss = null;
    pendingScrollRow = null;
    // Let the measured row heights reach the DOM before clamping the scroll offset.
    if (initial != null) {
      void nextTick(() => {
        if (disposed || !view) return;
        setScrollCss(initial);
        // An adopted table offset is a user scroll; mirror it to the sibling pane.
        if (!seeded && (initial || userScrolledBeforeBoot)) emitScrollDevice(getScrollCss());
      });
    }
    paintCanvasRanges();
    // A Navigate By that landed before boot still needs the caret / theme.
    appliedRow = undefined;
    applyCurrentViewRow(props.currentViewRow ?? null, 'table');
    const focusIntent = focusAfterBoot;
    focusAfterBoot = undefined;
    const active = document.activeElement;
    const focusWasLost = active == null || active === document.body;
    const focusIntentIsValid =
      focusIntent !== undefined &&
      (active === focusIntent || focusWasLost || focusIsLocal());
    if (props.focused && (focusIntentIsValid || focusIsLocal() || focusWasLost)) {
      focusCurrentRow(props.currentViewRow ?? undefined);
    }
    loadError.value = null;
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : String(e);
  } finally {
    booting = false;
  }
}

/**
 * Browser zoom changes the device ratio without remounting. Re-measure, then
 * reapply the current CSS offset through the shared sync path so rows stay put.
 */
function applyZoomMeasurement(measured: DiffMeasurement, topRow: number): void {
  if (disposed) return;
  measurement.value = measured;
  rowH.value = measured.rowHeightCss;
  // The table still has the old row height until Vue flushes; restoring now clamps
  // against the short scrollHeight and that offset never gets rewritten.
  const top = topRow * rowH.value;
  void nextTick(() => {
    setScrollCss(top);
  });
}

function onViewportResize(): void {
  const currentDpr = window.devicePixelRatio || 1;
  // A zoom that fires a resize re-measures both panes, so a seed produced at another
  // ratio is dropped. A resize that keeps the ratio keeps the seed.
  if (pendingScroll && pendingScroll.dpr !== currentDpr) pendingScroll = null;
  const held = measurement.value;
  // Boot owns the first offset while geometry is pending; a resize must not replace its seeds.
  if (!view || disposed || !suduApi || !props.workers || !held) return;
  // Equal ratio is no zoom, but a capped fallback read still needs its re-measure.
  if (held.settled && currentDpr === held.dpr) return;
  const oldRowH = rowH.value;
  const topRow = oldRowH > 0 ? Math.floor(getScrollCss() / oldRowH) : 0;
  const epoch = ++resizeEpoch;
  // Sudu recomputes its device line height in its own resize handler, which runs
  // after this one; read the settled geometry on the next frame.
  requestAnimationFrame(() => {
    if (epoch !== resizeEpoch || disposed || !view) return;
    const source = view;
    void waitForGeometry(source, () => disposed || view !== source).then((measured) => {
      if (epoch !== resizeEpoch) return;
      applyZoomMeasurement(measured, topRow);
    });
  });
}

watch(
  () => props.workers,
  () => {
    void boot();
  },
);

watch(
  () => props.diffModel,
  (model) => {
    // setModel replaces the document the ranges were written on.
    bindDiffModel(model);
    appliedRow = undefined;
    // setModel drops the painted caret theme, so the next apply must rewrite it.
    caretThemeRow = null;
    // A new document lost the caret, so write it for sideLine(currentViewRow).
    applyCurrentViewRow(props.currentViewRow ?? null, 'table');
  },
);

// A workspace fill swaps placeholder text for real text on one side.
watch(blankedGutter, (blanked) => {
  appliedRow = undefined;
  // A blanked side has no boot to fail; a real side that lost its boot retries.
  if (blanked) loadError.value = null;
  else if (!view) {
    void boot();
  } else if (props.focused) {
    void nextTick(() => {
      const active = document.activeElement;
      if (props.focused && (focusIsLocal() || active == null || active === document.body)) {
        focusCurrentRow(props.currentViewRow ?? undefined);
      }
    });
  }
  applyCurrentViewRow(props.currentViewRow ?? null, 'table');
  // The editor unmounts with the card; move focus there instead of dropping it.
  if (blanked && props.focused) void nextTick(() => noContentEl.value?.focus());
});

// A mark set before the model lands has no caret yet; re-apply it once rows exist.
watch(
  () => props.rowsFromModel,
  (fromModel) => {
    appliedRow = undefined;
    if (fromModel) applyCurrentViewRow(props.currentViewRow ?? null, props.currentViewRowOrigin);
  },
);

watch(
  () => props.searchQuery,
  () => {
    paintCanvasRanges();
  },
);

watch(
  () => props.currentViewRow,
  (row) => {
    applyCurrentViewRow(row ?? null, props.currentViewRowOrigin);
  },
);

// A metrics click on the already-marked row changes only the origin; the pane
// still writes its caret when that caret sits on another row.
watch(
  () => props.currentViewRowOrigin,
  () => {
    applyCurrentViewRow(props.currentViewRow ?? null, props.currentViewRowOrigin);
  },
);

/** Report theme flip: rewrite the live SideDiff palette (idle or caret). */
watch(idleTheme, () => {
  if (!view) return;
  setRowTheme(view, caretThemeRow);
});

/** Land copy menu inside `.pr-root` so light `--pr-*` tokens resolve. */
const portalTarget = ref<string | HTMLElement>('body');

onMounted(() => {
  portalTarget.value = resolvePrRootPortal(rootEl.value);
  const root = rootEl.value?.closest('.pr-root');
  if (root) {
    themeAttrObserver = new MutationObserver(() => {
      reportThemeTick.value += 1;
    });
    themeAttrObserver.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  }
  bindTableScroll();
  window.addEventListener('resize', onViewportResize);
  window.addEventListener('pointermove', onEditorPointerMove);
  window.addEventListener('pointerup', onEditorPointerUp);
  window.addEventListener('pointercancel', onEditorPointerUp);
  void boot();
});

onBeforeUnmount(() => {
  disposed = true;
  themeAttrObserver?.disconnect();
  themeAttrObserver = null;
  closeCopyMenu();
  window.removeEventListener('resize', onViewportResize);
  window.removeEventListener('pointermove', onEditorPointerMove);
  window.removeEventListener('pointerup', onEditorPointerUp);
  window.removeEventListener('pointercancel', onEditorPointerUp);
  endMetricResizeSession();
  tableScrollEl.value?.removeEventListener('scroll', onTableScroll);
  tableScrollEl.value = null;
  view?.highlightRanges(null);
  view?.setCaretListener(null);
  view?.dispose();
  view = null;
});

/** Parent-driven scroll (keeps pane A's wheel in sync with pane B); returns the adopted or null when it deferred. */
function setScrollCss(css: number): number | null {
  pendingScrollCss = css;
  pendingScroll = null;
  pendingScrollRow = null;
  const dpr = window.devicePixelRatio || 1;
  if (!view) return null;
  pendingScrollCss = null;
  const scroll = tableScrollEl.value;
  if (scroll) {
    // Arm the echo sentinel only when the write moves the table: a no-op write
    // emits no scroll event, and a stale sentinel would swallow the user's next one.
    const before = scroll.scrollTop;
    scroll.scrollTop = css;
    if (scroll.scrollTop !== before) mirroredScrollTop = scroll.scrollTop;
  }
  // Clamp to the table's range so table rows and the canvas share one offset.
  const applied = scroll ? scroll.scrollTop : css;
  const devicePos = deviceScrollFromCss(applied, dpr);
  pendingEcho = devicePos;
  lastEditorScrollPos = devicePos;
  view.setVScrollPos(devicePos);
  pendingEcho = -1;
  scrollCss.value = applied;
  return applied;
}

/**
 * Target scroll offset for a view row: a strictly interior visible row stays
 * put, a visible edge row scrolls one row to reveal its neighbor, and an
 * off-screen row reveals one neighbor on each side.
 */
function revealTargetCss(
  index: number,
  scroll: HTMLElement | null,
  viewTopOverride?: number,
): number {
  const rowHeight = rowH.value;
  const rowTop = Math.max(0, index * rowHeight);
  const viewHeight = scroll?.clientHeight ?? 0;
  if (!scroll || viewHeight <= 0) return rowTop;
  const viewTop = viewTopOverride ?? scroll.scrollTop;
  const viewBottom = viewTop + viewHeight;
  const maxScroll = Math.max(0, props.rows.length * rowHeight - viewHeight);
  if (rowTop >= viewTop - 0.5 && rowTop + rowHeight <= viewBottom + 0.5) {
    if (rowTop + 2 * rowHeight > viewBottom + 0.5 && index + 1 < props.rows.length) {
      return Math.min(maxScroll, Math.max(0, viewTop + rowHeight));
    }
    if (rowTop - rowHeight < viewTop - 0.5 && index > 0) {
      return Math.min(maxScroll, Math.max(0, viewTop - rowHeight));
    }
    return viewTop;
  }
  // Short panes cannot fit both neighbor rows: keep the target row in view.
  const keepTargetVisible = (target: number): number => {
    let clamped = Math.min(maxScroll, Math.min(target, rowTop));
    if (viewHeight >= rowHeight) clamped = Math.max(clamped, rowTop + rowHeight - viewHeight);
    return clamped;
  };
  if (rowTop < viewTop) return keepTargetVisible(Math.max(0, (index - 1) * rowHeight));
  return keepTargetVisible(Math.min(maxScroll, Math.max(0, (index + 2) * rowHeight - viewHeight)));
}

/** Jump to a view row (change navigation); returns the applied device offset, or null when the write deferred. */
function scrollToRow(index: number): number | null {
  const row = Math.max(0, index);
  const scroll = tableScrollEl.value;
  if (!measurement.value || !view || !scroll) {
    // A deferred jump supersedes an earlier pre-boot table scroll.
    preBootUserScroll = false;
    pendingScrollRow = row;
    // Keep any pending mirror as the base offset; boot evaluates the jump against it.
    return null;
  }
  pendingScrollRow = null;
  const css = revealTargetCss(row, scroll);
  const adopted = css === getScrollCss() ? css : setScrollCss(css);
  if (adopted == null) return null;
  return deviceScrollFromCss(adopted, window.devicePixelRatio || 1);
}

function getScrollCss(): number {
  return tableScrollEl.value?.scrollTop ?? scrollCss.value;
}

function requestFocusAfterBoot(): void {
  if (!view) focusAfterBoot = document.activeElement;
}

defineExpose({ setScrollDevice, scrollToRow, focusCurrentRow, requestFocusAfterBoot });
</script>

<template>
  <div
    ref="rootEl"
    class="pr-src-diff-pane"
    role="region"
    :aria-label="t(side === 'left' ? 'sourceDiffLeftPane' : 'sourceDiffRightPane', locale)"
    :data-side="side"
    :data-testid="`source-diff-pane-${side}`"
    :style="{ '--pr-src-gutter-w': `${gutterCss}px` }"
  >
    <div class="pr-src-diff-pane__bar">
      <SourcePillSelect
        class="pr-src-diff-pane__file"
        :caption="t('sourceDiffSourcePane', locale)"
        :model-value="activeFileId"
        :options="fileOptions"
        :test-id="`source-diff-file-${side}`"
        :locale="locale"
        @update:model-value="emit('select-file', $event)"
      />
      <SourcePillSelect
        class="pr-src-diff-pane__nav"
        :caption="t('sourceNavigateBy', locale)"
        :model-value="navigateValue"
        :options="navigateOptions"
        :test-id="`source-diff-navigate-${side}`"
        :locale="locale"
        @update:model-value="emit('update:navigateBy', $event)"
      />
      <button
        v-if="workspaceAvailable && workspaceTitle !== '' && loadError == null && !noContentCard"
        type="button"
        class="pr-src-diff-pane__workspace-pick"
        :data-testid="`source-diff-workspace-pick-${side}`"
        :title="t('sourceImport', locale)"
        :aria-label="t('sourceImport', locale)"
        @click="emit('pick-workspace')"
      >
        <img
          :src="workspacePickIcon"
          class="pr-src-diff-pane__workspace-icon"
          alt=""
          aria-hidden="true"
        >
        <span class="pr-src-diff-pane__workspace-pick-label">{{ t('sourceImport', locale) }}</span>
      </button>
    </div>
    <div
      class="pr-src-diff-pane__surface"
      :class="{ 'pr-src-diff-pane__surface--focused': focused }"
    >
      <div
        class="pr-src-diff-pane__head"
        data-testid="source-diff-head"
        :style="{ height: `${rowH}px`, lineHeight: `${rowH}px` }"
      >
        <div class="pr-src-diff-pane__head-editor">
          <table class="pr-src-diff-pane__head-table">
            <colgroup>
              <col class="pr-src-diff-pane__col-line">
              <col>
            </colgroup>
            <thead>
              <tr>
                <th title="#">
                  #
                </th>
                <th :title="t('sourceDiffSourcePane', locale)">
                  {{ t('sourceDiffSourcePane', locale) }}
                </th>
              </tr>
            </thead>
          </table>
        </div>
        <div
          class="pr-src-diff-pane__head-metrics"
          :style="headStyle"
        >
          <div
            ref="headMetricsEl"
            class="pr-src-diff-pane__head-cols"
            data-testid="source-diff-head-cols"
          >
            <table class="pr-src-diff-pane__head-table">
              <colgroup>
                <col
                  v-for="col in metricColumns"
                  :key="col.id"
                  :class="`pr-src-metrics__col--${col.id}`"
                  :style="metricColStyle(col.id)"
                >
              </colgroup>
              <thead>
                <tr>
                  <th
                    v-for="col in metricColumns"
                    :key="col.id"
                    :title="col.label"
                    class="pr-src-diff-pane__metric-th"
                    :class="[
                      { 'pr-src-diff-pane__metric-th--pad': isValueMetricKind(col.kind) },
                      isValueMetricKind(col.kind) ? valueMetricEdgeClass(col.id) : null,
                    ]"
                  >
                    <span class="pr-src-diff-pane__th-label">{{ col.label }}</span>
                    <span
                      v-if="sourceColCanResize(metricColIds, col.id)"
                      class="pr-src-diff-pane__col-resize"
                      data-testid="source-col-resize"
                      :data-col="col.id"
                      role="separator"
                      :aria-label="t('sourceResizeColumn', locale)"
                      @pointerdown="onMetricColResizeDown(col.id, $event)"
                    />
                  </th>
                </tr>
              </thead>
            </table>
          </div>
        </div>
      </div>
      <div class="pr-src-diff-pane__body">
        <div class="pr-src-diff-pane__code">
          <div
            ref="editorHost"
            class="pr-src-diff-pane__editor"
            :inert="blankedGutter ? true : undefined"
            @pointerdown.capture="onEditorPointerDownCapture"
            @pointermove="onEditorPointerMove"
            @mousedown="onEditorMouseDown"
            @keydown.capture="onEditorKeyDown"
            @contextmenu.capture.prevent.stop="onEditorContextMenu"
          />
          <div
            v-if="noContentCard"
            ref="noContentEl"
            class="pr-src-diff__empty pr-src-diff-pane__no-content"
            :data-testid="`source-diff-no-content-${side}`"
            role="group"
            :aria-labelledby="noContentHintId"
            tabindex="-1"
          >
            <span
              :id="noContentHintId"
              class="pr-src-diff__empty-hint"
            >{{ t('sourceDiffNoContent', locale) }}</span>
            <button
              v-if="workspaceAvailable && workspaceTitle !== ''"
              type="button"
              class="pr-src-diff__empty-btn"
              :data-testid="`source-diff-workspace-pick-${side}`"
              :title="workspaceTitle"
              :aria-label="workspaceTitle"
              @click="emit('pick-workspace')"
            >
              <PrIcon name="add-baseline" />
            </button>
          </div>
        </div>
        <p
          v-if="loadError"
          class="pr-src-diff-pane__error"
          :data-testid="`source-diff-error-${side}`"
        >
          {{ loadError }}
        </p>
        <SourceMetricsTable
          v-model:column-widths="metricColWidths"
          :file="viewMetrics"
          :hide-empty-columns="false"
          :row-tones="rowTones"
          :current-line="paintedViewRow"
          :row-height-css="rowH"
          :show-header="false"
          :show-line-numbers="false"
          :locale="locale"
          @row-click="onRowClick"
          @scroll-left="onMetricsScrollLeft"
          @scroll-gutter="onTableGutter"
        />
      </div>
    </div>
    <Teleport :to="portalTarget">
      <div
        v-if="copyMenu"
        ref="copyMenuEl"
        class="pr-src-diff-menu"
        role="menu"
        data-testid="source-diff-context-menu"
        :style="copyMenuStyle"
        @contextmenu.prevent.stop
      >
        <button
          type="button"
          class="pr-src-diff-menu__item"
          role="menuitem"
          data-testid="source-diff-context-copy"
          @click="copySelection()"
        >
          {{ t('sourceCopy', locale) }}
        </button>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.pr-src-diff-pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  background: var(--pr-src-bg-deep, #1f1f1f);
  /* Head and body share one split; the head table must line up with the code plane. */
  --pr-src-editor-ratio: 55.5%;
}

.pr-src-diff-pane__bar {
  box-sizing: border-box;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 5px 10px;
}

.pr-src-diff-pane__bar :deep(.pr-source-view__field) {
  min-width: 44px;
}

.pr-src-diff-pane__bar {
  /* Pill chrome inherits `--pr-src-*` from `.pr-root` (#395 light). */
  --pr-src-pill-bg: var(--pr-src-bg-control, #ffffff0d);
  --pr-src-pill-border: transparent;
  --pr-src-pill-text: var(--pr-src-label, #999999);
  --pr-src-pill-radius: 4px;
}

.pr-src-diff-pane__nav :deep(.pr-source-view__select) {
  width: 174px;
  max-width: 174px;
}

.pr-src-diff-pane__surface {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  /* Same divider/accent 2px frame as SourceView so focused and unfocused panes keep one geometry. */
  border: 2px solid var(--pr-divider, #3a3a3a);
  border-radius: 6px;
  overflow: hidden;
  background: var(--pr-src-bg-body, #1a1a1a);
}

.pr-src-diff-pane__surface--focused {
  border-color: var(--pr-src-accent, #3078f0);
}

.pr-src-diff-pane__head {
  box-sizing: border-box;
  display: flex;
  flex: 0 0 auto;
  overflow: hidden;
  background: var(--pr-src-bg-header, #2a2a2a);
  border-bottom: 1px solid var(--pr-src-border, #353535);
  border-radius: 6px 6px 0 0;
}

.pr-src-diff-pane__head-editor {
  flex: 0 0 var(--pr-src-editor-ratio, 55.5%);
  min-width: 0;
  overflow: hidden;
}

.pr-src-diff-pane__head-metrics {
  box-sizing: border-box;
  flex: 1 1 0;
  min-width: 0;
  overflow: hidden;
  border-left: 1px solid var(--pr-src-border-soft, #2a2a2a);
  /* Reserve the body scrollbar width, or header and body columns drift by 12px.
     The measured gutter wins when the browser ignores `::-webkit-scrollbar`. */
  padding-inline-end: var(--pr-scrollbar-gutter-w, var(--pr-scrollbar-w));
}

.pr-src-diff-pane__head-cols {
  height: 100%;
  /* Body metrics owns the horizontal scroll; this clip follows its scrollLeft. */
  overflow: hidden;
}

.pr-src-diff-pane__head-table {
  width: 100%;
  height: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
  font-size: var(--pr-src-font-size, 11px);
  font-weight: 400;
  background: var(--pr-src-bg-header, #2a2a2a);
}

.pr-src-diff-pane__head-table th {
  padding: 0 8px;
  color: var(--pr-src-label, #b3b3b3);
  text-align: left;
  font-weight: 400;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  background: var(--pr-src-bg-header, #2a2a2a);
}

.pr-src-diff-pane__head-table th:last-child {
  border-top-right-radius: 6px;
}

/* 1130 value-metric headers: 16px outer / 12px between (match SourceMetricsTable body). */
.pr-src-diff-pane__head-metrics .pr-src-diff-pane__head-table th.pr-src-diff-pane__metric-th--pad {
  padding: 0 6px;
}

.pr-src-diff-pane__head-metrics
  .pr-src-diff-pane__head-table
  th.pr-src-diff-pane__metric-th--pad.pr-src-diff-pane__metric-th--first {
  padding-left: 16px;
}

.pr-src-diff-pane__head-metrics
  .pr-src-diff-pane__head-table
  th.pr-src-diff-pane__metric-th--pad.pr-src-diff-pane__metric-th--last {
  padding-right: 16px;
}

.pr-src-diff-pane__metric-th {
  position: relative;
}

.pr-src-diff-pane__col-line {
  width: var(--pr-src-gutter-w, 20px);
}

.pr-src-diff-pane__th-label {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  padding-right: 6px;
}

/* Same rail as SuduCodePane / SourceMetricsTable — always-visible hit target. */
.pr-src-diff-pane__col-resize {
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

.pr-src-diff-pane__col-resize::before {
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

.pr-src-diff-pane__col-resize:hover,
.pr-src-diff-pane__col-resize:active {
  background: color-mix(in srgb, var(--pr-src-accent, #3078f0) 20%, transparent);
}

.pr-src-diff-pane__col-resize:hover::before,
.pr-src-diff-pane__col-resize:active::before {
  background: var(--pr-src-accent, #3078f0);
  width: 2px;
}

.pr-src-diff-pane__body {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
}

/* Metrics fill the remaining width so the head columns sit over their values. */
.pr-src-diff-pane__body :deep(.pr-src-metrics) {
  box-sizing: border-box;
  flex: 1 1 0;
  /* Divider between the code plane and the metrics plane, on the metrics side. */
  border-left: 1px solid var(--pr-src-border-soft, #2a2a2a);
}

.pr-src-diff-pane__code {
  position: relative;
  display: flex;
  flex: 0 0 var(--pr-src-editor-ratio, 55.5%);
  min-width: 0;
  overflow: hidden;
}

.pr-src-diff-pane__editor {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
}

/* Same card as the absent-baseline pane; it replaces the blank canvas text. */
.pr-src-diff__empty {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-width: 0;
  min-height: 0;
  color: var(--pr-src-label, #b3b3b3);
  font-size: 12px;
}

.pr-src-diff-pane__no-content {
  position: absolute;
  inset: 0;
  z-index: 1;
  /* The card owns its plane: a press on it must not reach the canvas underneath. */
  pointer-events: auto;
  background: var(--pr-src-bg-body, #1a1a1a);
}

.pr-src-diff-pane__no-content:focus-visible {
  outline: 2px solid var(--pr-playhead, #3078f0);
  outline-offset: 1px;
}

.pr-src-diff__empty-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--pr-src-accent, #317af7);
  cursor: pointer;
}

.pr-src-diff__empty-btn:hover:not(:disabled) {
  color: var(--pr-src-accent-hover, #5291ff);
}

.pr-src-diff__empty-btn:focus-visible {
  outline: 1px solid var(--pr-accent, #5291ff);
  outline-offset: 2px;
}

.pr-src-diff__empty-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* Pane-bar control: right edge, same 28px height as the select. */
.pr-src-diff-pane__workspace-pick {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 1 auto;
  margin-left: auto;
  max-width: 200px;
  height: 28px;
  min-width: min(96px, 100%);
  padding: 0 10px;
  border: 0;
  border-radius: 4px;
  background: var(--pr-src-bg-control, #363636);
  color: var(--pr-src-label, #b3b3b3);
  font-family: inherit;
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.pr-src-diff-pane__workspace-icon {
  flex: 0 0 13px;
  width: 13px;
  height: 13px;
}

.pr-src-diff-pane__workspace-pick-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pr-src-diff-pane__workspace-pick:hover {
  background: var(--pr-surface-hover, #404040);
}

.pr-src-diff-pane__error {
  position: absolute;
  margin: 8px;
  color: var(--pr-text-muted, #9aa0a6);
  font-size: 12px;
}

/* Canvas Copy menu, same chrome as the Source tab's Sudu menu (PR-DIFF-237). */
.pr-src-diff-menu {
  z-index: 10001;
  box-sizing: border-box;
  min-width: 140px;
  padding: 4px 0;
  border-radius: 6px;
  background: var(--pr-surface-raised, #363636);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.4);
  color: var(--pr-tab-inactive, #d0d0d0);
  font-size: 13px;
  user-select: none;
}

.pr-src-diff-menu__item {
  display: flex;
  align-items: center;
  box-sizing: border-box;
  width: 100%;
  height: 32px;
  padding: 8px 12px;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
}

.pr-src-diff-menu__item:hover,
.pr-src-diff-menu__item:focus-visible {
  background: var(--pr-surface-hover, #323232);
}
</style>
