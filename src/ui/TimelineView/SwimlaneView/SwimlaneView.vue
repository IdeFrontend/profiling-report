<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, provide, ref, shallowRef, watch } from 'vue';
import {
  DEFAULT_DEPENDENCY_DEPTH,
  type DependencyMode,
  type MeasureRange,
  type OverviewSeries,
  type SwimEvent,
  type SwimlaneModel,
  type SwimlaneViewState,
} from '../../../domain/types';
import {
  collapseShiftY,
  collapseTransformFromModel,
  LANE_GROUP_HEADER_FILL,
  LANE_GROUP_HEADER_HEIGHT,
  LANE_GROUP_HEADER_HOVER,
  flatLaneHeight,
  layoutHeaders,
  visualContentHeight,
  type CollapseAnimState,
} from '../../../swimlane/layout';
import {
  ALT_MEASURE_FIND_EVENT_KEY,
  ALT_MEASURE_SHARED_KEY,
  clearAltMeasureShared,
  createAltMeasureShared,
} from './altMeasureShared';
import { findEventInModel } from '../../../domain/swimTree';
import { buildPinnedSwimModel, resolvePinnedGutterLanes } from './pinnedLanes';
import {
  GUTTER_WIDTH_DEFAULT,
  GUTTER_WIDTH_MAX,
  GUTTER_WIDTH_MIN,
  startHorizontalResize,
} from '../../panelResize';
import {
  COUNTER_HOVER_TIP_EST_H,
  COUNTER_HOVER_TIP_EST_W,
  placeFixedTip,
} from '../../placeFixedTip';
import {
  COUNTER_MARKER_WHITE,
  counterHoldLinkSegment,
  counterMarkerClipBoxStyle,
  counterMarkerHoldPx,
  counterMarkerRingPx,
  counterMarkerSizePx,
} from '../../counterHoverMarkers';
import Chevron from '../../Chevron.vue';
import { OVERVIEW_CHARTS_CARD_ID } from '../../../domain/cardCoreFilter';
import { defaultGutterMetric, type GutterMetric } from '../../../domain/gutterMetrics';
import OverviewCharts from '../OverviewCharts/OverviewCharts.vue';
import {
  OVERVIEW_HEADER_H,
  OVERVIEW_LANE_H,
} from '../OverviewCharts/overviewLayout';
import LaneGutter, { type GutterGroup } from './LaneGutter/LaneGutter.vue';
import LaneGutterNode from './LaneGutter/LaneGutterNode.vue';
import CardMetricSelect from './CardMetricSelect.vue';
import SwimlaneCanvas from './SwimlaneCanvas/SwimlaneCanvas.vue';
import type { CounterHoverPayload } from './SwimlaneCanvas/SwimlaneCanvas.vue';
import CounterHoverTip from './CounterHoverTip.vue';
import { animateProgress, prefersReducedMotion } from '../animateViewWindow';
import { gutterMetricLabel, t } from '../../../i18n';
import CloseButton from '../../CloseButton.vue';

const props = withDefaults(
  defineProps<{
    groups: GutterGroup[];
    collapsedIds: string[];
    /** Leaf lane ids in pin order; sticky strip when non-empty. */
    pinnedLaneIds?: string[];
    /** Full swim model for the scrolling body; collapse is paint-only. */
    model: SwimlaneModel | null;
    /**
     * Unfiltered swim model for the pinned strip. Defaults to `model`.
     * Pass the full tree so pins survive ancestor collapse.
     */
    pinSourceModel?: SwimlaneModel | null;
    /** Full overview series; sticky strip filters by pinnedOverviewIds. */
    overviewSeries?: OverviewSeries[];
    /** When false, hide scrollable + sticky overview charts. */
    showOverviewCharts?: boolean;
    /** Overview series ids in pin order (PyPTO counter pin). */
    pinnedOverviewIds?: string[];
    view: SwimlaneViewState;
    selectedEventId: string | null;
    hoveredEventId: string | null;
    multiSelectedIds?: string[];
    searchQuery: string;
    measureMode?: boolean;
    measureRange?: MeasureRange | null;
    dependencyMode?: DependencyMode;
    dependencyDepth?: number;
    preferRenderer?: 'auto' | 'webgl' | 'canvas';
    gutterWidth?: number;
    /** Per-Card selected gutter metric (parent-owned). */
    gutterMetricByCard?: Record<string, GutterMetric>;
    /** Per-Card available metrics; omit or empty → hide selector on that Card. */
    gutterMetricOptionsByCard?: Record<string, GutterMetric[]>;
    /** Shared playhead x from parent (axis hover + canvas); drives the swim vertical bar. */
    cursorXRatio?: number | null;
    /** True when the cursor is magnetized to an event edge (gray the swim vertical bar). */
    cursorSnapped?: boolean;
    locale?: string;
    /** The card filter hid every card, so the body has nothing to draw. */
    filterEmptied?: boolean;
    /** In-flight lane collapse/expand tween (see layout.CollapseAnimState). */
    collapseAnim?: CollapseAnimState | null;
  }>(),
  {
    dependencyMode: 'all',
    dependencyDepth: DEFAULT_DEPENDENCY_DEPTH,
    cursorXRatio: null,
    cursorSnapped: false,
    collapseAnim: null,
    overviewSeries: () => [],
    pinnedOverviewIds: () => [],
    showOverviewCharts: true,
    filterEmptied: false,
    multiSelectedIds: () => [],
    pinnedLaneIds: undefined,
    pinSourceModel: undefined,
    measureRange: undefined,
    preferRenderer: undefined,
    gutterWidth: undefined,
    gutterMetricByCard: undefined,
    gutterMetricOptionsByCard: undefined,
    locale: undefined,
  },
);

const emit = defineEmits<{
  'update:scrollY': [scrollY: number];
  'update:gutterWidth': [width: number];
  'toggle-group': [groupId: string];
  'context-menu': [payload: { x: number; y: number; laneId: string; target?: SwimEvent | null }];
  'pin-lane': [laneId: string];
  'unpin-lane': [laneId: string];
  'hover-lane': [laneId: string | null];
  'pin-overview': [seriesId: string];
  'unpin-overview': [seriesId: string];
  select: [event: SwimEvent | null];
  'multi-select': [events: SwimEvent[]];
  'multi-select-preview': [ids: string[] | SwimEvent[] | null];
  'multi-select-span': [span: MeasureRange | null];
  hover: [event: SwimEvent | null, clientX: number, clientY: number];
  cursor: [payload: { time: number; xRatio: number; snapped?: boolean } | null];
  pan: [deltaTime: number];
  zoom: [factor: number, anchorTime: number];
  'set-playhead': [time: number];
  'update:measure-range': [range: MeasureRange | null];
  'suppress-measure-dt': [suppress: boolean];
  'update:gutter-metric': [payload: { cardId: string; metric: GutterMetric }];
  'hide-card': [cardId: string];
  'show-all-cards': [];
}>();

const gutterRef = ref<{ root: HTMLElement | null } | null>(null);
type CanvasExpose = {
  handleWheel: (e: WheelEvent) => void;
  setScrollY?: (y: number) => void;
  driveScrollY?: (y: number, settled?: boolean) => void;
  magnetizeAtClient: (
    clientX: number,
    clientY: number,
  ) => { time: number; xPx: number; xRatio: number; eventId: string | null } | null;
  magnetizeAtClientLocal: (
    clientX: number,
    clientY: number,
  ) => { time: number; xPx: number; xRatio: number; eventId: string | null } | null;
  clearEdgeSnapHighlight: () => void;
  altMeasureBridgeEndpoint?: () => { clientX: number; clientY: number; time: number } | null;
  wrapLayoutEpoch?: number;
  swimlaneWrapHeight?: number;
  computeMarqueePreviewDockHeight?: (
    currentPreviewPx: number,
    targetPx: number,
    wrapClosedHeight?: number,
    scrollY?: number,
  ) => number;
};
const canvasRef = ref<CanvasExpose | null>(null);
const pinnedCanvasRef = ref<CanvasExpose | null>(null);
const pinnedStripRef = ref<HTMLElement | null>(null);
const stackRef = ref<HTMLElement | null>(null);
const bodyRef = ref<HTMLElement | null>(null);
const bodyViewportH = ref(0);
/** Imperative lane scroll during wheel ease — avoids cloning parent viewState every frame. */
const liveScrollY = ref(props.view.scrollY);
/**
 * The scroll offset the DOM chrome (Card strips + overview) actually paints from:
 * the gutter's **quantized** `scrollTop`, not the canvas float. Cards read this
 * reactively and the overview applies it imperatively, so both stay pixel-locked
 * to the gutter's Card spacers.
 */
const chromeScrollY = ref(props.view.scrollY);
let gutterScrollSync = false;
let gutterScrollSyncRaf = 0;
/** True between an in-flight canvas `scroll-y` and its settle emit. */
let canvasLiveScroll = false;
/** Body gutter + card strips ignore hits while a lane-scroll ease is in flight. */
let laneScrollLive = false;
/**
 * Overlay scrollbar: hidden at rest, shown while the body scrolls, then fades
 * out after settle (paused while the pointer is over the strip). When visible
 * it sits above Card strips and the thumb is draggable (synthetic scrollY via
 * canvas `driveScrollY`).
 */
const SCROLLBAR_MIN_THUMB_PX = 24;
const SCROLLBAR_HIDE_DELAY_MS = 2000;
const scrollbarVisible = ref(false);
const scrollbarElRef = ref<HTMLElement | null>(null);
let scrollbarHideTimer = 0;
/** True while the pointer is over the visible overlay strip — blocks auto-hide. */
let scrollbarHovered = false;
/** Last window pointer — reveal under a parked cursor never fires enter/leave. */
let lastPointerClient: { x: number; y: number } | null = null;
let scrollbarDrag: {
  pointerId: number;
  startClientY: number;
  startScrollY: number;
  track: number;
} | null = null;
const localGutterWidth = ref(props.gutterWidth ?? GUTTER_WIDTH_DEFAULT);
const localMultiSelectedIds = shallowRef<string[]>(props.multiSelectedIds ?? []);
/**
 * Live marquee coverage from either canvas. Shared so the pinned strip dims with the
 * body while a body marquee is in flight (and vice versa); `null` restores the commit.
 */
const livePreviewIds = shallowRef<string[] | null>(null);
const paintMultiSelectedIds = computed(
  () => livePreviewIds.value ?? localMultiSelectedIds.value,
);
/** Clear single-select paint while a live preview owns brightness (PR-CANVAS-085). */
const paintSelectedEventId = computed(() =>
  livePreviewIds.value != null ? null : props.selectedEventId,
);
/** Keep the local mirror in sync with parent-driven updates (marquee commit).
 * Without this, `localMultiSelectedIds` only catches the initial value and any
 * `update-multi-selected` toggle — a `view.multiSelectedIds` swap in the parent
 * (the marquee commit path) never reaches the canvas, so `setMultiSelection` is
 * called with a stale `[]` and the post-release dim disappears. */
watch(
  () => props.multiSelectedIds,
  (v) => {
    if (v) localMultiSelectedIds.value = v;
  },
);
/** Swimlane mouse-follow bar; synced from canvas emits and parent `cursorXRatio` (axis hover). */
const cursorXRatio = ref<number | null>(props.cursorXRatio ?? null);
/** Gray the swim vertical bar while the cursor is magnetized to an event edge. */
const cursorSnapped = ref(props.cursorSnapped ?? false);

watch(
  () => props.cursorXRatio,
  (v) => {
    cursorXRatio.value = v ?? null;
  },
);

watch(
  () => props.cursorSnapped,
  (v) => {
    cursorSnapped.value = v ?? false;
  },
);

watch(
  () => props.gutterWidth,
  (w) => {
    if (w != null) localGutterWidth.value = w;
  },
);

const collapsed = computed(() => new Set(props.collapsedIds));

const pinnedLaneIds = computed(() => props.pinnedLaneIds ?? []);
const pinnedOverviewIds = computed(() => props.pinnedOverviewIds ?? []);
const pinnedRows = computed(() => resolvePinnedGutterLanes(props.groups, pinnedLaneIds.value));
const pinnedModel = computed(() =>
  buildPinnedSwimModel(props.pinSourceModel ?? props.model, pinnedLaneIds.value),
);
/** Sticky overview tracks in pin order. Hidden with the scrolling block. */
const pinnedOverviewSeries = computed(() => {
  if (props.showOverviewCharts === false) return [];
  const byId = new Map((props.overviewSeries ?? []).map((s) => [s.id, s]));
  return pinnedOverviewIds.value
    .map((id) => byId.get(id))
    .filter((s): s is OverviewSeries => s != null);
});

/** Scrollable 统计分析 block (all series); scrolls away with lanes unless pinned copies stay sticky. */
const scrollOverviewSeries = computed(() =>
  props.showOverviewCharts !== false && (props.overviewSeries?.length ?? 0) > 0
    ? (props.overviewSeries ?? [])
    : [],
);

const overviewCollapsed = ref(false);
/** 1 = tracks fully open, 0 = fully closed (tweened like Card gutter collapse). */
const overviewAnimVisible = ref(1);
let cancelOverviewAnim: () => void = () => {};

const overviewHiddenHeight = computed(
  () => scrollOverviewSeries.value.length * OVERVIEW_LANE_H,
);

const overviewContentPad = computed(() => {
  const n = scrollOverviewSeries.value.length;
  if (n <= 0) return 0;
  return OVERVIEW_HEADER_H + overviewHiddenHeight.value * overviewAnimVisible.value;
});

function clampScrollAfterOverviewCollapse(): void {
  // Pad shrinks up to N×24px; keep scrollY inside the new content height.
  void nextTick(() => {
    const el = gutterRef.value?.root;
    if (!el) return;
    const maxY = Math.max(0, el.scrollHeight - el.clientHeight);
    if (props.view.scrollY > maxY) emit('update:scrollY', maxY);
  });
}

function onOverviewCollapsedUpdate(nextCollapsed: boolean): void {
  cancelOverviewAnim();
  const height = overviewHiddenHeight.value;
  const from = overviewAnimVisible.value;
  const to = nextCollapsed ? 0 : 1;
  overviewCollapsed.value = nextCollapsed;

  const finish = (v: number) => {
    overviewAnimVisible.value = v;
    if (v < from) clampScrollAfterOverviewCollapse();
  };

  if (height <= 0 || prefersReducedMotion() || from === to) {
    finish(to);
    return;
  }

  cancelOverviewAnim = animateProgress({
    from,
    to,
    durationMs: 200,
    onUpdate: (v) => {
      overviewAnimVisible.value = v;
    },
    onDone: () => {
      finish(to);
    },
  });
}


/** Shared Alt-measure session so pin-strip ↔ body can measure across sticky and scroll lanes. */
const altMeasureShared = createAltMeasureShared();
provide(ALT_MEASURE_SHARED_KEY, altMeasureShared);

// Collapse / pin changes reshuffle which lanes are visible — drop the session entirely.
watch(
  [() => props.collapsedIds, () => props.pinnedLaneIds],
  () => {
    if (altMeasureShared.anchorId) clearAltMeasureShared(altMeasureShared);
  },
);

provide(ALT_MEASURE_FIND_EVENT_KEY, (id: string) => {
  return (
    findEventInModel(props.pinSourceModel ?? props.model, id) ??
    findEventInModel(props.model, id) ??
    findEventInModel(pinnedModel.value, id)
  );
});

/** Dashed vertical bridging pin-strip ↔ body when Alt-measure endpoints span both surfaces. */
const altMeasureCrossBridge = computed(() => {
  void altMeasureShared.anchorId;
  void altMeasureShared.target;
  void altMeasureShared.pinned;
  void altMeasureShared.altKeyHeld;
  void liveScrollY.value;
  void props.view.startTime;
  void props.view.endTime;
  void pinnedStripHeight.value;
  // Overview collapse tweens paddingTop inside the body — height unchanged, so
  // bodyViewportH / ResizeObserver do not fire; still reproject the bridge.
  void overviewContentPad.value;
  // Re-read client rects after gutter / body resize (sticks re-project; bridge must follow).
  void localGutterWidth.value;
  void bodyViewportH.value;
  if (!pinnedRows.value.length) return null;
  const strip = pinnedCanvasRef.value?.altMeasureBridgeEndpoint?.() ?? null;
  const body = canvasRef.value?.altMeasureBridgeEndpoint?.() ?? null;
  const stack = stackRef.value;
  if (!strip || !body || !stack) return null;
  const sr = stack.getBoundingClientRect();
  // Prefer later-edge X (matches same-canvas cross-lane vertX); fall back to mean if equal.
  const vert = strip.time >= body.time ? strip : body;
  const y1 = strip.clientY - sr.top;
  const y2 = body.clientY - sr.top;
  return {
    left: vert.clientX - sr.left,
    top: Math.min(y1, y2),
    height: Math.abs(y2 - y1),
  };
});
const pinnedStripHeight = computed(() =>
  pinnedRows.value.reduce((h, row) => h + flatLaneHeight(row.lane), 0),
);
/** Sticky overview strip height (N × OVERVIEW_LANE_H) — drives enter/leave CSS tween. */
const pinnedOverviewHeight = computed(
  () => pinnedOverviewSeries.value.length * OVERVIEW_LANE_H,
);
const pinnedView = computed(() => ({
  startTime: props.view.startTime,
  endTime: props.view.endTime,
  scrollY: 0,
}));
/** Body canvas gets the same slim window (with scrollY) so Vue does not deep-walk viewState. */
const bodyView = computed(() => ({
  startTime: props.view.startTime,
  endTime: props.view.endTime,
  scrollY: props.view.scrollY,
}));

/** Lane under canvas or gutter pointer — whole-row highlight (not pushpin). */
const hoveredLaneId = ref<string | null>(null);

function onLaneHover(id: string | null): void {
  hoveredLaneId.value = id;
  emit('hover-lane', id);
}

/** CounterTrack step-after tip (memory util % + Using KB). Cleared when interval tip wins. */
const counterHover = ref<CounterHoverPayload | null>(null);

function onCounterHover(payload: CounterHoverPayload | null): void {
  counterHover.value = payload;
}

function onCanvasHover(ev: SwimEvent | null, x: number, y: number): void {
  // Do not clear counter tip here — `counter-hover` is emitted in the same move after
  // `hover`. Clearing on a non-null interval event raced the counter payload when hit
  // bleed briefly reported an event on a CounterTrack row. CounterHoverTip visibility
  // is owned solely by `onCounterHover` / leave clears.
  emit('hover', ev, x, y);
}

const counterTipStyle = computed(() => {
  const p = counterHover.value;
  if (!p) {
    return {
      position: 'fixed' as const,
      left: '0px',
      top: '0px',
      right: 'auto',
      bottom: 'auto',
    };
  }
  // Flip / clamp inside the iframe viewport so a bottom-lane tip is not cropped
  // (memory util CounterTrack sits near the panel edge). Inline fixed chrome so
  // Teleport→body still paints if CSS is late/absent.
  // Flipped axes use right/bottom (near-edge anchor); clear unused sides to `auto`.
  const pos = placeFixedTip({
    x: p.clientX,
    y: p.clientY,
    tipW: COUNTER_HOVER_TIP_EST_W,
    tipH: COUNTER_HOVER_TIP_EST_H,
    viewportW: typeof window !== 'undefined' ? window.innerWidth : 1024,
    viewportH: typeof window !== 'undefined' ? window.innerHeight : 768,
  });
  return {
    position: 'fixed' as const,
    zIndex: 1000,
    left: pos.left == null ? 'auto' : `${pos.left}px`,
    right: pos.right == null ? 'auto' : `${pos.right}px`,
    top: pos.top == null ? 'auto' : `${pos.top}px`,
    bottom: pos.bottom == null ? 'auto' : `${pos.bottom}px`,
  };
});

type CounterMarkerRender = {
  key: string;
  color: string;
  sampleClientX: number;
  sampleClientY: number;
  holdClientX: number;
  holdClientY: number;
  linkVisible: boolean;
  sampleVisible: boolean;
  emphasized: boolean;
};

/** One marker set per series (multi) or the active single-series pair. */
const counterMarkerRenders = computed((): CounterMarkerRender[] => {
  const p = counterHover.value;
  if (!p) return [];
  if (p.markers && p.markers.length > 0) {
    return p.markers.map((m) => ({
      key: m.seriesId,
      color: m.color,
      sampleClientX: m.sampleClientX,
      sampleClientY: m.sampleClientY,
      holdClientX: m.holdClientX,
      holdClientY: m.holdClientY,
      linkVisible: m.linkVisible,
      sampleVisible: m.sampleVisible,
      emphasized: m.emphasized,
    }));
  }
  return [
    {
      key: 'active',
      color: p.color,
      sampleClientX: p.sampleClientX,
      sampleClientY: p.sampleClientY,
      holdClientX: p.dotClientX,
      holdClientY: p.dotClientY,
      linkVisible: p.linkVisible,
      sampleVisible: p.sampleVisible,
      emphasized: true,
    },
  ];
});

function counterHoldLinkStyle(
  m: CounterMarkerRender,
  clip: { left: number; top: number },
) {
  if (!m.linkVisible) return null;
  // Stem in clip-box local coords — overflow:hidden cuts it at the track edge.
  const seg = counterHoldLinkSegment(
    m.sampleClientX - clip.left,
    m.holdClientX - clip.left,
    m.emphasized,
  );
  if (!seg) return null;
  return {
    position: 'absolute' as const,
    left: `${seg.left}px`,
    top: `${m.sampleClientY - clip.top}px`,
    width: `${seg.width}px`,
    height: '0px',
    borderTop: `${counterMarkerRingPx(m.emphasized)}px solid ${COUNTER_MARKER_WHITE}`,
    transform: 'translateY(-50%)',
    pointerEvents: 'none' as const,
    boxSizing: 'border-box' as const,
    opacity: m.emphasized ? 1 : 0.55,
  };
}

function counterMarkerDotStyle(
  m: CounterMarkerRender,
  clip: { left: number; top: number },
  kind: 'sample' | 'hold',
) {
  const emphasized = m.emphasized;
  const isSample = kind === 'sample';
  return {
    position: 'absolute' as const,
    left: `${(isSample ? m.sampleClientX : m.holdClientX) - clip.left}px`,
    top: `${(isSample ? m.sampleClientY : m.holdClientY) - clip.top}px`,
    background: isSample ? 'transparent' : m.color,
    border: isSample
      ? `${counterMarkerRingPx(emphasized)}px solid ${COUNTER_MARKER_WHITE}`
      : 'none',
    width: `${(isSample ? counterMarkerSizePx : counterMarkerHoldPx)(emphasized)}px`,
    height: `${(isSample ? counterMarkerSizePx : counterMarkerHoldPx)(emphasized)}px`,
    borderRadius: '50%',
    transform: 'translate(-50%, -50%)',
    pointerEvents: 'none' as const,
    boxSizing: 'border-box' as const,
    opacity: counterMarkerRenders.value.length > 1 && !emphasized ? 0.55 : 1,
  };
}

/** Card header Y from the same row walk as the canvas, shifted by rest + in-flight folds. */
const cardHeaders = computed(() => {
  const fold = collapseTransformFromModel(
    props.model,
    props.collapsedIds,
    props.collapseAnim ?? null,
  );
  return layoutHeaders(props.model).map((h) => ({
    id: h.id,
    name: h.name,
    y: collapseShiftY(h.y, fold),
    expanded: !collapsed.value.has(h.id),
  }));
});

/**
 * Live marquee preview (non-null coverage). While true, gutter `scroll` must not
 * drive viewState — dock shrink scroll-anchoring was writing scrollTop and
 * fighting canvas-owned scrollY.
 */
const marqueePreviewLive = computed(() => livePreviewIds.value != null);

const overviewElRef = ref<{ $el?: HTMLElement } | HTMLElement | null>(null);

/** Extra px of card headers kept mounted above and below the body viewport. */
const CARD_STRIP_OVERSCAN_PX = 240;
/** Header that holds keyboard focus — stays mounted when scrolled out of the window. */
const focusedCardId = ref<string | null>(null);

const cardStrips = computed(() => {
  // Read the quantized chrome Y (same source as the overview transform) so the strips
  // stay pixel-locked to the gutter Card spacers instead of the canvas float.
  const scrollY = chromeScrollY.value;
  const pad = overviewContentPad.value;
  // Prefer the live box so a scroll after layout windows without waiting on ResizeObserver.
  // Always read bodyViewportH too: clientHeight is not reactive, so a resize that does
  // not also scroll would otherwise keep the last window. The larger of the two wins
  // (live box can lead the observer). Unknown viewport (both 0) keeps every strip.
  const liveH = bodyRef.value?.clientHeight ?? 0;
  const viewH = Math.max(liveH, bodyViewportH.value);
  const focused = focusedCardId.value;
  const out: { id: string; name: string; y: number; expanded: boolean; top: number }[] = [];
  for (const h of cardHeaders.value) {
    const top = h.y + pad - scrollY;
    const inWindow =
      viewH <= 0 ||
      (top + LANE_GROUP_HEADER_HEIGHT > -CARD_STRIP_OVERSCAN_PX &&
        top < viewH + CARD_STRIP_OVERSCAN_PX);
    if (inWindow || h.id === focused) out.push({ ...h, top });
  }
  return out;
});

function onCardStripsFocusIn(e: FocusEvent): void {
  const el = (e.target as HTMLElement | null)?.closest?.('[data-card-id]');
  focusedCardId.value = el?.getAttribute('data-card-id') ?? null;
}

function onCardStripsFocusOut(e: FocusEvent): void {
  const next = e.relatedTarget as Node | null;
  const root = e.currentTarget as HTMLElement;
  if (next && root.contains(next)) return;
  focusedCardId.value = null;
}

let bodyResizeObserver: ResizeObserver | null = null;

function onGlobalPointerMove(e: PointerEvent): void {
  lastPointerClient = { x: e.clientX, y: e.clientY };
  if (!scrollbarVisible.value) return;
  const wasHovered = scrollbarHovered;
  syncScrollbarHoverFromPointer();
  // Parked-cursor path never got pointerenter, so leave never clears hover — re-arm hide here.
  if (wasHovered && !scrollbarHovered) scheduleScrollbarHide();
}

onMounted(() => {
  window.addEventListener('pointermove', onGlobalPointerMove, { passive: true });
  const el = bodyRef.value;
  if (!el) return;
  const sync = () => {
    bodyViewportH.value = el.clientHeight;
  };
  sync();
  bodyResizeObserver = new ResizeObserver(sync);
  bodyResizeObserver.observe(el);
  syncScrollChromeFromY(liveScrollY.value);
});

onUnmounted(() => {
  window.removeEventListener('pointermove', onGlobalPointerMove);
  lastPointerClient = null;
  cancelOverviewAnim();
  if (canvasLiveScroll) emit('update:scrollY', liveScrollY.value);
  if (gutterScrollSyncRaf) cancelAnimationFrame(gutterScrollSyncRaf);
  if (scrollbarHideTimer) {
    clearTimeout(scrollbarHideTimer);
    scrollbarHideTimer = 0;
  }
  scrollbarHovered = false;
  scrollbarDrag = null;
  bodyResizeObserver?.disconnect();
  bodyResizeObserver = null;
  cardNameResizeObserver?.disconnect();
  cardNameResizeObserver = null;
});

watch(
  () => props.view.scrollY,
  (y) => {
    if (canvasLiveScroll) return;
    liveScrollY.value = y;
    syncScrollChromeFromY(y);
  },
);

/** Prefer live `clientHeight` so tests (and late layout) do not wait on ResizeObserver. */
function syncBodyViewportH(): number {
  const elH = bodyRef.value?.clientHeight ?? 0;
  if (elH > 0 && elH !== bodyViewportH.value) bodyViewportH.value = elH;
  return bodyViewportH.value || elH;
}

/** Native gutter `scrollTop` clamps as the collapse wrapper shrinks; canvas paint must too. */
function maxBodyScrollY(): number {
  const h = visualContentHeight(props.model, props.collapsedIds ?? [], props.collapseAnim ?? null);
  return Math.max(0, h + overviewContentPad.value - (bodyViewportH.value || 0));
}

/** Thumb geometry for the overlay scrubber; `null` when content fits the viewport. */
const scrollbarThumb = computed(() => {
  const viewport = bodyViewportH.value;
  const maxY = maxBodyScrollY();
  if (viewport <= 0 || maxY <= 0) return null;
  const content = maxY + viewport;
  const thumbH = Math.min(viewport, Math.max(SCROLLBAR_MIN_THUMB_PX, (viewport * viewport) / content));
  const track = Math.max(0, viewport - thumbH);
  const y = Math.min(maxY, Math.max(0, liveScrollY.value));
  return { height: thumbH, top: track * (y / maxY) };
});

// v-if unmounts the overlay when overflow ends; clear visible + timer so a later
// remount cannot flash `--visible` without a new scroll-y (PR-SWIMVIEW-042).
// If a thumb drag was live, settle driveScrollY so canvas drops overlayScrollActive
// (pointerup on the unmounted strip never fires — PR-SWIMVIEW-044).
watch(scrollbarThumb, (thumb) => {
  if (thumb != null) return;
  const wasDragging = scrollbarDrag != null;
  scrollbarVisible.value = false;
  scrollbarHovered = false;
  clearScrollbarHideTimer();
  scrollbarDrag = null;
  if (wasDragging) applyScrollbarScrollY(liveScrollY.value, true);
});

function clearScrollbarHideTimer(): void {
  if (!scrollbarHideTimer) return;
  clearTimeout(scrollbarHideTimer);
  scrollbarHideTimer = 0;
}

/** Enter/leave miss a parked cursor when the strip appears underneath — use last xy. */
function syncScrollbarHoverFromPointer(): void {
  const el = scrollbarElRef.value;
  if (!el || !scrollbarVisible.value || lastPointerClient == null) return;
  const r = el.getBoundingClientRect();
  const { x, y } = lastPointerClient;
  const over = x >= r.left && x < r.right && y >= r.top && y < r.bottom;
  scrollbarHovered = over;
  if (over) clearScrollbarHideTimer();
}

function revealScrollbar(): void {
  syncBodyViewportH();
  if (!scrollbarThumb.value) {
    scrollbarVisible.value = false;
    clearScrollbarHideTimer();
    return;
  }
  scrollbarVisible.value = true;
  clearScrollbarHideTimer();
  syncScrollbarHoverFromPointer();
}

function scheduleScrollbarHide(): void {
  syncScrollbarHoverFromPointer();
  if (scrollbarDrag || scrollbarHovered) return;
  clearScrollbarHideTimer();
  scrollbarHideTimer = window.setTimeout(() => {
    scrollbarHideTimer = 0;
    syncScrollbarHoverFromPointer();
    if (scrollbarDrag || scrollbarHovered) return;
    scrollbarVisible.value = false;
  }, SCROLLBAR_HIDE_DELAY_MS);
}

function onScrollbarPointerEnter(): void {
  scrollbarHovered = true;
  clearScrollbarHideTimer();
}

function onScrollbarPointerLeave(e: PointerEvent): void {
  // Leave can race ahead of the window pointermove; keep last xy in sync so
  // scheduleScrollbarHide → syncScrollbarHoverFromPointer does not re-hover.
  lastPointerClient = { x: e.clientX, y: e.clientY };
  scrollbarHovered = false;
  if (scrollbarVisible.value) scheduleScrollbarHide();
}

function applyScrollbarScrollY(y: number, settled: boolean): void {
  const maxY = maxBodyScrollY();
  const clamped = Math.max(0, Math.min(maxY, y));
  const drive = canvasRef.value?.driveScrollY;
  if (drive) {
    drive(clamped, settled);
    return;
  }
  canvasRef.value?.setScrollY?.(clamped);
  onScrollY(clamped, settled);
}

function onScrollbarPointerDown(e: PointerEvent): void {
  if (e.button !== 0 || !scrollbarVisible.value) return;
  const thumb = scrollbarThumb.value;
  if (!thumb) return;
  const trackEl = e.currentTarget as HTMLElement;
  const rect = trackEl.getBoundingClientRect();
  const yInTrack = e.clientY - rect.top;
  const track = Math.max(0, rect.height - thumb.height);
  let startScrollY = liveScrollY.value;
  // Click on the track (outside the thumb): jump so the thumb centers on the pointer.
  if (yInTrack < thumb.top || yInTrack > thumb.top + thumb.height) {
    const thumbTop = track <= 0 ? 0 : Math.max(0, Math.min(track, yInTrack - thumb.height / 2));
    startScrollY = track <= 0 ? 0 : (thumbTop / track) * maxBodyScrollY();
    applyScrollbarScrollY(startScrollY, false);
  }
  trackEl.setPointerCapture?.(e.pointerId);
  scrollbarDrag = {
    pointerId: e.pointerId,
    startClientY: e.clientY,
    startScrollY,
    track,
  };
  revealScrollbar();
  e.preventDefault();
  e.stopPropagation();
}

function onScrollbarPointerMove(e: PointerEvent): void {
  if (!scrollbarDrag || e.pointerId !== scrollbarDrag.pointerId) return;
  const maxY = maxBodyScrollY();
  const track = scrollbarDrag.track;
  if (track <= 0 || maxY <= 0) {
    applyScrollbarScrollY(0, false);
    return;
  }
  const dy = e.clientY - scrollbarDrag.startClientY;
  applyScrollbarScrollY(scrollbarDrag.startScrollY + (dy / track) * maxY, false);
}

function onScrollbarPointerUp(e: PointerEvent): void {
  if (!scrollbarDrag || e.pointerId !== scrollbarDrag.pointerId) return;
  scrollbarDrag = null;
  applyScrollbarScrollY(liveScrollY.value, true);
}

/** Same-turn DOM transform so the overview tracks the gutter before the Vue flush.
 * Card strips bake the scroll offset into each strip's `top` (see `cardStrips`)
 * instead: a container `translateY` + `overflow:hidden` was what stale-rasterized
 * off-screen headers (the d1afa39 regression), so strips stay un-transformed and
 * clipped; only the overview still uses this imperative transform. */
function applyScrollChromeTransforms(y: number): void {
  const overviewEl =
    overviewElRef.value && '$el' in overviewElRef.value
      ? overviewElRef.value.$el
      : (overviewElRef.value as HTMLElement | null);
  if (overviewEl?.style) {
    overviewEl.style.transform = `translateY(${-y}px)`;
  }
}

/** Gutter + card/overview chrome from one Y. A scrollTop write is not read back
 * in the same turn — that forced a layout of every gutter row. */
function syncScrollChromeFromY(y: number): void {
  const wrote = setGutterScrollTop(y);
  let chromeY = y;
  if (!wrote) {
    const gutterY = gutterRef.value?.root?.scrollTop;
    if (gutterY != null && Number.isFinite(gutterY)) chromeY = gutterY;
  }
  chromeScrollY.value = chromeY;
  applyScrollChromeTransforms(chromeY);
}

function clampLiveScrollToContent(): void {
  // Dock preview shrinks bodyViewportH under a live marquee; canvas keeps soft
  // overscroll (PR-CANVAS-109). Do not yank gutter/cards to the new max mid-drag.
  if (marqueePreviewLive.value) return;
  const maxY = maxBodyScrollY();
  if (liveScrollY.value <= maxY) return;
  liveScrollY.value = maxY;
  syncScrollChromeFromY(maxY);
  emit('update:scrollY', maxY);
}

watch(
  () => [props.model, props.collapseAnim, props.collapsedIds, overviewContentPad.value, bodyViewportH.value] as const,
  () => {
    clampLiveScrollToContent();
  },
);

/** The overview block is v-if'd, so a hide/show mounts a fresh node with no
 * transform. Re-apply the live offset once that node exists. */
watch(
  () => scrollOverviewSeries.value.length,
  async () => {
    await nextTick();
    syncScrollChromeFromY(liveScrollY.value);
  },
);

function setGutterScrollTop(y: number): boolean {
  const el = gutterRef.value?.root;
  if (!el || Math.abs(el.scrollTop - y) <= 0.5) return false;
  gutterScrollSync = true;
  el.scrollTop = y;
  if (gutterScrollSyncRaf) cancelAnimationFrame(gutterScrollSyncRaf);
  // Native `scroll` from this assignment can fire after this turn; keep the echo
  // gated until the next frame so it cannot restart a live-scroll session.
  gutterScrollSyncRaf = requestAnimationFrame(() => {
    gutterScrollSyncRaf = 0;
    gutterScrollSync = false;
  });
  return true;
}

function setLaneScrollLive(live: boolean): void {
  if (laneScrollLive === live) return;
  laneScrollLive = live;
  stackRef.value?.classList.toggle('pr-swim-stack--lane-scrolling', live);
}

/** After the ease, the pointer is still — pick up the gutter row now under it. */
function resolveGutterHoverFromPointer(): void {
  const p = lastPointerClient;
  if (!p || typeof document.elementFromPoint !== 'function') return;
  const el = document.elementFromPoint(p.x, p.y);
  const row = el?.closest?.('[data-lane-id]');
  const gutter = gutterRef.value?.root;
  if (!row || !gutter || !gutter.contains(row)) return;
  const id = row.getAttribute('data-lane-id');
  if (id) onLaneHover(id);
}

function onScrollY(scrollY: number, settled?: boolean) {
  const y = Math.max(0, scrollY);
  // Marquee begin calls endMarquee → settleMarqueeOverscroll, which emits a settled
  // scroll-y even when Y did not move. Only reveal the overlay on a real delta.
  const moved = Math.abs(y - liveScrollY.value) > 0.5;
  liveScrollY.value = y;
  // Native scrollTop quantizes; paint the DOM chrome (cards + overview) from the
  // value the gutter actually stored so the layers stay pixel-locked
  // (PR-E2E-015 / PR-SWIMVIEW-036). Cards read that quantized Y reactively
  // (chromeScrollY); the overview applies it imperatively so it lands this turn.
  syncScrollChromeFromY(y);
  if (moved) revealScrollbar();
  if (settled) {
    canvasLiveScroll = false;
    setLaneScrollLive(false);
    resolveGutterHoverFromPointer();
    emit('update:scrollY', y);
    if (scrollbarVisible.value) scheduleScrollbarHide();
    return;
  }
  // Only an explicit in-flight frame (settled === false) freezes hits. A bare
  // scroll-y without the flag is a test/parent poke, not a wheel ease.
  if (moved && settled === false) setLaneScrollLive(true);
  if (moved) canvasLiveScroll = true;
}

function onUpdateMultiSelected(newIds: string[]) {
  localMultiSelectedIds.value = newIds;
}

function previewPayloadIds(payload: string[] | SwimEvent[]): string[] {
  if (payload.length === 0) return [];
  return typeof payload[0] === 'string'
    ? (payload as string[])
    : (payload as SwimEvent[]).map((e) => e.id);
}

function onMultiSelectPreview(payload: string[] | SwimEvent[] | null) {
  if (payload == null) {
    livePreviewIds.value = null;
  } else {
    const ids = previewPayloadIds(payload);
    const prev = livePreviewIds.value;
    if (
      prev == null ||
      prev.length !== ids.length ||
      prev.some((id, i) => id !== ids[i])
    ) {
      livePreviewIds.value = ids;
    }
  }
  emit('multi-select-preview', payload);
}


function onGutterScroll(): void {
  if (gutterScrollSync) return;
  const el = gutterRef.value?.root;
  if (!el) return;
  if (Math.abs(el.scrollTop - liveScrollY.value) > 0.5) {
    if (marqueePreviewLive.value) {
      // Do not write scrollTop here (that chased canvas/cards). overflow-anchor:none
      // blocks dock anchoring; canvas emits remain the source of truth via the watcher.
      return;
    }
    onScrollY(el.scrollTop, true);
  }
}

let gutterResizeSession: ReturnType<typeof startHorizontalResize> | null = null;

function onGutterResizePointerDown(e: PointerEvent) {
  if (e.button !== 0) return;
  (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  gutterResizeSession = startHorizontalResize({
    startClientX: e.clientX,
    startWidth: localGutterWidth.value,
    min: GUTTER_WIDTH_MIN,
    max: GUTTER_WIDTH_MAX,
    direction: 1,
    onChange: (w) => {
      localGutterWidth.value = w;
      emit('update:gutterWidth', w);
    },
  });
  e.preventDefault();
}

function onGutterResizePointerMove(e: PointerEvent) {
  gutterResizeSession?.move(e.clientX);
}

function onGutterResizePointerUp() {
  gutterResizeSession?.end();
  gutterResizeSession = null;
}

function onCursor(payload: { time: number; xRatio: number; snapped?: boolean } | null) {
  cursorXRatio.value = payload?.xRatio ?? null;
  cursorSnapped.value = payload?.snapped ?? false;
  emit('cursor', payload);
}

/** Strips own the header hit target; clear immediately (do not wait for canvas leave). */
function clearCursor() {
  if (cursorXRatio.value == null && !cursorSnapped.value) return;
  cursorXRatio.value = null;
  cursorSnapped.value = false;
  emit('cursor', null);
}

/** Card strips, overview, and gutter: same wheel as the events canvas.
 * Native gutter overflow must not compositor-scroll ahead of `setView`. */
function onStripWheel(e: WheelEvent) {
  canvasRef.value?.handleWheel(e);
}

/** OverviewCharts sits above the canvas — same wheel gestures as the swimlane. */
function onOverviewWheel(e: WheelEvent) {
  canvasRef.value?.handleWheel(e);
}

/** Magnet follows the canvas under the pointer (pin strip ↔ body). */
function magnetizeAtClient(clientX: number, clientY: number) {
  const strip = pinnedStripRef.value;
  if (strip) {
    const r = strip.getBoundingClientRect();
    if (clientY >= r.top && clientY < r.bottom) {
      canvasRef.value?.clearEdgeSnapHighlight();
      return pinnedCanvasRef.value?.magnetizeAtClientLocal(clientX, clientY) ?? null;
    }
  }
  pinnedCanvasRef.value?.clearEdgeSnapHighlight();
  return canvasRef.value?.magnetizeAtClientLocal(clientX, clientY) ?? null;
}

function clearEdgeSnapHighlight() {
  canvasRef.value?.clearEdgeSnapHighlight();
  pinnedCanvasRef.value?.clearEdgeSnapHighlight();
}


function metricOptionsForCard(cardId: string): GutterMetric[] {
  return props.gutterMetricOptionsByCard?.[cardId] ?? [];
}

function selectedMetricForCard(cardId: string): GutterMetric | undefined {
  const options = metricOptionsForCard(cardId);
  const stored = props.gutterMetricByCard?.[cardId];
  if (stored != null && options.includes(stored)) return stored;
  return defaultGutterMetric(options) ?? undefined;
}

function onMetricChange(cardId: string, metric: GutterMetric) {
  emit('update:gutter-metric', { cardId, metric });
}

/** Collapse/expand only when the activation target is the strip itself — not the metric select. */
function onCardStripActivate(cardId: string, e: Event) {
  const t = e.target;
  if (t instanceof Element && t.closest('.pr-metric-select')) return;
  emit('toggle-group', cardId);
}

/** Native `title` only while the name is ellipsized — full labels stay quiet. */
function syncCardNameTitleEl(el: HTMLElement) {
  if (el.scrollWidth > el.clientWidth) el.title = el.textContent ?? '';
  else el.removeAttribute('title');
}

function syncCardNameTitle(e: PointerEvent) {
  const el = e.currentTarget;
  if (el instanceof HTMLElement) syncCardNameTitleEl(el);
}

/** Reflow (gutter resize / metric-select mount) without pointer motion still flips the tip. */
let cardNameResizeObserver: ResizeObserver | null = null;
const observedCardNames = new WeakSet<HTMLElement>();

function bindCardNameEl(el: Element | { $el?: unknown } | null) {
  const node =
    el instanceof HTMLElement
      ? el
      : el && typeof el === 'object' && '$el' in el && el.$el instanceof HTMLElement
        ? el.$el
        : null;
  if (!node || observedCardNames.has(node)) return;
  if (!cardNameResizeObserver) {
    cardNameResizeObserver = new ResizeObserver((entries) => {
      for (const { target } of entries) {
        if (target instanceof HTMLElement) syncCardNameTitleEl(target);
      }
    });
  }
  observedCardNames.add(node);
  cardNameResizeObserver.observe(node);
}

defineExpose({
  get gutterRoot() {
    return gutterRef.value?.root ?? null;
  },
  magnetizeAtClient,
  clearEdgeSnapHighlight,
  /** Test/debug: shared Alt-measure session (pin strip ↔ body). */
  altMeasureShared,
  get wrapLayoutEpoch() {
    return canvasRef.value?.wrapLayoutEpoch ?? 0;
  },
  get swimlaneWrapHeight() {
    return canvasRef.value?.swimlaneWrapHeight ?? 0;
  },
  computeMarqueePreviewDockHeight(
    currentPreviewPx: number,
    targetPx: number,
    wrapClosedHeight?: number,
    scrollY?: number,
  ): number {
    return (
      canvasRef.value?.computeMarqueePreviewDockHeight?.(
        currentPreviewPx,
        targetPx,
        wrapClosedHeight,
        scrollY,
      ) ?? currentPreviewPx
    );
  },
});
</script>

<template>
  <div
    ref="stackRef"
    class="pr-swim-stack"
    :style="{ '--pr-gutter-width': `${localGutterWidth}px` }"
  >
    <div
      v-if="altMeasureCrossBridge"
      class="pr-alt-measure-cross-bridge"
      data-testid="alt-measure-cross-bridge"
      :style="{
        left: `${altMeasureCrossBridge.left}px`,
        top: `${altMeasureCrossBridge.top}px`,
        height: `${altMeasureCrossBridge.height}px`,
      }"
    />
    <Transition name="pr-pinned-overview">
      <div
        v-if="pinnedOverviewSeries.length"
        class="pr-pinned-overview"
        data-testid="pinned-overview-wrap"
        :style="{ '--pr-pinned-overview-h': `${pinnedOverviewHeight}px` }"
      >
        <OverviewCharts
          variant="strip"
          :series="pinnedOverviewSeries"
          :pinned-overview-ids="pinnedOverviewIds"
          :start-time="view.startTime"
          :end-time="view.endTime"
          :time-origin="model?.minTime ?? 0"
          :gutter-width="localGutterWidth"
          :locale="locale"
          :measure-mode="measureMode"
          @pin-overview="emit('pin-overview', $event)"
          @unpin-overview="emit('unpin-overview', $event)"
          @cursor="onCursor"
          @wheel="onOverviewWheel"
          @pan="emit('pan', $event)"
        />
      </div>
    </Transition>

    <Transition name="pr-pinned">
      <div
        v-if="pinnedRows.length"
        ref="pinnedStripRef"
        class="pr-pinned-strip"
        data-testid="pinned-strip"
        :style="{ '--pr-pinned-h': `${pinnedStripHeight}px` }"
      >
        <div
          class="pr-pinned-strip__gutter"
          data-testid="pinned-gutter"
        >
          <LaneGutterNode
            v-for="row in pinnedRows"
            :key="`pin-${row.lane.id}`"
            :lane="row.lane"
            :depth="row.depth"
            :pinned-lane-ids="pinnedLaneIds"
            :hovered-lane-id="hoveredLaneId"
            :locale="locale"
            :util-midline-percent="row.utilMidlinePercent"
            @pin-lane="emit('pin-lane', $event)"
            @unpin-lane="emit('unpin-lane', $event)"
            @lane-hover="onLaneHover"
            @context-menu="emit('context-menu', $event)"
          />
        </div>
        <SwimlaneCanvas
          v-if="pinnedModel"
          ref="pinnedCanvasRef"
          class="pr-pinned-strip__canvas"
          data-testid="pinned-canvas"
          :model="pinnedModel"
          :view="pinnedView"
          :selected-event-id="paintSelectedEventId"
          :hovered-event-id="hoveredEventId"
          :hovered-lane-id="hoveredLaneId"
          :search-query="searchQuery"
          :measure-mode="measureMode"
          :measure-range="measureRange"
          :show-dependencies="false"
          :prefer-renderer="preferRenderer ?? 'auto'"
          :cursor-x-ratio="cursorXRatio"
          :cursor-snapped="cursorSnapped"
          :resolve-magnetize="magnetizeAtClient"
          alt-measure-role="strip"
          :pinned-lane-ids="pinnedLaneIds"
          :multi-selected-ids="paintMultiSelectedIds"
          @select="emit('select', $event)"
          @multi-select="emit('multi-select', $event)"
          @multi-select-preview="onMultiSelectPreview"
          @multi-select-span="emit('multi-select-span', $event)"
          @hover="onCanvasHover"
          @counter-hover="onCounterHover"
          @lane-hover="onLaneHover"
          @cursor="onCursor"
          @set-playhead="emit('set-playhead', $event)"
          @pan="emit('pan', $event)"
          @zoom="(f, a) => emit('zoom', f, a)"
          @update:measure-range="emit('update:measure-range', $event)"
          @suppress-measure-dt="emit('suppress-measure-dt', $event)"
          @context-menu="emit('context-menu', $event)"
          @toggle-group="emit('toggle-group', $event)"
          @update-multi-selected="onUpdateMultiSelected"
        />
      </div>
    </Transition>

    <div
      ref="bodyRef"
      class="pr-swim-row pr-swim-row--body"
      data-testid="swim-body"
    >
      <div
        v-if="filterEmptied"
        class="pr-swim-filter-empty"
        data-testid="swim-filter-empty"
        role="status"
      >
        <p class="pr-swim-filter-empty__text">{{ t('filterAllHidden', locale) }}</p>
        <button
          type="button"
          class="pr-swim-filter-empty__action"
          data-testid="swim-filter-show-all"
          @click="emit('show-all-cards')"
        >
          {{ t('filterShowAll', locale) }}
        </button>
      </div>
      <OverviewCharts
        v-if="scrollOverviewSeries.length"
        ref="overviewElRef"
        class="pr-body-overview"
        :series="scrollOverviewSeries"
        :pinned-overview-ids="pinnedOverviewIds"
        :start-time="view.startTime"
        :end-time="view.endTime"
        :time-origin="model?.minTime ?? 0"
        :gutter-width="localGutterWidth"
        :locale="locale"
        :measure-mode="measureMode"
        :collapsed="overviewCollapsed"
        :collapse-visible="overviewAnimVisible"
        :collapse-hidden-height="overviewHiddenHeight"
        @pin-overview="emit('pin-overview', $event)"
        @unpin-overview="emit('unpin-overview', $event)"
        @cursor="onCursor"
        @wheel="onOverviewWheel"
        @pan="emit('pan', $event)"
        @update:collapsed="onOverviewCollapsedUpdate"
        @hide="emit('hide-card', OVERVIEW_CHARTS_CARD_ID)"
      />

      <button
        type="button"
        class="pr-gutter-resize"
        data-testid="gutter-resize-handle"
        :aria-label="t('resizeLaneGutter', locale)"
        @pointerdown="onGutterResizePointerDown"
        @pointermove="onGutterResizePointerMove"
        @pointerup="onGutterResizePointerUp"
        @pointercancel="onGutterResizePointerUp"
      />

      <LaneGutter
        ref="gutterRef"
        class="pr-body-gutter"
        :style="{ paddingTop: `${overviewContentPad}px` }"
        :groups="groups"
        :collapsed-ids="collapsedIds"
        :pinned-lane-ids="pinnedLaneIds"
        :hovered-lane-id="hoveredLaneId"
        :locale="locale"
        :collapse-anim="collapseAnim"
        :scroll-y="chromeScrollY - overviewContentPad"
        :viewport-height="bodyViewportH"
        @scroll="onGutterScroll"
        @wheel.prevent="onStripWheel"
        @toggle-group="emit('toggle-group', $event)"
        @pin-lane="emit('pin-lane', $event)"
        @unpin-lane="emit('unpin-lane', $event)"
        @lane-hover="onLaneHover"
        @context-menu="emit('context-menu', $event)"
      />
      <SwimlaneCanvas
        ref="canvasRef"
        :model="model"
        :view="bodyView"
        :content-top-pad="overviewContentPad"
        :selected-event-id="paintSelectedEventId"
        :hovered-event-id="hoveredEventId"
        :hovered-lane-id="hoveredLaneId"
        :search-query="searchQuery"
        :measure-mode="measureMode"
        :measure-range="measureRange"
        :dependency-mode="dependencyMode"
        :dependency-depth="dependencyDepth"
        :prefer-renderer="preferRenderer ?? 'auto'"
        :cursor-x-ratio="cursorXRatio"
        :cursor-snapped="cursorSnapped"
        :resolve-magnetize="magnetizeAtClient"
        :alt-measure-role="pinnedLaneIds.length ? 'body' : 'solo'"
        :pinned-lane-ids="pinnedLaneIds"
        :collapse-anim="collapseAnim"
        :collapsed-ids="collapsedIds"
        :multi-selected-ids="paintMultiSelectedIds"
        @select="emit('select', $event)"
        @multi-select="emit('multi-select', $event)"
        @multi-select-preview="onMultiSelectPreview"
        @multi-select-span="emit('multi-select-span', $event)"
        @hover="onCanvasHover"
        @counter-hover="onCounterHover"
        @lane-hover="onLaneHover"
        @cursor="onCursor"
        @set-playhead="emit('set-playhead', $event)"
        @pan="emit('pan', $event)"
        @zoom="(f, a) => emit('zoom', f, a)"
        @scroll-y="onScrollY"
        @update:measure-range="emit('update:measure-range', $event)"
        @suppress-measure-dt="emit('suppress-measure-dt', $event)"
        @context-menu="emit('context-menu', $event)"
        @toggle-group="emit('toggle-group', $event)"
        @update-multi-selected="onUpdateMultiSelected"
      />

      <div
        class="pr-card-strips"
        data-testid="card-strips"
        :style="{
          '--pr-card-header-fill': LANE_GROUP_HEADER_FILL,
          '--pr-card-header-hover': LANE_GROUP_HEADER_HOVER,
        }"
        @focusin="onCardStripsFocusIn"
        @focusout="onCardStripsFocusOut"
      >
        <div
          v-for="strip in cardStrips"
          :key="strip.id"
          class="pr-card-strip"
          :data-card-id="strip.id"
          :data-testid="`card-strip-${strip.id}`"
          :style="{ top: `${strip.top}px`, height: `${LANE_GROUP_HEADER_HEIGHT}px` }"
          @pointerenter="clearCursor"
          @click="onCardStripActivate(strip.id, $event)"
          @wheel="onStripWheel"
        >
          <div
            class="pr-card-strip__hit"
            role="button"
            tabindex="0"
            :aria-expanded="strip.expanded"
            :aria-label="strip.name"
            @click.stop="onCardStripActivate(strip.id, $event)"
            @keydown.enter.prevent="onCardStripActivate(strip.id, $event)"
            @keydown.space.prevent="onCardStripActivate(strip.id, $event)"
          />
          <span class="pr-card-strip__label">
            <Chevron
              class="pr-card-strip__chevron"
              :expanded="strip.expanded"
            />
            <span
              :ref="bindCardNameEl"
              class="pr-card-strip__name"
              @pointerenter="syncCardNameTitle"
              @pointermove="syncCardNameTitle"
            >{{ strip.name }}</span>
            <CardMetricSelect
              v-if="strip.expanded && metricOptionsForCard(strip.id).length > 0"
              :model-value="selectedMetricForCard(strip.id) ?? metricOptionsForCard(strip.id)[0]!"
              :options="metricOptionsForCard(strip.id)"
              :ariaLabel="t('gutterMetricFor', locale).replace('{name}', strip.name)"
              :label-of="(m) => gutterMetricLabel(m as GutterMetric, locale)"
              @update:model-value="onMetricChange(strip.id, $event as GutterMetric)"
            />
          </span>
          <CloseButton
            class="pr-card-strip__hide"
            data-testid="card-strip-hide"
            :label="t('hideCard', locale).replace('{name}', strip.name)"
            @click.stop="emit('hide-card', strip.id)"
            @keydown.enter.stop
            @keydown.space.stop
          />
        </div>
      </div>

      <!-- Above Card strips (z-index 9), below measure edge marks (10–11); pointer-only. -->
      <div
        v-if="scrollbarThumb"
        ref="scrollbarElRef"
        class="pr-body-scrollbar"
        :class="{ 'pr-body-scrollbar--visible': scrollbarVisible }"
        data-testid="body-scrollbar"
        aria-hidden="true"
        @pointerenter="onScrollbarPointerEnter"
        @pointerleave="onScrollbarPointerLeave"
        @pointerdown="onScrollbarPointerDown"
        @pointermove="onScrollbarPointerMove"
        @pointerup="onScrollbarPointerUp"
        @pointercancel="onScrollbarPointerUp"
        @wheel.prevent="onStripWheel"
      >
        <div
          class="pr-body-scrollbar__thumb"
          data-testid="body-scrollbar-thumb"
          :style="{
            height: `${scrollbarThumb.height}px`,
            transform: `translateY(${scrollbarThumb.top}px)`,
          }"
        />
      </div>
    </div>
    <div
      v-if="cursorXRatio != null"
      class="pr-stack-cursor-layer"
      data-testid="stack-cursor"
      aria-hidden="true"
    >
      <div
        class="pr-stack-cursor"
        :class="{ 'pr-stack-cursor--snapped': cursorSnapped }"
        :style="{ left: `${cursorXRatio * 100}%` }"
      />
    </div>
    <Teleport to="body">
      <CounterHoverTip
        v-if="counterHover"
        :rows="counterHover.rows"
        :sample-time-label="counterHover.sampleTimeLabel"
        :active-label="counterHover.activeRowLabel"
        :style-pos="counterTipStyle"
      />
      <div
        v-if="counterHover && counterMarkerRenders.length > 0"
        class="pr-counter-hover-clip"
        data-testid="counter-hover-clip"
        :style="counterMarkerClipBoxStyle(counterHover.clipRect)"
      >
        <template
          v-for="m in counterMarkerRenders"
          :key="m.key"
        >
          <div
            v-if="counterHoldLinkStyle(m, counterHover.clipRect)"
            class="pr-counter-hover-link"
            data-testid="counter-hover-link"
            :style="counterHoldLinkStyle(m, counterHover.clipRect)!"
          />
          <div
            v-if="m.sampleVisible"
            class="pr-counter-hover-dot pr-counter-hover-dot--sample"
            data-testid="counter-hover-sample"
            :style="counterMarkerDotStyle(m, counterHover.clipRect, 'sample')"
          />
          <div
            class="pr-counter-hover-dot pr-counter-hover-dot--hold"
            data-testid="counter-hover-dot"
            :style="counterMarkerDotStyle(m, counterHover.clipRect, 'hold')"
          />
        </template>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
/* Lane-scroll ease: a covering hit target on the gutter host swallows row
 * hover without `pointer-events: none` on the host (follow-up wheels still
 * reach @wheel → handleWheel). Card strips are few and stay none. */
.pr-swim-stack--lane-scrolling :deep(.pr-body-gutter)::after {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 2;
}
.pr-swim-stack--lane-scrolling .pr-card-strip,
.pr-swim-stack--lane-scrolling :deep(.pr-card-strip *) {
  pointer-events: none;
}

.pr-swim-stack {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

/** Pin↔body Alt-measure vertical — spans sticky strip and scroll body.
 * z-index 9 matches in-canvas Alt-measure / swim cursor so Card strips (8) cannot
 * punch gaps in the dashed bridge. */
.pr-alt-measure-cross-bridge {
  position: absolute;
  z-index: 9;
  width: 0;
  border-left: 2px dashed rgba(49, 122, 247, 1);
  transform: translateX(-50%);
  pointer-events: none;
}

.pr-pinned-strip {
  box-sizing: border-box;
  flex: 0 0 auto;
  display: grid;
  grid-template-columns: minmax(0, var(--pr-gutter-width, 280px)) minmax(80px, 1fr);
  gap: 0;
  align-items: stretch;
  min-width: 0;
  /* Enter/leave collapse the strip via `--pr-pinned-h` (0 ↔ N·LANE_HEIGHT). */
  height: var(--pr-pinned-h, 0px);
  transition: height 200ms ease;
  overflow: hidden;
  z-index: 6;
  border-bottom: 1px solid #555;
  background: #1f1f1f;
}

.pr-pinned-strip.pr-pinned-enter-from,
.pr-pinned-strip.pr-pinned-leave-to {
  height: 0;
}

@media (prefers-reduced-motion: reduce) {
  .pr-pinned-strip {
    transition: none;
  }
}

.pr-pinned-overview {
  box-sizing: border-box;
  flex: 0 0 auto;
  /* Same enter/leave / incremental-height pattern as `.pr-pinned-strip`. */
  height: var(--pr-pinned-overview-h, 0px);
  transition: height 200ms ease;
  overflow: hidden;
  z-index: 6;
  /* No wrapper border — last overview track inset uses --pr-divider (#3a3a3a),
     matching swimlane / gutter lane seams (not the brighter #555 pin-strip chrome). */
  background: #1f1f1f;
}

.pr-pinned-overview.pr-pinned-overview-enter-from,
.pr-pinned-overview.pr-pinned-overview-leave-to {
  height: 0;
}

.pr-pinned-overview-enter-active,
.pr-pinned-overview-leave-active {
  pointer-events: none;
}

.pr-pinned-overview :deep(.pr-overview-charts) {
  /* Strip height is driven by the wrapper; drop the charts root border so the
     seam is only the track divider (same color as lane separators). */
  border-bottom: none;
}

@media (prefers-reduced-motion: reduce) {
  .pr-pinned-overview {
    transition: none;
  }
}

.pr-pinned-strip__gutter {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  background: #1f1f1f;
  border-right: 1px solid #3a3a3a;
  font-size: 11px;
  color: #b0b0b0;
}

.pr-pinned-strip__canvas {
  min-width: 0;
  min-height: 0;
}

.pr-swim-row {
  display: grid;
  /*
   * Gutter caps at --pr-gutter-width; track keeps a non-zero floor so the chart
   * cannot collapse when main is narrower than the gutter token.
   */
  grid-template-columns: minmax(0, var(--pr-gutter-width, 280px)) minmax(80px, 1fr);
  gap: 0;
  align-items: stretch;
  min-width: 0;
  min-height: 0;
}

.pr-swim-row--body {
  position: relative;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.pr-swim-filter-empty {
  /* Column 2 is the timeline. Centering on the whole row includes the gutter
     and lands the message left of the time axis. */
  grid-column: 2;
  grid-row: 1;
  position: absolute;
  inset: 0;
  z-index: 10;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  color: #e0e0e0;
  font-size: 13px;
  pointer-events: none;
}

.pr-swim-filter-empty__text {
  margin: 0;
}

.pr-swim-filter-empty__action {
  pointer-events: auto;
  appearance: none;
  border: 0;
  border-radius: 4px;
  background: #2a2a2a;
  color: #e0e0e0;
  font-size: 12px;
  padding: 6px 12px;
  cursor: pointer;
}

.pr-swim-filter-empty__action:hover {
  color: #ffffff;
}

/* Overlay thumb on the chart column — above Card strips; hit-test only while visible. */
.pr-body-scrollbar {
  grid-column: 2;
  grid-row: 1;
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 12px;
  z-index: 9;
  pointer-events: none;
  opacity: 0;
  transition: opacity 500ms ease;
}

.pr-body-scrollbar--visible {
  opacity: 1;
  transition: none;
  pointer-events: auto;
  cursor: default;
}

.pr-body-scrollbar__thumb {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  border: 2px solid transparent;
  border-radius: 4px;
  background: #5a5a5a;
  background-clip: content-box;
  will-change: transform;
  cursor: grab;
  touch-action: none;
}

.pr-body-scrollbar--visible:active .pr-body-scrollbar__thumb {
  cursor: grabbing;
}

.pr-body-overview {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  z-index: 4;
  will-change: transform;
}

.pr-body-gutter {
  box-sizing: border-box;
  position: relative;
}

/* Pin to used gutter column so the handle stays on the seam when the column shrinks. */
/*
 * Pin to the used gutter column so the handle stays on the seam when the column
 * shrinks below --pr-gutter-width. Abspos grid children treat a lone
 * `grid-column: 1` end line as `auto` (= container padding edge), so the line
 * pair must be explicit (`1 / 2`) or `right: 0` parks on the far track edge.
 */
.pr-gutter-resize {
  grid-column: 1 / 2;
  grid-row: 1;
  position: absolute;
  top: 0;
  bottom: 0;
  left: auto;
  right: 0;
  width: 5px;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: ew-resize;
  z-index: 5;
  transform: translateX(50%);
}

.pr-gutter-resize:hover,
.pr-gutter-resize:active {
  background: rgba(49, 122, 247, 0.35);
}

.pr-card-strips {
  grid-column: 1 / -1;
  grid-row: 1;
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 8;
  /* Clips off-screen strips (scroll is baked into each strip's `top`); the container
   * itself never transforms, so there is no composited layer to stale-rasterize. */
  overflow: hidden;
}

.pr-card-strip {
  position: absolute;
  left: 0;
  right: 0;
  height: 40px;
  box-sizing: border-box;
  margin: 0;
  padding: 0;
  border: 0;
  border-bottom: 1px solid #3a3a3a;
  background: var(--pr-card-header-fill);
  color: #e6e6e6;
  font: inherit;
  cursor: pointer;
  pointer-events: auto;
  /* Same column formula as the swim row so the label tracks the used gutter. */
  display: grid;
  grid-template-columns: minmax(0, var(--pr-gutter-width, 280px)) minmax(80px, 1fr);
  align-items: stretch;
  text-align: left;
}

.pr-card-strip:hover {
  background: var(--pr-card-header-hover);
}

.pr-card-strip__label {
  box-sizing: border-box;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 8px;
}

.pr-card-strip__hit {
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: none;
}

.pr-card-strip > .pr-card-strip__hide {
  position: relative;
  z-index: 1;
  grid-column: 2;
  justify-self: end;
  align-self: center;
  margin-right: 16px;
  color: #b3b3b3;
}

.pr-card-strip > .pr-card-strip__hide:hover {
  color: #ffffff;
}

.pr-card-strip__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 700;
  line-height: 22px;
  letter-spacing: 0;
}

/* Full-height playhead over the chart column (above overview z-index 4) so the
 * line stays continuous through 统计分析 header/tracks down to the swim bottom. */
.pr-stack-cursor-layer {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  left: var(--pr-gutter-width, 280px);
  pointer-events: none;
  z-index: 9;
  overflow: hidden;
}

.pr-stack-cursor {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  background: #317af7;
}

.pr-stack-cursor--snapped {
  background: #4c4c4c;
}
</style>

<!--
  Unscoped chrome for Teleport → body (OverviewCharts value-dot parity). Geometry
  is also inlined on the node so the marker stays visible if CSS is late/absent.
-->
<style>
.pr-counter-hover-dot--sample {
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.35);
}

.pr-counter-hover-dot--hold {
  /* White 1px ring around the opaque series-colored hold disc. */
  box-shadow: 0 0 0 1px #fff;
}

.pr-counter-hover-link {
  pointer-events: none;
}
</style>
