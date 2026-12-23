<script setup lang="ts">
import { computed, h, nextTick, onMounted, onUnmounted, ref, useId, watch } from 'vue';
import PrIcon from '../PrIcon.vue';
import CloseButton from '../CloseButton.vue';
import ToolbarSearch from './ToolbarSearch.vue';
import BaselinePicker from './BaselinePicker/BaselinePicker.vue';
import CardMetricSelect from '../TimelineView/SwimlaneView/CardMetricSelect.vue';
import type {
  Baseline,
  BaselinePick,
  ReportOperator,
  TimeDisplayMode,
  TimelineTraceKind,
  TimelineTraceOption,
} from '../../domain/types';
import CannworkAnalyseIcon from '../CannworkAnalyseIcon.vue';
import Chevron from '../Chevron.vue';
import {
  MAX_DEPENDENCY_DEPTH,
  MIN_DEPENDENCY_DEPTH,
  normalizeDependencyDepth,
} from '../../domain/types';
import { t, type MessageKey } from '../../i18n';
import { baselineDisplayTitle } from '../../domain/baselineTitle';
import { DEFAULT_USER_GUIDE_URL } from '../userGuide';
import { resolvePrRootPortal } from '../chromeTheme';
/* PyPTO multi-color glyphs — img, not PrIcon masks (masks kill #5291FF accents). */
import shortcutMouseWheel from '../icons/shortcuts/mouse-scrollwheel-dark.svg';
import shortcutMouseClick from '../icons/shortcuts/mouse-leftclick-dark.svg';
import shortcutKeyW from '../icons/shortcuts/W-dark-key.svg';
import shortcutKeyA from '../icons/shortcuts/A-dark-key.svg';
import shortcutKeyS from '../icons/shortcuts/S-dark-key.svg';
import shortcutKeyD from '../icons/shortcuts/D-dark-key.svg';
import shortcutKeyCtrl from '../icons/shortcuts/Ctrl-dark-key.svg';
import shortcutKeyAlt from '../icons/shortcuts/Alt-dark-key.svg';
import shortcutSingleFinger from '../icons/shortcuts/single-finger-dark.svg';
import shortcutDoubleFinger from '../icons/shortcuts/double-finger-dark.svg';
import shortcutBoxSelect from '../icons/shortcuts/boxselect-sign-dark.svg';

const props = withDefaults(
  defineProps<{
    searchQuery: string;
    asideVisible: boolean;
    asideAvailable: boolean;
    zoomPercent: number;
    timeDisplayMode: TimeDisplayMode;
    /** When set, CPU clocks option is shown. */
    clockFreqMHz?: number;
    dependencyDepth: number;
    locale?: string;
    /** Single-op tab-strip brand (op name / host title); unused when OP selector shows. */
    title?: string;
    measureMode?: boolean;
    operators?: ReportOperator[];
    selectedOperatorId?: string | null;
    /** Timeline sources (catalog embeds or the native trace row); selector shows whenever the list is non-empty. */
    timelineTraces?: TimelineTraceOption[];
    selectedTimelineTraceId?: TimelineTraceKind | null;
    /** Opens in a new tab from the trailing help button. */
    userGuideUrl?: string;
    /** Active secondary tab (UI-37). */
    activeTab?: 'overview' | 'timeline' | 'source';
    /** When true, 源码 is selectable. */
    sourceTabEnabled?: boolean;
    /** When true, 概览 is selectable (models with operator rows). */
    overviewTabEnabled?: boolean;
    /** Source-compare mode: swaps the source chrome for the compare controls. */
    compareMode?: boolean;
    /** True when a saved baseline with a source correlation exists to compare against. */
    compareAvailable?: boolean;
    /** Host embeds the Source surface alone: omit the view-tab strip. */
    hideTabs?: boolean;
    /** Compare chrome: the selected saved baseline id. */
    primaryBaselineId?: string | null;
    /** Compare chrome: operators of the selected baseline. */
    compareOperators?: ReportOperator[];
    /** Compare chrome: the selected operator id. */
    compareOperatorId?: string | null;
    /** Compare-only search. Kept off the timeline query. */
    compareSearchQuery?: string;
    /**
     * Single-file HTML export. Hosts that already *are* that bundle (report-shell)
     * leave this false. Playground (and other hosts that serve the shell template)
     * pass true when original report bytes exist.
     */
    htmlExportAvailable?: boolean;
    /** Host-owned baseline list (对比基线); forwarded to the BaselinePicker. */
    baselines?: Baseline[];
    /** Host file dialog for the + press; absent = the baseline control is hidden. */
    pickBaselineFile?: () => Promise<BaselinePick | null>;
    /** Recent performance reports (Add Recent view); forwarded to the BaselinePicker. */
    recentBaselines?: Baseline[];
    /** Comparison rows exist — the picker swaps 基线对比 for 取消对比. */
    comparing?: boolean;
    /** Open report carries a drawable memory heatmap (3D showcase entry). */
    heatmapAvailable?: boolean;
  }>(),
  {
    userGuideUrl: DEFAULT_USER_GUIDE_URL,
    activeTab: 'timeline',
    sourceTabEnabled: false,
    overviewTabEnabled: false,
    compareMode: false,
    compareAvailable: false,
    hideTabs: false,
    primaryBaselineId: null,
    compareOperators: undefined,
    compareOperatorId: null,
    compareSearchQuery: '',
    htmlExportAvailable: false,
    clockFreqMHz: undefined,
    locale: undefined,
    title: undefined,
    operators: undefined,
    selectedOperatorId: undefined,
    timelineTraces: undefined,
    selectedTimelineTraceId: undefined,
    baselines: undefined,
    pickBaselineFile: undefined,
    recentBaselines: undefined,
    comparing: false,
    heatmapAvailable: false,
  },
);

const emit = defineEmits<{
  'update:searchQuery': [value: string];
  'update:asideVisible': [value: boolean];
  'update:timeDisplayMode': [value: TimeDisplayMode];
  'update:dependencyDepth': [value: number];
  'update:measureMode': [value: boolean];
  'update:selectedOperatorId': [id: string];
  'update:selectedTimelineTraceId': [id: TimelineTraceKind];
  'update:activeTab': [tab: 'overview' | 'timeline' | 'source'];
  'zoom-to-fit': [];
  'zoom-in': [];
  'zoom-out': [];
  'update:zoomPercent': [value: number];
  'open-user-guide': [url: string];
  'export-html': [];
  'open-heatmap': [];
  'update:baselines': [baselines: Baseline[]];
  'compare-baselines': [baselines: Baseline[]];
  'cancel-comparison': [];
  'open-cannwork': [];
  'update:primaryBaselineId': [id: string];
  'update:compareOperatorId': [id: string];
  'compare-enter': [];
  'compare-exit': [];
  'compare-find-next': [];
  'compare-find-prev': [];
  'compare-find-search': [];
  'compare-nav-highest': [];
  'compare-nav-lowest': [];
  'compare-sort-asc': [];
  'compare-sort-desc': [];
  'update:compareSearchQuery': [value: string];
}>();

const TIMELINE_TRACE_LABEL_KEY: Record<TimelineTraceKind, MessageKey> = {
  communication: 'timelineTraceCommunication',
  occupancy: 'timelineTraceOccupancy',
  warpOccupy: 'timelineTraceWarpOccupy',
  pipeTrace: 'timelineTracePipeTrace',
};

function timelineTraceLabel(id: TimelineTraceKind): string {
  return t(TIMELINE_TRACE_LABEL_KEY[id], props.locale);
}

/** Shared download glyph for the timeline and compare export buttons. */
const ExportHtmlIcon = () =>
  h(
    'svg',
    { width: 16, height: 16, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true' },
    [
      h('path', {
        d: 'M8 2v8M5.2 7.8 8 10.6l2.8-2.8',
        stroke: 'currentColor',
        'stroke-width': '1.3',
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round',
      }),
      h('path', {
        d: 'M3 12.5h10',
        stroke: 'currentColor',
        'stroke-width': '1.3',
        'stroke-linecap': 'round',
      }),
    ],
  );

function onDepthChange(event: Event) {
  // A cleared number input reads as '' — normalizeDependencyDepth turns that (and
  // anything unparsable) into the shared default rather than letting NaN through.
  const raw = (event.target as HTMLInputElement).value.trim();
  emit('update:dependencyDepth', normalizeDependencyDepth(raw === '' ? Number.NaN : Number(raw)));
}

/** Step buttons go through the same clamp as typing, so neither can leave the range. */
function stepDepth(by: 1 | -1) {
  emit('update:dependencyDepth', normalizeDependencyDepth(props.dependencyDepth + by));
}

function openUserGuide() {
  emit('open-user-guide', props.userGuideUrl);
}

const atDepthMax = computed(() => props.dependencyDepth >= MAX_DEPENDENCY_DEPTH);
const atDepthMin = computed(() => props.dependencyDepth <= MIN_DEPENDENCY_DEPTH);

const displayControlOpen = ref(false);
/** Wrap owns the trigger and the panel, so an outside hit is anything not in here. */
const displayWrapRef = ref<HTMLElement | null>(null);
const timelineTraceOpen = ref(false);
const timelineTraceWrapRef = ref<HTMLElement | null>(null);
const timelineTraceTriggerRef = ref<HTMLButtonElement | null>(null);
const timelineTraceMenuRef = ref<HTMLElement | null>(null);
const activeTimelineIndex = ref(0);
/** Shortcut-help (快捷键说明) popover state — same dismiss contract as display control. */
const shortcutHelpOpen = ref(false);
const shortcutWrapRef = ref<HTMLElement | null>(null);
const shortcutTriggerRef = ref<HTMLButtonElement | null>(null);
const shortcutHelpRef = ref<HTMLElement | null>(null);
/** Fixed coords — panel teleports to body to escape toolbar `overflow-x: clip`. */
const shortcutHelpStyle = ref<Record<string, string>>({});
const SHORTCUT_HELP_WIDTH_PX = 450;
const SHORTCUT_HELP_GAP_PX = 6;
const SHORTCUT_HELP_MARGIN_PX = 8;
const opMenuOpen = ref(false);
const activeOptionIndex = ref(0);
const opMenuId = useId();
const connectionHelpTipId = useId();
const opTriggerRef = ref<HTMLButtonElement | null>(null);
const opMenuRef = ref<HTMLElement | null>(null);

const showOperatorSelector = computed(() => (props.operators?.length ?? 0) > 1);

const compareReportOptions = computed(() => (props.baselines ?? []).map((b) => b.id));
const compareReportLabel = (id: string): string => {
  const baseline = props.baselines?.find((b) => b.id === id);
  return baseline ? baselineDisplayTitle(baseline) : id;
};
const compareOperatorOptions = computed(() => (props.compareOperators ?? []).map((o) => o.id));
const compareOperatorLabel = (id: string): string =>
  props.compareOperators?.find((o) => o.id === id)?.label ?? id;
/** Field captions, same colon rule as the aside baseline row (`Report:` / `报告：`). */
function compareFieldCaption(key: 'sourceDiffReport' | 'sourceDiffOperator'): string {
  const zh = (props.locale ?? 'zh').toLowerCase().startsWith('zh');
  return `${t(key, props.locale)}${zh ? '：' : ':'}`;
}
const compareReportAriaLabel = computed(() => {
  const id = props.primaryBaselineId;
  return `${t('sourceDiffReport', props.locale)}: ${id ? compareReportLabel(id) : ''}`;
});
const compareOperatorAriaLabel = computed(() => {
  const id = props.compareOperatorId;
  return `${t('sourceDiffOperator', props.locale)}: ${id ? compareOperatorLabel(id) : ''}`;
});
/** Stays visible for a single-file catalog too — the toolbar control must not come and go with trace count. */
const showTimelineTraceSelector = computed(() => (props.timelineTraces?.length ?? 0) > 0);

/** Drop stale open state when the selector unmounts (e.g. host swaps to a single-op source). */
watch(showOperatorSelector, (show) => {
  if (!show) opMenuOpen.value = false;
});

watch(showTimelineTraceSelector, (show) => {
  if (!show) timelineTraceOpen.value = false;
});

// The menu sits in the Timeline toolbar (`v-if="activeTab === 'timeline'`). A keyboard
// tab switch unmounts that div without a pointerdown, which would leave the document
// Escape listener attached and swallowing keys on Source.
watch(
  () => props.activeTab,
  (tab) => {
    if (tab !== 'timeline') void closeTimelineTraceMenu();
  },
);

function focusActiveTimelineOption() {
  const items = timelineTraceMenuRef.value?.querySelectorAll<HTMLElement>(
    '[data-testid="timeline-trace-option"]',
  );
  items?.[activeTimelineIndex.value]?.focus();
}

async function openTimelineTraceMenu() {
  const traces = props.timelineTraces ?? [];
  const i = traces.findIndex((t) => t.id === props.selectedTimelineTraceId);
  activeTimelineIndex.value = i >= 0 ? i : 0;
  timelineTraceOpen.value = true;
  await nextTick();
  focusActiveTimelineOption();
}

async function closeTimelineTraceMenu(opts?: { restoreFocus?: boolean }) {
  timelineTraceOpen.value = false;
  if (opts?.restoreFocus) {
    await nextTick();
    timelineTraceTriggerRef.value?.focus();
  }
}

function toggleTimelineTraceMenu() {
  if (timelineTraceOpen.value) void closeTimelineTraceMenu();
  else void openTimelineTraceMenu();
}

function selectTimelineTrace(id: TimelineTraceKind) {
  if (id !== props.selectedTimelineTraceId) {
    emit('update:selectedTimelineTraceId', id);
  }
  void closeTimelineTraceMenu({ restoreFocus: true });
}

function onTimelineTraceOutsidePointerDown(e: PointerEvent) {
  const wrap = timelineTraceWrapRef.value;
  if (!wrap || !(e.target instanceof Node) || wrap.contains(e.target)) return;
  void closeTimelineTraceMenu();
}

function onTimelineTraceEscape(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !timelineTraceOpen.value) return;
  e.preventDefault();
  e.stopPropagation();
  void closeTimelineTraceMenu({ restoreFocus: true });
}

function onTimelineTraceTriggerKeydown(e: KeyboardEvent) {
  if ((e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') && !timelineTraceOpen.value) {
    e.preventDefault();
    void openTimelineTraceMenu();
  }
}

function onTimelineTraceOptionKeydown(e: KeyboardEvent, id: TimelineTraceKind, index: number) {
  const traces = props.timelineTraces ?? [];
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    selectTimelineTrace(id);
    return;
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (traces.length === 0) return;
    const delta = e.key === 'ArrowDown' ? 1 : -1;
    activeTimelineIndex.value = (index + delta + traces.length) % traces.length;
    void nextTick(focusActiveTimelineOption);
  }
}

watch(timelineTraceOpen, (open) => {
  if (open) {
    document.addEventListener('pointerdown', onTimelineTraceOutsidePointerDown);
    document.addEventListener('keydown', onTimelineTraceEscape);
  } else {
    document.removeEventListener('pointerdown', onTimelineTraceOutsidePointerDown);
    document.removeEventListener('keydown', onTimelineTraceEscape);
  }
});

/** Trigger shows the selected operator label (falls back to OP算子 brand). */
const triggerLabel = computed(() => {
  const ops = props.operators ?? [];
  const selected = ops.find((o) => o.id === props.selectedOperatorId);
  return selected?.label ?? ops[0]?.label ?? t('tabOp', props.locale);
});

function toggleDisplayControl() {
  displayControlOpen.value = !displayControlOpen.value;
}

function closeDisplayControl() {
  displayControlOpen.value = false;
}

/**
 * Pointer outside the wrap closes the panel immediately. `pointerdown` rather than
 * `click` so a drag that starts outside still dismisses, and so the listener can be
 * attached during the opening click — that click's pointerdown already fired, so it
 * cannot bounce the panel shut again. The wrap includes the layers button, so a
 * second press on the trigger still goes through `toggleDisplayControl` alone.
 * Escape closes too (APG dialog pattern) — the pointer listener alone left keyboard
 * users stuck once they Tabbed into the depth field.
 */
function onDisplayOutsidePointerDown(e: PointerEvent) {
  const wrap = displayWrapRef.value;
  if (!wrap || !(e.target instanceof Node) || wrap.contains(e.target)) return;
  closeDisplayControl();
}

function onDisplayEscape(e: KeyboardEvent) {
  if (e.key !== 'Escape') return;
  e.preventDefault();
  closeDisplayControl();
}

watch(displayControlOpen, (open) => {
  if (open) {
    document.addEventListener('pointerdown', onDisplayOutsidePointerDown);
    document.addEventListener('keydown', onDisplayEscape);
  } else {
    document.removeEventListener('pointerdown', onDisplayOutsidePointerDown);
    document.removeEventListener('keydown', onDisplayEscape);
  }
});

function toggleShortcutHelp() {
  shortcutHelpOpen.value = !shortcutHelpOpen.value;
}

function closeShortcutHelp() {
  shortcutHelpOpen.value = false;
}

/** Anchor under the trigger, right-aligned; clamp so the 450px card stays in the viewport. */
function positionShortcutHelp() {
  const trigger = shortcutTriggerRef.value;
  if (!trigger) return;
  const r = trigger.getBoundingClientRect();
  const width = SHORTCUT_HELP_WIDTH_PX;
  const margin = SHORTCUT_HELP_MARGIN_PX;
  let left = r.right - width;
  const maxLeft = Math.max(margin, window.innerWidth - width - margin);
  left = Math.min(Math.max(left, margin), maxLeft);
  shortcutHelpStyle.value = {
    position: 'fixed',
    top: `${r.bottom + SHORTCUT_HELP_GAP_PX}px`,
    left: `${left}px`,
    right: 'auto',
    zIndex: '1000',
  };
}

/** Same APG dialog dismiss as 显示控制; panel is teleported, so check wrap + panel. */
function onShortcutOutsidePointerDown(e: PointerEvent) {
  if (!(e.target instanceof Node)) return;
  if (shortcutWrapRef.value?.contains(e.target)) return;
  if (shortcutHelpRef.value?.contains(e.target)) return;
  closeShortcutHelp();
}

function onShortcutEscape(e: KeyboardEvent) {
  if (e.key !== 'Escape') return;
  e.preventDefault();
  closeShortcutHelp();
}

watch(shortcutHelpOpen, async (open) => {
  if (open) {
    await nextTick();
    positionShortcutHelp();
    document.addEventListener('pointerdown', onShortcutOutsidePointerDown);
    document.addEventListener('keydown', onShortcutEscape);
    window.addEventListener('resize', positionShortcutHelp);
  } else {
    document.removeEventListener('pointerdown', onShortcutOutsidePointerDown);
    document.removeEventListener('keydown', onShortcutEscape);
    window.removeEventListener('resize', positionShortcutHelp);
  }
});

const toolbarRef = ref<HTMLElement | null>(null);
/** Land shortcut help inside `.pr-root` so light `--pr-*` tokens resolve. */
const portalTarget = ref<string | HTMLElement>('body');
let toolbarClipRo: ResizeObserver | null = null;

/**
 * `overflow-x: clip` still leaves cropped trailing icon buttons focusable. Mark any
 * action that sits past the clip edge `inert` so Tab skips the invisible targets.
 */
function syncToolbarClipInert() {
  const bar = toolbarRef.value;
  if (!bar) return;
  const barRight = bar.getBoundingClientRect().right;
  for (const el of bar.querySelectorAll<HTMLElement>('[data-toolbar-clip]')) {
    const r = el.getBoundingClientRect();
    const clipped = r.width > 0 && r.right > barRight + 0.5;
    if (clipped) el.setAttribute('inert', '');
    else el.removeAttribute('inert');
  }
}

onMounted(() => {
  portalTarget.value = resolvePrRootPortal(toolbarRef.value);
  const bar = toolbarRef.value;
  if (!bar || typeof ResizeObserver === 'undefined') return;
  toolbarClipRo = new ResizeObserver(() => syncToolbarClipInert());
  toolbarClipRo.observe(bar);
  syncToolbarClipInert();
});

watch(
  () => props.asideAvailable,
  async () => {
    await nextTick();
    syncToolbarClipInert();
  },
);

/**
 * Conditional clip members change the toolbar's scrollWidth without changing
 * its observed border box, so the ResizeObserver does not fire — re-scan when
 * the baselines trigger or the HTML export button appear/disappear.
 */
watch(
  [() => props.pickBaselineFile != null, () => props.htmlExportAvailable, () => props.heatmapAvailable],
  async () => {
    await nextTick();
    syncToolbarClipInert();
  },
);

onUnmounted(() => {
  document.removeEventListener('pointerdown', onDisplayOutsidePointerDown);
  document.removeEventListener('keydown', onDisplayEscape);
  document.removeEventListener('pointerdown', onTimelineTraceOutsidePointerDown);
  document.removeEventListener('keydown', onTimelineTraceEscape);
  document.removeEventListener('pointerdown', onShortcutOutsidePointerDown);
  document.removeEventListener('keydown', onShortcutEscape);
  window.removeEventListener('resize', positionShortcutHelp);
  toolbarClipRo?.disconnect();
  toolbarClipRo = null;
});

const baselinePickerRef = ref<InstanceType<typeof BaselinePicker> | null>(null);

/** Closes the baselines popover — the root calls it when the aside's
 * Baseline / Operator bar is used (review PR #234; the bar stops pointerdown,
 * so the popover's own outside-dismiss never sees those clicks). */
function closeBaselinesPicker() {
  baselinePickerRef.value?.close();
}

defineExpose({ syncToolbarClipInert, closeBaselinesPicker });

function focusActiveOption() {
  const items = opMenuRef.value?.querySelectorAll<HTMLElement>('[data-testid="op-item"]');
  items?.[activeOptionIndex.value]?.focus();
}

async function openOpMenu() {
  const ops = props.operators ?? [];
  const i = ops.findIndex((o) => o.id === props.selectedOperatorId);
  activeOptionIndex.value = i >= 0 ? i : 0;
  opMenuOpen.value = true;
  await nextTick();
  focusActiveOption();
}

async function closeOpMenu(opts?: { restoreFocus?: boolean }) {
  opMenuOpen.value = false;
  if (opts?.restoreFocus) {
    await nextTick();
    opTriggerRef.value?.focus();
  }
}

function toggleOpMenu() {
  if (opMenuOpen.value) void closeOpMenu();
  else void openOpMenu();
}

function selectOperator(id: string) {
  if (id !== props.selectedOperatorId) {
    emit('update:selectedOperatorId', id);
  }
  void closeOpMenu({ restoreFocus: true });
}

function onTriggerKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && opMenuOpen.value) {
    e.preventDefault();
    void closeOpMenu({ restoreFocus: true });
    return;
  }
  if ((e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') && !opMenuOpen.value) {
    e.preventDefault();
    void openOpMenu();
  }
}

function onOptionKeydown(e: KeyboardEvent, id: string) {
  const ops = props.operators ?? [];
  if (e.key === 'Escape') {
    e.preventDefault();
    void closeOpMenu({ restoreFocus: true });
    return;
  }
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    selectOperator(id);
    return;
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    if (ops.length === 0) return;
    const i = ops.findIndex((o) => o.id === id);
    const delta = e.key === 'ArrowDown' ? 1 : -1;
    activeOptionIndex.value = (i + delta + ops.length) % ops.length;
    void nextTick(focusActiveOption);
  }
}
</script>

<template>
  <div
    class="pr-chrome"
    :class="{ 'pr-chrome--compare': compareMode }"
    data-testid="report-toolbar"
  >
    <div
      class="pr-chrome__wash"
      data-testid="corner-wash"
      aria-hidden="true"
    />
    <nav
      v-if="!hideTabs"
      class="pr-tabs"
      data-testid="report-tabs"
      :aria-label="t('reportViews', locale)"
    >
      <div
        v-if="showOperatorSelector"
        class="pr-op-select"
        data-testid="op-selector"
      >
        <button
          ref="opTriggerRef"
          type="button"
          class="pr-op-select__trigger"
          :aria-expanded="opMenuOpen"
          :aria-haspopup="'listbox'"
          :aria-controls="opMenuOpen ? opMenuId : undefined"
          @click="toggleOpMenu"
          @keydown="onTriggerKeydown"
        >
          <span
            class="pr-op-select__label"
            data-testid="op-selector-label"
          >{{ triggerLabel }}</span>
          <svg
            class="pr-op-select__chevron"
            :class="{ 'pr-op-select__chevron--open': opMenuOpen }"
            viewBox="0 0 12 12"
            width="10"
            height="10"
            aria-hidden="true"
          >
            <path
              d="M2.5 4.5L6 8l3.5-3.5"
              fill="none"
              stroke="currentColor"
              stroke-width="1.3"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </svg>
        </button>
        <div
          v-if="opMenuOpen"
          class="pr-op-select__backdrop"
          @click="closeOpMenu()"
        />
        <ul
          v-if="opMenuOpen"
          :id="opMenuId"
          ref="opMenuRef"
          class="pr-op-select__menu"
          role="listbox"
          :aria-label="t('tabOp', locale)"
        >
          <li
            v-for="(op, index) in operators"
            :key="op.id"
            class="pr-op-select__item"
            :class="{ 'pr-op-select__item--active': op.id === selectedOperatorId }"
            role="option"
            tabindex="0"
            :aria-selected="op.id === selectedOperatorId"
            data-testid="op-item"
            @click="selectOperator(op.id)"
            @keydown="onOptionKeydown($event, op.id)"
            @focus="activeOptionIndex = index"
          >
            {{ op.label }}
          </li>
        </ul>
      </div>
      <span
        v-else
        class="pr-tabs__brand"
        data-testid="tab-brand"
        :title="title || t('tabOp', locale)"
      >{{ title || t('tabOp', locale) }}</span>
      <button
        v-if="overviewTabEnabled"
        type="button"
        class="pr-tabs__tab"
        :class="{ 'pr-tabs__tab--active': activeTab === 'overview' }"
        data-testid="tab-overview"
        @click="emit('update:activeTab', 'overview')"
      >
        {{ t('tabOverview', locale) }}
      </button>
      <button
        type="button"
        class="pr-tabs__tab"
        :class="{ 'pr-tabs__tab--active': activeTab === 'timeline' }"
        data-testid="tab-timeline"
        @click="emit('update:activeTab', 'timeline')"
      >
        {{ t('tabTimeline', locale) }}
      </button>
      <button
        v-if="sourceTabEnabled"
        type="button"
        class="pr-tabs__tab"
        :class="{ 'pr-tabs__tab--active': activeTab === 'source' }"
        data-testid="tab-source"
        @click="emit('update:activeTab', 'source')"
      >
        {{ t('tabSource', locale) }}
      </button>
    </nav>

    <!-- Timeline tools only — Source tab owns its own chrome (UI-37 / v930-source). -->
    <div
      v-if="activeTab === 'timeline'"
      ref="toolbarRef"
      class="pr-toolbar"
    >
      <button
        type="button"
        class="pr-toolbar__cannwork"
        data-testid="open-cannwork-trigger"
        :aria-label="t('openCannwork', locale)"
        :title="t('openCannwork', locale)"
        @click="emit('open-cannwork')"
      >
        <CannworkAnalyseIcon />
      </button>
      <ToolbarSearch
        :model-value="searchQuery"
        :locale="locale"
        @update:model-value="emit('update:searchQuery', $event)"
      />

      <div
        class="pr-toolbar__zoom pr-toolbar__zoom-pill"
        data-testid="zoom-pill"
      >
        <button
          type="button"
          data-testid="zoom-out"
          class="pr-toolbar__zoom-btn pr-icon-tip"
          :aria-label="t('zoomOut', locale)"
          @click="emit('zoom-out')"
        >
          <PrIcon name="zoom-out" />
        </button>
        <input
          data-testid="zoom-slider"
          class="pr-toolbar__slider"
          type="range"
          min="0"
          max="100"
          :value="zoomPercent"
          :style="{ '--pr-zoom-fill': `${zoomPercent}%` }"
          @input="emit('update:zoomPercent', Number(($event.target as HTMLInputElement).value))"
        >
        <button
          type="button"
          data-testid="zoom-in"
          class="pr-toolbar__zoom-btn pr-icon-tip"
          :aria-label="t('zoomIn', locale)"
          @click="emit('zoom-in')"
        >
          <PrIcon name="zoom-in" />
        </button>
      </div>

      <div
        ref="shortcutWrapRef"
        class="pr-toolbar__shortcut-wrap"
      >
        <button
          ref="shortcutTriggerRef"
          type="button"
          class="pr-toolbar__icon-btn pr-icon-tip"
          data-testid="toggle-shortcuts"
          data-toolbar-clip
          :aria-expanded="shortcutHelpOpen"
          :aria-pressed="shortcutHelpOpen"
          :class="{ 'pr-toolbar__icon-btn--on': shortcutHelpOpen }"
          :aria-label="t('shortcuts', locale)"
          @click="toggleShortcutHelp"
        >
          <PrIcon name="keyboard" />
        </button>

        <Teleport :to="portalTarget">
          <div
            v-if="shortcutHelpOpen"
            ref="shortcutHelpRef"
            class="pr-toolbar__shortcut-help"
            data-testid="shortcut-help"
            role="dialog"
            :aria-label="t('shortcuts', locale)"
            :style="shortcutHelpStyle"
          >
            <div class="pr-toolbar__shortcut-head">
              <span class="pr-toolbar__shortcut-title">{{ t('shortcuts', locale) }}</span>
              <button
                type="button"
                class="pr-toolbar__shortcut-close"
                data-testid="shortcut-help-close"
                :title="t('closePanel', locale)"
                @click="closeShortcutHelp"
              >
                <PrIcon name="close" />
              </button>
            </div>

            <div class="pr-toolbar__shortcut-information">
              <div class="pr-toolbar__shortcut-mouse-key">
                <div class="pr-toolbar__shortcut-column">
                  <div class="pr-toolbar__shortcut-section-title">
                    {{ t('mouseControl', locale) }}
                  </div>
                  <div class="pr-toolbar__shortcut-row">
                    <span>{{ t('verticalMovement', locale) }}</span>
                    <img
                      class="pr-toolbar__shortcut-glyph"
                      data-shortcut-icon="mouse-wheel"
                      :src="shortcutMouseWheel"
                      alt=""
                      width="24"
                      height="24"
                    >
                  </div>
                  <div class="pr-toolbar__shortcut-row">
                    <span>{{ t('singleBoxSelection', locale) }}</span>
                    <img
                      class="pr-toolbar__shortcut-glyph"
                      data-shortcut-icon="mouse-click"
                      :src="shortcutMouseClick"
                      alt=""
                      width="24"
                      height="24"
                    >
                  </div>
                </div>

                <div class="pr-toolbar__shortcut-column">
                  <div class="pr-toolbar__shortcut-section-title">
                    {{ t('keyboardControl', locale) }}
                  </div>
                  <div class="pr-toolbar__shortcut-pair-row">
                    <div class="pr-toolbar__shortcut-pair">
                      <span>{{ t('zoomIn', locale) }}</span>
                      <img
                        class="pr-toolbar__shortcut-glyph"
                        data-shortcut-icon="key-w"
                        :src="shortcutKeyW"
                        alt="W"
                        width="24"
                        height="24"
                      >
                    </div>
                    <div class="pr-toolbar__shortcut-pair">
                      <span>{{ t('zoomOut', locale) }}</span>
                      <img
                        class="pr-toolbar__shortcut-glyph"
                        data-shortcut-icon="key-s"
                        :src="shortcutKeyS"
                        alt="S"
                        width="24"
                        height="24"
                      >
                    </div>
                  </div>
                  <div class="pr-toolbar__shortcut-pair-row">
                    <div class="pr-toolbar__shortcut-pair">
                      <span>{{ t('panLeft', locale) }}</span>
                      <img
                        class="pr-toolbar__shortcut-glyph"
                        data-shortcut-icon="key-a"
                        :src="shortcutKeyA"
                        alt="A"
                        width="24"
                        height="24"
                      >
                    </div>
                    <div class="pr-toolbar__shortcut-pair">
                      <span>{{ t('panRight', locale) }}</span>
                      <img
                        class="pr-toolbar__shortcut-glyph"
                        data-shortcut-icon="key-d"
                        :src="shortcutKeyD"
                        alt="D"
                        width="24"
                        height="24"
                      >
                    </div>
                  </div>
                </div>
              </div>

              <div class="pr-toolbar__shortcut-column pr-toolbar__shortcut-column--combined">
                <div class="pr-toolbar__shortcut-section-title">
                  {{ t('combinedControl', locale) }}
                </div>
                <div class="pr-toolbar__shortcut-row">
                  <span>{{ t('scaling', locale) }}</span>
                  <span class="pr-toolbar__shortcut-glyphs">
                    <img
                      class="pr-toolbar__shortcut-glyph"
                      data-shortcut-icon="mouse-wheel"
                      :src="shortcutMouseWheel"
                      alt=""
                      width="24"
                      height="24"
                    >
                    <img
                      class="pr-toolbar__shortcut-glyph"
                      data-shortcut-icon="key-ctrl"
                      :src="shortcutKeyCtrl"
                      alt="Ctrl"
                      width="24"
                      height="24"
                    >
                    <span
                      class="pr-toolbar__shortcut-sep"
                      aria-hidden="true"
                    >/</span>
                    <img
                      class="pr-toolbar__shortcut-glyph"
                      data-shortcut-icon="single-finger"
                      :src="shortcutSingleFinger"
                      alt=""
                      width="24"
                      height="24"
                    >
                  </span>
                </div>
                <div class="pr-toolbar__shortcut-row">
                  <span>{{ t('dragPan', locale) }}</span>
                  <span class="pr-toolbar__shortcut-glyphs">
                    <img
                      class="pr-toolbar__shortcut-glyph"
                      data-shortcut-icon="mouse-click"
                      :src="shortcutMouseClick"
                      alt=""
                      width="24"
                      height="24"
                    >
                    <img
                      class="pr-toolbar__shortcut-glyph"
                      data-shortcut-icon="key-ctrl"
                      :src="shortcutKeyCtrl"
                      alt="Ctrl"
                      width="24"
                      height="24"
                    >
                    <span
                      class="pr-toolbar__shortcut-sep"
                      aria-hidden="true"
                    >/</span>
                    <img
                      class="pr-toolbar__shortcut-glyph"
                      data-shortcut-icon="double-finger"
                      :src="shortcutDoubleFinger"
                      alt=""
                      width="24"
                      height="24"
                    >
                  </span>
                </div>
                <div class="pr-toolbar__shortcut-row">
                  <span>{{ t('boxSelect', locale) }}</span>
                  <span class="pr-toolbar__shortcut-glyphs">
                    <img
                      class="pr-toolbar__shortcut-glyph"
                      data-shortcut-icon="mouse-click"
                      :src="shortcutMouseClick"
                      alt=""
                      width="24"
                      height="24"
                    >
                    <span
                      class="pr-toolbar__shortcut-sep"
                      aria-hidden="true"
                    >/</span>
                    <img
                      class="pr-toolbar__shortcut-glyph"
                      data-shortcut-icon="box-select"
                      :src="shortcutBoxSelect"
                      alt=""
                      width="24"
                      height="24"
                    >
                  </span>
                </div>
                <div class="pr-toolbar__shortcut-row">
                  <span>{{ t('timeMeasurement', locale) }}</span>
                  <span class="pr-toolbar__shortcut-glyphs">
                    <img
                      class="pr-toolbar__shortcut-glyph"
                      data-shortcut-icon="mouse-click"
                      :src="shortcutMouseClick"
                      alt=""
                      width="24"
                      height="24"
                    >
                    <img
                      class="pr-toolbar__shortcut-glyph"
                      data-shortcut-icon="key-alt"
                      :src="shortcutKeyAlt"
                      alt="Alt"
                      width="24"
                      height="24"
                    >
                  </span>
                </div>
              </div>
            </div>
          </div>
        </Teleport>
      </div>

      <button
        type="button"
        data-testid="zoom-to-fit"
        data-toolbar-clip
        class="pr-toolbar__icon-btn pr-icon-tip"
        :aria-label="t('zoomFit', locale)"
        @click="emit('zoom-to-fit')"
      >
        <svg
          viewBox="0 0 16 16"
          width="16"
          height="16"
          aria-hidden="true"
        >
          <path
            d="M2 5V2h3M11 2h3v3M14 11v3h-3M5 14H2v-3"
            fill="none"
            stroke="currentColor"
            stroke-width="1.4"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
          <rect
            x="5"
            y="5"
            width="6"
            height="6"
            fill="none"
            stroke="currentColor"
            stroke-width="1.2"
          />
        </svg>
      </button>

      <!-- 1130: 流水视图显示 sits immediately before measure (bars+eye glyph). -->
      <div
        v-if="showTimelineTraceSelector"
        ref="timelineTraceWrapRef"
        class="pr-toolbar__trace-wrap"
        data-testid="timeline-trace-selector"
      >
        <button
          ref="timelineTraceTriggerRef"
          type="button"
          class="pr-toolbar__icon-btn pr-icon-tip"
          data-testid="toggle-timeline-trace"
          data-toolbar-clip
          :aria-expanded="timelineTraceOpen"
          :aria-pressed="timelineTraceOpen"
          :aria-haspopup="'menu'"
          :class="{ 'pr-toolbar__icon-btn--on': timelineTraceOpen }"
          :aria-label="t('timelineTraceView', locale)"
          @click="toggleTimelineTraceMenu"
          @keydown="onTimelineTraceTriggerKeydown"
        >
          <PrIcon name="pipeline-view" />
        </button>
        <ul
          v-if="timelineTraceOpen"
          ref="timelineTraceMenuRef"
          class="pr-toolbar__trace-menu"
          role="menu"
          :aria-label="t('timelineTraceView', locale)"
        >
          <li
            v-for="(trace, index) in timelineTraces"
            :key="trace.id"
            class="pr-toolbar__trace-item"
            :class="{ 'pr-toolbar__trace-item--active': trace.id === selectedTimelineTraceId }"
            role="menuitemradio"
            :aria-checked="trace.id === selectedTimelineTraceId"
            data-testid="timeline-trace-option"
            :data-trace-id="trace.id"
            tabindex="0"
            @click="selectTimelineTrace(trace.id)"
            @keydown="onTimelineTraceOptionKeydown($event, trace.id, index)"
            @focus="activeTimelineIndex = index"
          >
            <span
              class="pr-toolbar__trace-radio"
              aria-hidden="true"
            />
            <span class="pr-toolbar__trace-label">{{ timelineTraceLabel(trace.id) }}</span>
          </li>
        </ul>
      </div>

      <button
        type="button"
        class="pr-toolbar__icon-btn pr-icon-tip"
        data-testid="toggle-measure"
        data-toolbar-clip
        :aria-pressed="measureMode"
        :aria-label="t('measure', locale)"
        :class="{ 'pr-toolbar__icon-btn--on': measureMode }"
        @click="emit('update:measureMode', !measureMode)"
      >
        <PrIcon
          name="measure"
          data-testid="measure-icon"
        />
      </button>

      <div
        ref="displayWrapRef"
        class="pr-toolbar__display-wrap"
      >
        <button
          type="button"
          class="pr-toolbar__icon-btn pr-icon-tip"
          data-testid="toggle-display-control"
          data-toolbar-clip
          :aria-expanded="displayControlOpen"
          :aria-pressed="displayControlOpen"
          :class="{ 'pr-toolbar__icon-btn--on': displayControlOpen }"
          :aria-label="t('displayControl', locale)"
          @click="toggleDisplayControl"
        >
          <PrIcon name="display-config" />
        </button>

        <div
          v-if="displayControlOpen"
          class="pr-toolbar__display-control"
          data-testid="display-control"
          role="dialog"
          :aria-label="t('displayControl', locale)"
        >
          <div class="pr-toolbar__display-head">
            <span class="pr-toolbar__display-title">{{ t('displayControl', locale) }}</span>
            <CloseButton
              class="pr-toolbar__display-close"
              data-testid="display-control-close"
              :label="t('closePanel', locale)"
              @click="closeDisplayControl"
            />
          </div>
          <label class="pr-toolbar__display-field">
            <span class="pr-toolbar__display-label">{{ t('taskDisplayUnit', locale) }}</span>
            <span class="pr-toolbar__display-select">
              <select
                data-testid="time-display-mode"
                :value="timeDisplayMode"
                @change="emit('update:timeDisplayMode', ($event.target as HTMLSelectElement).value as TimeDisplayMode)"
              >
                <option value="time">{{ t('displayModeTime', locale) }}</option>
                <option
                  v-if="clockFreqMHz != null"
                  value="cycles"
                >
                  {{ t('displayModeCycles', locale) }}
                </option>
              </select>
              <span
                class="pr-toolbar__display-select-chevron"
                aria-hidden="true"
              />
            </span>
          </label>
          <label class="pr-toolbar__display-field">
            <span class="pr-toolbar__display-label">
              {{ t('connectionLevel', locale) }}
              <button
                type="button"
                class="pr-toolbar__display-help"
                :aria-describedby="connectionHelpTipId"
                :aria-label="t('helpConnectionLevel', locale)"
                @click.stop.prevent
              >
                <PrIcon name="help" />
                <span
                  :id="connectionHelpTipId"
                  class="pr-toolbar__display-help-tip"
                  role="tooltip"
                  data-testid="connection-level-help"
                >{{ t('connectionLevelHelp', locale) }}</span>
              </button>
            </span>
            <span class="pr-toolbar__display-stepper">
              <input
                data-testid="dependency-depth"
                type="number"
                step="1"
                :min="MIN_DEPENDENCY_DEPTH"
                :max="MAX_DEPENDENCY_DEPTH"
                :value="dependencyDepth"
                @change="onDepthChange"
              >
              <span
                class="pr-toolbar__display-steps"
                aria-hidden="true"
              >
                <button
                  type="button"
                  class="pr-toolbar__display-step"
                  data-testid="dependency-depth-up"
                  tabindex="-1"
                  :disabled="atDepthMax"
                  :title="t('stepUp', locale)"
                  @click="stepDepth(1)"
                >
                  <Chevron direction="up" />
                </button>
                <button
                  type="button"
                  class="pr-toolbar__display-step"
                  data-testid="dependency-depth-down"
                  tabindex="-1"
                  :disabled="atDepthMin"
                  :title="t('stepDown', locale)"
                  @click="stepDepth(-1)"
                >
                  <Chevron direction="down" />
                </button>
              </span>
            </span>
          </label>
        </div>
      </div>

      <button
        v-if="asideAvailable"
        type="button"
        class="pr-toolbar__icon-btn pr-icon-tip"
        data-testid="toggle-aside"
        data-toolbar-clip
        :aria-pressed="asideVisible"
        :aria-label="t('stats', locale)"
        :class="{ 'pr-toolbar__icon-btn--on': asideVisible }"
        @click="emit('update:asideVisible', !asideVisible)"
      >
        <PrIcon name="stats" />
      </button>

      <BaselinePicker
        ref="baselinePickerRef"
        data-toolbar-clip
        :baselines="baselines ?? []"
        :pick-baseline-file="pickBaselineFile"
        :recent-baselines="recentBaselines"
        :comparing="comparing"
        :locale="locale"
        @update:baselines="emit('update:baselines', $event)"
        @compare-baselines="emit('compare-baselines', $event)"
        @cancel-comparison="emit('cancel-comparison')"
      />

      <button
        v-if="htmlExportAvailable"
        type="button"
        class="pr-toolbar__icon-btn pr-icon-tip"
        data-testid="export-html"
        data-toolbar-clip
        :aria-label="t('exportHtml', locale)"
        @click="emit('export-html')"
      >
        <ExportHtmlIcon />
      </button>

      <button
        v-if="heatmapAvailable"
        type="button"
        class="pr-toolbar__icon-btn pr-icon-tip"
        data-testid="open-heatmap"
        data-toolbar-clip
        :aria-label="t('memoryHeatmap3d', locale)"
        @click="emit('open-heatmap')"
      >
        <svg
          viewBox="0 0 16 16"
          width="16"
          height="16"
          aria-hidden="true"
        >
          <path
            d="M8 2 14 5.2 8 8.4 2 5.2Z"
            fill="none"
            stroke="currentColor"
            stroke-width="1.2"
            stroke-linejoin="round"
          />
          <path
            d="M2 8.2 8 11.4 14 8.2M2 11.2 8 14.4 14 11.2"
            fill="none"
            stroke="currentColor"
            stroke-width="1.2"
            stroke-linejoin="round"
          />
        </svg>
      </button>

      <button
        type="button"
        class="pr-toolbar__icon-btn pr-icon-tip"
        data-testid="open-user-guide"
        data-toolbar-clip
        :aria-label="t('userGuide', locale)"
        @click="openUserGuide"
      >
        <PrIcon name="help" />
      </button>
    </div>

    <!-- Source first control bar (Left/Right View, Search, actions) sits on the tab
         row — SourceView Teleports into this host (v930-source). Kept mounted (v-show,
         not v-if) so the teleport target exists while SourceView mounts in the same
         flush: a target resolved at mount is never re-resolved on the disabled flip. -->
    <div
      v-show="activeTab === 'source'"
      class="pr-toolbar pr-toolbar--source"
      :class="{ 'pr-toolbar--compare': compareMode }"
      data-testid="source-chrome-host"
    >
      <template v-if="compareMode">
        <div class="pr-compare__left">
          <span class="pr-compare__title">{{ t('sourceDiffTitle', locale) }}</span>
          <span class="pr-compare__baseline">{{ t('sourceDiffBaseline', locale) }}</span>
          <!-- Same labeled shared field as the aside baseline row (Report / Operator). -->
          <span class="pr-compare__field">
            <span class="pr-compare__sub pr-compare__sub--report">
              <span class="pr-compare__k">{{ compareFieldCaption('sourceDiffReport') }}</span>
              <CardMetricSelect
                variant="inline"
                test-id-prefix="compare-report"
                :model-value="primaryBaselineId ?? ''"
                :options="compareReportOptions"
                :ariaLabel="compareReportAriaLabel"
                :label-of="compareReportLabel"
                @update:model-value="emit('update:primaryBaselineId', $event)"
              />
            </span>
            <span
              class="pr-compare__gap"
              aria-hidden="true"
            />
            <span class="pr-compare__sub pr-compare__sub--operator">
              <span class="pr-compare__k">{{ compareFieldCaption('sourceDiffOperator') }}</span>
              <CardMetricSelect
                variant="inline"
                test-id-prefix="compare-operator"
                :model-value="compareOperatorId ?? ''"
                :options="compareOperatorOptions"
                :ariaLabel="compareOperatorAriaLabel"
                :label-of="compareOperatorLabel"
                @update:model-value="emit('update:compareOperatorId', $event)"
              />
            </span>
          </span>
        </div>
        <div class="pr-compare__right">
          <button
            type="button"
            class="pr-compare__exit"
            data-testid="compare-exit"
            @click="emit('compare-exit')"
          >
            {{ t('sourceDiffExit', locale) }}
          </button>
          <ToolbarSearch
            class="pr-compare-search"
            :model-value="compareSearchQuery"
            :locale="locale"
            :placeholder="t('sourceSearchPlaceholder', locale)"
            input-test-id="compare-search"
            @update:model-value="emit('update:compareSearchQuery', $event)"
            @submit="emit('compare-find-search')"
          />
          <button
            type="button"
            class="pr-toolbar__icon-btn"
            data-testid="compare-find-next"
            :aria-label="t('sourceFindNext', locale)"
            :title="t('sourceFindNext', locale)"
            @click="emit('compare-find-next')"
          >
            <PrIcon name="chevron-down" />
          </button>
          <button
            type="button"
            class="pr-toolbar__icon-btn"
            data-testid="compare-find-prev"
            :aria-label="t('sourceFindPrev', locale)"
            :title="t('sourceFindPrev', locale)"
            @click="emit('compare-find-prev')"
          >
            <PrIcon name="chevron-up" />
          </button>
          <button
            type="button"
            class="pr-toolbar__icon-btn"
            data-testid="compare-nav-highest"
            :aria-label="t('sourceNavHighest', locale)"
            :title="t('sourceNavHighest', locale)"
            @click="emit('compare-nav-highest')"
          >
            <PrIcon name="to-top" />
          </button>
          <button
            type="button"
            class="pr-toolbar__icon-btn"
            data-testid="compare-sort-asc"
            :aria-label="t('sourceSortAsc', locale)"
            :title="t('sourceSortAsc', locale)"
            @click="emit('compare-sort-asc')"
          >
            <PrIcon name="sort-asc" />
          </button>
          <button
            type="button"
            class="pr-toolbar__icon-btn"
            data-testid="compare-sort-desc"
            :aria-label="t('sourceSortDesc', locale)"
            :title="t('sourceSortDesc', locale)"
            @click="emit('compare-sort-desc')"
          >
            <PrIcon name="sort-desc" />
          </button>
          <button
            type="button"
            class="pr-toolbar__icon-btn"
            data-testid="compare-nav-lowest"
            :aria-label="t('sourceNavLowest', locale)"
            :title="t('sourceNavLowest', locale)"
            @click="emit('compare-nav-lowest')"
          >
            <PrIcon name="to-bottom" />
          </button>
        </div>
      </template>
      <button
        v-else
        type="button"
        class="pr-compare__btn pr-compare__btn--text"
        data-testid="compare-enter"
        :disabled="!compareAvailable"
        @click="emit('compare-enter')"
      >
        {{ t('sourceDiffEnter', locale) }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.pr-chrome {
  --pr-toolbar-h: 28px;
  /* Anchors the wash. Deliberately no `z-index`/`isolation`: a stacking context here
     would trap the OP menu and 显示控制 popover inside the strip. */
  position: relative;
  box-sizing: border-box;
  display: flex;
  /* Wrap only as whole units: tabs stay on row 1, the entire `.pr-toolbar` jumps to
     row 2 together (toolbar itself is nowrap). */
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  /* Vertical 8px keeps a wrapped toolbar from sitting flush on the tabs above
     and the axis below; one-row band still lands ~60px with box-sizing border-box. */
  padding: 8px;
  /* One-row band is 60px; grows when the toolbar wraps. `overflow-x: clip` (not
     `hidden`) keeps `overflow-y: visible` so OP / 显示控制 menus still paint below. */
  min-height: 60px;
  overflow-x: clip;
  overflow-y: visible;
  background: var(--pr-bg-deep, #1f1f1f);
  border-bottom: 1px solid var(--pr-chrome-edge, #3a3a3a);
  flex: 0 0 auto;
}

/** Top-left accent wash behind the OP selector / tab strip (v930 sketch).
 *  Lives here rather than on the report root, where `.pr-main` (`z-index: 1`, opaque)
 *  covered it. Paints above the strip background but below the tabs, which follow it
 *  in tree order and are positioned. */
.pr-chrome__wash {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  z-index: 0;
  width: 208px;
  /* Stretch with the chrome — including when the toolbar wraps to a second row. */
  /* Horizontal radius 59% (not Figma's 150.89%): that ellipse overran the 208px
     box so α was still ~0.12 at the clip — a hard seam into #1f1f1f. 59% puts
     the transparent stop on the right edge ((1 - 0.41) / 0.59 ≈ 1). */
  background:
    radial-gradient(59% 100.4% at 41% 0%, rgba(44, 41, 175, 0.2) 0%, rgba(0, 0, 0, 0) 100%),
    linear-gradient(90deg, rgba(0, 90, 219, 0.1) 3.614%, rgba(0, 2, 172, 0) 76.501%);
  pointer-events: none;
}

.pr-tabs {
  /* Positioned so the tab labels paint over the wash rather than under it. */
  position: relative;
  display: flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
  min-width: 0;
}

/* Matches .pr-op-select__trigger: brand and OP selector share the left slot. */
.pr-tabs__brand {
  max-width: 200px;
  margin-right: 8px;
  padding: 4px 8px;
  overflow: hidden;
  font-size: 18px;
  font-weight: 700;
  line-height: 26px;
  color: var(--pr-text, #ffffff);
  white-space: nowrap;
  text-overflow: ellipsis;
  opacity: 0.95;
}

.pr-op-select {
  position: relative;
  margin-right: 4px;
}

.pr-op-select__trigger {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin: 0;
  padding: 4px 6px;
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--pr-text, #ffffff);
  font-size: 18px;
  font-weight: 700;
  line-height: 26px;
  letter-spacing: 0;
  cursor: pointer;
}

.pr-op-select__trigger:hover {
  color: var(--pr-text, #ffffff);
  background: transparent;
}

.pr-op-select__label {
  white-space: nowrap;
}

.pr-op-select__chevron {
  color: var(--pr-chevron, #c8c8c8);
  flex: 0 0 auto;
  transition: transform 0.12s ease;
}

.pr-op-select__chevron--open {
  transform: rotate(180deg);
}

.pr-op-select__backdrop {
  position: fixed;
  inset: 0;
  z-index: 21;
}

.pr-op-select__menu {
  position: absolute;
  top: calc(100% + 2px);
  left: 0;
  z-index: 22;
  min-width: 140px;
  margin: 0;
  padding: 4px;
  list-style: none;
  background: var(--pr-surface-raised, #363636);
  border-radius: 8px;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.55);
}

.pr-op-select__item {
  padding: 6px 10px;
  border-radius: 4px;
  color: var(--pr-toolbar-menu-item, #d0d0d0);
  font-size: 12px;
  cursor: pointer;
}

/* Lightens against the raised menu surface; the previous #2a2a2a was darker than
   the menu, so hovering made the row recede. */
.pr-op-select__item:hover {
  background: var(--pr-toolbar-menu-hover, rgba(255, 255, 255, 0.1));
  color: var(--pr-text, #ffffff);
}

.pr-op-select__item--active {
  background: rgba(49, 122, 247, 0.2);
  color: var(--pr-text, #ffffff);
}

.pr-tabs__tab {
  position: relative;
  margin: 0;
  padding: 6px 12px;
  border: none;
  /* Transparent border keeps every tab the same height; the active underline is
     drawn by ::after so it tracks the label instead of the padded hit box. */
  border-bottom: 2px solid transparent;
  background: transparent;
  color: var(--pr-view-tab, #b3b3b3);
  font-size: 12px;
  cursor: pointer;
}

.pr-tabs__tab:disabled {
  opacity: 0.4;
  cursor: default;
}

.pr-tabs__tab--active {
  /* Dark: mid grey (not white); light: #000000. Underline carries the accent. */
  color: var(--pr-view-tab-active, #c8c8c8);
}

.pr-tabs__tab--active::after {
  content: '';
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: -2px;
  height: 2px;
  background: var(--pr-playhead, #3078f0);
}

.pr-toolbar {
  position: relative;
  display: flex;
  /* Keep search + zoom + actions as one unit so they wrap to row 2 together. */
  flex-wrap: nowrap;
  gap: 8px;
  align-items: center;
  justify-content: flex-start;
  /* Prefer wrapping over shrinking beside the tabs (`flex-shrink: 0`). Cap at the
     chrome width so a second-row toolbar that is still too wide crops trailing icons. */
  margin-left: auto;
  flex: 0 0 auto;
  max-width: 100%;
  overflow-x: clip;
  overflow-y: visible;
}

/* Compare chrome reuses the Timeline band: same 60px height, 8px padding and
   chrome-edge bottom, so the two toolbars line up (PR-TOOLBAR-041). */
.pr-chrome--compare {
  border-bottom-color: var(--pr-chrome-edge, #3a3a3a);
  min-height: 60px;
  padding: 8px;
}

/* Source first control bar: same tab row, no extra margin/padding (v930-source). */
.pr-toolbar--source {
  flex: 1 1 auto;
  justify-content: flex-end;
  min-width: 0;
  margin: 0 0 0 auto;
  padding: 0;
  gap: 0;
}

.pr-toolbar--compare {
  /* Wrap the action group to a second row instead of cropping it; at >=1280 the
     single-row layout is unchanged. */
  flex-wrap: wrap;
  justify-content: space-between;
  margin-left: 0;
  gap: 8px;
  /* Wrapping removes horizontal overflow, so nothing needs clipping here. */
  overflow-x: visible;
}

/* Search + zoom stay fully visible; rightmost icon actions are what get clipped. */
.pr-toolbar__search,
.pr-toolbar__cannwork,
.pr-toolbar__zoom-pill,
.pr-toolbar__icon-btn,
.pr-toolbar__display-wrap,
.pr-toolbar__trace-wrap,
.pr-toolbar__shortcut-wrap {
  flex-shrink: 0;
}

/* Zoom compound pill */
.pr-toolbar__zoom-pill {
  display: flex;
  align-items: center;
  gap: 4px;
  box-sizing: border-box;
  height: var(--pr-toolbar-h);
  padding: 0 4px;
  border-radius: 4px;
  background: var(--pr-toolbar-pill-fill, #363636);
}

/* 打开CANNWork entry left of the search box — same icon-button pattern as zoom. */
.pr-toolbar__cannwork {
  margin: 0;
  padding: 4px;
  border: 0;
  outline: none;
  background: transparent;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 0;
  border-radius: 4px;
}

.pr-toolbar__cannwork:focus {
  outline: none;
}

.pr-toolbar__cannwork:focus-visible {
  outline: 2px solid var(--pr-playhead, #3078f0);
  outline-offset: 1px;
}

.pr-toolbar__cannwork:hover {
  background: var(--pr-toolbar-cannwork-hover-fill, rgba(255, 255, 255, 0.08));
}

.pr-toolbar__zoom-btn {
  margin: 0;
  padding: 4px 6px;
  border: 0;
  border-radius: 0;
  outline: none;
  background: transparent;
  color: var(--pr-toolbar-zoom-ink, #c8c8c8);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 0;
}

.pr-toolbar__zoom-btn:focus {
  outline: none;
}

.pr-toolbar__zoom-btn:focus-visible {
  outline: 2px solid var(--pr-playhead, #3078f0);
  outline-offset: 1px;
}

.pr-toolbar__zoom-btn:hover {
  color: var(--pr-toolbar-zoom-hover-ink, #ffffff);
}

.pr-toolbar__slider {
  width: 100px;
  height: 16px;
  margin: 0 2px;
  background: transparent;
  cursor: pointer;
  -webkit-appearance: none;
  appearance: none;
}

.pr-toolbar__slider::-webkit-slider-runnable-track {
  height: 2px;
  border-radius: 1px;
  background: linear-gradient(
    to right,
    var(--pr-toolbar-zoom-fill, #ffffff) 0%,
    var(--pr-toolbar-zoom-fill, #ffffff) var(--pr-zoom-fill, 50%),
    var(--pr-zoom-track) var(--pr-zoom-fill, 50%),
    var(--pr-zoom-track) 100%
  );
}

.pr-toolbar__slider::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 10px;
  height: 10px;
  margin-top: -4px;
  border-radius: 50%;
  background: var(--pr-toolbar-zoom-thumb, #c8c8c8);
  border: 0;
  box-shadow: none;
}

.pr-toolbar__slider::-moz-range-track {
  height: 2px;
  border-radius: 1px;
  background: var(--pr-zoom-track);
}

.pr-toolbar__slider::-moz-range-progress {
  height: 2px;
  border-radius: 1px;
  background: var(--pr-toolbar-zoom-fill, #ffffff);
}

.pr-toolbar__slider::-moz-range-thumb {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: var(--pr-toolbar-zoom-thumb, #c8c8c8);
  border: 0;
}

/* Square action icon buttons — no mouse-click focus ring; keyboard Tab keeps :focus-visible. */
.pr-toolbar__icon-btn {
  box-sizing: border-box;
  margin: 0;
  padding: 0;
  width: 28px;
  height: 28px;
  min-width: 28px;
  min-height: 28px;
  border: 0;
  border-radius: 6px;
  outline: none;
  background: var(--pr-toolbar-icon-fill, #363636);
  color: var(--pr-toolbar-icon-ink, #b3b3b3);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 0;
}

.pr-toolbar__icon-btn:focus {
  outline: none;
}

.pr-toolbar__icon-btn:focus-visible {
  outline: 2px solid var(--pr-playhead, #3078f0);
  outline-offset: 1px;
}

.pr-toolbar__icon-btn:hover,
.pr-toolbar__icon-btn:active,
.pr-toolbar__icon-btn--on,
.pr-toolbar__icon-btn[aria-pressed='true'],
.pr-toolbar__icon-btn[aria-expanded='true'] {
  background: var(--pr-toolbar-icon-hover-fill, #1e2a3e);
  color: var(--pr-toolbar-icon-hover-ink, #2d70e3);
}

.pr-toolbar__display-wrap,
.pr-toolbar__trace-wrap {
  position: relative;
  display: inline-flex;
}

.pr-toolbar__trace-menu {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 20;
  margin: 0;
  padding: 6px 0;
  min-width: 180px;
  list-style: none;
  background: var(--pr-surface-raised, #363636);
  border: 1px solid var(--pr-toolbar-menu-border, #5e5e5e);
  border-radius: 8px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.55);
}

.pr-toolbar__trace-item {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 0;
  padding: 8px 14px;
  color: var(--pr-text, #e6e6e6);
  font-size: 13px;
  line-height: 1.3;
  cursor: pointer;
}

.pr-toolbar__trace-item:hover,
.pr-toolbar__trace-item:focus-visible {
  background: var(--pr-toolbar-menu-hover, rgba(255, 255, 255, 0.08));
  outline: none;
}

.pr-toolbar__trace-radio {
  box-sizing: border-box;
  flex: 0 0 auto;
  width: 14px;
  height: 14px;
  border: 1.5px solid var(--pr-toolbar-icon-ink, #b3b3b3);
  border-radius: 50%;
  background: transparent;
}

.pr-toolbar__trace-item--active .pr-toolbar__trace-radio {
  border-color: var(--pr-toolbar-icon-hover-ink, #2d70e3);
  background:
    radial-gradient(
      circle at center,
      var(--pr-toolbar-icon-hover-ink, #2d70e3) 0 4px,
      transparent 5px
    ),
    transparent;
}

.pr-toolbar__trace-label {
  white-space: nowrap;
}

.pr-toolbar__display-control {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 20;
  box-sizing: border-box;
  min-width: 240px;
  padding: 20px 22px 22px;
  background: var(--pr-surface-raised, #363636);
  border: 1px solid var(--pr-toolbar-menu-border, #5e5e5e);
  border-radius: 12px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.55);
}

.pr-toolbar__display-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 20px;
}

.pr-toolbar__display-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--pr-text, #ffffff);
  line-height: 1.2;
}

.pr-toolbar__display-close {
  appearance: none;
  display: inline-flex;
  align-items: center;
  margin: 0;
  padding: 0 2px;
  border: 0;
  background: transparent;
  color: var(--pr-toolbar-icon-ink, #b3b3b3);
  line-height: 0;
  cursor: pointer;
}

.pr-toolbar__display-close:hover {
  color: var(--pr-text, #ffffff);
}

.pr-toolbar__display-field {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.pr-toolbar__display-field + .pr-toolbar__display-field {
  margin-top: 16px;
}

.pr-toolbar__display-label {
  font-size: 12px;
  color: var(--pr-text-muted, #b2b2b2);
  line-height: 1.2;
}

.pr-toolbar__display-help {
  appearance: none;
  position: relative;
  display: inline-grid;
  place-items: center;
  margin-left: 4px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--pr-toolbar-icon-ink, #a0a0a0);
  cursor: help;
  vertical-align: -3px;
}

.pr-toolbar__display-help:hover,
.pr-toolbar__display-help:focus-visible {
  color: var(--pr-text, #e6e6e6);
}

.pr-toolbar__display-help:focus-visible {
  outline: 2px solid var(--pr-playhead, #3078f0);
  outline-offset: 2px;
  border-radius: 50%;
}

/* CSS-only bubble: `title` waits ~1s and renders as light-mode OS chrome (AC-20.2). */
.pr-toolbar__display-help-tip {
  position: absolute;
  left: 50%;
  bottom: calc(100% + 6px);
  z-index: 1;
  transform: translateX(-50%);
  /* Shrink-to-fit resolves against the 16px icon, so the text would set one glyph
     per line; max-width alone cannot widen it. */
  width: max-content;
  max-width: 220px;
  padding: 6px 8px;
  background: var(--pr-surface-raised, #363636);
  border: 1px solid var(--pr-tip-border, rgba(255, 255, 255, 0.05));
  border-radius: 6px;
  box-shadow: 0 0 16px rgba(0, 0, 0, 0.2);
  color: var(--pr-text-muted, #c8c8c8);
  font-size: 11px;
  line-height: 1.35;
  text-align: left;
  pointer-events: none;
  visibility: hidden;
  opacity: 0;
}

.pr-toolbar__display-help:hover .pr-toolbar__display-help-tip,
.pr-toolbar__display-help:focus-visible .pr-toolbar__display-help-tip {
  visibility: visible;
  opacity: 1;
}

/* Time display unit <select> matches the depth input field family (dark #404040,
   radius 6px, 32px, white text) plus a design chevron on the right. The native
   `<select>` cannot host child elements, so the chevron is an overlaid span that
   lets clicks fall through to the field. */
.pr-toolbar__display-select {
  position: relative;
  display: block;
}

.pr-toolbar__display-field select {
  box-sizing: border-box;
  width: 100%;
  height: 32px;
  /* Right padding clears the overlaid chevron. */
  padding: 0 32px 0 12px;
  border: 0;
  border-radius: 6px;
  background-color: var(--pr-toolbar-field-fill, #404040);
  color: var(--pr-toolbar-input-ink, #ffffff);
  font-size: 12px;
  cursor: pointer;
  appearance: none;
  -webkit-appearance: none;
  -moz-appearance: none;
}

.pr-toolbar__display-select-chevron {
  position: absolute;
  top: 50%;
  right: 12px;
  transform: translateY(-50%);
  pointer-events: none;
  box-sizing: border-box;
  width: 10px;
  height: 10px;
  color: var(--pr-toolbar-icon-ink, #b3b3b3);
}

/* Same border-triangle glyph as Chevron.vue, drawn down. */
.pr-toolbar__display-select-chevron::before {
  content: '';
  position: absolute;
  top: 1px;
  left: 2px;
  box-sizing: border-box;
  border-style: solid;
  border-color: currentColor;
  border-width: 0 1.2px 1.2px 0;
  width: 5px;
  height: 5px;
  transform: rotate(45deg);
}

/* The depth field's own ±1 stepper; the separate 任务显示单位 select above carries
   its own chevron. */

.pr-toolbar__display-stepper {
  position: relative;
  display: block;
}

.pr-toolbar__display-field input[type='number'] {
  box-sizing: border-box;
  width: 100%;
  height: 32px;
  /* Right padding clears the step column, so a 3-digit value never runs under it. */
  padding: 0 40px 0 12px;
  border: 0;
  border-radius: 6px;
  background-color: var(--pr-toolbar-field-fill, #404040);
  color: var(--pr-toolbar-input-ink, #ffffff);
  font-size: 12px;
  cursor: text;
  appearance: none;
  -webkit-appearance: none;
  /* `appearance: none` does not remove Chrome's inner spin button, which renders as a
     light-mode block on the dark field and ignores every rule below. Ours replaces it. */
  -moz-appearance: textfield;
}

.pr-toolbar__display-field input[type='number']::-webkit-outer-spin-button,
.pr-toolbar__display-field input[type='number']::-webkit-inner-spin-button {
  -webkit-appearance: none;
  appearance: none;
  margin: 0;
}

/* Inside the field rather than beside it: the panel is one column of full-width rows,
   so a stepper alongside would have to steal width from the value it edits. Hairlines
   instead of a filled column, because the field is the only lit surface on the panel
   and a second one competes with it. */
.pr-toolbar__display-steps {
  position: absolute;
  top: 1px;
  right: 1px;
  bottom: 1px;
  display: flex;
  flex-direction: column;
  width: 28px;
  border-left: 1px solid var(--pr-toolbar-menu-border, rgba(255, 255, 255, 0.08));
}

.pr-toolbar__display-step {
  appearance: none;
  flex: 1 1 0;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--pr-toolbar-icon-ink, #b3b3b3);
  cursor: pointer;
}

.pr-toolbar__display-step + .pr-toolbar__display-step {
  border-top: 1px solid var(--pr-toolbar-menu-border, rgba(255, 255, 255, 0.08));
}

/* Follow the field's own corners; square inner edges keep the pair reading as one. */
.pr-toolbar__display-step:first-child {
  border-radius: 0 5px 0 0;
}

.pr-toolbar__display-step:last-child {
  border-radius: 0 0 5px;
}

/* Same two tints as the operator menu's rows (AC-21.3), so every hit target on the
   toolbar's popovers answers the pointer the same way. */
.pr-toolbar__display-step:hover:not(:disabled) {
  background: var(--pr-toolbar-menu-hover, rgba(255, 255, 255, 0.1));
  color: var(--pr-text, #ffffff);
}

.pr-toolbar__display-step:active:not(:disabled) {
  background: rgba(49, 122, 247, 0.2);
  color: var(--pr-text-accent, #2d70e3);
}

/* Held at a clamp: dimmed and inert rather than hidden, so the control keeps its shape
   and the bound is legible instead of the button seeming to have stopped working. */
.pr-toolbar__display-step:disabled {
  color: var(--pr-toolbar-menu-border, #5e5e5e);
  cursor: default;
}

/* Chrome draws its focus ring on click for text and range inputs, not just on
   keyboard entry, so suppress the default and re-add it for :focus-visible only. */
.pr-toolbar__slider:focus,
.pr-toolbar__display-field input[type='number']:focus,
.pr-toolbar__display-field select:focus {
  outline: none;
}

.pr-toolbar__slider:focus-visible,
.pr-toolbar__display-field input[type='number']:focus-visible,
.pr-toolbar__display-field select:focus-visible {
  outline: 2px solid var(--pr-playhead, #3078f0);
  outline-offset: 1px;
}

/* Shortcut-help (快捷键说明) — PyPTO layout/glyphs; dismiss matches 显示控制. */
.pr-toolbar__shortcut-wrap {
  position: relative;
  display: inline-flex;
}

.pr-toolbar__shortcut-help {
  box-sizing: border-box;
  width: 450px;
  padding: 16px 20px 20px;
  background: var(--pr-surface-raised, #363636);
  border: 1px solid var(--pr-toolbar-menu-border, #5e5e5e);
  border-radius: 16px;
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.55);
  color: var(--pr-text, #e8e8e8);
}

.pr-toolbar__shortcut-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 12px;
}

.pr-toolbar__shortcut-title {
  font-size: 16px;
  font-weight: 700;
  color: var(--pr-text, #ffffff);
  line-height: 1;
}

.pr-toolbar__shortcut-close {
  appearance: none;
  display: inline-flex;
  align-items: center;
  margin: 0;
  padding: 0 2px;
  border: 0;
  background: transparent;
  color: var(--pr-toolbar-icon-ink, #b3b3b3);
  line-height: 0;
  cursor: pointer;
}

.pr-toolbar__shortcut-close:hover {
  color: var(--pr-text, #ffffff);
}

.pr-toolbar__shortcut-information {
  display: flex;
  flex-direction: column;
  gap: 15px;
}

.pr-toolbar__shortcut-mouse-key {
  display: flex;
  flex-direction: row;
  gap: 40px;
}

.pr-toolbar__shortcut-column {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  flex: 1;
}

.pr-toolbar__shortcut-column--combined {
  flex: none;
  width: 100%;
}

.pr-toolbar__shortcut-section-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--pr-text, #e8e8e8);
  line-height: 1.2;
}

.pr-toolbar__shortcut-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 13px;
  font-weight: 400;
  color: var(--pr-text-muted, #b2b2b2);
}

.pr-toolbar__shortcut-pair-row {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 16px;
}

.pr-toolbar__shortcut-pair {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 400;
  color: var(--pr-text-muted, #b2b2b2);
}

.pr-toolbar__shortcut-glyphs {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.pr-toolbar__shortcut-sep {
  color: var(--pr-text-muted, #b2b2b2);
  font-size: 13px;
  line-height: 1;
  user-select: none;
}

.pr-toolbar__shortcut-glyph {
  display: block;
  width: 24px;
  height: 24px;
  flex-shrink: 0;
}

/* Source-compare chrome (v930 sketch): replaces the single-file source toolbar. */
.pr-compare__left,
.pr-compare__right {
  display: flex;
  align-items: center;
  min-width: 0;
}

.pr-compare__left {
  flex-wrap: wrap;
  gap: 8px;
  flex: 1 1 auto;
}

.pr-compare__right {
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  margin-left: auto;
}

.pr-compare__title {
  font-size: 12px;
  font-weight: 400;
  color: var(--pr-text, #ffffff);
  white-space: nowrap;
}

.pr-compare__baseline {
  font-size: 13px;
  line-height: 20px;
  color: var(--pr-tab-inactive, #b3b3b3);
  white-space: nowrap;
}

/* Aside baseline field chrome: one 28px rounded strip holds Report + Operator. */
.pr-compare__field {
  display: flex;
  align-items: center;
  gap: 0;
  flex: 0 1 auto;
  min-width: 0;
  height: 28px;
  padding: 0 12px;
  box-sizing: border-box;
  border-radius: 4px;
  background: var(--pr-compare-field-fill, rgba(42, 42, 42, 0.41));
  overflow: hidden;
}

.pr-compare__sub {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  max-width: 100%;
  flex: 0 1 auto;
  overflow: hidden;
}

.pr-compare__gap {
  flex: 0 20 28px;
  min-width: 8px;
  align-self: stretch;
}

.pr-compare__sub--report {
  flex: 0 1 auto;
  min-width: 0;
}

.pr-compare__sub--operator {
  flex: 0 0 auto;
}

.pr-compare__k {
  font-size: 12px;
  line-height: 16px;
  color: var(--pr-text-muted, #999999);
  white-space: nowrap;
}

.pr-compare__field :deep(.pr-metric-select) {
  flex: 0 1 auto;
  max-width: 11.5rem;
  min-width: 26px;
}

.pr-compare__field :deep(.pr-metric-select__trigger) {
  height: 20px;
  padding: 0;
}

.pr-compare__field :deep(.pr-metric-select__trigger:hover),
.pr-compare__field :deep(.pr-metric-select--open .pr-metric-select__trigger) {
  border-color: transparent;
}

.pr-compare__field :deep(.pr-metric-select__label) {
  color: var(--pr-text, #e6e6e6);
}

.pr-compare__field :deep(.pr-metric-select__chev) {
  width: 20px;
  height: 20px;
  flex: 0 0 20px;
  background-color: var(--pr-toolbar-icon-ink, #b3b3b3);
  -webkit-mask: url('../icons/chevron-down.png') center / 12px 12px no-repeat;
  mask: url('../icons/chevron-down.png') center / 12px 12px no-repeat;
}

.pr-compare__field :deep(.pr-metric-select__chev::before) {
  display: none;
}

.pr-compare__exit {
  flex: 0 0 auto;
  height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: 4px;
  background: var(--pr-pipe-toggle-active, #343434);
  color: var(--pr-tab-inactive, #b4b4b4);
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
  cursor: pointer;
}

.pr-compare__exit:hover {
  background: var(--pr-surface-hover, #3d3d3d);
}

.pr-compare__btn:focus-visible,
.pr-compare__exit:focus-visible {
  outline: 1px solid var(--pr-accent, #5291ff);
  outline-offset: 1px;
}

.pr-compare__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 24px;
  height: 24px;
  padding: 0 4px;
  border: 1px solid transparent;
  border-radius: 4px;
  background: transparent;
  color: var(--pr-tab-inactive, #b2b2b2);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.pr-compare__btn:hover {
  color: var(--pr-text, #e6e6e6);
  border-color: var(--pr-divider, #3a3a3a);
}

.pr-compare__btn--text {
  /* The button is the host's first child; the teleported View caption follows it. */
  margin-right: 8px;
  white-space: nowrap;
  height: 28px;
  padding: 0 12px;
  border: 0;
  border-radius: 4px;
  background: var(--pr-pipe-toggle-active, #343434);
  color: var(--pr-tab-inactive, #b4b4b4);
  font-size: 12px;
}

.pr-compare__btn--text:hover {
  background: var(--pr-surface-hover, #3d3d3d);
  color: var(--pr-tab-inactive, #b4b4b4);
}

/* No baseline picked: the entry stays visible but greyed, as the 1130 mockup asks. */
.pr-compare__btn--text:disabled {
  opacity: 0.45;
  cursor: default;
}

.pr-compare__btn--text:disabled:hover {
  background: var(--pr-pipe-toggle-active, #343434);
  color: var(--pr-tab-inactive, #b4b4b4);
}
</style>
