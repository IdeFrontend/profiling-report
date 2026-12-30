<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { SourceFrameTarget } from '../../adapters/sourceCorrelation/resolveSourceFrame';
import { isMissingSourceEmbed, sourceResolveRequests } from '../../adapters/sourceCorrelation/resolveSourceFile';
import type {
  SourceCorrelationModel,
  SourceFileModel,
  SourceLineMetrics,
} from '../../domain/types';
import { t } from '../../i18n';
import PrIcon from '../PrIcon.vue';
import ToolbarSearch from '../ReportToolbar/ToolbarSearch.vue';
import { defaultUserGuideUrl } from '../userGuide';
import asmEmptyImage from './assets/835_462.png';
import sourceEmptyImage from './assets/835_370.png';
import incompleteIcon from './assets/840_358.svg';
import incompleteCloseIcon from './assets/840_363.svg';
import AsmTablePane from './AsmTablePane.vue';
import { paneBarsUseTwoLines } from './paneBarLayout';
import SourcePillSelect from './SourcePillSelect.vue';
import { sparseLayout } from './sourceDocument';
import {
  hasNavigateData,
  navigableMetricsColumns,
  sourceColumnLabel,
  visibleMetricsColumns,
} from './sourceColumns';
import SuduCodePane from './SuduCodePane.vue';

/** ReportToolbar mounts `[data-testid=source-chrome-host]` on the tab row. */
const SOURCE_CHROME_HOST = "[data-testid='source-chrome-host']";

/** Dropdown entries: `navigateBy` ids that this pane has a column for. */
function navigateOptions(
  navigateBy: readonly string[],
  columns: readonly { id: string; label: string }[] | undefined,
  locale?: string,
): { id: string; label: string }[] {
  const byId = new Map((columns ?? []).map((c) => [c.id, c]));
  return navigateBy
    .filter((id) => byId.has(id))
    .map((id) => ({ id, label: sourceColumnLabel(byId.get(id)!, locale, true) }));
}

function firstListedNavigate(
  navigateBy: readonly string[],
  columns: readonly { id: string }[] | undefined,
): string {
  const present = new Set((columns ?? []).map((c) => c.id));
  return navigateBy.find((id) => present.has(id)) ?? navigateBy[0] ?? 'instructionsExecuted';
}

const props = withDefaults(
  defineProps<{
    model: SourceCorrelationModel;
    /**
     * Report-boundary generation from ProfilingReport. Bumps on load / operator /
     * host model swap — not on `resolveSourceFile` text fill — so search resets
     * across operators while same-shaped resolve overlays keep UI state.
     */
    session?: number;
    /** One-shot Source caret from a task-detail frame. Applied once per file and line. */
    focus?: SourceFrameTarget | null;
    locale?: string;
    suduWorkerUrl?: string;
    userGuideUrl?: string;
    /** Show the workspace picker button when a workspace pick hook is available. */
    workspaceAvailable?: boolean;
  }>(),
  {
    session: 0,
    focus: null,
    locale: undefined,
    suduWorkerUrl: '/sudu/worker.js',
    userGuideUrl: undefined,
    workspaceAvailable: false,
  },
);

const emit = defineEmits<{
  'open-user-guide': [url: string];
  'pick-workspace': [];
  'reimport-mismatch': [];
}>();

type PaneApi = {
  /** `queued` keeps the echo gate until boot; `unchanged` means Sudu will not emit. */
  setLine: (n: number) => 'queued' | 'unchanged' | 'moved' | void;
  clearLine?: () => void;
  stepSearch?: (dir: 1 | -1) => void;
};

const workspacePickable = computed(
  () => props.workspaceAvailable && sourceResolveRequests(props.model).length > 0,
);
const selectedFileId = ref(props.model.files[0]?.id ?? '');
/** Sudu boot error; the pane bar hides its workspace pick while it is set. */
const suduLoadError = ref<string | null>(null);
const sourceNavigateBy = ref(
  firstListedNavigate(
    props.model.navigateBy,
    props.model.files[0] ? visibleMetricsColumns(props.model.files[0]) : [],
  ),
);
const asmNavigateBy = ref(
  firstListedNavigate(props.model.navigateBy, visibleMetricsColumns(props.model.assembly)),
);
const sourceLine = ref<number | null>(null);
const asmLine = ref<number | null>(null);
/** Editor caret document row. A gap row keeps `sourceLine` for correlation. */
const sourceDocRow = ref<number | null>(null);
const sourceOnGap = ref(false);
const sourcePane = ref<PaneApi | null>(null);
const asmPane = ref<PaneApi | null>(null);

const searchQuery = ref('');
type SourceViewMode = 'source' | 'asm' | 'both';
/** Which panes the toolbar View picker shows. `both` on load and on reset. */
const sourceView = ref<SourceViewMode>('both');
/** Pane-bar import sits after Navigate By when the workspace is pickable and Sudu has no load error. */
const paneBarImportVisible = computed(
  () => workspacePickable.value && suduLoadError.value == null,
);
/** SASS pane-bar import only when Source is hidden; Source and SASS keeps the Source button. */
const asmPaneBarImportVisible = computed(
  () => paneBarImportVisible.value && sourceView.value === 'asm',
);
/**
 * Which dual pane owns chrome actions (search / navigate). Always one of the two;
 * defaults to Source. Clicks outside the panes do not clear it.
 */
const selectedPane = ref<'source' | 'asm'>('source');
/**
 * Which pane initiated the latest cross-pane sync. Cleared when the echo is
 * absorbed — no timer (timers raced real Sudu caret/paint).
 */
const syncOrigin = ref<'source' | 'asm' | null>(null);
/**
 * File select with no caret: highlight every instruction mapped to that source
 * file. The shared listing stays complete — this does not hide other files' rows.
 */
const showFileMatch = ref(false);

/** Last `{fileId}:{line}` applied from `focus`, so a manual file change is left alone. */
let appliedFocusKey = '';
/** File the user picked by hand; a same-session model refresh must not blank it. */
let explicitPickId: string | null = null;

function focusKey(focus: SourceFrameTarget | null | undefined): string {
  return focus ? `${focus.fileId}:${focus.line}` : '';
}

function clearFocusCaret() {
  appliedFocusKey = '';
  sourceLine.value = null;
  sourceDocRow.value = null;
  sourceOnGap.value = false;
  asmLine.value = null;
  syncOrigin.value = null;
  showFileMatch.value = false;
  sourcePane.value?.clearLine?.();
  asmPane.value?.clearLine?.();
}

function applyFocus() {
  const focus = props.focus;
  const key = focusKey(focus);
  // Host cleared the frame caret (fresh load / operator switch). Do this even
  // when the model keeps the same file ids — resolveSourceFile's same-shape
  // preserve must not leave a stale current row.
  if (!focus || !key) {
    if (appliedFocusKey) clearFocusCaret();
    return;
  }
  if (key === appliedFocusKey) return;
  if (!props.model.files.some((file) => file.id === focus.fileId)) return;
  appliedFocusKey = key;
  selectedFileId.value = focus.fileId;
  void nextTick(() => jumpSource(focus.line));
}

watch(
  () => [props.model, props.session] as const,
  ([m], prev) => {
    const prevModel = prev?.[0];
    const prevSession = prev?.[1];
    // Same session + same file ids: resolveSourceFile filled Ascend C text —
    // keep caret, search, and file selection. A new session (operator / load /
    // host report swap) always resets, even when basenames still match.
    const sameSession = prevSession === props.session;
    if (!sameSession) explicitPickId = null;
    const sameShape =
      prevModel != null &&
      prevModel.files.length === m.files.length &&
      prevModel.files.every((f, i) => f.id === m.files[i]?.id) &&
      prevModel.assembly.id === m.assembly.id;
    const selected = m.files.find((f) => f.id === selectedFileId.value);
    const selectionBlank =
      selected != null &&
      isMissingSourceEmbed(selected.text) &&
      m.files.some((f) => !isMissingSourceEmbed(f.text));
    if (sameSession && sameShape && selected != null && !selectionBlank) {
      return;
    }
    const firstReal = m.files.find((f) => !isMissingSourceEmbed(f.text)) ?? m.files[0];
    // An explicit pick of a placeholder survives a same-session model refresh;
    // a session change still resets to the first file that has real source.
    if (!(sameSession && selectionBlank && selected?.id === explicitPickId)) {
      selectedFileId.value = firstReal?.id ?? '';
      sourceNavigateBy.value = firstListedNavigate(
        m.navigateBy,
        firstReal ? visibleMetricsColumns(firstReal) : [],
      );
    }
    asmNavigateBy.value = firstListedNavigate(m.navigateBy, visibleMetricsColumns(m.assembly));
    sourceLine.value = null;
    asmLine.value = null;
    // A gap caret leaves sourceLine null, so the currentLine watch does not
    // clear the metrics highlight or the document row Navigate By still uses.
    sourceDocRow.value = null;
    sourceOnGap.value = false;
    sourcePane.value?.clearLine?.();
    asmPane.value?.clearLine?.();
    searchQuery.value = '';
    syncOrigin.value = null;
    showFileMatch.value = false;
    sourceView.value = 'both';
    selectedPane.value = 'source';
    appliedFocusKey = '';
    applyFocus();
  },
);

watch(() => focusKey(props.focus), () => applyFocus(), { immediate: true });

/** fileId → source file (built once per model). */
const filesById = computed(() => {
  const map = new Map<string, SourceFileModel>();
  for (const f of props.model.files) map.set(f.id, f);
  return map;
});

/** fileId → asm lines in listing order (built once per model, not per click). */
const asmLinesByFile = computed(() => {
  const map = new Map<string, number[]>();
  for (const [asmLine, hit] of props.model.asmToSource) {
    const list = map.get(hit.fileId);
    if (list) list.push(asmLine);
    else map.set(hit.fileId, [asmLine]);
  }
  for (const list of map.values()) list.sort((a, b) => a - b);
  return map;
});

function mappedAsmLines(fileId: string): number[] {
  return asmLinesByFile.value.get(fileId) ?? [];
}

function sourceMappedAsm(file: SourceFileModel | null | undefined, line: number): number[] {
  return file?.sourceToAsm?.get(line) ?? [];
}

function onSourceCaretDoc(row: number | null) {
  sourceDocRow.value = row;
  // Only the no-content card clears the row; a real file's clearLine is transient, so keep its table row.
  if (row == null && sourceNoContentCard.value) {
    sourceLine.value = null;
    // The asm pane can still be mounted beside the card; a row it no longer maps must go.
    asmLine.value = null;
    asmPane.value?.clearLine?.();
  }
  const layout = sourceFile.value && row != null ? sparseLayout(sourceFile.value) : null;
  const at = row == null || !layout ? -1 : (layout[row - 1] ?? 0);
  sourceOnGap.value = at === 0;
}

/** File picker only — asm→source correlation may change `selectedFileId` without reset. */
function onSourceFileChange(fileId: string) {
  // An explicit pick wins over the reset: it stays until the session changes.
  explicitPickId = fileId;
  selectedFileId.value = fileId;
  sourceLine.value = null;
  sourceDocRow.value = null;
  sourceOnGap.value = false;
  asmLine.value = null;
  syncOrigin.value = null;
  showFileMatch.value = true;
  scrollToFileMatch();
}

const sourceFile = computed<SourceFileModel | null>(() => {
  return props.model.files.find((f) => f.id === selectedFileId.value) ?? props.model.files[0] ?? null;
});
/** Placeholder file with no canvas text: the pane shows a card instead of the bar pick. */
const sourceNoContentCard = computed(
  () => !!sourceFile.value && isMissingSourceEmbed(sourceFile.value.text),
);

/** Per-file dismissal of the incomplete-source banner; component-local by design. */
const dismissedIncompleteBannerFiles = ref(new Set<string>());
const showIncompleteSourceBanner = computed(() => {
  const file = sourceFile.value;
  return (
    !!file &&
    !sourceNoContentCard.value &&
    file.sparse === true &&
    !dismissedIncompleteBannerFiles.value.has(file.id)
  );
});

function dismissIncompleteSourceBanner() {
  const id = sourceFile.value?.id;
  if (id) dismissedIncompleteBannerFiles.value.add(id);
}

/** Per-file mismatch warning key; a changed mismatch signature shows again. */
const currentFileMismatch = computed(() => {
  const file = sourceFile.value;
  if (!file) return null;
  return props.model.sourceMismatches?.find((mismatch) => mismatch.fileId === file.id) ?? null;
});
const currentMismatchKey = computed(() => {
  const file = sourceFile.value;
  const mismatch = currentFileMismatch.value;
  return file && mismatch ? `${file.id}:${mismatch.signature}` : '';
});
const dismissedMismatchKeys = ref(new Set<string>());
const showMismatchWarning = computed(
  () =>
    currentMismatchKey.value !== '' &&
    !sourceNoContentCard.value &&
    !dismissedMismatchKeys.value.has(currentMismatchKey.value),
);
function dismissMismatchWarning() {
  if (currentMismatchKey.value) dismissedMismatchKeys.value.add(currentMismatchKey.value);
}
watch(
  () => props.session,
  () => {
    dismissedMismatchKeys.value.clear();
    dismissedIncompleteBannerFiles.value.clear();
  },
);

/** Scroll the shared listing to the first instruction of the selected file. */
function scrollToFileMatch() {
  if (!showFileMatch.value) return;
  if (sourceLine.value != null || asmLine.value != null) return;
  const fileId = sourceFile.value?.id;
  if (!fileId) return;
  const first = mappedAsmLines(fileId)[0];
  if (first != null) void nextTick(() => asmPane.value?.setLine(first));
}

const correlatedAsm = computed(() => {
  const file = sourceFile.value;
  if (file && sourceLine.value != null) {
    return sourceMappedAsm(file, sourceLine.value);
  }
  if (showFileMatch.value && file && asmLine.value == null) return mappedAsmLines(file.id);
  // Asm-driven: expand siblings via asm → source → sourceToAsm (right-panel start).
  if (asmLine.value == null) return [];
  const hit = props.model.asmToSource.get(asmLine.value);
  if (!hit) return [];
  const hitFile = filesById.value.get(hit.fileId) ?? file;
  return sourceMappedAsm(hitFile, hit.line);
});

const correlatedSource = computed(() => {
  if (asmLine.value == null) return [];
  const hit = props.model.asmToSource.get(asmLine.value);
  return hit ? [hit.line] : [];
});

/** Trimmed search — both panes paint matches; Enter still steps the selected pane only. */
const trimmedSearch = computed(() => searchQuery.value.trim());

/**
 * Right-pane search hits: Assembly column only (CLA-style substring chips).
 * Empty query → no table marks. Painted whether or not SASS is selected.
 */
const asmMatchLines = computed(() => {
  const needle = trimmedSearch.value.toLowerCase();
  if (!needle) return [];
  return props.model.assembly.lines
    .filter((row) => String(row.values.assembly ?? '').toLowerCase().includes(needle))
    .map((row) => row.line);
});

function selectPane(pane: 'source' | 'asm') {
  selectedPane.value = pane;
}

/**
 * Rows with Navigate By data, ordered by value.
 * Ascending visits the earlier line first on a tie; descending visits the later line first.
 */
function hotLines(file: SourceFileModel, col: string, desc: boolean): number[] {
  const rows = file.lines
    .filter((l) => hasNavigateData(l.values[col]))
    .map((l) => {
      const v = l.values[col];
      return { line: l.line, value: typeof v === 'number' ? v : 0 };
    });
  rows.sort((a, b) => {
    if (a.value !== b.value) return desc ? b.value - a.value : a.value - b.value;
    return desc ? b.line - a.line : a.line - b.line;
  });
  return rows.map((r) => r.line);
}

/** Next row in a value order. A caret that is not in `lines` starts at the first. The end stays. */
function nextHotLine(lines: number[], current: number | null): number | null {
  if (lines.length === 0) return null;
  const i = current == null ? -1 : lines.indexOf(current);
  if (i < 0) return lines[0]!;
  return lines[Math.min(i + 1, lines.length - 1)]!;
}

function onSourceLine(line: number) {
  sourceOnGap.value = false;
  showFileMatch.value = false;
  // Asm-driven setLine echo — keep asm caret; clear the gate (no timer).
  if (syncOrigin.value === 'asm') {
    sourceLine.value = line;
    syncOrigin.value = null;
    return;
  }
  const file = sourceFile.value;
  const mapped = sourceMappedAsm(file, line);
  // Falite-scale: one source line can map to thousands of PCs — Set for O(1).
  const mappedSet = mapped.length > 0 ? new Set(mapped) : null;
  // Late caret echo for the same mapped group: keep asm sibling, do not steal pane.
  if (sourceLine.value === line && asmLine.value != null) {
    if (mappedSet?.has(asmLine.value)) return;
  }
  selectedPane.value = 'source';
  sourceLine.value = line;
  if (mappedSet && mapped.length > 0) {
    syncOrigin.value = 'source';
    // Keep the asm caret if it already belongs to this source line.
    const stay = asmLine.value != null && mappedSet.has(asmLine.value);
    const target = stay ? asmLine.value! : mapped[0]!;
    asmLine.value = target;
    asmPane.value?.setLine(target);
    syncOrigin.value = null; // asm setLine does not echo selection
  } else {
    // Unmapped: clear opposite highlight so a stale pair is not shown.
    asmLine.value = null;
  }
}

function onAsmLine(line: number) {
  showFileMatch.value = false;
  if (syncOrigin.value === 'source') {
    asmLine.value = line;
    syncOrigin.value = null;
    return;
  }
  selectedPane.value = 'asm';
  asmLine.value = line;
  const hit = props.model.asmToSource.get(line);
  if (hit) {
    const fileChanged = hit.fileId !== selectedFileId.value;
    if (fileChanged) selectedFileId.value = hit.fileId;
    // A different file swaps the Sudu model after this handler. setLine now would
    // clamp to the old document and the echo would store that line. The file
    // watch applies currentLine after setModel and does not echo.
    if (fileChanged) {
      syncOrigin.value = null;
      sourceLine.value = hit.line;
      sourceOnGap.value = false;
      sourceDocRow.value = null;
    } else {
      sourceLine.value = hit.line;
      // The mapped source line replaces a gap caret. Leaving sourceOnGap set
      // would restore the blank row when Source mounts again.
      sourceOnGap.value = false;
      const pane = sourcePane.value;
      // No mounted source pane can echo (SASS-only). Arming the gate here
      // swallows the next source click after the pane comes back (PR-SOURCE-030).
      // Same-line setPosition does not emit a caret. Drop the gate or the next
      // source click is swallowed as an echo (PR-SOURCE-006). Queued (pre-boot)
      // stays armed until that echo, or until the pane unmounts.
      if (!pane) {
        syncOrigin.value = null;
      } else {
        syncOrigin.value = 'asm';
        const applied = pane.setLine(hit.line);
        if (applied === 'unchanged') syncOrigin.value = null;
      }
    }
  } else {
    // No mapped source — clear metrics current row and Sudu caret/current-line paint.
    // clearLine emits caretDoc null when the pane is mounted. It is gone in
    // SASS-only, so drop the gap caret here or Navigate By still steps from it.
    sourceLine.value = null;
    sourceDocRow.value = null;
    sourceOnGap.value = false;
    sourcePane.value?.clearLine?.();
  }
}

function jumpSource(line: number) {
  sourceLine.value = line;
  sourcePane.value?.setLine(line);
  onSourceLine(line);
}

function jumpAsm(line: number) {
  asmLine.value = line;
  asmPane.value?.setLine(line);
  onAsmLine(line);
}

function cycleLine(lines: number[], current: number | null, dir: 1 | -1): number | null {
  if (lines.length === 0) return null;
  if (current == null) return dir === 1 ? lines[0]! : lines[lines.length - 1]!;
  if (dir === 1) {
    const next = lines.find((n) => n > current);
    return next ?? lines[0]!;
  }
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i]! < current) return lines[i]!;
  }
  return lines[lines.length - 1]!;
}

function selectedNavigateFile(): SourceFileModel | null {
  return selectedPane.value === 'asm' ? props.model.assembly : sourceFile.value;
}

function selectedNavigateColumn(): string {
  return selectedPane.value === 'asm' ? asmNavigateBy.value : sourceNavigateBy.value;
}

function selectedCaret(): number | null {
  if (selectedPane.value === 'asm') return asmLine.value;
  // A gap is a row with no data. Value order and extremes must not treat the
  // last reported line as the selected row.
  if (sourceOnGap.value) return null;
  return sourceLine.value;
}

/**
 * Next/previous data row relative to a gap caret. The stale source line is
 * the row just left, so stepping from it skips that row.
 */
function stepFromGap(file: SourceFileModel, col: string, docRow: number, dir: 1 | -1): number | null {
  const layout = sparseLayout(file);
  if (!layout) return null;
  const valuesByLine = new Map<number, SourceLineMetrics['values']>();
  for (const line of file.lines) valuesByLine.set(line.line, line.values);
  const data = layout
    .map((line, i) => ({ line, doc: i + 1 }))
    .filter((r) => r.line > 0 && hasNavigateData(valuesByLine.get(r.line)?.[col]));
  if (dir === 1) return data.find((r) => r.doc > docRow)?.line ?? null;
  for (let i = data.length - 1; i >= 0; i--) {
    if (data[i]!.doc < docRow) return data[i]!.line;
  }
  return null;
}

/** Document order of rows whose Navigate By cell has data. */
function dataLinesInOrder(file: SourceFileModel, col: string): number[] {
  return file.lines.filter((l) => hasNavigateData(l.values[col])).map((l) => l.line);
}

/**
 * Next/previous data row in document order. Does not wrap.
 * No caret → next starts at the first data row, previous at the last.
 * A caret past the last data row stays; one before the first stays.
 */
function stepDataLine(lines: number[], current: number | null, dir: 1 | -1): number | null {
  if (lines.length === 0) return null;
  if (current == null) return dir === 1 ? lines[0]! : lines[lines.length - 1]!;
  if (dir === 1) return lines.find((n) => n > current) ?? current;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (lines[i]! < current) return lines[i]!;
  }
  return current;
}

function jumpSelected(line: number) {
  if (selectedPane.value === 'asm') jumpAsm(line);
  else jumpSource(line);
}

/** Prev/next row with Navigate By data in the selected pane. Independent of search. */
function stepSelectedData(dir: 1 | -1) {
  const file = selectedNavigateFile();
  if (!file) return;
  if (selectedPane.value === 'source' && sourceOnGap.value && sourceDocRow.value != null) {
    const next = stepFromGap(file, selectedNavigateColumn(), sourceDocRow.value, dir);
    if (next == null) return;
    jumpSelected(next);
    return;
  }
  const next = stepDataLine(dataLinesInOrder(file, selectedNavigateColumn()), selectedCaret(), dir);
  if (next == null || next === selectedCaret()) return;
  jumpSelected(next);
}

/**
 * Enter walks matches in the selected pane only — empty search is a no-op.
 * Both panes already paint highlights from `trimmedSearch`.
 */
function findSearchStep(dir: 1 | -1) {
  if (!trimmedSearch.value) return;
  if (selectedPane.value === 'asm') {
    const next = cycleLine(asmMatchLines.value, asmLine.value, dir);
    if (next != null) jumpAsm(next);
    return;
  }
  sourcePane.value?.stepSearch?.(dir);
}

/**
 * Step the selected pane along its Navigate By values.
 * Ascending walks increasing values (earlier line first on a tie); descending
 * walks decreasing values (later line first on a tie). The other pane's
 * Navigate By is ignored. No caret, or a caret on a row with no data, starts
 * at the first line of that order. The end stays — the walk does not wrap.
 */
function setNavigateSort(desc: boolean) {
  const file = selectedNavigateFile();
  if (!file) return;
  const next = nextHotLine(hotLines(file, selectedNavigateColumn(), desc), selectedCaret());
  if (next == null || next === selectedCaret()) return;
  jumpSelected(next);
}

/** Highest (desc) or lowest (asc) Navigate By value in the selected pane. Ties follow `hotLines`. */
function goToExtreme(desc: boolean) {
  const file = selectedNavigateFile();
  if (!file) return;
  const target = hotLines(file, selectedNavigateColumn(), desc)[0];
  if (target == null || target === selectedCaret()) return;
  jumpSelected(target);
}

function openUserGuide() {
  emit('open-user-guide', props.userGuideUrl ?? defaultUserGuideUrl(props.locale));
}

const sourceViewOptions = computed<{ id: SourceViewMode; label: string }[]>(() => [
  { id: 'source', label: t('sourceFile', props.locale) },
  { id: 'asm', label: 'SASS' },
  { id: 'both', label: t('sourceViewBoth', props.locale) },
]);

/** Picking a single pane also makes it the chrome target (search / Navigate By). */
function setSourceView(id: string) {
  const mode = sourceViewOptions.value.find((o) => o.id === id)?.id;
  if (!mode) return;
  sourceView.value = mode;
  if (mode !== 'both') selectedPane.value = mode;
}

const sourceFileOptions = computed(() =>
  props.model.files.map((f) => ({ id: f.id, label: f.path })),
);

const asmFileOptions = computed(() =>
  props.model.assembly.lines.length
    ? [{ id: props.model.assembly.id, label: props.model.assembly.path }]
    : [],
);

const sourceNavigateOptions = computed(() =>
  navigateOptions(
    props.model.navigateBy,
    sourceFile.value ? navigableMetricsColumns(sourceFile.value) : [],
    props.locale,
  ),
);

const asmNavigateOptions = computed(() =>
  props.model.assembly.lines.length
    ? navigateOptions(
      props.model.navigateBy,
      navigableMetricsColumns(props.model.assembly),
      props.locale,
    )
    : [],
);

/**
 * A file switch can hide the metric picked in another file (all rows empty).
 * Fall back to the first listed column so the pill never shows a hidden id.
 */
watch(
  sourceNavigateOptions,
  (options) => {
    if (options.some((option) => option.id === sourceNavigateBy.value)) return;
    const first = options[0];
    if (first) sourceNavigateBy.value = first.id;
  },
  { immediate: true },
);

watch(
  asmNavigateOptions,
  (options) => {
    if (options.some((option) => option.id === asmNavigateBy.value)) return;
    const first = options[0];
    if (first) asmNavigateBy.value = first.id;
  },
  { immediate: true },
);

/**
 * A Navigate By pick mirrors onto the other pane only when that pane's
 * dropdown lists the same metric. A missing metric leaves the other pane alone.
 */
function setSourceNavigateBy(id: string) {
  sourceNavigateBy.value = id;
  if (asmNavigateOptions.value.some((o) => o.id === id)) asmNavigateBy.value = id;
}

function setAsmNavigateBy(id: string) {
  asmNavigateBy.value = id;
  if (sourceNavigateOptions.value.some((o) => o.id === id)) sourceNavigateBy.value = id;
}

/** True once ReportToolbar’s tab-row host is in the DOM (Teleport target). */
const chromeHostReady = ref(false);
let chromeHostObserver: MutationObserver | null = null;
const panesEl = ref<HTMLElement | null>(null);
/** Shared one-line / two-line mode for both pane bars. */
const paneBarsTwoLine = ref(false);
let paneBarObserver: ResizeObserver | null = null;

/**
 * One-line design floor (`min-width: 96px` on the pick). The wrapped rule
 * reserves the gap and shrinks the floor with the row so it never starts a
 * third line. The probe still counts this floor: reading the wrapped min-width
 * would let a short label unwrap a bar the 96px button does not fit.
 */
const SOURCE_PICK_MIN_PX = 96;

function paneBarBox(bar: HTMLElement): { lead: number; nav: number; pick: number; available: number } | null {
  const lead = bar.querySelector<HTMLElement>('.pr-source-view__pane-bar-lead');
  const nav = bar.querySelector<HTMLElement>('.pr-source-view__pane-bar-nav');
  if (!lead || !nav) return null;
  const pick = bar.querySelector<HTMLElement>('.pr-source-view__workspace-pick');
  const style = getComputedStyle(bar);
  const pad = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
  const width = (el: HTMLElement) => el.getBoundingClientRect().width;
  // Natural width: a grown or shrunk pick must keep the single-row decision.
  // scrollWidth only helps while shrunk, so measure the text itself when possible.
  const pickNatural = (() => {
    if (!pick) return 0;
    const range = document.createRange();
    range.selectNodeContents(pick);
    const text = range.getBoundingClientRect().width;
    const pickStyle = getComputedStyle(pick);
    const chrome = (parseFloat(pickStyle.paddingLeft) || 0) + (parseFloat(pickStyle.paddingRight) || 0)
      + (parseFloat(pickStyle.borderLeftWidth) || 0) + (parseFloat(pickStyle.borderRightWidth) || 0);
    const content = !(text > 0)
      ? width(pick) + Math.max(0, pick.scrollWidth - pick.clientWidth)
      : text + chrome;
    return Math.max(content, SOURCE_PICK_MIN_PX);
  })();
  return {
    lead: width(lead),
    nav: width(nav),
    pick: pickNatural,
    available: Math.max(0, bar.clientWidth - pad),
  };
}

function syncPaneBars() {
  const root = panesEl.value;
  if (!root) return;
  const boxes = [...root.querySelectorAll<HTMLElement>('[data-testid="source-pane-bar"]')]
    .map(paneBarBox)
    .filter((box): box is NonNullable<typeof box> => box != null);
  const bar = root.querySelector<HTMLElement>('[data-testid="source-pane-bar"]');
  const gap = bar ? parseFloat(getComputedStyle(bar).columnGap) || 0 : 0;
  paneBarsTwoLine.value = paneBarsUseTwoLines(boxes, gap);
}

function bindPaneBarObserver() {
  paneBarObserver?.disconnect();
  paneBarObserver = null;
  const root = panesEl.value;
  if (!root || typeof ResizeObserver === 'undefined') return;
  paneBarObserver = new ResizeObserver(() => syncPaneBars());
  paneBarObserver.observe(root);
  root.querySelectorAll('.pr-source-view__pane-bar, .pr-source-view__pane-bar-lead, .pr-source-view__pane-bar-nav, .pr-source-view__workspace-pick')
    .forEach((el) => paneBarObserver?.observe(el));
}

function refreshChromeHost() {
  chromeHostReady.value = typeof document !== 'undefined'
    && document.querySelector(SOURCE_CHROME_HOST) != null;
}

watch(
  () => [
    selectedFileId.value,
    props.model.assembly.path,
    sourceNavigateBy.value,
    asmNavigateBy.value,
    workspacePickable.value,
    suduLoadError.value,
    sourceNoContentCard.value,
    // zh → en lengthens the import label; the bars must remeasure without a resize.
    props.locale,
  ],
  () => {
    // A boot failure removes the canvas: drop the caret row it can no longer paint.
    if (suduLoadError.value) {
      sourceLine.value = null;
      sourceDocRow.value = null;
    }
    // The pick mounts or unmounts with these sources, so re-observe it too.
    void nextTick(() => {
      syncPaneBars();
      bindPaneBarObserver();
    });
  },
);

/** Scroll a just-mounted SASS pane to the caret, or the file-match row when there is none. */
function revealMountedAsm() {
  if (asmLine.value != null) {
    asmPane.value?.setLine(asmLine.value);
    return;
  }
  scrollToFileMatch();
}

// Hidden panes unmount; new bars need the observer rebound and the layout resynced.
// A queued asm→source echo dies with the unmounted pane, so drop that gate once
// the pane is gone. Remounting SASS must scroll to the line correlation already stored.
watch(sourceView, (mode, prev) => {
  void nextTick(() => {
    syncPaneBars();
    bindPaneBarObserver();
    if (mode !== 'asm') syncOrigin.value = null;
    if (prev === 'source') revealMountedAsm();
  });
});

onMounted(() => {
  refreshChromeHost();
  syncPaneBars();
  bindPaneBarObserver();
  window.addEventListener('resize', syncPaneBars);
  if (!chromeHostReady.value && typeof MutationObserver !== 'undefined') {
    chromeHostObserver = new MutationObserver(() => {
      refreshChromeHost();
      if (chromeHostReady.value) {
        chromeHostObserver?.disconnect();
        chromeHostObserver = null;
      }
    });
    chromeHostObserver.observe(document.body, { childList: true, subtree: true });
  }
});

onBeforeUnmount(() => {
  chromeHostObserver?.disconnect();
  chromeHostObserver = null;
  paneBarObserver?.disconnect();
  paneBarObserver = null;
  window.removeEventListener('resize', syncPaneBars);
});
</script>

<template>
  <div
    class="pr-source-view"
    :class="{ 'pr-source-view--pane-bars-two': paneBarsTwoLine }"
    data-testid="source-view"
    :data-mock="model.mock ? 'true' : 'false'"
    :data-pane-bars="paneBarsTwoLine ? 'two' : 'one'"
  >
    <!-- First control bar lives on the ReportToolbar tab row (no extra margin).
         When the host is absent (unit tests), the disabled Teleport renders in place.
         The key forces a fresh Teleport once the host is connected: a Teleport enabled after
         mount keeps the target it resolved to null while the host was still detached. -->
    <Teleport
      :key="chromeHostReady ? 'host' : 'inline'"
      :disabled="!chromeHostReady"
      :to="SOURCE_CHROME_HOST"
    >
      <div
        class="pr-source-view__views-row"
        data-testid="source-view-toolbar"
      >
        <SourcePillSelect
          :caption="t('sourceViewCaption', locale)"
          :model-value="sourceView"
          :options="sourceViewOptions"
          test-id="source-view-select"
          :locale="locale"
          @update:model-value="setSourceView"
        />

        <ToolbarSearch
          :model-value="searchQuery"
          :locale="locale"
          :placeholder="t('sourceSearchPlaceholder', locale)"
          input-test-id="source-search"
          clear-test-id="source-search-clear"
          icon-test-id="source-search-magnifier"
          @update:model-value="searchQuery = $event"
          @submit="findSearchStep(1)"
        />

        <div
          class="pr-source-view__actions"
          data-testid="source-toolbar-actions"
        >
          <button
            type="button"
            class="pr-source-view__icon-btn pr-icon-tip pr-icon-tip--sentence"
            data-testid="source-find-next"
            :aria-label="t('sourceFindNext', locale)"
            @click="stepSelectedData(1)"
          >
            <PrIcon name="chevron-down" />
          </button>
          <button
            type="button"
            class="pr-source-view__icon-btn pr-icon-tip pr-icon-tip--sentence"
            data-testid="source-find-prev"
            :aria-label="t('sourceFindPrev', locale)"
            @click="stepSelectedData(-1)"
          >
            <PrIcon name="chevron-up" />
          </button>
          <button
            type="button"
            class="pr-source-view__icon-btn pr-icon-tip pr-icon-tip--sentence"
            data-testid="source-nav-highest"
            :aria-label="t('sourceNavHighest', locale)"
            @click="goToExtreme(true)"
          >
            <PrIcon name="to-top" />
          </button>
          <button
            type="button"
            class="pr-source-view__icon-btn pr-icon-tip pr-icon-tip--sentence"
            data-testid="source-sort-asc"
            :aria-label="t('sourceSortAsc', locale)"
            @click="setNavigateSort(false)"
          >
            <PrIcon name="sort-asc" />
          </button>
          <button
            type="button"
            class="pr-source-view__icon-btn pr-icon-tip pr-icon-tip--sentence"
            data-testid="source-sort-desc"
            :aria-label="t('sourceSortDesc', locale)"
            @click="setNavigateSort(true)"
          >
            <PrIcon name="sort-desc" />
          </button>
          <button
            type="button"
            class="pr-source-view__icon-btn pr-icon-tip pr-icon-tip--sentence"
            data-testid="source-nav-lowest"
            :aria-label="t('sourceNavLowest', locale)"
            @click="goToExtreme(false)"
          >
            <PrIcon name="to-bottom" />
          </button>
          <button
            type="button"
            class="pr-source-view__icon-btn pr-icon-tip pr-icon-tip--end"
            data-testid="source-user-guide"
            :aria-label="t('userGuide', locale)"
            @click="openUserGuide"
          >
            <PrIcon name="help" />
          </button>
        </div>

        <span
          v-if="model.mock"
          class="pr-source-view__mock"
          data-testid="source-mock-badge"
        >{{ t('sourceMockData', locale) }}</span>
      </div>
    </Teleport>

    <div
      ref="panesEl"
      class="pr-source-view__panes"
    >
      <div
        v-if="sourceView !== 'asm'"
        class="pr-source-view__pane"
        :class="{ 'pr-source-view__pane--selected': selectedPane === 'source' }"
        data-testid="source-pane-source"
        @pointerdown="selectPane('source')"
      >
        <div
          class="pr-source-view__pane-bar"
          :class="{ 'pr-source-view__pane-bar--has-pick': paneBarImportVisible }"
          data-testid="source-pane-bar"
        >
          <div class="pr-source-view__pane-bar-lead">
            <SourcePillSelect
              :caption="t('sourceFile', locale)"
              :model-value="selectedFileId"
              :options="sourceFileOptions"
              test-id="source-file-select"
              :locale="locale"
              @update:model-value="onSourceFileChange"
            />
          </div>
          <div class="pr-source-view__pane-bar-break" />
          <div class="pr-source-view__pane-bar-nav">
            <SourcePillSelect
              :caption="t('sourceNavigateBy', locale)"
              :model-value="sourceNavigateBy"
              :options="sourceNavigateOptions"
              test-id="source-navigate-by"
              :locale="locale"
              @update:model-value="setSourceNavigateBy"
            />
          </div>
          <button
            v-if="paneBarImportVisible"
            type="button"
            class="pr-source-view__workspace-pick"
            data-testid="source-workspace-hint"
            :aria-label="t('sourceImport', locale)"
            :title="t('sourceImport', locale)"
            @click="emit('pick-workspace')"
          >
            <span
              class="pr-source-view__workspace-icon"
              aria-hidden="true"
            />
            <span class="pr-source-view__workspace-pick-label">{{ t('sourceImport', locale) }}</span>
          </button>
        </div>
        <!-- v930-source: # + Source ≈ 63% of the left pane; metrics strip takes the rest. -->
        <SuduCodePane
          v-if="sourceFile"
          ref="sourcePane"
          class="pr-source-view__pane-body"
          :class="{ 'pr-source-view__pane-body--mismatch': showMismatchWarning }"
          :file="sourceFile"
          :worker-url="suduWorkerUrl"
          :current-line="sourceLine"
          :restore-doc-row="sourceOnGap ? sourceDocRow : null"
          :correlated-lines="correlatedSource"
          :search-query="trimmedSearch"
          :editor-ratio="0.62"
          :workspace-available="workspacePickable"
          :locale="locale"
          @update:current-line="onSourceLine"
          @update:caret-doc="onSourceCaretDoc"
          @update:load-error="suduLoadError = $event"
          @pick-workspace="emit('pick-workspace')"
        >
          <template #overlay>
            <div
              v-if="showMismatchWarning"
              class="pr-source-view__mismatch-banner"
              data-testid="source-mismatch-banner"
              role="status"
            >
              <div class="pr-source-view__mismatch-lead">
                <span class="pr-source-view__mismatch-message">
                  <svg
                    class="pr-source-view__mismatch-icon"
                    viewBox="0 0 20 20"
                    aria-hidden="true"
                  >
                    <path
                      fill="#e7434a"
                      fill-rule="evenodd"
                      d="M10 18.75C5.16751 18.75 1.25 14.8325 1.25 10C1.25 5.16751 5.16751 1.25 10 1.25C14.8325 1.25 18.75 5.16751 18.75 10C18.75 14.8325 14.8325 18.75 10 18.75ZM6.45955 13.3887C6.70363 13.6328 7.09935 13.6328 7.34343 13.3887L9.99509 10.7371L12.6467 13.3887C12.8908 13.6328 13.2866 13.6328 13.5306 13.3887C13.7747 13.1446 13.7747 12.7489 13.5306 12.5048L10.879 9.85318L13.5306 7.20154C13.7747 6.95746 13.7747 6.56174 13.5306 6.31766C13.2866 6.07358 12.8908 6.07358 12.6467 6.31766L9.99509 8.9693L7.34343 6.31766C7.09935 6.07358 6.70363 6.07358 6.45955 6.31766C6.21548 6.56174 6.21548 6.95746 6.45955 7.20154L9.11119 9.85318L6.45955 12.5048C6.21548 12.7489 6.21548 13.1446 6.45955 13.3887Z"
                    />
                  </svg>
                  <span class="pr-source-view__mismatch-text">{{ t('sourceMismatchWarning', locale) }}</span>
                </span>
                <button
                  v-if="workspacePickable"
                  type="button"
                  class="pr-source-view__mismatch-action"
                  data-testid="source-mismatch-import"
                  @click="emit('reimport-mismatch')"
                >{{ t('sourceImport', locale) }}</button>
              </div>
              <button
                type="button"
                class="pr-source-view__mismatch-close"
                data-testid="source-mismatch-dismiss"
                :aria-label="t('sourceMismatchIgnore', locale)"
                :title="t('sourceMismatchIgnore', locale)"
                @click="dismissMismatchWarning"
              >
                <svg
                  class="pr-source-view__mismatch-close-icon"
                  viewBox="0 0 16 16"
                  aria-hidden="true"
                >
                  <path
                    fill="currentColor"
                    fill-rule="evenodd"
                    d="M3.28431 2.58859L8 7.293L12.6464 2.64645C12.8417 2.45118 13.1583 2.45118 13.3536 2.64645C13.5271 2.82001 13.5464 3.08944 13.4114 3.28431L8.707 8L13.3536 12.6464C13.5488 12.8417 13.5488 13.1583 13.3536 13.3536C13.18 13.5271 12.9106 13.5464 12.7157 13.4114L8 8.707L3.35355 13.3536C3.15829 13.5488 2.84171 13.5488 2.64645 13.3536C2.47288 13.18 2.4536 12.9106 2.58859 12.7157L7.293 8L2.64645 3.35355C2.45118 3.15829 2.45118 2.84171 2.64645 2.64645C2.82001 2.47288 3.08944 2.4536 3.28431 2.58859Z"
                  />
                </svg>
              </button>
            </div>
            <div
              v-if="showIncompleteSourceBanner"
              class="pr-source-view__incomplete-banner"
              data-testid="source-incomplete-banner"
              role="status"
            >
              <div class="pr-source-view__incomplete-lead">
                <span class="pr-source-view__incomplete-message">
                  <img
                    :src="incompleteIcon"
                    alt=""
                    class="pr-source-view__incomplete-icon"
                  />
                  <span class="pr-source-view__incomplete-text">{{ t('sourceIncompleteNotice', locale) }}</span>
                </span>
                <button
                  v-if="workspacePickable"
                  type="button"
                  class="pr-source-view__incomplete-action"
                  data-testid="source-incomplete-import"
                  @click="emit('pick-workspace')"
                >{{ t('sourceImport', locale) }}</button>
              </div>
              <button
                type="button"
                class="pr-source-view__incomplete-close"
                data-testid="source-incomplete-close"
                :aria-label="t('sourceIncompleteClose', locale)"
                :title="t('sourceIncompleteClose', locale)"
                @click="dismissIncompleteSourceBanner"
              >
                <img
                  :src="incompleteCloseIcon"
                  alt=""
                  class="pr-source-view__incomplete-icon"
                />
              </button>
            </div>
          </template>
        </SuduCodePane>
        <div
          v-else
          class="pr-source-view__pane-body pr-source-view__empty-card"
          data-testid="source-view-empty-source"
          role="group"
          :aria-label="t('sourceMissingSource', locale)"
        >
          <img
            :src="sourceEmptyImage"
            alt=""
            class="pr-source-view__empty-image"
          />
          <span class="pr-source-view__empty-title">{{ t('sourceMissingSource', locale) }}</span>
          <span class="pr-source-view__empty-hint">{{ t('sourceImportHintBefore', locale) }}<button
            v-if="workspacePickable"
            type="button"
            class="pr-source-view__empty-link"
            data-testid="source-view-source-workspace-pick"
            :title="t('sourceWorkspacePick', locale)"
            :aria-label="t('sourceWorkspacePick', locale)"
            @click="emit('pick-workspace')"
          >{{ t('sourceImport', locale) }}</button>{{ t('sourceImportHintAfter', locale) }}</span>
        </div>
      </div>
      <div
        v-if="sourceView !== 'source'"
        class="pr-source-view__pane"
        :class="{ 'pr-source-view__pane--selected': selectedPane === 'asm' }"
        data-testid="source-pane-asm"
        @pointerdown="selectPane('asm')"
      >
        <div
          class="pr-source-view__pane-bar"
          :class="{ 'pr-source-view__pane-bar--has-pick': asmPaneBarImportVisible }"
          data-testid="source-pane-bar"
        >
          <div class="pr-source-view__pane-bar-lead">
            <SourcePillSelect
              :caption="t('sourceFile', locale)"
              :model-value="model.assembly.lines.length ? model.assembly.id : ''"
              :options="asmFileOptions"
              test-id="source-asm-select"
              :locale="locale"
            />
          </div>
          <div class="pr-source-view__pane-bar-break" />
          <div class="pr-source-view__pane-bar-nav">
            <SourcePillSelect
              :caption="t('sourceNavigateBy', locale)"
              :model-value="asmNavigateBy"
              :options="asmNavigateOptions"
              test-id="source-asm-navigate-by"
              :locale="locale"
              @update:model-value="setAsmNavigateBy"
            />
          </div>
          <button
            v-if="asmPaneBarImportVisible"
            type="button"
            class="pr-source-view__workspace-pick"
            data-testid="source-asm-workspace-hint"
            :aria-label="t('sourceImport', locale)"
            :title="t('sourceImport', locale)"
            @click="emit('pick-workspace')"
          >
            <span
              class="pr-source-view__workspace-icon"
              aria-hidden="true"
            />
            <span class="pr-source-view__workspace-pick-label">{{ t('sourceImport', locale) }}</span>
          </button>
        </div>
        <!-- SASS: Address + Assembly are table cells (sketch) — no Sudu editor. -->
        <AsmTablePane
          v-if="model.assembly.lines.length"
          ref="asmPane"
          class="pr-source-view__pane-body"
          :file="model.assembly"
          :locale="locale"
          :current-line="asmLine"
          :correlated-lines="correlatedAsm"
          :match-lines="asmMatchLines"
          :search-query="trimmedSearch"
          @update:current-line="onAsmLine"
        />
        <div
          v-else
          class="pr-source-view__pane-body pr-source-view__empty-card"
          data-testid="asm-empty"
          role="group"
          :aria-label="t('sourceMissingAsm', locale)"
        >
          <img
            :src="asmEmptyImage"
            alt=""
            class="pr-source-view__empty-image"
          />
          <span class="pr-source-view__empty-title">{{ t('sourceMissingAsm', locale) }}</span>
          <span class="pr-source-view__empty-hint">{{ t('sourceImportHintBefore', locale) }}<button
            v-if="workspacePickable"
            type="button"
            class="pr-source-view__empty-link"
            data-testid="source-view-asm-workspace-pick"
            :title="t('sourceWorkspacePick', locale)"
            :aria-label="t('sourceWorkspacePick', locale)"
            @click="emit('pick-workspace')"
          >{{ t('sourceImport', locale) }}</button>{{ t('sourceImportHintAfter', locale) }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/*
  Source chrome colours live on `.pr-root` (`tokens.css` --pr-src-*).
  Dark from v930-source; light from 1230 LightTheme_SourceCode (#395).
*/
.pr-source-view {
  --pr-src-control-h: 28px;
  --pr-src-control-radius: 6px;
  --pr-src-ui-font: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;

  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  height: 100%;
  background: var(--pr-src-bg-deep, #1f1f1f);
  color: var(--pr-src-text, #c8c8c8);
  font-family: var(--pr-src-ui-font);
  font-size: 12px;
  font-weight: 400;
  -webkit-font-smoothing: antialiased;
}

/* Tab-row chrome: no padding/margin — ReportToolbar already insets the strip.
   Inherits --pr-src-* from `.pr-root` (Teleport can land outside `.pr-source-view`). */
.pr-source-view__views-row {
  --pr-src-control-h: 28px;
  --pr-src-control-radius: 6px;
  --pr-src-ui-font: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;

  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 0;
  /* Shrink to the controls. A width of 100% inside the source toolbar row
     pushes View to the far end, away from the Compare source button. */
  flex: 0 1 auto;
  min-width: 0;
  justify-content: flex-end;
  overflow-x: clip;
  color: var(--pr-src-label, #b3b3b3);
  font-family: var(--pr-src-ui-font);
  font-size: 12px;
  font-weight: 400;
}

.pr-source-view__pane-bar {
  /* Size/radius only — ink/fill inherit `--pr-src-*` from `.pr-root` (#395 light). */
  --pr-src-control-h: 28px;
  --pr-src-control-radius: 4px;
  --pr-src-pill-border: transparent;

  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 10px;
  padding: 5px 10px;
  background: var(--pr-src-bg-deep);
  min-width: 0;
  font-size: 13px;
}

.pr-source-view__pane-bar-lead,
.pr-source-view__pane-bar-nav {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 10px;
  width: max-content;
  max-width: 100%;
}

/* Hidden until both bars switch together. flex-basis 100% drops Navigate By. */
.pr-source-view__pane-bar-break {
  display: none;
  flex: 0 0 100%;
  height: 0;
}

.pr-source-view--pane-bars-two .pr-source-view__pane-bar-break {
  display: block;
}

/* One 8px row gap. A zero-height flex break would add row-gap on both sides.
   Nav keeps a 44px usable floor. Only a rendered pick reserves its 10px gap
   and 96px floor; without one nav can use the whole wrapped row. */
.pr-source-view--pane-bars-two .pr-source-view__pane-bar-nav {
  margin-top: 8px;
  min-width: 44px;
  max-width: 100%;
  overflow: hidden;
}

.pr-source-view--pane-bars-two .pr-source-view__pane-bar--has-pick .pr-source-view__pane-bar-nav {
  max-width: max(44px, calc(100% - 106px));
}

/* The wrapped row must fit: grow only to the natural width, then shrink to an
   ellipsis instead of stretching across the row or starting a third row.
   The 8px top margin matches the nav row so both sit on the same baseline. */
.pr-source-view--pane-bars-two .pr-source-view__workspace-pick {
  flex: 1 1 0;
  width: auto;
  max-width: max-content;
  min-width: min(96px, max(0px, calc(100% - 54px)));
  margin-top: 8px;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Closed-control pill size lives on SourcePillSelect (shared with heat view picker). */

/* Pane-bar import button: 96px is the Chinese design floor; longer labels grow. */
.pr-source-view__workspace-pick {
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  flex: 0 0 auto;
  width: max-content;
  min-width: 96px;
  height: var(--pr-src-control-h, 28px);
  padding: 0 6px;
  border: 0;
  border-radius: 4px;
  background: var(--pr-src-bg-control, #363636);
  color: var(--pr-src-label, #b3b3b3);
  font-family: var(--pr-src-ui-font);
  font-size: 13px;
  line-height: 20px;
  white-space: nowrap;
  cursor: pointer;
}

.pr-source-view__workspace-pick:hover {
  background: var(--pr-surface-hover, #404040);
}

.pr-source-view__workspace-icon {
  flex: 0 0 13px;
  width: 13px;
  height: 13px;
  background-color: currentColor;
  -webkit-mask: url('./assets/835_5.svg') center / contain no-repeat;
  mask: url('./assets/835_5.svg') center / contain no-repeat;
}

.pr-source-view__workspace-pick-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pr-source-view__actions {
  display: inline-flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  justify-content: flex-end;
  max-width: 100%;
  align-items: center;
  gap: 4px;
}

/* Same grey rounded chrome as timeline toolbar icon buttons (v930-source). */
.pr-source-view__icon-btn {
  box-sizing: border-box;
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: var(--pr-src-control-h, 28px);
  height: var(--pr-src-control-h, 28px);
  margin: 0;
  padding: 0;
  border: none;
  border-radius: var(--pr-src-control-radius, 6px);
  background: var(--pr-src-bg-control, #363636);
  color: var(--pr-src-label, #b3b3b3);
  cursor: pointer;
}

.pr-source-view__icon-btn:hover:not(:disabled) {
  color: var(--pr-toolbar-icon-hover-ink, #2d70e3);
  background: var(--pr-toolbar-icon-hover-fill, #1e2a3e);
}

.pr-source-view__icon-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.pr-source-view__icon-btn--on {
  color: var(--pr-toolbar-icon-hover-ink, #2d70e3);
  background: var(--pr-toolbar-icon-hover-fill, #1e2a3e);
}

.pr-source-view__mock {
  padding: 1px 8px;
  border-radius: 2px;
  background: #3a2f1a;
  color: #e6c07b;
  font-size: 11px;
}

.pr-source-view__panes {
  display: flex;
  gap: 12px;
  flex: 1 1 auto;
  min-height: 0;
}

.pr-source-view__pane {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1 1 50%;
  min-width: 0;
  min-height: 0;
}

.pr-source-view__mismatch-banner {
  position: absolute;
  top: calc(var(--pr-src-row-h, 20px) + 9px);
  left: 50%;
  z-index: 4;
  display: flex;
  align-items: center;
  gap: 12px;
  justify-content: flex-start;
  width: max-content;
  max-width: calc(100% - 16px);
  height: 26px;
  padding: 3px 4px;
  box-sizing: border-box;
  border-radius: 4px;
  background: #472628;
  color: #e6e6e6;
  font-size: 13px;
  line-height: 20px;
  transform: translateX(-50%);
}

.pr-source-view__mismatch-lead,
.pr-source-view__mismatch-message {
  display: flex;
  align-items: center;
  white-space: nowrap;
}

.pr-source-view__mismatch-lead {
  gap: 12px;
}

.pr-source-view__mismatch-message {
  gap: 4px;
}

.pr-source-view__mismatch-icon {
  display: block;
  flex: none;
  width: 16px;
  height: 16px;
  margin: 0;
}

.pr-source-view__mismatch-action,
.pr-source-view__mismatch-close {
  margin: 0;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  line-height: inherit;
  cursor: pointer;
}

.pr-source-view__mismatch-action {
  color: #668cf7;
  white-space: nowrap;
}

.pr-source-view__mismatch-close {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  color: #e7434a;
}

.pr-source-view__mismatch-close-icon {
  display: block;
  width: 16px;
  height: 16px;
}

.pr-source-view__incomplete-banner {
  position: absolute;
  top: calc(var(--pr-src-row-h, 20px) + 9px);
  left: 50%;
  z-index: 4;
  display: flex;
  align-items: center;
  gap: 12px;
  justify-content: flex-start;
  width: max-content;
  max-width: calc(100% - 16px);
  height: 26px;
  padding: 3px 4px;
  box-sizing: border-box;
  border-radius: 4px;
  background: #4a3824;
  color: #e6e6e6;
  font-size: 13px;
  line-height: 20px;
  transform: translateX(-50%);
}

.pr-root[data-theme='light'] .pr-source-view__incomplete-banner {
  background: var(--pr-src-bg-deep);
  color: var(--pr-src-text);
}

.pr-source-view__incomplete-lead,
.pr-source-view__incomplete-message {
  display: flex;
  align-items: center;
  white-space: nowrap;
}

.pr-source-view__incomplete-lead {
  gap: 12px;
}

.pr-source-view__incomplete-message {
  gap: 4px;
}

.pr-source-view__incomplete-icon {
  display: block;
  flex: none;
  width: 16px;
  height: 16px;
}

.pr-source-view__incomplete-action,
.pr-source-view__incomplete-close {
  margin: 0;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  line-height: inherit;
  cursor: pointer;
}

.pr-source-view__incomplete-action {
  color: #668cf7;
  white-space: nowrap;
}

.pr-source-view__incomplete-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #f4840c;
}

.pr-source-view__pane-body {
  flex: 1 1 auto;
  min-height: 0;
  /* Divider frame; selected pane swaps to accent. 2px box keeps geometry stable. */
  border: 2px solid var(--pr-divider, #3a3a3a);
  border-radius: 6px;
  overflow: hidden;
  background: var(--pr-src-bg-body);
}

.pr-source-view__pane--selected .pr-source-view__pane-body {
  border-color: var(--pr-src-accent, #3078f0);
}

.pr-source-view__pane .pr-source-view__pane-body--mismatch {
  border-color: transparent;
  border-radius: 8px;
  outline: 1px solid #e7434a;
  outline-offset: -1px;
}

.pr-source-view__empty-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  color: var(--pr-src-label, #b3b3b3);
  font-size: 12px;
  line-height: 16px;
}

.pr-source-view__empty-image {
  width: 100px;
  height: 100px;
  object-fit: contain;
}

.pr-source-view__empty-title {
  margin-top: 8px;
  color: var(--pr-src-label, #b3b3b3);
  font-size: 13px;
  font-weight: 700;
  line-height: 20px;
}

.pr-source-view__empty-hint {
  margin-top: 4px;
}

.pr-source-view__empty-link {
  margin: 0;
  padding: 0;
  border: 0;
  background: none;
  color: var(--pr-src-accent, #317af7);
  font: inherit;
  line-height: inherit;
  cursor: pointer;
}

.pr-source-view__empty-link:focus-visible {
  outline: 1px solid var(--pr-accent, #5291ff);
  outline-offset: 2px;
}
</style>
