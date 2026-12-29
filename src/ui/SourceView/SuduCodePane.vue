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
import type { SourceFileModel } from '../../domain/types';
import sourceEmptyImage from './assets/835_370.png';
import SourceMetricsTable from './SourceMetricsTable.vue';
import {
  cssRowHeight,
  cssScrollFromDevice,
  deviceScrollFromCss,
  isUsableGeometry,
  trailingRowCount,
  type EditorGeometry,
} from './editorTableSync';
import {
  SOURCE_TAB_EDITOR_FONT,
  SOURCE_TAB_MONO_FAMILY,
} from './sourceFonts';
import {
  getSuduWorkerPool,
  loadSuduApi,
  type SuduApi,
  type SuduWorkerPool,
} from './suduRuntime';
import {
  sparseSourceDocument,
  type SparseSourceDocument,
} from './sourceDocument';
import { sourceColumnLabel, visibleMetricsColumns } from './sourceColumns';
import {
  isMissingSourceEmbed,
  withoutMissingSourceBanner,
} from '../../adapters/sourceCorrelation/resolveSourceFile';
import {
  ensureSourceColWidths,
  sourceColCanResize,
  SOURCE_COL_WIDTH_MIN,
  startSourceColBoundaryResize,
} from './sourceColumnResize';
import { matchRanges, type SearchRange } from '../searchHighlight';
import { t } from '../../i18n';
import { resolvePrRootPortal } from '../chromeTheme';
import { selectedTextFromSudu } from './suduSelection';

/**
 * Sudu Idea New UI editBg — dark `#1e1f22` (`IdeaCodeColors$Dark_editBg`);
 * light `#ffffff` (`IdeaCodeColors$Light_editBg`). Pin EditorBackground and
 * reuse it when hiding the current-line band so clearLine never paints a
 * mismatched strip against the canvas.
 */
const SUDU_EDITOR_BG_DARK = '#1e1f22';
const SUDU_EDITOR_BG_LIGHT = '#ffffff';
/** `ThemeColor.EditorBackground` / `CurrentLineBorder` / `CurrentLineBackground`. */
const SUDU_THEME_EDITOR_BG = 11;
const SUDU_THEME_CURRENT_LINE_BORDER = 13;
const SUDU_THEME_CURRENT_LINE_BG = 14;

const props = withDefaults(
  defineProps<{
    file: SourceFileModel;
    workerUrl: string;
    /** Editor flex share (0–1). */
    editorRatio?: number;
    currentLine?: number | null;
    /**
     * Sparse gap document row to place on boot. Wins over `currentLine`, which
     * still names the last real source line while the caret sits on a blank row.
     */
    restoreDocRow?: number | null;
    correlatedLines?: number[];
    matchLines?: number[];
    /** When non-empty, paints Sudu search highlights (`highlightRanges`). */
    searchQuery?: string;
    dimZeroFor?: string | null;
    /** When true, table scroll follows editor (and vice versa). */
    followScroll?: boolean;
    /** Draw the workspace pick inside the no-content card. */
    workspaceAvailable?: boolean;
    locale?: string;
  }>(),
  {
    editorRatio: 0.62,
    currentLine: null,
    restoreDocRow: null,
    correlatedLines: () => [],
    matchLines: () => [],
    searchQuery: '',
    dimZeroFor: null,
    followScroll: true,
    workspaceAvailable: false,
    locale: undefined,
  },
);

const emit = defineEmits<{
  'update:currentLine': [line: number];
  /** Document row of the caret, or null when the current-line band is cleared. */
  'update:caretDoc': [row: number | null];
  'row-click': [line: number];
  /** Boot error, so the pane bar hides its workspace pick. Null once boot recovers. */
  'update:loadError': [error: string | null];
  'pick-workspace': [];
}>();

const domId = useId().replace(/:/g, '');
const containerId = `pr-sudu-${domId}`;
const bootErrorId = `pr-sudu-${domId}-boot-error`;
const noContentHintId = `pr-sudu-${domId}-no-content-hint`;
const rootEl = ref<HTMLElement | null>(null);
const editorHost = ref<HTMLElement | null>(null);

function reportIsLight(): boolean {
  return rootEl.value?.closest('.pr-root')?.getAttribute('data-theme') === 'light';
}

function suduEditorTheme(opts?: { hideCurrentLine?: boolean }) {
  const light = reportIsLight();
  const bg = light ? SUDU_EDITOR_BG_LIGHT : SUDU_EDITOR_BG_DARK;
  return {
    baseTheme: light ? ('light' as const) : ('dark' as const),
    editorFont: {
      family: SOURCE_TAB_EDITOR_FONT.family,
      size: SOURCE_TAB_EDITOR_FONT.size,
      weight: SOURCE_TAB_EDITOR_FONT.weight,
    },
    [SUDU_THEME_EDITOR_BG]: bg,
    ...(opts?.hideCurrentLine
      ? {
          // Sudu keeps painting currentLineBg after blur; match EditorBackground.
          [SUDU_THEME_CURRENT_LINE_BORDER]: bg,
          [SUDU_THEME_CURRENT_LINE_BG]: bg,
        }
      : {}),
  };
}
const tableScrollEl = ref<HTMLElement | null>(null);
const copyMenu = ref<{ x: number; y: number } | null>(null);
const copyMenuEl = ref<HTMLElement | null>(null);
const noContentEl = ref<HTMLElement | null>(null);
const fallbackEl = ref<HTMLElement | null>(null);
const copyMenuStyle = ref<Record<string, string>>({ position: 'fixed', left: '0px', top: '0px' });

const geom = ref<EditorGeometry>({
  dpr: 0,
  lineHeight: 0,
  editorHeight: 0,
  maxVScrollPos: 0,
  numLines: 0,
  fontSize: 0,
  fontFamily: null,
});

const rowH = ref(20);
/** Editor caret document row, including a blank gap. Null when the band is cleared. */
const caretDocRow = ref<number | null>(null);
const filler = ref(0);
const fontSizeCss = ref(12);
const fontFamily = ref<string | null>(null);
const ready = ref(false);
const loadError = ref<string | null>(null);
/** Hide editor + metrics together until Sudu has real geometry. The host stays laid out so boot can measure. */
const showLoading = computed(
  () => (!ready.value || (booting.value && !missingSource.value)) && loadError.value == null,
);
watch(loadError, (error) => emit('update:loadError', error), { immediate: true });
/** Missing-source placeholder: the code plane shows a card, not a canvas. */
const missingSource = computed(() => isMissingSourceEmbed(props.file.text));
const noContentCard = computed(() => missingSource.value && loadError.value == null);

type EditorView = Awaited<ReturnType<Awaited<ReturnType<typeof loadSuduApi>>['newEditor']>>;
type TextModel = ReturnType<Awaited<ReturnType<typeof loadSuduApi>>['newTextModel']>;

/** Last ranges passed to `highlightRanges` — used to wrap selectNext/Prev. */
let paintedSearchRanges: SearchRange[] = [];

let editor: EditorView | null = null;
let model: TextModel | null = null;
let pool: SuduWorkerPool | null = null;
/**
 * Sparse emulate layout for the current model: reported source lines plus blank
 * gap rows. `null` on dense files, where document lines are source lines.
 */
let doc: SparseSourceDocument | null = null;
/**
 * Suppresses the *synchronous* editor→table→editor hop inside `setVScrollPos`
 * (listener sees the same device pos we just wrote). Cleared before the
 * browser's async `scroll` event, so it cannot absorb that echo — see
 * `mirroredScrollTop` for the opposite direction.
 */
let pendingEcho = -1;
let disposed = false;
/** Selection requested before Sudu finished booting — applied in boot(). */
let pendingLine: number | null = null;
/**
 * True when `pendingLine` came from imperative `setLine` (asm jump).
 * Boot must echo that caret so the parent's sync gate can clear.
 * A `currentLine` watch leaves this false and must not emit.
 */
let pendingCaretEcho = false;
/**
 * Suppress caret→emit while setLine is programmatic (asm→source). Cleared
 * synchronously after setPosition/reveal — Sudu’s caret listener is sync with
 * setPosition (standalone-sample); no timer.
 */
let ignoreCaret = false;
/** Set when the caret listener actually emitted (boot must not emit again). */
let caretEchoed = false;
/**
 * Metrics `scrollTop` of one pending editor→table write (table←editor).
 * `onTableScroll` swallows that echo once, then clears this back to `null`.
 * A later user scroll to the same pixel must still call `setVScrollPos`.
 * `null` = no echo pending (do not treat as 0). Opposite direction of
 * `pendingEcho` — deleting either brings the loop back.
 */
let mirroredScrollTop: number | null = null;
/** True after `clearLine` hides the current-line band; cleared on first restore. */
let themeOverridden = false;
/** Re-apply Sudu theme when `.pr-root[data-theme]` flips. */
let themeAttrObserver: MutationObserver | null = null;

/** Source line → document row. `null` when the line is not in a sparse document. */
function toDocLine(line: number): number | null {
  if (!doc) return line;
  return doc.docLineOfSource.get(line) ?? null;
}

/** Document row → source line. `null` on a blank gap row. */
function toSourceLine(row: number): number | null {
  if (!doc) return row;
  const line = doc.sourceLineOfDoc[row - 1] ?? 0;
  return line > 0 ? line : null;
}

/**
 * Sparse emulate files render a mapped document (`newTextModelFromLines`):
 * only reported lines carry a number, non-contiguous runs are separated by
 * blank attached rows. Dense files keep the plain full-text model.
 */
function createModel(api: SuduApi, file: SourceFileModel): TextModel {
  if (!pool) throw new Error('Sudu worker pool is not ready');
  doc = sparseSourceDocument(file);
  if (doc) {
    return api.newTextModelFromLines(
      pool,
      doc.rows,
      file.language,
      {
        path: file.path,
      },
    );
  }
  return api.newTextModel(pool, file.text, file.language, { path: file.path });
}

/** True when Sudu reports focus — covers click, tab, and other focus paths. */
function editorHasFocus(): boolean {
  return !!editor?.hasFocus?.();
}

function restoreThemeIfOverridden() {
  if (!themeOverridden || !editor) return;
  themeOverridden = false;
  editor.setTheme(suduEditorTheme());
}

const metricColumns = computed(() => visibleMetricsColumns(props.file));
const metricColIds = computed(() => metricColumns.value.map((c) => c.id));

/** Same value-metric set as SourceMetricsTable — 16px outer / 12px between. */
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
    'pr-sudu-pane__metric-th--first': i === 0,
    'pr-sudu-pane__metric-th--last': i === ids.length - 1,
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
);

function metricColStyle(colId: string): { width: string; minWidth: string } {
  const ids = metricColIds.value;
  const total = ids.reduce((sum, id) => sum + (metricColWidths.value[id] ?? 100), 0) || 1;
  const px = metricColWidths.value[colId] ?? 100;
  // Shares of preferred px — boundary drag keeps the total fixed so other lines stay put.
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
}

function onMetricColResizeMove(e: PointerEvent) {
  metricResizeSession?.move(e.clientX);
}

function onMetricColResizeUp() {
  endMetricResizeSession();
}

const metricsTableRef = ref<InstanceType<typeof SourceMetricsTable> | null>(null);
const headerColsEl = ref<HTMLElement | null>(null);
/** Body scrollbar gutter measured by the metrics table; keeps the header columns aligned. */
const gutterW = ref<number | null>(null);

// Bind only after the first measurement: an unmeasured 0 would under-reserve the header.
const headerColsStyle = computed(() =>
  gutterW.value == null ? {} : { '--pr-scrollbar-gutter-w': `${gutterW.value}px` },
);

function onMetricsScrollLeft(left: number) {
  const el = headerColsEl.value;
  if (el && el.scrollLeft !== left) el.scrollLeft = left;
}

function onMetricsGutter(width: number) {
  gutterW.value = width;
}

function onHeaderColsScroll() {
  const left = headerColsEl.value?.scrollLeft ?? 0;
  metricsTableRef.value?.setScrollLeft(left);
}

const paneStyle = computed(() => ({
  '--pr-editor-ratio': String(props.editorRatio ?? 0.45),
  '--pr-src-row-h': `${rowH.value || 20}px`,
  '--pr-src-font-size': `${fontSizeCss.value || 12}px`,
  '--pr-src-font-family': fontFamily.value || SOURCE_TAB_MONO_FAMILY,
}));

const booting = ref(false);

function mayRestoreFocus(focusWasInPane: boolean): boolean {
  if (!focusWasInPane) return false;
  const active = document.activeElement;
  return active == null || active === document.body || editorHost.value?.contains(active) === true;
}

async function boot() {
  if (editor || booting.value) return;
  // The retry button unmounts when the error clears; remember that the pane owned focus.
  const focusWasInPane = rootEl.value?.contains(document.activeElement) ?? false;
  loadError.value = null;
  booting.value = true;
  // A placeholder has no canvas to boot: its card is the whole plane.
  if (missingSource.value) {
    ready.value = true;
    booting.value = false;
    return;
  }
  try {
    const api = await loadSuduApi();
    if (disposed) return;
    pool = await getSuduWorkerPool(props.workerUrl);
    if (disposed) return;
    if (!editorHost.value) return;
    editorHost.value.id = containerId;
    editor = api.newEditor({
      containerId,
      workers: pool,
      readonly: true,
      // Sample also passes disableParser: true; single-editor default is already on.
      disableParser: true,
      // Theme object (not bare 'dark') so editorFont overrides Sudu’s 16px/300 default.
      theme: suduEditorTheme(),
    });
    editor.setVScrollVisible(false);
    model = createModel(api, props.file);
    editor.setModel(model);
    wireSync();
    applySearchHighlights();
    // Apply selection chosen before boot finished. Imperative setLine (asm jump)
    // must echo so syncOrigin can clear. A prop-driven line must not echo.
    const echo = pendingCaretEcho;
    const bootLine = pendingLine ?? props.currentLine;
    pendingLine = null;
    pendingCaretEcho = false;
    // Bind before setLine so a vscroll during reveal can reach the table once
    // geometry exists. waitForGeom replays the caret if this event was dropped.
    bindTableScroll();
    // A gap caret is not `currentLine`. Restoring that source line would jump
    // the highlight back onto the last reported row (PR-SRC-018).
    const gapRow = !echo && props.restoreDocRow != null ? props.restoreDocRow : null;
    if (gapRow != null) {
      ignoreCaret = true;
      try {
        placeDocRow(gapRow);
      } finally {
        ignoreCaret = false;
      }
    } else if (bootLine != null) {
      if (echo) {
        caretEchoed = false;
        const applied = setLine(bootLine);
        // First setPosition after setCaretListener notifies even when the caret
        // stays put (lastNotifiedCaretLine is -1). If it did, do not emit the
        // requested line — Sudu may have clamped it.
        if (!caretEchoed && applied === 'unchanged') {
          const row = editor.getPosition?.()?.lineNumber ?? 1;
          emit('update:currentLine', toSourceLine(row) ?? bootLine);
        }
      } else {
        // Prop-only boot line: place caret without stealing focus from the host.
        ignoreCaret = true;
        try {
          setLine(bootLine, { focus: false });
        } finally {
          ignoreCaret = false;
        }
      }
    }
    waitForGeom();
    void nextTick(() => {
      if (mayRestoreFocus(focusWasInPane)) editorHost.value?.focus();
    });
  } catch (e) {
    if (disposed) return;
    // The disposed canvas drops focus to <body>; move it to the surviving surface.
    const focusAtFailure = rootEl.value?.contains(document.activeElement) ?? false;
    const activeBeforeDispose = document.activeElement;
    const restoreFocus =
      mayRestoreFocus(focusWasInPane || focusAtFailure) ||
      ((focusWasInPane || focusAtFailure) && activeBeforeDispose === rootEl.value);
    // A throw after the editor exists must release it so a later boot retries.
    disposeEditor();
    // A placeholder keeps its card: the failure belongs to the file it replaced.
    if (missingSource.value) {
      void nextTick(() => {
        if (restoreFocus) noContentEl.value?.focus();
      });
      return;
    }
    loadError.value = e instanceof Error ? e.message : String(e);
    ready.value = true; // show fallback
    void nextTick(() => {
      if (restoreFocus) fallbackEl.value?.focus();
    });
  } finally {
    booting.value = false;
  }
}

function readGeom(): boolean {
  if (!editor) return false;
  const next: EditorGeometry = {
    dpr: editor.getDevicePixelRatio(),
    lineHeight: editor.getLineHeight(),
    editorHeight: editor.getEditorHeight(),
    maxVScrollPos: editor.getMaxVScrollPos(),
    numLines: editor.getNumLines(),
    fontSize: editor.getFontSize(),
    fontFamily: editor.getFontFamily(),
  };
  if (!isUsableGeometry(next)) return false;
  geom.value = next;
  rowH.value = cssRowHeight(next);
  filler.value = trailingRowCount(next);
  fontSizeCss.value = next.fontSize / next.dpr;
  fontFamily.value = next.fontFamily;
  return true;
}

function bindTableScroll() {
  if (tableScrollEl.value) return;
  tableScrollEl.value =
    rootEl.value?.querySelector<HTMLElement>('[data-testid="source-metrics-scroll"]') ?? null;
  tableScrollEl.value?.addEventListener('scroll', onTableScroll);
}

/** Copy the editor's device-pixel scroll onto the metrics scroller. */
function applyEditorScrollToTable() {
  if (!editor || !(geom.value.dpr > 0)) return;
  const scroll = tableScrollEl.value;
  if (!scroll) return;
  const target = cssScrollFromDevice(editor.getVScrollPos(), geom.value.dpr);
  if (Math.abs(scroll.scrollTop - target) < 0.5) return;
  scroll.scrollTop = target;
  // Arm only when a scroll event will follow. An unchanged scrollTop does not.
  mirroredScrollTop = scroll.scrollTop;
}

/** Editor may have scrolled before geometry or the table scroller existed. */
function syncTableToCaret() {
  if (!editor || !(geom.value.dpr > 0)) return;
  const line = editor.getPosition?.()?.lineNumber;
  // revealLine must not look like a user caret move (scroll suppression).
  ignoreCaret = true;
  try {
    if (line != null) editor.revealLine(line);
  } finally {
    ignoreCaret = false;
  }
  applyEditorScrollToTable();
}

/**
 * Sudu recomputes device-pixel line height on window resize (zoom / DPR).
 * Read after that handler: rAF runs once every resize listener has returned.
 */
let geomFrame = 0;
/** Pending `waitForGeom` frame; cancelled with the canvas so a placeholder stops polling. */
let geomWaitFrame = 0;

function scheduleGeomRefresh() {
  if (geomFrame) return;
  geomFrame = requestAnimationFrame(() => {
    geomFrame = 0;
    if (disposed || !readGeom()) return;
    // Vue commits the new row box in a microtask. scrollTop written here
    // clamps against the previous scrollHeight and the echo consumes the guard.
    void nextTick(() => {
      if (disposed) return;
      applyEditorScrollToTable();
    });
  });
}

function waitForGeom() {
  if (disposed) return;
  if (readGeom()) {
    bindTableScroll();
    syncTableToCaret();
    ready.value = true;
    return;
  }
  geomWaitFrame = requestAnimationFrame(waitForGeom);
}

function wireSync() {
  if (!editor) return;
  // Match standalone-sample/editorAndTable.js: device-px vscroll ↔ CSS table scroll.
  editor.setVScrollListener((vScrollPos: number) => {
    if (vScrollPos === pendingEcho) return;
    if (props.followScroll === false) return;
    const scroll = tableScrollEl.value;
    if (!scroll || !(geom.value.dpr > 0)) return;
    const target = cssScrollFromDevice(vScrollPos, geom.value.dpr);
    if (Math.abs(scroll.scrollTop - target) >= 0.5) {
      scroll.scrollTop = target;
      // Integer-rounded value the browser will report on the echo scroll event.
      mirroredScrollTop = scroll.scrollTop;
    }
  });
  // Caret movement is synchronous with Sudu; table current-row + parent sync follow it.
  const ed = editor;
  ed.setCaretListener((lineNumber: number) => {
    if (ignoreCaret) return;
    caretEchoed = true;
    // Only rebuild the theme when clearLine actually hid the current-line band.
    restoreThemeIfOverridden();
    // Gap rows are not source lines, so correlation stays put, but the metrics
    // highlight must follow this caret or the two panes drift on a skipped range.
    caretDocRow.value = lineNumber;
    emit('update:caretDoc', lineNumber);
    const line = toSourceLine(lineNumber);
    if (line == null) return;
    emit('update:currentLine', line);
  });
}

function onTableScroll() {
  if (props.followScroll === false) return;
  if (!editor || !(geom.value.dpr > 0)) return;
  const scroll = tableScrollEl.value;
  if (!scroll) return;
  // One echo of our editor→table write. Clear it so a later scroll to the
  // same offset (user wheel back, or the next file's reset) still moves Sudu.
  if (mirroredScrollTop != null && Math.abs(scroll.scrollTop - mirroredScrollTop) < 1) {
    mirroredScrollTop = null;
    return;
  }
  const devicePos = deviceScrollFromCss(scroll.scrollTop, geom.value.dpr);
  pendingEcho = devicePos;
  editor.setVScrollPos(devicePos);
  pendingEcho = -1;
}

function onEditorContextMenu(e: MouseEvent) {
  copyMenu.value = { x: e.clientX, y: e.clientY };
  copyMenuStyle.value = { position: 'fixed', left: `${e.clientX}px`, top: `${e.clientY}px` };
  void nextTick(() => clampCopyMenu(e.clientX, e.clientY));
}

function clampCopyMenu(x: number, y: number) {
  const el = copyMenuEl.value;
  if (!el || !copyMenu.value) return;
  const { width, height } = el.getBoundingClientRect();
  const left = Math.max(4, Math.min(x + width > window.innerWidth ? x - width : x, window.innerWidth - width - 4));
  const top = Math.max(4, Math.min(y + height > window.innerHeight ? y - height : y, window.innerHeight - height - 4));
  copyMenuStyle.value = { position: 'fixed', left: `${left}px`, top: `${top}px` };
}

function closeCopyMenu() {
  copyMenu.value = null;
}

function onCopyMenuPointerDown(e: PointerEvent) {
  if (!copyMenu.value) return;
  const node = e.target as Node | null;
  if (node && copyMenuEl.value?.contains(node)) return;
  closeCopyMenu();
}

function onCopyMenuKeydown(e: KeyboardEvent) {
  if (!copyMenu.value || e.key !== 'Escape') return;
  e.preventDefault();
  closeCopyMenu();
}

function detachCopyMenuListeners() {
  document.removeEventListener('pointerdown', onCopyMenuPointerDown, true);
  document.removeEventListener('keydown', onCopyMenuKeydown, true);
  window.removeEventListener('scroll', closeCopyMenu, true);
}

/** Copy the editor range. A caret with no range leaves the clipboard alone. */
function onCopySelection() {
  const text = selectedTextFromSudu(editor);
  closeCopyMenu();
  if (!text) return;
  const write = navigator.clipboard?.writeText?.bind(navigator.clipboard);
  if (write) {
    void write(text).catch(() => fallbackCopy(text));
    return;
  }
  fallbackCopy(text);
}

function fallbackCopy(text: string) {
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

watch(
  copyMenu,
  (open) => {
    if (open) {
      document.addEventListener('pointerdown', onCopyMenuPointerDown, true);
      document.addEventListener('keydown', onCopyMenuKeydown, true);
      window.addEventListener('scroll', closeCopyMenu, true);
    } else {
      detachCopyMenuListeners();
    }
  },
  { flush: 'sync' },
);

/** Paint (or clear) Sudu search segment highlights for the current query. */
function applySearchHighlights() {
  if (!editor) return;
  const ranges = matchRanges(withoutMissingSourceBanner(doc?.text ?? props.file.text), props.searchQuery ?? '');
  paintedSearchRanges = ranges;
  editor.highlightRanges(ranges.length ? ranges : null);
}

/**
 * Enter find: step to next/prev painted highlight. Wraps when Sudu's
 * selectNext/Prev is a no-op (caret past the last / before the first match).
 */
function stepSearch(dir: 1 | -1) {
  if (!editor || paintedSearchRanges.length === 0) return;
  // A same-line match does not notify the caret listener, so restore the band here.
  editor.setTheme(suduEditorTheme());
  const before = editor.getPosition();
  if (dir === 1) editor.selectNextRange();
  else editor.selectPrevRange();
  const after = editor.getPosition();
  if (after.lineNumber === before.lineNumber && after.column === before.column) {
    const wrap = dir === 1 ? paintedSearchRanges[0]! : paintedSearchRanges[paintedSearchRanges.length - 1]!;
    editor.selectAndReveal(wrap, true, true);
  }
  editor.focus();
}

/**
 * Metrics row click — same as the sample: move caret only; Sudu keeps it visible
 * with minimum scroll, paints the current-line highlight, and setCaretListener
 * notifies the parent (no custom canvas overlay, no revealLineInCenter).
 */
/**
 * Canvas click. Sudu notifies only when the line changes, so a click on the
 * line clearLine left in place would leave the metrics row unselected.
 */
function onEditorPointerDown() {
  if (!editor) return;
  restoreThemeIfOverridden();
  const row = editor.getPosition?.()?.lineNumber;
  if (row == null) return;
  void nextTick(() => {
    if (!editor || ignoreCaret) return;
    const now = editor.getPosition?.()?.lineNumber;
    if (now !== row) return;
    // Same-row click (including a gap left in place by clearLine) must
    // restore the metrics highlight. A gap has no source line to emit.
    caretDocRow.value = row;
    emit('update:caretDoc', row);
    const line = toSourceLine(row);
    if (line != null && props.currentLine !== line) emit('update:currentLine', line);
  });
}

function onRowClick(line: number) {
  emit('row-click', line);
  if (!editor) {
    emit('update:currentLine', line);
    return;
  }
  const target = toDocLine(line);
  if (target == null) return;
  // setCaretListener runs only when the line changes. A click on the line
  // already under the caret (initial line, or the line clearLine left in place)
  // still has to select it.
  // clearLine hides the current-line band; a click must paint it again.
  restoreThemeIfOverridden();
  const already = editor.getPosition?.()?.lineNumber === target;
  editor.setPosition({ lineNumber: target, column: 1 });
  caretDocRow.value = editor.getPosition?.()?.lineNumber ?? target;
  emit('update:caretDoc', caretDocRow.value);
  editor.focus();
  if (already) emit('update:currentLine', line);
}

/** Place the caret on a document row (a sparse gap has no source line). No focus, no currentLine echo. */
function placeDocRow(row: number) {
  if (!editor) return;
  restoreThemeIfOverridden();
  editor.setPosition({ lineNumber: row, column: 1 });
  editor.revealLine(row);
  const next = editor.getPosition?.()?.lineNumber ?? row;
  caretDocRow.value = next;
  emit('update:caretDoc', next);
}

/**
 * Drive caret from the other pane (asm → source).
 * Sudu only paints the caret while focused (`drawCaret` gates on hasFocus) — so
 * focus() is required for the line to look selected. Caret listener may emit;
 * SourceView’s syncOrigin / same-group stay absorbs the bounce (no ignoreCaret).
 */
function setLine(
  line: number,
  opts?: { focus?: boolean },
): 'unchanged' | 'moved' {
  if (!editor) return 'unchanged';
  const target = toDocLine(line);
  // Sparse document without this source line — nothing to reveal.
  if (target == null) return 'unchanged';
  restoreThemeIfOverridden();
  const prev = editor.getPosition?.()?.lineNumber;
  // Imperative only (asm → source, Navigate By, boot). Prop echoes while focused
  // are blocked in the currentLine watch — do not skip reveal here or correlation
  // jumps would fail when the canvas still has focus.
  editor.setPosition({ lineNumber: target, column: 1 });
  editor.revealLine(target);
  if (opts?.focus !== false) editor.focus();
  // Do not emit here. A live caller reads 'unchanged' (onAsmLine drops the gate).
  // Boot emits only for an imperative queue — a prop-driven same line (scroll)
  // must not look like a user click.
  // Compare the caret after setPosition: Sudu clamps past EOF and does not notify
  // when the line did not change, which must not be reported as 'moved'.
  const next = editor.getPosition?.()?.lineNumber;
  caretDocRow.value = next ?? target;
  emit('update:caretDoc', caretDocRow.value);
  if (prev == null || next == null) return prev === target ? 'unchanged' : 'moved';
  return next === prev ? 'unchanged' : 'moved';
}

/**
 * Drop editor selection when the opposite pane has no mapped source line.
 * Sudu has no clearSelection API: blur hides the caret; theme override hides
 * currentLineBg (still painted for caretLine after blur).
 */
function clearLine() {
  pendingLine = null;
  pendingCaretEcho = false;
  caretDocRow.value = null;
  emit('update:caretDoc', null);
  if (!editor) return;
  ignoreCaret = true;
  try {
    themeOverridden = true;
    editor.setTheme(suduEditorTheme({ hideCurrentLine: true }));
    const canvas = editorHost.value?.querySelector('canvas');
    if (canvas instanceof HTMLElement) canvas.blur();
  } finally {
    ignoreCaret = false;
  }
}

/** Queue a line until Sudu finishes booting, then apply. */
function setLineOrQueue(line: number): 'queued' | 'unchanged' | 'moved' {
  if (!editor) {
    pendingLine = line;
    pendingCaretEcho = true;
    return 'queued';
  }
  pendingCaretEcho = false;
  return setLine(line);
}

/**
 * Metrics table resets scrollTop to 0 on file.id. Arm one echo for that write
 * only when the scroller is not already at 0 — an unchanged scrollTop fires no
 * event, and a guard left at 0 would swallow the user's later return to the top.
 */
watch(
  () => props.file.id,
  () => {
    const scroll = tableScrollEl.value;
    mirroredScrollTop = scroll != null && scroll.scrollTop !== 0 ? 0 : null;
  },
);

// Drop the canvas before v-if unmounts its host; the next real file reboots.
watch(missingSource, async (missing) => {
  if (!missing) {
    // A same-object flip back to real text has no file-watcher boot to reuse.
    // A parked boot owns the editor; show the loading overlay until it lands.
    ready.value = false;
    if (!editor && !booting.value) void boot();
    return;
  }
  // disposeEditor removes the focused canvas, so move focus to the card it reveals.
  const paneHadFocus = rootEl.value?.contains(document.activeElement) ?? false;
  loadError.value = null;
  // An in-place placeholder flip parks no boot; the card is the whole plane.
  ready.value = true;
  disposeEditor();
  caretDocRow.value = null;
  emit('update:caretDoc', null);
  // A row queued for the old file must not return on the next real file.
  pendingLine = null;
  pendingCaretEcho = false;
  if (paneHadFocus) {
    await nextTick();
    noContentEl.value?.focus();
  }
});

watch(
  () => props.file,
  async (file, prevFile) => {
    // A queued line belonged to the old file; the new document starts unqueued.
    if (prevFile && prevFile.id !== file.id) {
      pendingLine = null;
      pendingCaretEcho = false;
    }
    if (!editor || !pool || !model) {
      // PR-SOURCE-015: drop the stale caret row when a sparse file replaces the document.
      if (file.sparse) caretDocRow.value = null;
      // A placeholder shows its card; real text hides the plane until geometry.
      ready.value = missingSource.value;
      void boot();
      return;
    }
    // Before the await, so a currentLine watch cannot move the old document.
    ignoreCaret = true;
    caretDocRow.value = null;
    const focusWasInPane = rootEl.value?.contains(document.activeElement) ?? false;
    let previousModel: TextModel | null = null;
    try {
      const api = await loadSuduApi();
      if (disposed || !editor || !pool || !model) return;
      const prev = model;
      previousModel = prev;
      model = createModel(api, file);
      // setModel resets lastNotifiedCaretLine and always notifies line 1.
      // That echo would undo a file-switch clear (PR-SOURCE-015).
      ignoreCaret = true;
      editor.setModel(model);
      previousModel = null;
      prev.dispose();
      readGeom();
      applySearchHighlights();
      if (props.currentLine != null) setLine(props.currentLine);
      else clearLine();
    } catch (e) {
      // A failed swap must release the gate and the old document for the next file.
      const focusAtFailure = rootEl.value?.contains(document.activeElement) ?? false;
      const activeBeforeDispose = document.activeElement;
      const restoreFocus =
        mayRestoreFocus(focusWasInPane || focusAtFailure) ||
        ((focusWasInPane || focusAtFailure) && activeBeforeDispose === rootEl.value);
      if (previousModel && previousModel !== model) previousModel.dispose();
      disposeEditor();
      caretDocRow.value = null;
      emit('update:caretDoc', null);
      // A placeholder keeps its card: the failure belongs to the file it replaced.
      if (missingSource.value) {
        ready.value = true;
        void nextTick(() => {
          if (restoreFocus) noContentEl.value?.focus();
        });
        return;
      }
      loadError.value = e instanceof Error ? e.message : String(e);
      ready.value = true;
      void nextTick(() => {
        if (restoreFocus) fallbackEl.value?.focus();
      });
    } finally {
      ignoreCaret = false;
    }
  },
);

watch(
  () => props.searchQuery,
  () => {
    applySearchHighlights();
  },
);

/** Keep canvas caret in sync when parent drives selection (e.g. asm → source). */
watch(
  () => props.currentLine,
  (line) => {
    if (disposed) return;
    if (line == null) {
      clearLine();
      return;
    }
    if (!editor) {
      // onAsmLine sets sourceLine and then setLine, which queues pendingCaretEcho.
      // This watch flushes next and must not downgrade that same line.
      if (pendingCaretEcho && pendingLine === line) return;
      pendingLine = line;
      pendingCaretEcho = false;
      return;
    }
    // Focused editor owns the caret (click, tab, …) — do not bounce prop updates back.
    if (editorHasFocus()) return;
    const target = toDocLine(line);
    if (target == null) {
      // Sparse document has no row for this source line.
      clearLine();
      return;
    }
    const pos = editor.getPosition?.();
    // Already on the line — setPosition is a no-op for caret; do not fight scroll.
    if (pos && pos.lineNumber === target) return;
    setLine(line);
  },
);

/** Land copy menu inside `.pr-root` so light `--pr-*` tokens resolve. */
const portalTarget = ref<string | HTMLElement>('body');

onMounted(() => {
  portalTarget.value = resolvePrRootPortal(rootEl.value);
  window.addEventListener('resize', scheduleGeomRefresh);
  void boot().then(() => {
    bindTableScroll();
  });
  const root = rootEl.value?.closest('.pr-root');
  if (root) {
    themeAttrObserver = new MutationObserver(() => {
      if (!editor) return;
      editor.setTheme(suduEditorTheme(themeOverridden ? { hideCurrentLine: true } : undefined));
    });
    themeAttrObserver.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  }
});

function disposeEditor() {
  // Keep `themeAttrObserver` across dispose→boot retries (failure / placeholder /
  // file swap). The callback already no-ops when `editor` is null; disconnect only
  // on unmount so later `.pr-root[data-theme]` flips still call `setTheme`.
  if (geomFrame) cancelAnimationFrame(geomFrame);
  geomFrame = 0;
  if (geomWaitFrame) cancelAnimationFrame(geomWaitFrame);
  geomWaitFrame = 0;
  ignoreCaret = false;
  paintedSearchRanges = [];
  closeCopyMenu();
  detachCopyMenuListeners();
  endMetricResizeSession();
  tableScrollEl.value?.removeEventListener('scroll', onTableScroll);
  tableScrollEl.value = null;
  editor?.setVScrollListener(null);
  editor?.setCaretListener(null);
  editor?.highlightRanges?.(null);
  editor?.dispose();
  model?.dispose();
  editor = null;
  model = null;
  doc = null;
}

onBeforeUnmount(() => {
  disposed = true;
  window.removeEventListener('resize', scheduleGeomRefresh);
  themeAttrObserver?.disconnect();
  themeAttrObserver = null;
  disposeEditor();
});

defineExpose({
  setLine: setLineOrQueue,
  clearLine,
  stepSearch,
  containerId,
});
</script>

<template>
  <!--
    Standalone-sample layout: metrics column titles sit in a header row *above*
    both the editor and the table body. An empty pad mirrors the editor width so
    line 1 of code lines up with the first metrics data row (not with the titles).
  -->
  <div
    ref="rootEl"
    class="pr-sudu-pane"
    :class="{ 'pr-sudu-pane--loading': showLoading }"
    data-testid="sudu-code-pane"
    :style="paneStyle"
    :aria-busy="showLoading"
  >
    <div class="pr-sudu-pane__stage">
      <div
        class="pr-sudu-pane__header-row"
        data-testid="sudu-metrics-header-row"
      >
        <!-- Sketch: # + Source sit over the editor gutter/code (not an empty pad). -->
        <div
          class="pr-sudu-pane__hpad"
          data-testid="sudu-source-header-titles"
        >
          <table class="pr-sudu-pane__source-head">
            <colgroup>
              <col class="pr-sudu-pane__col-line">
              <col class="pr-sudu-pane__col-source">
            </colgroup>
            <thead>
              <tr>
                <th
                  title="#"
                >
                  #
                </th>
                <th
                  :title="t('sourceFile', locale)"
                >
                  {{ t('sourceFile', locale) }}
                </th>
              </tr>
            </thead>
          </table>
        </div>
        <div class="pr-sudu-pane__hsplit" />
        <div
          ref="headerColsEl"
          class="pr-sudu-pane__hcols"
          data-testid="sudu-metrics-header-cols"
          :style="headerColsStyle"
          @scroll="onHeaderColsScroll"
        >
          <table class="pr-sudu-pane__head-table">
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
                  :title="sourceColumnLabel(col, locale)"
                  class="pr-sudu-pane__metric-th"
                  :class="[
                    {
                      'pr-sudu-pane__metric-th--pad': isValueMetricKind(col.kind),
                    },
                    isValueMetricKind(col.kind) ? valueMetricEdgeClass(col.id) : null,
                  ]"
                >
                  <span class="pr-sudu-pane__th-label">{{ sourceColumnLabel(col, locale) }}</span>
                  <span
                    v-if="sourceColCanResize(metricColIds, col.id)"
                    class="pr-sudu-pane__col-resize"
                    data-testid="source-col-resize"
                    :data-col="col.id"
                    role="separator"
                    :aria-label="t('sourceResizeColumn', locale)"
                    @pointerdown="onMetricColResizeDown(col.id, $event)"
                    @pointermove="onMetricColResizeMove"
                    @pointerup="onMetricColResizeUp"
                    @pointercancel="onMetricColResizeUp"
                  />
                </th>
              </tr>
            </thead>
          </table>
        </div>
      </div>

      <div class="pr-sudu-pane__body">
        <div class="pr-sudu-pane__code">
          <div
            v-if="!missingSource || loadError"
            ref="editorHost"
            class="pr-sudu-pane__editor"
            tabindex="-1"
            role="group"
            :aria-label="t('sourceEditorLabel', locale)"
            data-testid="sudu-editor-host"
            @pointerdown="onEditorPointerDown"
            @contextmenu.capture.prevent.stop="onEditorContextMenu"
          >
            <span
              v-if="loadError"
              :id="bootErrorId"
              class="pr-field-sr"
              role="alert"
            >{{ loadError }}</span>
            <pre
              v-if="loadError"
              ref="fallbackEl"
              class="pr-sudu-pane__fallback"
              data-testid="sudu-fallback"
              role="group"
              :aria-labelledby="bootErrorId"
              tabindex="0"
            >{{ loadError }}&#10;{{ sparseSourceDocument(file)?.text ?? file.text }}</pre>
            <button
              v-if="loadError !== null"
              type="button"
              class="pr-sudu-pane__fallback-retry"
              data-testid="sudu-boot-retry"
              :aria-label="t('sourceRetryBoot', locale)"
              @click="boot"
            >
              {{ t('sourceRetryBoot', locale) }}
            </button>
          </div>
          <div
            v-if="noContentCard"
            ref="noContentEl"
            class="pr-sudu-pane__empty pr-sudu-pane__no-content"
            data-testid="source-view-no-content"
            role="group"
            :aria-labelledby="noContentHintId"
            tabindex="-1"
          >
            <img
              :src="sourceEmptyImage"
              alt=""
              class="pr-sudu-pane__empty-image"
            />
            <span class="pr-sudu-pane__empty-title">{{ t('sourceMissingSource', locale) }}</span>
            <span
              :id="noContentHintId"
              class="pr-sudu-pane__empty-hint"
            >{{ t('sourceImportHintBefore', locale) }}<button
              v-if="workspaceAvailable"
              type="button"
              class="pr-sudu-pane__empty-link"
              data-testid="source-view-workspace-pick"
              :title="t('sourceWorkspacePick', locale)"
              :aria-label="t('sourceWorkspacePick', locale)"
              @click="emit('pick-workspace')"
            >{{ t('sourceImport', locale) }}</button>{{ t('sourceImportHintAfter', locale) }}</span>
          </div>
        </div>
        <div class="pr-sudu-pane__splitter" />
        <div class="pr-sudu-pane__table">
          <SourceMetricsTable
            ref="metricsTableRef"
            v-model:column-widths="metricColWidths"
            :file="file"
            :locale="locale"
            :current-line="currentLine ?? null"
            :current-doc-row="file.sparse ? caretDocRow : null"
            :correlated-lines="correlatedLines"
            :match-lines="matchLines"
            :dim-zero-for="dimZeroFor"
            :row-height-css="rowH"
            :filler-rows="filler"
            :font-family="fontFamily"
            :font-size-css="fontSizeCss"
            :show-header="false"
            @scroll-left="onMetricsScrollLeft"
            @scroll-gutter="onMetricsGutter"
            @row-click="onRowClick"
          />
        </div>
      </div>
    </div>
    <div
      v-if="showLoading"
      class="pr-sudu-pane__loading"
      data-testid="sudu-loading"
      role="status"
    >
      <span class="pr-field-sr">{{ t('sourceEditorLoading', locale) }}</span>
      <span class="pr-sudu-pane__spinner" />
    </div>
    <slot name="overlay" />
    <Teleport :to="portalTarget">
      <div
        v-if="copyMenu"
        ref="copyMenuEl"
        class="pr-sudu-menu"
        role="menu"
        data-testid="sudu-context-menu"
        :style="copyMenuStyle"
        @contextmenu.prevent.stop
      >
        <button
          type="button"
          class="pr-sudu-menu__item"
          role="menuitem"
          data-testid="sudu-context-copy"
          @click="onCopySelection"
        >
          {{ t('sourceCopy', locale) }}
        </button>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.pr-sudu-pane {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  height: 100%;
  --pr-editor-ratio: 0.62;
  --pr-splitter-w: 1px;
  --pr-src-row-h: 20px;
  --pr-src-font-size: 12px;
  --pr-src-font-family: monospace;
}

.pr-sudu-pane__stage {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  height: 100%;
}

/* Opacity, not display:none — Sudu must keep a real box and paint before we reveal. */
.pr-sudu-pane--loading .pr-sudu-pane__stage {
  opacity: 0;
  pointer-events: none;
}

.pr-sudu-pane__loading {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

.pr-sudu-pane__spinner {
  width: 28px;
  height: 28px;
  box-sizing: border-box;
  border: 2px solid var(--pr-src-divider, #3a3a3a);
  border-top-color: var(--pr-src-accent, #3078f0);
  border-radius: 50%;
  animation: pr-sudu-spin 0.8s linear infinite;
}

@media (prefers-reduced-motion: reduce) {
  .pr-sudu-pane__spinner {
    animation: none;
    border-top-color: var(--pr-src-accent, #3078f0);
  }
}

@keyframes pr-sudu-spin {
  to {
    transform: rotate(360deg);
  }
}

/* Same flex recipe as #header-row / #panes in sudu standalone-sample. */
.pr-sudu-pane__header-row,
.pr-sudu-pane__body {
  display: flex;
  min-width: 0;
}

.pr-sudu-pane__header-row {
  flex: 0 0 auto;
  height: var(--pr-src-row-h);
  background: var(--pr-src-bg-header, #2a2a2a);
  border-bottom: 1px solid var(--pr-src-border, #333333);
  border-radius: 6px 6px 0 0;
}

.pr-sudu-pane__body {
  flex: 1 1 auto;
  min-height: 0;
}

.pr-sudu-pane__hpad,
.pr-sudu-pane__code {
  flex: 0 0 calc(var(--pr-editor-ratio) * 100%);
  min-width: 0;
}

.pr-sudu-pane__hpad {
  display: flex;
  align-items: stretch;
  background: var(--pr-src-bg-header, #2a2a2a);
  overflow: hidden;
}

.pr-sudu-pane__hsplit,
.pr-sudu-pane__splitter {
  flex: 0 0 var(--pr-splitter-w);
  background: var(--pr-src-border, #333333);
}

.pr-sudu-pane__hcols,
.pr-sudu-pane__table {
  flex: 1 1 auto;
  min-width: 0;
}

.pr-sudu-pane__hcols {
  /* 20px title row — hide overflow; body scrollLeft is mirrored in JS. */
  overflow: hidden;
  /* Reserve the body scrollbar width the table measured, or its columns drift. */
  padding-inline-end: var(--pr-scrollbar-gutter-w, var(--pr-scrollbar-w));
}

/* Shared header chrome with SASS `# · Address · …` row (same face / grey). */
.pr-sudu-pane__source-head {
  width: 100%;
  height: var(--pr-src-row-h);
  table-layout: fixed;
  border-collapse: collapse;
  font-family: var(--pr-src-font-family);
  font-size: var(--pr-src-font-size);
  line-height: var(--pr-src-row-h);
  background: var(--pr-src-bg-header, #2a2a2a);
}

.pr-sudu-pane__head-table {
  width: 100%;
  height: var(--pr-src-row-h);
  table-layout: fixed;
  border-collapse: collapse;
  border-radius: 6px 6px 0 0;
  overflow: hidden;
  font-family: var(--pr-src-font-family);
  font-size: var(--pr-src-font-size);
  line-height: var(--pr-src-row-h);
  background: var(--pr-src-bg-header, #2a2a2a);
}

.pr-sudu-pane__source-head th,
.pr-sudu-pane__head-table th {
  padding: 0 8px;
  color: var(--pr-src-label, #b3b3b3);
  /* Match SourceMetricsTable: sketch headers are left-aligned UI sans at 11px. */
  text-align: left;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
  font-size: 11px;
  font-weight: 400;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  height: var(--pr-src-row-h);
  background: var(--pr-src-bg-header, #2a2a2a);
}

/* 1130 value-metric headers: 16px outer / 12px between (match body metric-pad). */
.pr-sudu-pane__head-table th.pr-sudu-pane__metric-th--pad {
  padding: 0 6px;
}

.pr-sudu-pane__head-table th.pr-sudu-pane__metric-th--pad.pr-sudu-pane__metric-th--first {
  padding-left: 16px;
}

.pr-sudu-pane__head-table th.pr-sudu-pane__metric-th--pad.pr-sudu-pane__metric-th--last {
  padding-right: 16px;
}

.pr-sudu-pane__head-table th:last-child {
  border-top-right-radius: 6px;
}

.pr-sudu-pane__metric-th {
  position: relative;
}

.pr-sudu-pane__th-label {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  padding-right: 6px;
}

.pr-sudu-pane__col-resize {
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
.pr-sudu-pane__col-resize::before {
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

.pr-sudu-pane__col-resize:hover,
.pr-sudu-pane__col-resize:active {
  background: rgba(48, 120, 240, 0.2);
}

.pr-sudu-pane__col-resize:hover::before,
.pr-sudu-pane__col-resize:active::before {
  background: var(--pr-src-accent, #3078f0);
  width: 2px;
}

.pr-sudu-pane__col-line {
  width: var(--pr-src-gutter-w, 20px);
}

.pr-sudu-pane__col-source {
  width: auto;
}

.pr-sudu-pane__code {
  position: relative;
  display: flex;
  overflow: hidden;
}

.pr-sudu-pane__editor {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  height: 100%;
  background: var(--pr-src-editor-bg, #1e1f22);
  overflow: hidden;
}

/* Empty-state card; replaces the blank canvas text. */
.pr-sudu-pane__empty {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 0;
  color: var(--pr-src-label, #b3b3b3);
  font-size: 12px;
  line-height: 16px;
}

.pr-sudu-pane__no-content {
  position: absolute;
  inset: 0;
  z-index: 1;
}

.pr-sudu-pane__empty-image {
  width: 100px;
  height: 100px;
  object-fit: contain;
}

.pr-sudu-pane__empty-title {
  margin-top: 8px;
  color: var(--pr-src-label, #b3b3b3);
  font-size: 13px;
  font-weight: 700;
  line-height: 20px;
}

.pr-sudu-pane__empty-hint {
  margin-top: 4px;
}

.pr-sudu-pane__empty-link {
  margin: 0;
  padding: 0;
  border: 0;
  background: none;
  color: var(--pr-src-accent, #317af7);
  font: inherit;
  line-height: inherit;
  cursor: pointer;
}

.pr-sudu-pane__empty-link:focus-visible {
  outline: 1px solid var(--pr-accent, #5291ff);
  outline-offset: 2px;
}

.pr-sudu-pane__table {
  height: 100%;
}

.pr-sudu-pane__fallback-retry {
  position: absolute;
  top: 8px;
  right: 8px;
  padding: 2px 8px;
  border: 1px solid var(--pr-src-border, #3c3c3c);
  border-radius: 4px;
  background: var(--pr-src-bg-control, #2a2a2a);
  color: var(--pr-src-text, #d0d0d0);
  font-size: 12px;
  cursor: pointer;
}

.pr-sudu-pane__fallback-retry:hover {
  color: var(--pr-src-text-strong, #e5e5e5);
  border-color: var(--pr-src-resize-rail, #555555);
}

.pr-sudu-pane__fallback {
  margin: 0;
  padding: 8px;
  height: 100%;
  overflow: auto;
  color: var(--pr-src-text, #d0d0d0);
  font-size: 12px;
  white-space: pre;
}

.pr-sudu-pane__editor:focus-visible,
.pr-sudu-pane__fallback:focus-visible,
.pr-sudu-pane__no-content:focus-visible,
.pr-sudu-pane__fallback-retry:focus-visible {
  outline: 2px solid var(--pr-playhead, #3078f0);
  outline-offset: 1px;
}

</style>

<style>
.pr-sudu-menu {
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

.pr-sudu-menu__item {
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

.pr-sudu-menu__item:hover,
.pr-sudu-menu__item:focus-visible {
  background: var(--pr-surface-hover, #323232);
}
</style>
