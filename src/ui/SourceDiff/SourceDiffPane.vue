<script lang="ts">
import { cssRowHeight } from '../SourceView/editorTableSync';
import { SOURCE_TAB_EDITOR_FONT } from '../SourceView/sourceFonts';
import type { SuduApi, SuduWorkerPool } from '../SourceView/suduRuntime';

/** Same background SuduCodePane pins, so the diff canvas matches the Source tab. */
const SUDU_EDITOR_BG = { r: 0x1a, g: 0x1a, b: 0x1a };
const EDITOR_BG_HEX = `#${SUDU_EDITOR_BG.r.toString(16).padStart(2, '0')}${SUDU_EDITOR_BG.g
  .toString(16)
  .padStart(2, '0')}${SUDU_EDITOR_BG.b.toString(16).padStart(2, '0')}`;

/** Neutral band for theme 13/14 while a row is current; not a diff tone. */
const CURRENT_LINE_HEX = '#2a2a2a';

/** Shared band colors; probe WeakMap keys the hide-caret object below. */
const DIFF_EDITOR_THEME_BASE = {
  baseTheme: 'dark' as const,
  editorFont: { ...SOURCE_TAB_EDITOR_FONT, size: 12 },
  11: EDITOR_BG_HEX,
  // Left = current, right = baseline: left-only is added (green), right-only removed (red).
  // Muted greens mirror the red/#472628 lightness so bands stay in the dark palette.
  15: '#224332',
  17: '#432224',
  // 23 is the edited-region band for a changed row both files have.
  23: '#463520',
  // 24 is the edited-token overlay; match 23 so word bands cannot keep the default blue.
  24: '#463520',
  19: '#575757',
  20: '#575757',
  21: '#575757',
};

/**
 * Boot / idle: pin current-line indices to EditorBackground so Diff does not look
 * like line 1 is selected. Also the probe measurement WeakMap key — do not mutate.
 */
const DIFF_EDITOR_THEME = {
  ...DIFF_EDITOR_THEME_BASE,
  13: EDITOR_BG_HEX,
  14: EDITOR_BG_HEX,
};

/** After Navigate By / click: a neutral caret band marks the current line. */
const DIFF_EDITOR_THEME_CARET = {
  ...DIFF_EDITOR_THEME_BASE,
  13: CURRENT_LINE_HEX,
  14: CURRENT_LINE_HEX,
};

/**
 * Blanked placeholder side: the canvas paints no text, so its gutter numbers
 * would label rows that are not source. 19/20/21 are the LineNumber colours.
 */
const BLANKED_GUTTER_THEME = {
  ...DIFF_EDITOR_THEME,
  19: EDITOR_BG_HEX,
  20: EDITOR_BG_HEX,
  21: EDITOR_BG_HEX,
};
const BLANKED_GUTTER_CARET_THEME = {
  ...DIFF_EDITOR_THEME_CARET,
  19: EDITOR_BG_HEX,
  20: EDITOR_BG_HEX,
  21: EDITOR_BG_HEX,
};

interface DiffMeasurement {
  rowHeightCss: number;
  /** Editor ratio at settle. Sudu reports the live `window.devicePixelRatio`. */
  dpr: number;
  /**
   * Window ratio when this probe was created. A zoom during the wait moves
   * `dpr` with the window and leaves this behind, which is the signal to
   * measure again instead of trusting the line height of the old editor.
   */
  startedDpr: number;
  fontSize: number;
  fontFamily: string | null;
}

const measurementByTheme = new WeakMap<object, DiffMeasurement>();
/** One in-flight probe per theme, so the two panes share it. */
const inflightByTheme = new WeakMap<object, { dpr: number; promise: Promise<DiffMeasurement> }>();

/** ResizeObserver delivers the font on a later frame. A few frames is enough. */
const PROBE_FRAMES = 8;

/** Sudu paints its hidden code map over the last 15px of the editor host. */
const CODE_MAP_STRIP_PX = 15;

type ProbeEditor = ReturnType<SuduApi['newEditor']>;

function isMeasurementPromise(
  value: DiffMeasurement | Promise<DiffMeasurement>,
): value is Promise<DiffMeasurement> {
  return typeof (value as Promise<DiffMeasurement>).then === 'function';
}

function fallbackMeasurement(dpr: number): DiffMeasurement {
  return {
    rowHeightCss: 18,
    dpr,
    startedDpr: dpr,
    fontSize: SOURCE_TAB_EDITOR_FONT.size,
    fontFamily: SOURCE_TAB_EDITOR_FONT.family,
  };
}

/**
 * `lineHeight / dpr`, unrounded. A 17.5px row is 35 device px at ratio 2;
 * rounding it up to 18 makes every metrics row one device pixel taller than
 * the canvas line.
 */
function measurementFrom(
  editor: ProbeEditor,
  lineHeight: number,
  startedDpr: number,
): DiffMeasurement {
  const windowDpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const dpr = editor.getDevicePixelRatio() || windowDpr;
  const deviceFont = editor.getFontSize();
  const fallback = fallbackMeasurement(dpr);
  return {
    rowHeightCss: lineHeight > 0 ? cssRowHeight({ lineHeight, dpr }) : fallback.rowHeightCss,
    dpr,
    startedDpr,
    // getFontSize() is device pixels; the gutter measures in CSS px (SuduCodePane divides too).
    fontSize: deviceFont > 0 ? deviceFont / (dpr || 1) : fallback.fontSize,
    fontFamily: editor.getFontFamily() || fallback.fontFamily,
  };
}

function settleProbe(
  editor: ProbeEditor,
  host: HTMLElement,
  lineHeight: number,
  cache: boolean,
  startedDpr: number,
): DiffMeasurement {
  const measured = measurementFrom(editor, lineHeight, startedDpr);
  try {
    editor.dispose();
  } finally {
    host.remove();
  }
  // A timed-out 0 is the 18px fallback. Do not cache it: the next open can still
  // read a real line height. A probe that lost the in-flight slot, or whose ratio
  // moved, must not overwrite the one measurement this theme keeps.
  if (cache && lineHeight > 0) measurementByTheme.set(DIFF_EDITOR_THEME, measured);
  return measured;
}

function waitForLineHeight(editor: ProbeEditor): Promise<number> {
  return new Promise((resolve) => {
    let frames = 0;
    const tick = () => {
      const height = editor.getLineHeight();
      if (height > 0 || frames >= PROBE_FRAMES) {
        resolve(height);
        return;
      }
      frames += 1;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

/**
 * SideDiff exposes no geometry, so measure the font with a plain editor.
 * The host stays in the document (a detached host makes dispose log
 * "disconnectFromDom") and has a real box: `display: none` never fires
 * ResizeObserver, `getLineHeight()` stays 0, and the table locks to 18px.
 * Sudu applies the font on that observer, after `newEditor` returns. A positive
 * height is returned in this turn; a zero first read waits a few frames.
 */
function measureDiff(
  api: SuduApi,
  workers: SuduWorkerPool,
): DiffMeasurement | Promise<DiffMeasurement> {
  const currentDpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const cached = measurementByTheme.get(DIFF_EDITOR_THEME);
  // Zoom changes the device ratio; a cached measurement would desync the scroll scale.
  if (cached && cached.dpr === currentDpr) return cached;
  const pending = inflightByTheme.get(DIFF_EDITOR_THEME);
  if (pending && pending.dpr === currentDpr) return pending.promise;
  // A newer ratio replaces the slot. The previous promise must not still look
  // like the owner, or a zoom back to its ratio reuses the stale editor.
  if (pending) inflightByTheme.delete(DIFF_EDITOR_THEME);
  if (typeof document === 'undefined') return fallbackMeasurement(currentDpr);
  const host = document.createElement('div');
  host.id = `pr-src-diff-measure-${Math.random().toString(36).slice(2)}`;
  host.setAttribute('inert', '');
  host.setAttribute('aria-hidden', 'true');
  host.style.position = 'fixed';
  host.style.left = '-10000px';
  host.style.top = '0';
  host.style.width = '64px';
  host.style.height = '64px';
  host.style.pointerEvents = 'none';
  document.body.append(host);
  let editor: ProbeEditor | undefined;
  let handedOff = false;
  try {
    editor = api.newEditor({
      containerId: host.id,
      workers,
      readonly: true,
      disableParser: true,
      theme: DIFF_EDITOR_THEME,
    });
    const lineHeight = editor.getLineHeight();
    if (lineHeight > 0) {
      const dprNow = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
      const measured = settleProbe(editor, host, lineHeight, dprNow === currentDpr, currentDpr);
      handedOff = true;
      return measured;
    }
    const pendingEditor = editor;
    // Annotate before the self-compare in `.then`, or TS7022 treats `promise` as any.
    const promise: Promise<DiffMeasurement> = waitForLineHeight(pendingEditor).then((height) => {
      const current = inflightByTheme.get(DIFF_EDITOR_THEME);
      const stillMine = current?.promise === promise;
      if (stillMine) inflightByTheme.delete(DIFF_EDITOR_THEME);
      const dprNow = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
      return settleProbe(pendingEditor, host, height, stillMine && dprNow === currentDpr, currentDpr);
    });
    inflightByTheme.set(DIFF_EDITOR_THEME, { dpr: currentDpr, promise });
    handedOff = true;
    return promise;
  } finally {
    if (!handedOff) {
      try {
        editor?.dispose();
      } finally {
        host.remove();
      }
    }
  }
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
import {
  ensureSourceColWidths,
  sourceColCanResize,
  SOURCE_COL_WIDTH_MIN,
  startSourceColBoundaryResize,
} from '../SourceView/sourceColumnResize';
import SourceMetricsTable from '../SourceView/SourceMetricsTable.vue';
import SourcePillSelect, { type SourceSelectOption } from '../SourceView/SourcePillSelect.vue';
import PrIcon from '../PrIcon.vue';
import { cssScrollFromDevice, deviceScrollFromCss } from '../SourceView/editorTableSync';
import { matchRanges } from '../searchHighlight';
import { loadSuduApi } from '../SourceView/suduRuntime';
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
    /** Vertical scroll in device px (parent mirrors it into the other pane). */
    scrollListener?: (devicePos: number) => void;
    /** Metric column emphasized by Navigate By. */
    highlightColumn?: string | null;
    /**
     * 1-based aligned view row for metrics current + SideDiff caret.
     * Null until Navigate By or a row/canvas click.
     */
    currentViewRow?: number | null;
    /** When false, the rows are not the model's aligned rows; skip caret/accent. */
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
    rowsFromModel: true,
    focused: false,
    searchQuery: '',
    workspaceAvailable: false,
    workspaceTitle: '',
  },
);

/** Blanked placeholder side: the gutter must not number rows the canvas hides. */
const blankedGutter = computed(() => isMissingSourceEmbed(props.metrics.text));
const idleTheme = computed(() => (blankedGutter.value ? BLANKED_GUTTER_THEME : DIFF_EDITOR_THEME));
const caretTheme = computed(() =>
  blankedGutter.value ? BLANKED_GUTTER_CARET_THEME : DIFF_EDITOR_THEME_CARET,
);

const emit = defineEmits<{
  'select-file': [id: string];
  'update:navigateBy': [id: string];
  'pick-workspace': [];
  /** 1-based view row from a metrics or canvas click. */
  'select-view-row': [line: number];
}>();

const domId = useId().replace(/:/g, '');
const containerId = `pr-src-diff-${domId}`;
const rootEl = ref<HTMLElement | null>(null);
const editorHost = ref<HTMLElement | null>(null);
const tableScrollEl = ref<HTMLElement | null>(null);
const loadError = ref<string | null>(null);
const rowH = ref(18);
const scrollCss = ref(0);
/** Placeholder side with no canvas text: the code plane shows a card instead. */
const noContentCard = computed(() => blankedGutter.value && loadError.value == null);
/** Font metrics measured once from a plain editor; SideDiff exposes no geometry. */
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

type CodeMapBg = {
  $deletedColor?: { $a?: number };
  $insertedColor?: { $a?: number };
  $editedColor?: { $a?: number };
  $editedColor2?: { $a?: number };
  $excludedColor?: { $a?: number };
};

/** Private EditorComponent fields on SideDiff (no public caret / geometry API). */
type SideDiffEditor = {
  $model?: { $caretLine0?: number };
  $colors?: { $codeMapBg?: CodeMapBg };
  $size6?: { $y?: number };
};

/**
 * ponytail: private `$w4.$rootView0.$editor3` (same path as setVScrollVisible /
 * code-map hide). SideDiffView exposes no setPosition.
 */
function sideDiffEditor(sideDiff: SideDiffView | null): SideDiffEditor | undefined {
  return (sideDiff as { $w4?: { $rootView0?: { $editor3?: SideDiffEditor } } }).$w4
    ?.$rootView0?.$editor3;
}

/**
 * Sudu draws a ~15px diff texture over the vertical scrollbar when a DiffModel
 * is present. There is no public hide API; theme indices 25–29 are no-ops.
 */
function hideSideDiffCodeMap(sideDiff: SideDiffView): void {
  const mapBg = sideDiffEditor(sideDiff)?.$colors?.$codeMapBg;
  if (!mapBg) return;
  const clear = { $r: 0, $g1: 0, $b: 0, $a: 0 };
  mapBg.$deletedColor = clear;
  mapBg.$insertedColor = clear;
  mapBg.$editedColor = clear;
  mapBg.$editedColor2 = clear;
  mapBg.$excludedColor = clear;
}

/**
 * setTheme rebuilds `$colors` from the scheme, so the code-map clear is lost.
 * Re-clear after every theme write; setModel redraws the palette the same way.
 */
function applyTheme(sideDiff: SideDiffView, theme: Parameters<SideDiffView['setTheme']>[0]): void {
  sideDiff.setTheme(theme);
  hideSideDiffCodeMap(sideDiff);
}

function applyModel(sideDiff: SideDiffView, model: ITextDiffModel): void {
  sideDiff.setModel(model);
  hideSideDiffCodeMap(sideDiff);
}

/**
 * Silent caret for this side's document line for the aligned view row. Does not
 * scroll (table / Navigate By own that). The caret band marks the current line on
 * unchanged rows, and diff-coloured rows keep their diff fill. View index ≠
 * document line when fillers sit above the row — map via sideLine.
 * ponytail: `$model.$caretLine0`; upgrade if SideDiff grows setPosition.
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
  if (!props.rowsFromModel) {
    paintCanvasRanges();
    return false;
  }
  const model = sideDiffEditor(sideDiff)?.$model;
  if (!model) return false;
  model.$caretLine0 = docLine - 1;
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
/** Device-px scroll requested before the ratio is known; boot converts it once. */
let pendingScrollDevice: number | null = null;

const fileOptions = computed<SourceSelectOption[]>(() => {
  const files = props.files?.length ? props.files : [props.metrics];
  return files.map((file) => ({
    id: file.id,
    label: file.path,
  }));
});
const activeFileId = computed(() => props.activeFileId ?? props.metrics.id);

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
      return { line: index + 1, values, stallBreakdown: hit?.stallBreakdown };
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
    if (row.kind === 'same' || sideLine(row) == null) return;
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
  return kind === 'bar' || kind === 'countBar' || kind === 'percent' || kind === 'number';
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
  e.stopPropagation();
}

/** Tell the sibling pane the same visual offset, in device px for its own ratio. */
function emitScrollDevice(css: number): void {
  const dpr = measurement.value?.dpr ?? 0;
  if (!(dpr > 0)) return;
  props.scrollListener?.(deviceScrollFromCss(css, dpr));
}

/** Parent-driven scroll in device px: back to CSS for the table, or seed boot. */
function setScrollDevice(devicePos: number): void {
  const dpr = measurement.value?.dpr ?? 0;
  if (!view || !(dpr > 0)) {
    pendingScrollDevice = devicePos;
    pendingScrollCss = null;
    return;
  }
  setScrollCss(cssScrollFromDevice(devicePos, dpr));
}

function onEditorScroll(vScrollPos: number): void {
  // SideDiff reveals the caret before its own layout, so its internal height is still 0.
  const editorHeight = sideDiffEditor(view)?.$size6?.$y;
  // shortcut: private Sudu $size6.$y; a rename silently disables this guard and the boot offset returns.
  if (editorHeight === 0) {
    setScrollCss(getScrollCss());
    return;
  }
  const dpr = measurement.value?.dpr ?? 0;
  if (!(dpr > 0)) return;
  const css = cssScrollFromDevice(vScrollPos, dpr);
  const scroll = tableScrollEl.value;
  if (scroll && Math.abs(scroll.scrollTop - css) >= 0.5) {
    scroll.scrollTop = css;
    mirroredScrollTop = scroll.scrollTop;
  }
  // The table clamps at its own scroll range; push the clamped offset back to the canvas.
  const applied = scroll ? scroll.scrollTop : css;
  if (applied !== css) {
    const devicePos = deviceScrollFromCss(applied, dpr);
    if (devicePos !== vScrollPos) view?.setVScrollPos(devicePos);
  }
  scrollCss.value = applied;
  if (vScrollPos === pendingEcho) return;
  emitScrollDevice(applied);
}

function onTableScroll(): void {
  const scroll = tableScrollEl.value;
  const dpr = measurement.value?.dpr ?? 0;
  if (!view || !(dpr > 0) || !scroll) return;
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
  pendingEcho = devicePos;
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
  if (keep) setScrollCss(keep);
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

/** Apply native caret + theme for the shared current view row (or hide when null). */
function applyCurrentViewRow(row1: number | null): void {
  if (!view) return;
  if (row1 == null) {
    paintCanvasRanges();
    applyTheme(view, idleTheme.value);
    return;
  }
  const painted = setCaretViewRow(view, row1);
  // A filler row owns no line on this side, so keep the idle theme: the caret
  // theme would light the line the caret was left on.
  applyTheme(view, painted ? caretTheme.value : idleTheme.value);
}

/**
 * Navigation jump: focus this canvas, then write the caret for the jumped row.
 * Sudu paints the caret glyph only while the canvas has focus.
 */
function focusCurrentRow(row1: number): void {
  if (!view) return;
  view.focus();
  applyCurrentViewRow(row1);
}

/**
 * Metrics row click marks both panes; it never scrolls either plane. A filler row
 * has no source line on this side, so the code plane cannot show the mark.
 */
function onRowClick(line: number): void {
  const row = props.rows[line - 1];
  if (!row || sideLine(row) == null) return;
  emit('select-view-row', line);
}

/** Vertical caret keys; the caret lands after the editor's own keydown handling. */
const CARET_MOVE_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown']);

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
  emit('select-view-row', viewIndex + 1);
}

/** Wait four frames for the editor caret to land; SideDiff commits the move after its own microtask. */
const CARET_SETTLE_FRAMES = 4;
let caretReadFrame: number | null = null;
let caretReadBefore: number | null = null;
let caretReadFrames = 0;

function clearCaretRead(): void {
  if (caretReadFrame != null) cancelAnimationFrame(caretReadFrame);
  caretReadFrame = null;
}

/** Read the settled caret line; SideDiff writes it after its keydown handler returns. */
function readCaretAfterFrame(): void {
  caretReadFrame = null;
  if (disposed || !view) return;
  const line0 = sideDiffEditor(view)?.$model?.$caretLine0;
  if (line0 != null && line0 !== caretReadBefore) {
    markDocLine(line0 + 1);
    return;
  }
  // A caret at the document edge keeps its line; the retries stop at the frame cap.
  if (++caretReadFrames < CARET_SETTLE_FRAMES) {
    caretReadFrame = requestAnimationFrame(readCaretAfterFrame);
  }
}

/**
 * Keyboard caret move in the canvas: mark the mapped view row in both panes.
 * Capture phase runs before SideDiff's own keydown handler. That handler queues
 * its caret write as a microtask, so a microtask queued here reads the old line;
 * the frame after the dispatch reads the new one.
 * A newer key replaces the pending read, and a lost view or disposal skips the mark.
 */
function onEditorKeyDown(event: KeyboardEvent): void {
  if (!view || event.altKey || event.metaKey) return;
  // Ctrl+PageUp/PageDown move the caret to the first/last visible line; Ctrl+arrows only scroll.
  if (event.ctrlKey && event.key !== 'PageUp' && event.key !== 'PageDown') return;
  if (!CARET_MOVE_KEYS.has(event.key)) return;
  // Capture phase sees the pre-move caret; SideDiff writes the new line later in this dispatch.
  clearCaretRead();
  caretReadBefore = sideDiffEditor(view)?.$model?.$caretLine0 ?? null;
  caretReadFrames = 0;
  caretReadFrame = requestAnimationFrame(readCaretAfterFrame);
}

/**
 * SideDiff treats a press on its hidden code map as a scrollbar click and
 * jumps the pane to the top. Capture phase blocks it before the canvas sees it.
 */
function onEditorMouseDownCapture(event: MouseEvent): void {
  const host = editorHost.value;
  // A zero width means no layout yet; nothing can sit in the strip.
  const right = host?.getBoundingClientRect().right ?? 0;
  if (!right || event.clientX < right - CODE_MAP_STRIP_PX) return;
  event.stopPropagation();
  event.preventDefault();
}

/** Capture document caret before SideDiff's canvas mousedown moves it. */
function onEditorPointerDownCapture(): void {
  if (!view) return;
  caretAtPointerDown = sideDiffEditor(view)?.$model?.$caretLine0 ?? null;
}

/** View row under the pointer. The canvas paints at `lineHeight * i - scroll`, so add the scroll. */
function viewRowAtPointer(event: MouseEvent): number | null {
  const row = Math.floor((event.offsetY + getScrollCss()) / rowH.value) + 1;
  return row >= 1 && row <= props.rows.length ? row : null;
}

/**
 * Canvas click. SideDiff moves the caret in its own canvas mousedown listener,
 * which runs before this host listener on bubble, so a text-row click already
 * reads the clicked document line. A click that leaves the caret unchanged (code
 * map, gutter, filler or scrollbar) marks the pointer's row instead. Scroll both
 * planes only when the marked row sits outside the visible table area.
 */
function onEditorMouseDown(event: MouseEvent): void {
  if (event.button !== 0 || !view) return;
  const line0 = sideDiffEditor(view)?.$model?.$caretLine0;
  if (line0 == null || line0 < 0) return;
  const docLine = line0 + 1;
  // The caret did not move, so this click hit a code-map, gutter, filler or
  // scrollbar area: mark the pointer's row, not the stale caret line.
  // Boot / unmarked still emits so a first click on line 1 marks.
  if (caretAtPointerDown != null && line0 === caretAtPointerDown) {
    const clicked = viewRowAtPointer(event);
    if (clicked == null) return;
    // A filler row has no line on this side: mark it, but never scroll back.
    const row = props.rows[clicked - 1];
    if (row && sideLine(row) != null) revealViewRowIfOutside(clicked);
    emit('select-view-row', clicked);
    return;
  }
  markDocLine(docLine);
}

function bindTableScroll(): void {
  if (tableScrollEl.value) return;
  tableScrollEl.value =
    rootEl.value?.querySelector<HTMLElement>('[data-testid="source-metrics-scroll"]') ?? null;
  tableScrollEl.value?.addEventListener('scroll', onTableScroll);
}

async function boot(): Promise<void> {
  if (booting || view || disposed || !props.workers) return;
  booting = true;
  try {
    const api = await loadSuduApi();
    if (disposed || !editorHost.value || !props.workers) return;
    suduApi = api;
    editorHost.value.id = containerId;
    let measured = measureDiff(api, props.workers);
    if (isMeasurementPromise(measured)) measured = await measured;
    // view is still null, so a zoom during this wait never entered
    // onViewportResize. The editor's own ratio tracks the window, so compare
    // against the ratio captured when the probe started.
    // ponytail: PROBE_FRAMES retries. A ratio that is still moving is left
    // unfinished (dpr !== startedDpr) so the next resize measures again.
    let spins = 0;
    while (
      !disposed &&
      editorHost.value &&
      props.workers &&
      (window.devicePixelRatio || 1) !== measured.startedDpr &&
      spins < PROBE_FRAMES
    ) {
      spins += 1;
      const again = measureDiff(api, props.workers);
      measured = isMeasurementPromise(again) ? await again : again;
    }
    if (disposed || !editorHost.value || !props.workers) return;
    // Leave dpr as the live ratio. startedDpr stays behind when the cap trips,
    // and onViewportResize treats that pair as unfinished.
    measurement.value = measured;
    rowH.value = measurement.value.rowHeightCss;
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
    // applyModel re-clears after setModel; a model-less boot still needs the hide.
    if (props.diffModel) bindDiffModel(props.diffModel);
    else hideSideDiffCodeMap(view);
    // Match SuduCodePane: metrics table is the scroll chrome; hide the canvas bar.
    view.setVScrollVisible(false);
    view.setVScrollListener(onEditorScroll);
    bindTableScroll();
    // A wheel over the metrics table before SideDiff booted is a real user scroll.
    const dpr = measurement.value?.dpr ?? 0;
    const seeded = pendingScrollCss != null || pendingScrollDevice != null;
    const initial =
      pendingScrollCss ??
      (pendingScrollDevice != null && dpr > 0
        ? cssScrollFromDevice(pendingScrollDevice, dpr)
        : null) ??
      (tableScrollEl.value ? getScrollCss() : null);
    if (initial != null) setScrollCss(initial);
    // An adopted table offset is a user scroll; mirror it to the sibling pane.
    if (!seeded && initial) emitScrollDevice(getScrollCss());
    paintCanvasRanges();
    // A Navigate By that landed before boot still needs the caret / theme.
    applyCurrentViewRow(props.currentViewRow ?? null);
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
  const dprNow = window.devicePixelRatio || 1;
  // The editor ratio tracks the window, so a second zoom during the wait still
  // matches measured.dpr. startedDpr is the ratio this probe was created at.
  if (dprNow !== measured.dpr || dprNow !== measured.startedDpr) return;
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
  if (!view || !suduApi || !props.workers) return;
  // A cap-tripped probe stores the live ratio in dpr and the older one in
  // startedDpr. Either ratio still needs a fresh measure.
  const held = measurement.value;
  if (held && currentDpr === held.dpr && held.dpr === held.startedDpr) return;
  const oldRowH = rowH.value;
  const topRow = oldRowH > 0 ? Math.floor(getScrollCss() / oldRowH) : 0;
  const epoch = ++resizeEpoch;
  const measured = measureDiff(suduApi, props.workers);
  // A positive line height is synchronous, so the zoom test sees the new row
  // height in this turn. A zero first read (a real probe) resolves on a frame.
  if (isMeasurementPromise(measured)) {
    void measured.then((value) => {
      if (epoch !== resizeEpoch) return;
      applyZoomMeasurement(value, topRow);
    });
    return;
  }
  applyZoomMeasurement(measured, topRow);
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
    applyCurrentViewRow(props.currentViewRow ?? null);
  },
);

// A workspace fill swaps placeholder text for real text on one side.
watch(blankedGutter, () => applyCurrentViewRow(props.currentViewRow ?? null));

// A mark set before the model lands has no caret yet; re-apply it once rows exist.
watch(
  () => props.rowsFromModel,
  (fromModel) => {
    if (fromModel) applyCurrentViewRow(props.currentViewRow ?? null);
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
    applyCurrentViewRow(row ?? null);
  },
);

onMounted(() => {
  window.addEventListener('resize', onViewportResize);
  void boot();
});

onBeforeUnmount(() => {
  disposed = true;
  clearCaretRead();
  window.removeEventListener('resize', onViewportResize);
  endMetricResizeSession();
  tableScrollEl.value?.removeEventListener('scroll', onTableScroll);
  tableScrollEl.value = null;
  view?.highlightRanges(null);
  view?.dispose();
  view = null;
});

/** Parent-driven scroll (keeps pane A's wheel in sync with pane B). */
function setScrollCss(css: number): void {
  pendingScrollCss = css;
  pendingScrollDevice = null;
  const dpr = measurement.value?.dpr ?? 0;
  if (!view || !(dpr > 0)) return;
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
  view.setVScrollPos(devicePos);
  pendingEcho = -1;
  scrollCss.value = applied;
}

/** Jump to a view row (change navigation); returns the device-px offset for the mirror. */
function scrollToRow(index: number): number {
  const css = Math.max(0, index * rowH.value);
  setScrollCss(css);
  return deviceScrollFromCss(css, measurement.value?.dpr ?? 1);
}

function getScrollCss(): number {
  return tableScrollEl.value?.scrollTop ?? scrollCss.value;
}

defineExpose({ setScrollCss, setScrollDevice, scrollToRow, focusCurrentRow });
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
        @update:model-value="emit('select-file', $event)"
      />
      <SourcePillSelect
        class="pr-src-diff-pane__nav"
        :caption="t('sourceNavigateBy', locale)"
        :model-value="navigateValue"
        :options="navigateOptions"
        :test-id="`source-diff-navigate-${side}`"
        @update:model-value="emit('update:navigateBy', $event)"
      />
      <button
        v-if="workspaceAvailable && loadError == null && !noContentCard"
        type="button"
        class="pr-src-diff-pane__workspace-pick"
        :data-testid="`source-diff-workspace-pick-${side}`"
        :aria-label="workspaceTitle"
        @click="emit('pick-workspace')"
      >
        {{ workspaceTitle }}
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
        <div class="pr-src-diff-pane__head-metrics">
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
      <div class="pr-src-diff-pane__body">
        <div class="pr-src-diff-pane__code">
          <div
            ref="editorHost"
            class="pr-src-diff-pane__editor"
            @pointerdown.capture="onEditorPointerDownCapture"
            @mousedown.capture="onEditorMouseDownCapture"
            @mousedown="onEditorMouseDown"
            @keydown.capture="onEditorKeyDown"
          />
          <div
            v-if="noContentCard"
            class="pr-src-diff__empty pr-src-diff-pane__no-content"
            :data-testid="`source-diff-no-content-${side}`"
          >
            <span class="pr-src-diff__empty-hint">{{ t('sourceDiffNoContent', locale) }}</span>
            <button
              v-if="workspaceAvailable"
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
          :current-line="currentViewRow ?? null"
          :row-height-css="rowH"
          :show-header="false"
          :show-line-numbers="false"
          :locale="locale"
          @row-click="onRowClick"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.pr-src-diff-pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  background: var(--pr-bg-deep, #1f1f1f);
}

.pr-src-diff-pane__bar {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 12px 8px;
  min-height: 52px;
}

/* v930 sketch pane bar: flat #2a2a2a pills, no border, #999 text. */
.pr-src-diff-pane__bar :deep(.pr-source-view__field) {
  gap: 8px;
  min-width: 0;
}

.pr-src-diff-pane__bar :deep(.pr-block-pill) {
  border: 0;
  border-radius: 4px;
  background-color: #2a2a2a;
  color: #999999;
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
  border: 1px solid var(--pr-border-gutter, #313131);
  border-radius: 6px 6px 0 0;
}

.pr-src-diff-pane__surface--focused {
  border-color: #317af7;
  border-radius: 6px;
}
/* canvas composites over an inset box-shadow/outline, so the 2px ring is its own layer */
.pr-src-diff-pane__surface--focused::after {
  position: absolute;
  inset: 0;
  z-index: 5;
  border: 1px solid #317af7;
  border-radius: 6px;
  pointer-events: none;
  content: '';
}

.pr-src-diff-pane__head {
  box-sizing: border-box;
  display: flex;
  flex: 0 0 auto;
  overflow: hidden;
  background: #2a2a2a;
  border-bottom: 1px solid #353535;
  border-radius: 6px 6px 0 0;
}

.pr-src-diff-pane__head-editor {
  flex: 0 0 55.5%;
  min-width: 0;
  overflow: hidden;
}

.pr-src-diff-pane__head-metrics {
  box-sizing: border-box;
  flex: 1 1 0;
  min-width: 0;
  overflow: hidden;
  border-left: 1px solid #2a2a2a;
}

.pr-src-diff-pane__head-table {
  width: 100%;
  height: 100%;
  table-layout: fixed;
  border-collapse: collapse;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
  font-size: 11px;
  font-weight: 400;
  background: #2a2a2a;
}

.pr-src-diff-pane__head-table th {
  padding: 0 8px;
  color: #b3b3b3;
  text-align: left;
  font-weight: 400;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  background: #2a2a2a;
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
  background: #555555;
  pointer-events: none;
}

.pr-src-diff-pane__col-resize:hover,
.pr-src-diff-pane__col-resize:active {
  background: rgba(48, 120, 240, 0.2);
}

.pr-src-diff-pane__col-resize:hover::before,
.pr-src-diff-pane__col-resize:active::before {
  background: #3078f0;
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
  border-left: 1px solid #2a2a2a;
}

.pr-src-diff-pane__code {
  position: relative;
  display: flex;
  flex: 0 0 55.5%;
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
  color: #999999;
  font-size: 12px;
}

.pr-src-diff-pane__no-content {
  position: absolute;
  inset: 0;
  z-index: 1;
  /* The card overlays the canvas; only its pick may take the pointer. */
  pointer-events: none;
}

.pr-src-diff__empty-btn {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 1px solid #3c3c3c;
  border-radius: 4px;
  background: transparent;
  color: #999999;
  cursor: pointer;
}

.pr-src-diff__empty-btn:hover {
  color: #e5e5e5;
  border-color: #555555;
}

/* Pane-bar control: right edge, same 28px box and flat #2a2a2a pill as the select. */
.pr-src-diff-pane__workspace-pick {
  box-sizing: border-box;
  flex: 0 1 auto;
  margin-left: auto;
  max-width: 200px;
  height: 28px;
  min-width: 0;
  padding: 0 10px;
  border: 0;
  border-radius: 4px;
  background: #2a2a2a;
  color: #999999;
  font-family: inherit;
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.pr-src-diff-pane__workspace-pick:hover {
  background: #393b40;
}

.pr-src-diff-pane__error {
  position: absolute;
  margin: 8px;
  color: var(--pr-text-muted, #9aa0a6);
  font-size: 12px;
}
</style>
