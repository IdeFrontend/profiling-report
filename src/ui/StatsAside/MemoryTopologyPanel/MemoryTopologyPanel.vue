<script lang="ts">
import {
  hasDrawableTopology,
  TOPOLOGY_PLATE_NODE_IDS,
  TOPOLOGY_SLOT_EDGE_IDS,
  type TopologyPlateNodeId,
  type TopologySlotEdgeId,
} from '../../../adapters/memoryTopology';
import type { MemoryHeatmapUnitId, MemoryTopologyModel } from '../../../domain/types';
import PrIcon from '../../PrIcon.vue';
import {
  MEMORY_UNIT_LABEL_GLYPHS,
  UNIT_WORD_GLYPHS,
  type UnitWordKey,
} from './unitWordPaths';

/** Base value type size, cap-height matched to the export's own values (see Visual).
 *  Mirrors the `.pr-topo__edge` font-size; the fit rule below only ever shrinks from it. */
export const BASE_FONT_PX = 6.3;
/** Base size for the in-box labels and percentages (design: 8px / 700). */
export const UNIT_FONT_PX = 8;

/** Horizontal room each slot's value has before it touches the chrome, in chrome units,
 *  measured off the export. A value is drawn centred on its slot, not on the corridor, so the
 *  binding constraint is the *nearer* wall:
 *  `2 × (nearest wall − centre) − 2 units of air − 1.5 units of anti-alias margin`.
 *
 *  Every slot is listed because the clearance differs per slot — the row stack's inner corridors
 *  (L1↔L0A/B, L0A/B↔Cube, Cube↔L0C, UB↔SIMD) are far tighter than the pillars' and have no
 *  common bound. Measured walls at the value's own height band:
 *  `gm-l2-*` x≈55.75/x≈94; `l2-l1-read` / `l2-ub` / `ub-l2` x≈133.75/x≈188 (L2↔row corridor);
 *  `ub-vec`/`vec-ub` x≈315/x≈356; `l1-l0a`/`l1-l0b` x≈217/x≈262; `l0a-cube`/`l0b-cube`
 *  x≈282/x≈322; `cube-l0c` x≈353/x≈394; `l0c-ub` x≈334/x≈367 (FixPipe chip left edge);
 *  `ub-l1` x≈356/x≈394 (MTE_3 chip right edge); the L2 in-box plate spans the 40-unit pillar. */
export const SLOT_MAX_W: Record<string, number> = {
  'gm-l2-read': 35.4,
  'gm-l2-write': 35.4,
  'l2-ub': 49.0,
  'ub-l2': 49.0,
  'l2-l1-read': 49.0,
  'ub-vec': 37.1,
  'vec-ub': 37.3,
  'l1-l0a': 41.1,
  'l1-l0b': 40.3,
  'l0a-cube': 36.7,
  'l0b-cube': 34.7,
  'cube-l0c': 37.5,
  'l0c-ub': 31.7,
  'ub-l1': 31.7,
  'l2-peak': 36,
};

/**
 * UI-49 in-box `%` badge slots — centres under each unit's own word on the 448×423 chrome.
 * Keyed by the adapter's `TOPOLOGY_PLATE_NODE_IDS`, so a newly plated unit without coordinates
 * fails typecheck. The simplified chrome draws one **AIV × 2** row (not separate AIV0/AIV1
 * stacks): `Scalar` (282.2, 321.0), `Vec`/SIMD (372.1, 366.8 — the base value centre of the
 * centred two-line control), AIC `Cube` (338.1, 95.3) — each is the export's under-word util
 * sample centre (not the box centre / not the unit word).
 * AIV0/AIV1 still share one field (`aiv_scalar_ratio` / `aiv_vec_ratio`); one chrome slot is
 * enough for the combined row. The remaining unit boxes carry their own value too: the AIC
 * `Scalar` box (310.05, 184.065), the AIV row's `Scalar` unit box (310.05, 255.065) and the
 * AIV `SIMT` box (372.2, 325.3) — the SIMT ratio is demo-only (the producer's row is `NA`).
 */
export const PLATE_SLOTS: Record<TopologyPlateNodeId, readonly (readonly [number, number])[]> = {
  aiv_scalar: [[282.2, 321.0]],
  vec: [[372.1, 366.8]],
  cube: [[338.1, 95.3]],
  simt: [[372.2, 325.3]],
  aic_scalar: [[310.05, 184.065]],
  aiv_scalar_unit: [[310.05, 255.065]],
};

/**
 * Bottom of each unit's element frame (F), in chrome units, measured off the export. The
 * comparison badge hangs under the percentage value and shrinks so its circle stays inside
 * this frame; it never moves the value itself — the label layout stays the master chrome's.
 */
const DIFF_BADGE_FRAME_BOTTOM: Record<TopologyPlateNodeId | 'peak', number> = {
  aiv_scalar: 336,
  vec: 360,
  cube: 123,
  simt: 327,
  aic_scalar: 197,
  aiv_scalar_unit: 268,
  peak: 238.9,
};

/** Circle centre below the value: value half-height + a hair of air. */
const DIFF_BADGE_PITCH = 5.6;

/**
 * 对比基线 badge geometry: the circle is centred on the value's x (horizontal centre) and hangs
 * below the value; where the unit frame is shallow the circle shrinks instead of crossing the
 * box outline. Only the arrow lives in the SVG — the values are in the hover popup.
 */
export function diffBadgeGeometry(
  slot: TopologyPlateNodeId | 'peak',
  valueX: number,
  valueY: number,
): { x: number; y: number; diameter: number } {
  const y = valueY + DIFF_BADGE_PITCH;
  const circleTop = y - DIFF_BADGE_SIZE / 2;
  const diameter = Math.min(
    DIFF_BADGE_SIZE,
    Math.max(0, DIFF_BADGE_FRAME_BOTTOM[slot] - 1.2 - circleTop),
  );
  return { x: valueX, y, diameter };
}

/**
 * Room an in-box badge has inside its own unit box before it touches a wall, in chrome units,
 * measured off the export at the badge's height band. Unlike the corridors these are box
 * interiors: Scalar and Cube are ~30 units wide, the nested SIMT and SIMD boxes are 51 —
 * a value is scaled down per box (`fitFontSize`) instead of spilling over
 * the box outline. Keyed by the same `TopologyPlateNodeId` as `PLATE_SLOTS`, so plating a new
 * unit fails typecheck until it has a bound here as well as coordinates there.
 */
export const PLATE_MAX_W: Record<TopologyPlateNodeId, number> = {
  aiv_scalar: 47,
  vec: 47,
  cube: 28.5,
  simt: 47,
  aic_scalar: 28.5,
  aiv_scalar_unit: 28.5,
};

/** Fallback for a slot the table above forgets. It is the *tightest* measured bound, so a new
 *  slot shrinks its value rather than spilling over the chrome — a generous default here would
 *  silently overflow the narrow row-stack corridors. */
export const DEFAULT_MAX_W = 31.7;

/**
 * Value slots of the chrome (`memory-topology.svg`, 448×423 units), keyed by the adapter's
 * `TOPOLOGY_SLOT_EDGE_IDS` — the `Record` type keeps the two lists identical, so a newly plated
 * edge without coordinates fails typecheck instead of silently drawing nothing.
 * Coordinates are centres of the export's **amber sample GB/s glyphs** (corridor value
 * plates), never orange MTE / FixPipe chip centres — those chips keep static `MTE_*` /
 * `FixPipe` labels (UI-38 / PR-MEMTOP-001d). Pillars: GM x16–56, L2 x94–134; rows x188–432 —
 * AIC y16–200, AIV × 2 y218–402. Ordering follows link direction: the upper label of a pair
 * rides the link whose arrowhead points into the right-hand box (GM→L2, L2→UB, UB→SIMD,
 * Cube→L0C).
 *
 * The simplified chrome merges AIV0/AIV1 into one **AIV × 2** row, so former dual AIV corridor
 * slots (`l2-ub`, `ub-l2`, `ub-vec`, `vec-ub`) are single plates. Cube↔L0C shares **one**
 * corridor plate on the export — only `cube-l0c` (into L0C) is drawn there; `l0c-cube` keeps
 * its adapter / EDGE_MAP id for 详情 typing but is excluded from `hasDrawableTopology` via
 * `TOPOLOGY_NO_OVERLAY_EDGE_IDS` (empty `SLOTS` list — PR-MEMTOP-004), so the panel cannot
 * double-paint two GB/s labels 5u apart on the same 11-unit plate. Adapters fold reverse onto
 * `cube-l0c` before the panel sees the model (PR-MEMTOP-002c).
 *
 * Chrome slots left blank (no adapter edge or Product unconfirmed — UI-48): AIV SIMT links,
 * UB→VEC run, AIV↔AIC trunks, AIC L1→MTE1#3→BT, FixP→rail / lower L2↔AIC FixP corridor
 * (`l2-l1-write`). In-box `%`: L2 plate = DATA-20 `peakPct`; three unit badges (UI-49); field-less
 * badge positions stay blank.
 */
export const SLOTS: Record<TopologySlotEdgeId, readonly (readonly [number, number])[]> = {
  'gm-l2-read': [[75.1, 200.3]],
  'gm-l2-write': [[75.2, 219.3]],
  'l2-ub': [[159.7, 315.2]],
  'ub-l2': [[159.6, 331.2]],
  'l2-l1-read': [[160.1, 87.9]],
  // Lifted off the export amber glyphs onto the nested SIMD box (y330–360).
  // Each label stays 4.2 above its link: UB→SIMD at y342, SIMD→UB at y354.
  'ub-vec': [[335.7, 337.8]],
  'vec-ub': [[335.6, 349.8]],
  'l1-l0a': [[239.1, 49.8]],
  'l1-l0b': [[239.1, 74.8]],
  'l0a-cube': [[300.9, 54.8]],
  'l0b-cube': [[300.9, 79.8]],
  'cube-l0c': [[373.6, 83.8]],
  /** Shared plate with `cube-l0c` — no second overlay (PR-MEMTOP-002c). */
  'l0c-cube': [],
  /** Emulate-only #391: L0C → FixPipe → UB, left of the lower FixPipe chip (design v203). */
  'l0c-ub': [[350.4, 285.5]],
  /** Emulate-only #391: UB → MTE3 → L1, right of MTE_3 (design v203). */
  'ub-l1': [[373.6, 267.4]],
};

/**
 * Clickable memory units (§11.2.3.2): the chrome box of each of the five units that own a heat
 * tab (UI-60 — no L2), in chrome units, keyed by the domain union so a unit with no box fails
 * typecheck. These are **hit targets**, read back off the asset's own unit containers (`getBBox`
 * of the `容器` groups of `memory-topology.svg`) — never the value plates of `SLOTS`, which sit
 * in the corridors between boxes and would put the click on a neighbour.
 */
export const MEMORY_UNIT_BOXES: Record<
  MemoryHeatmapUnitId,
  readonly [number, number, number, number]
> = {
  /** AIC L1 — the row stack's leftmost box. */
  l1: [196, 54, 22, 89],
  /** AIV × 2 UB — the buffer box between the L2 corridor and SIMT. */
  ub: [248, 293, 68, 83],
  l0a: [261.354, 54, 22, 10.75],
  l0b: [261.354, 78.75, 22, 10.75],
  /** AIC L0C. */
  l0c: [393, 54, 22, 69],
};

/**
 * Type size for a value that is `natural` units wide in slot `slot`.
 * The export's slots were sized for its own 27.6-unit placeholders; the system sans runs
 * wider per cap height, and real values are longer (`{n}.{nn} GB/s`, KB volumes), so a value
 * that would spill out of its corridor is scaled down proportionally — same strokes, smaller
 * — instead of overlapping the pillars. Anything that fits keeps the base size.
 * `bounds` is the wall table for the kind of slot: corridor slots use `SLOT_MAX_W`, in-box
 * badges `PLATE_MAX_W`.
 */
export function fitFontSize(
  natural: number,
  slot: string,
  base = BASE_FONT_PX,
  bounds: Record<string, number> = SLOT_MAX_W,
): number {
  const max = bounds[slot] ?? DEFAULT_MAX_W;
  return natural > max ? (max / natural) * base : base;
}

/**
 * 对比基线 (baseline comparison) badge, in chrome units. The diagram's own values are 6.3px, so
 * the badge is drawn at chrome scale — it re-creates the 1130 mockup's badge rather than
 * reusing the 12px HTML component, which cannot render inside SVG: a WHITE circle with a full
 * tone arrow (shaft + head) centred BELOW the percentage value. Only the arrow is painted; the
 * numbers live in the badge's hover popup.
 */
export const DIFF_BADGE_SIZE = 6.6;

/** The L2 peak plate's own centre on the chrome — the plate's value and its badge anchor. */
export const L2_PEAK_SLOT = [114.1, 218.3] as const;

/** Zoom ladder (%) for the bar's **+** / **−**. 100 is the design's default readout and means
 *  *fitted to the box*, not 1:1 units. Stops are a fixed **1.5×** geometric series around 100,
 *  clamped to **50…500** (`50 → ≈67 → 100 → 150 → 225 → 337.5 → 500`). Pinch uses a continuous
 *  scale inside the same min/max (PR-MEMTOP-020). */
export const ZOOM_RATIO = 1.5;
export const ZOOM_STEPS = [
  50,
  100 / ZOOM_RATIO, // ≈ 66.67
  100,
  100 * ZOOM_RATIO, // 150
  100 * ZOOM_RATIO ** 2, // 225
  100 * ZOOM_RATIO ** 3, // 337.5
  500,
] as const;

export const ZOOM_MIN = ZOOM_STEPS[0]!;
export const ZOOM_MAX = ZOOM_STEPS[ZOOM_STEPS.length - 1]!;

const ZOOM_STEP_EPS = 1e-6;

/** Next ladder stop from `current` in `dir` (+1 in, −1 out); clamped at both ends.
 *  Off-ladder values (after pinch) step to the nearest rung in that direction. */
export function nextZoom(current: number, dir: 1 | -1): number {
  const i = ZOOM_STEPS.findIndex((s) => Math.abs(s - current) < ZOOM_STEP_EPS);
  if (i >= 0) {
    return ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, i + dir))]!;
  }
  if (dir > 0) {
    return ZOOM_STEPS.find((s) => s > current + ZOOM_STEP_EPS) ?? ZOOM_MAX;
  }
  for (let j = ZOOM_STEPS.length - 1; j >= 0; j--) {
    if (ZOOM_STEPS[j]! < current - ZOOM_STEP_EPS) return ZOOM_STEPS[j]!;
  }
  return ZOOM_MIN;
}

/** Continuous pinch/Ctrl+wheel scale from a wheel `deltaY` (PR-MEMTOP-020).
 *  Divisor is the |deltaY| that doubles/halves the scale — lower = faster pinch.
 *  A single tick never crosses the fitted 100% stop: it lands there first so the
 *  user can settle on fit before continuing past it. */
export const ZOOM_WHEEL_DELTA_DOUBLE = 100;

/** After `deltaMode` normalization: notches at/above this tween like the bar; finer
 *  trackpad-pinch ticks paint immediately so the fingers stay in sync (PR-MEMTOP-020). */
export const ZOOM_WHEEL_TWEEN_MIN_DELTA = 40;

/** Zoom ladder / wheel painted-scale tween length (PR-MEMTOP-019 / 020). Faster than the
 *  timeline's default 400ms zoom-to-fit — diagram zoom is a short hop. */
export const ZOOM_TWEEN_MS = 200;

export function continuousZoomFromDelta(current: number, deltaY: number): number {
  const factor = Math.pow(2, -deltaY / ZOOM_WHEEL_DELTA_DOUBLE);
  const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(current * factor * 10) / 10));
  if ((current < 100 && next > 100) || (current > 100 && next < 100)) return 100;
  return next;
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, watch, watchEffect } from 'vue';
import { t } from '../../../i18n';
import { metricDiff, type DiffTone, type MetricDiff } from '../../../domain/metricDiff';
import { asideRoundsToZero, formatAsidePct } from '../asideValueFormat';
import type { BaselineTipRow } from '../baselineTip';
import { animateProgress } from '../../TimelineView/animateViewWindow';
import { remapTopologyChromeForLight } from './topoChromeTheme';
/** Official product chrome: Figma export of `v930/report-stats-scrolled` 内存负载分析图 (simplified,
 *  448×423). Static labels stay outlined paths (including white `MTE_*` / `FixPipe` ink on
 *  orange chips). Sample corridor GB/s (`rgb(249,183,102)`) and under-word util `%` glyphs
 *  were stripped in-repo so panel overlays are not duplicated; chip labels must not be
 *  stripped with those samples (PR-MEMTOP-001c / 001d).
 *  `?no-inline` keeps the asset out of the JS bundle — lib mode inlines assets whatever
 *  `assetsInlineLimit` says, and only this suffix is checked first — so it ships as
 *  `dist/memory-topology.svg`. The built reference is the web-root path `/memory-topology.svg`
 *  (hosts must serve that file at the site root, or copy it from the package export
 *  `@huawei/profiling-report/memory-topology.svg`).
 *  Light theme (#395): neutrals remapped at runtime from this single dark asset
 *  (`topoChromeTheme.ts`) — no second package export. */
import chromeUrl from './memory-topology.svg?url&no-inline';

const props = withDefaults(
  defineProps<{
    model: MemoryTopologyModel | null | undefined;
    locale?: string;
    /** UI-35: stacked diagram right-click. Fullscreen overlay turns this off. */
    openDetailsOnContextmenu?: boolean;
    /** Bar's **全屏** control: the stacked aside asks for it, the root overlay is already full. */
    showFullscreen?: boolean;
    /**
     * Root topology 全屏 only (PR-MEMTOP-020): plain vertical wheel zooms at any scale (fullscreen
     * has no aside column to scroll — #185). Ctrl/Cmd+wheel and trackpad pinch zoom on **both**
     * hosts; the stacked aside leaves this off so unmodified vertical wheel keeps scrolling the
     * report.
     */
    wheelGestures?: boolean;
    /**
     * §11.2.3.2 (PR-MEMTOP-021): make the six heat units hover-highlight and click. Hosts turn it
     * on only when the report carries the `memoryHeatmap` capability, so a diagram with no heat
     * surface keeps its plain cursor and emits nothing.
     */
    selectableUnits?: boolean;
    /** §11.2.3.2: unit the heat panel is showing — painted as the selected highlight (PR-MEMTOP-022). */
    selectedUnit?: MemoryHeatmapUnitId | null;
    /**
     * 对比基线 (baseline comparison): the selected baseline's topology model. Every node
     * percentage that also exists in this side — the in-box plates and the L2 peakPct —
     * gets a delta badge right of its value. Absent / null means no comparison at all: the panel
     * then renders exactly the nodes it rendered before this prop existed (PR-MEMTOP-024).
     */
    baseline?: MemoryTopologyModel | null;
    /**
     * Multi-baseline comparison (对比基线): every comparison row's own topology
     * for the badge hover popup. `baseline` (row 0) still paints the inline
     * badges; the other rows surface only in the popup.
     */
    baselineRows?: { label: string; model: MemoryTopologyModel }[];
  }>(),
  // `locale: undefined` is what `t()` already does with an absent prop (`resolveLocale` falls
  // back), but the linter needs the key present to see the optional prop as intentional.
  {
    openDetailsOnContextmenu: true,
    showFullscreen: false,
    locale: undefined,
    wheelGestures: false,
    selectableUnits: false,
    selectedUnit: null,
    baseline: undefined,
    baselineRows: () => [],
  },
);

const emit = defineEmits<{
  'open-details': [];
  'open-fullscreen': [];
  /** §11.2.3.2: a heat unit was clicked; the host opens/retargets the heat panel (PR-MEMTOP-021). */
  'open-memory-unit': [unit: MemoryHeatmapUnitId];
}>();

/** The six clickable unit boxes, in tab order, as `[id, x, y, w, h]`. */
const unitBoxes = Object.entries(MEMORY_UNIT_BOXES).map(([id, [x, y, width, height]]) => ({
  id: id as MemoryHeatmapUnitId,
  x,
  y,
  width,
  height,
}));

const show = computed(() => hasDrawableTopology(props.model));

/** One-shot: a missing host asset used to leave orphaned amber values on an empty rectangle. */
const chromeFailed = ref(false);
function onChromeError() {
  if (chromeFailed.value) return;
  chromeFailed.value = true;
  console.warn(
    '[MemoryTopologyPanel] failed to load /memory-topology.svg — serve dist/memory-topology.svg at the web root (package export: @huawei/profiling-report/memory-topology.svg)',
  );
}

/** Panel root — theme is read from the nearest `.pr-root[data-theme]`. */
const rootEl = ref<HTMLElement | null>(null);
/**
 * Served dark SVG, or a `data:` URL of the light-remapped chrome.
 * Hosts (VS Code webview) often allow `img-src … data:` but not `blob:` — a blob
 * href for this `<image>` would be blocked and blank the diagram.
 */
const chromeHref = ref(chromeUrl);
/** Overlay erase patch under moved edge heads — matches chrome row-panel fill. */
const eraseFill = ref('rgb(45,45,45)');
/** AIV row panel fill for erase patches inside the AIV frame. */
const aivEraseFill = ref('rgb(53,53,53)');
/** Mirrored onto the body-teleported tip so it can flip without `.pr-root` ancestry. */
const isLight = ref(false);
let chromeLoadGen = 0;
let themeAttrObserver: MutationObserver | null = null;

function reportIsLight(): boolean {
  return rootEl.value?.closest('.pr-root')?.getAttribute('data-theme') === 'light';
}

function lightChromeDataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

async function syncChromeTheme() {
  const light = reportIsLight();
  const gen = ++chromeLoadGen;
  if (!light) {
    isLight.value = false;
    eraseFill.value = 'rgb(45,45,45)';
    aivEraseFill.value = 'rgb(53,53,53)';
    chromeHref.value = chromeUrl;
    return;
  }
  try {
    const res = await fetch(chromeUrl);
    if (!res.ok) throw new Error(`chrome fetch ${res.status}`);
    const darkSvg = await res.text();
    if (gen !== chromeLoadGen) return;
    chromeHref.value = lightChromeDataUrl(remapTopologyChromeForLight(darkSvg));
    isLight.value = true;
    eraseFill.value = 'rgb(243,243,243)';
    aivEraseFill.value = 'rgb(235,235,235)';
    chromeFailed.value = false;
  } catch (err) {
    if (gen !== chromeLoadGen) return;
    console.warn('[MemoryTopologyPanel] light chrome remap failed — keeping dark asset', err);
    chromeHref.value = chromeUrl;
    isLight.value = false;
    eraseFill.value = 'rgb(45,45,45)';
    aivEraseFill.value = 'rgb(53,53,53)';
  }
}

function label(id: string): string | undefined {
  return props.model?.edges.find((e) => e.id === id)?.label;
}

/** DATA-20: L2 Peak(%) from node.peakPct (hit rate). Sketch shows `{n}%` under L2 Cache — no tint. */
const l2PeakPct = computed(() => props.model?.nodes.find((n) => n.id === 'l2')?.peakPct);

function onContextMenu(e: MouseEvent) {
  e.preventDefault();
  // UI-35's gesture is the diagram's. The bar sits inside this panel too, so a right-click on a
  // control — or on the strip between them — would otherwise open the memory CSV overlay on top
  // of the chrome that was clicked. (`?.closest` also covers a non-Element target.)
  if ((e.target as Element | null)?.closest?.('.pr-topo__controls')) return;
  if (props.openDetailsOnContextmenu) emit('open-details');
}

/**
 * One entry per slot, drawn even when the edge has no `label` (empty string), so a slot
 * that the adapter omitted stays an addressable, visibly blank plate. Iterates the adapter's
 * slot tuple rather than `SLOTS` keys so the ids stay typed.
 */
const values = computed(() =>
  TOPOLOGY_SLOT_EDGE_IDS.flatMap((id) =>
    SLOTS[id].map(([x, y], i) => ({ id, x, y, key: `${id}-${i}`, text: label(id) ?? '' })),
  ),
);

/** DATA-20 plate text: `{n}%` from `peakPct`, else the `l2-hit` edge label. */
const peakText = computed(() =>
  l2PeakPct.value != null ? formatAsidePct(l2PeakPct.value) : label('l2-hit'),
);

/**
 * UI-49 in-box unit-utilization badges. Iterates the adapter's node tuple, not the model, so the
 * ids stay typed; a unit the model gives no value is skipped entirely — an `NA` badge stays blank
 * rather than drawing an empty `<text>` (the L2 plate's blank-plate rule is for a slot the export
 * already has).
 */
const plates = computed(() =>
  TOPOLOGY_PLATE_NODE_IDS.flatMap((node) => {
    const plate = props.model?.plates?.find((p) => p.node === node);
    const text = plate?.label;
    if (!text) return [];
    return PLATE_SLOTS[node].map(([x, y], i) => ({
      node,
      x,
      y,
      key: `plate-${node}-${i}`,
      text,
      /** Numeric percent behind `label` (PR-VM-028); absent on a hand-built label-only model. */
      value: plate.value,
    }));
  }),
);

/** One 对比基线 badge. The SVG paints ONLY the circle + arrow; `text` / `direction` live in the
 *  `<title>` and the hidden description (the SVG is `role="img"`, so its own `<title>` is not the
 *  surfaced alternative — the summary is) and in the hover popup. */
interface DiffBadge {
  /** `topo-diff-{node}-{slot}` / `topo-diff-l2-peak` — deliberately outside the `plate-` and
   *  `edge-` testid prefixes, which existing tests use to count the drawn values. */
  testid: string;
  /** Plate key or `peak` — the comparison this badge belongs to; stable across baseline switches. */
  sourceKey: string;
  /** Slot whose frame caps the circle's size. */
  node: TopologyPlateNodeId | 'peak';
  /** Circle centre x (the value's own centre — the badge sits BELOW it, horizontally centred). */
  x: number;
  /** Circle centre y (just under the value's ink). */
  y: number;
  /** Circle diameter in chrome units (shrunk inside shallow frames). */
  diameter: number;
  tone: DiffTone;
  text: string;
  direction: string;
  /** FULL arrow path in chrome units (shaft + head): up for `increase`, down for `decrease`. */
  arrow: string;
}

function makeBadge(
  sourceKey: string,
  testid: string,
  node: TopologyPlateNodeId | 'peak',
  valueCx: number,
  valueCy: number,
  diff: MetricDiff,
): DiffBadge {
  const { x: cx, y: badgeY, diameter: badgeD } = diffBadgeGeometry(node, valueCx, valueCy);
  const text = formatAsidePct(diff.magnitude);
  // Full arrow: a vertical shaft plus a two-stroke head joined at the tip. Both scale with the
  // circle (shaft half-length 0.23d, head half-width 0.2d) so a shrunk badge keeps its drawing.
  const shaft = 0.23 * badgeD;
  const head = 0.2 * badgeD;
  const arrow =
    diff.tone === 'increase'
      ? `M${cx} ${badgeY + shaft} L${cx} ${badgeY - shaft} M${cx - head} ${badgeY - 0.05} L${cx} ${badgeY - shaft} L${cx + head} ${badgeY - 0.05}`
      : `M${cx} ${badgeY - shaft} L${cx} ${badgeY + shaft} M${cx - head} ${badgeY + 0.05} L${cx} ${badgeY + shaft} L${cx + head} ${badgeY + 0.05}`;
  return {
    sourceKey,
    testid,
    node,
    x: cx,
    y: badgeY,
    diameter: badgeD,
    tone: diff.tone,
    text,
    direction: t(
      diff.tone === 'increase' ? 'diffIncreased' : 'diffDecreased',
      props.locale,
    ),
    arrow,
  };
}

/**
 * 对比基线, plate half (PR-MEMTOP-025): every in-box percentage that also exists in the baseline
 * model, diffed by `metricDiff` (delta = baseline − current; negative = increased = red up).
 * Only the adapter's numeric `value` is comparable — a label-only hand-built plate has no number
 * and paints no badge rather than diffing a formatted string.
 */
const plateDiffs = computed<DiffBadge[]>(() => {
  const baseline = props.baseline;
  if (!baseline?.plates?.length) return [];
  return plates.value.flatMap((p) => {
    const baselinePlate = baseline.plates?.find((bp) => bp.node === p.node);
    const diff = metricDiff(p.value, baselinePlate?.value);
    // metricDiff already drops missing/equal pairs; a delta that trims to `0` has no visible
    // badge either (the same rule SummaryCategoryList uses).
    if (!diff || asideRoundsToZero(diff.magnitude)) return [];
    return [
      makeBadge(
        p.key,
        p.key.replace(/^plate-/, 'topo-diff-'),
        p.node,
        p.x,
        p.y,
        diff,
      ),
    ];
  });
});

/**
 * 对比基线, L2 peak half (PR-MEMTOP-026): diffed only when BOTH sides carry the numeric
 * `peakPct`. The `l2-hit` fallback label is a string plate, not a comparable percentage, and is
 * never parsed.
 */
const peakDiff = computed<DiffBadge | null>(() => {
  const baselinePeak = props.baseline?.nodes.find((n) => n.id === 'l2')?.peakPct;
  const diff = metricDiff(l2PeakPct.value, baselinePeak);
  if (!diff || asideRoundsToZero(diff.magnitude)) return null;
  return makeBadge('peak', 'topo-diff-l2-peak', 'peak', L2_PEAK_SLOT[0], L2_PEAK_SLOT[1], diff);
});

/* ===== One unit control: title + value + badge =====
 * The words these boxes need are baked into the chrome image, so the control covers its box
 * (fill + border redrawn) and paints ONE reusable block: the word, then the value when the
 * model carries one, then the comparison badge when a diff exists. Row gaps are the confirmed
 * SIMT-next-to-VEC values (8.73 / 6.6 centres); the badge is its confirmed 4.7-unit circle
 * enlarged by one third (× 4/3). Every unit control is vertically centred in its box. */
const CONTROL_BADGE_D = (4.7 * 4) / 3;
const CONTROL_ROWS = {
  valueH: 6,
  /** Design row pitch for the in-box label / value stack. */
  titleToValue: 12,
  valueToBadge: 12,
  /** Keep every row (including a comparison badge) clear of the box border. */
  inset: 1.2,
} as const;

interface UnitControlConfig {
  id: UnitWordKey;
  node: TopologyPlateNodeId | 'peak';
  box: { x: number; y: number; w: number; h: number; rx: number; fill: string };
  center: boolean;
  /** Export word centre for a non-centred control. */
  wordCenterY: number;
  /** Static line between the word and the percent. */
  subtitle?: string;
}

/** "Data Cache" stays 2 units inside each side of the 52-wide UB SIMT box. */
const SUBTITLE_MAX_W = 48;

/** Outer VEC frame: the old SIMT column, the gap, and the green bar, as one box. */
const VEC_FRAME = { x: 353, y: 293, w: 68, h: 83, rx: 2, fill: 'rgb(54,193,141)' } as const;
/** VEC word centre, in the band under the equal SIMT / SIMD boxes. */
const VEC_LABEL = { x: 387, y: 368 } as const;
const VEC_FRAME_WORD = UNIT_WORD_GLYPHS.vec_frame;
const vecFrameWordTransform = `translate(${VEC_LABEL.x - (VEC_FRAME_WORD.abs.x + VEC_FRAME_WORD.abs.w / 2)} ${VEC_LABEL.y - (VEC_FRAME_WORD.abs.y + VEC_FRAME_WORD.abs.h / 2)})`;

const INNER_FILL = 'rgba(255, 255, 255, 0.2)';

const UNIT_CONTROLS: UnitControlConfig[] = [
  { id: 'simt', node: 'simt', box: { x: 361, y: 302, w: 53, h: 27, rx: 2, fill: INNER_FILL }, center: true, wordCenterY: 315.5 },
  { id: 'vec', node: 'vec', box: { x: 361, y: 332, w: 53, h: 27, rx: 2, fill: INNER_FILL }, center: true, wordCenterY: 345.5 },
  // UB SIMT card: title, Data Cache, percent on the design's 12-unit row pitch.
  { id: 'aiv_scalar', node: 'aiv_scalar', box: { x: 256, y: 301, w: 52, h: 41, rx: 2, fill: 'rgb(132,163,248)' }, center: true, wordCenterY: 309.5, subtitle: 'Data Cache' },
  { id: 'cube', node: 'cube', box: { x: 322, y: 54, w: 32, h: 69, rx: 2, fill: 'rgb(54,193,141)' }, center: true, wordCenterY: 84.57 },
  { id: 'aic_scalar', node: 'aic_scalar', box: { x: 294, y: 167, w: 32, h: 22, rx: 2, fill: 'rgb(54,193,141)' }, center: true, wordCenterY: 176.0 },
  { id: 'aiv_scalar_unit', node: 'aiv_scalar_unit', box: { x: 294, y: 238, w: 32, h: 22, rx: 2, fill: 'rgb(54,193,141)' }, center: true, wordCenterY: 247.0 },
  { id: 'peak', node: 'peak', box: { x: 94, y: 16, w: 40, h: 391, rx: 2, fill: 'rgb(102,114,148)' }, center: true, wordCenterY: 204.5 },
];

function controlArrow(x: number, y: number, d: number, tone: DiffTone): string {
  const shaft = 0.23 * d;
  const head = 0.2 * d;
  return tone === 'increase'
    ? `M${x} ${y + shaft} L${x} ${y - shaft} M${x - head} ${y - 0.05} L${x} ${y - shaft} L${x + head} ${y - 0.05}`
    : `M${x} ${y - shaft} L${x} ${y + shaft} M${x - head} ${y + 0.05} L${x} ${y + shaft} L${x + head} ${y + 0.05}`;
}

const unitControls = computed(() =>
  UNIT_CONTROLS.map((cfg) => {
    const plate = cfg.node === 'peak' ? null : plates.value.find((p) => p.node === cfg.node);
    const text = cfg.node === 'peak' ? peakText.value : plate?.text;
    const diff = cfg.node === 'peak'
      ? peakDiff.value
      : plateDiffs.value.find((b) => b.node === cfg.node);
    const hasValue = !!text;
    const hasBadge = hasValue && !!diff;
    const word = UNIT_WORD_GLYPHS[cfg.id];
    const titleH = word.abs.h;
    const hasSubtitle = !!cfg.subtitle;
    const midH = CONTROL_ROWS.valueH;
    const rows = 1 + (hasSubtitle ? 1 : 0) + (hasValue ? 1 : 0) + (hasBadge ? 1 : 0);
    const firstH = titleH;
    const lastH = hasBadge ? CONTROL_BADGE_D : CONTROL_ROWS.valueH;
    // Fitted scalar boxes are shorter than three 12-unit rows; shrink the row pitch
    // only when the stack would cross the box border (badges stay inside every box).
    const available = Math.max(0, cfg.box.h - CONTROL_ROWS.inset * 2);
    const pitch = rows > 1
      ? Math.min(
          CONTROL_ROWS.titleToValue,
          (available - (firstH + lastH) / 2) / (rows - 1),
        )
      : CONTROL_ROWS.titleToValue;
    const midGap = pitch - titleH / 2 - midH / 2;
    const valueGap = hasSubtitle
      ? pitch - midH / 2 - CONTROL_ROWS.valueH / 2
      : pitch - titleH / 2 - CONTROL_ROWS.valueH / 2;
    const badgeGap = pitch - CONTROL_ROWS.valueH / 2 - CONTROL_BADGE_D / 2;
    const blockH =
      titleH +
      (hasSubtitle ? midGap + midH : 0) +
      (hasValue ? valueGap + CONTROL_ROWS.valueH : 0) +
      (hasBadge ? badgeGap + CONTROL_BADGE_D : 0);
    const top = cfg.center
      ? cfg.box.y + (cfg.box.h - blockH) / 2
      : cfg.wordCenterY - titleH / 2;
    const cx = cfg.box.x + cfg.box.w / 2;
    const titleY = top + titleH / 2;
    const subtitleY = titleY + pitch;
    const valueY = hasSubtitle
      ? subtitleY + (hasValue ? pitch : 0)
      : top + titleH + valueGap + CONTROL_ROWS.valueH / 2;
    const subtitleNatural = hasSubtitle ? subtitleWidth.value : 0;
    const subtitlePx = subtitleNatural > SUBTITLE_MAX_W
      ? (SUBTITLE_MAX_W / subtitleNatural) * UNIT_FONT_PX
      : UNIT_FONT_PX;
    const subtitleW = hasSubtitle
      ? (subtitleNatural > 0 ? subtitleNatural * (subtitlePx / UNIT_FONT_PX) : 40)
      : 0;
    const badgeY = valueY + pitch;
    const valueTestid = cfg.node === 'peak'
      ? (l2PeakPct.value != null ? 'node-l2-peak' : 'edge-l2-hit')
      : plate?.key;
    const valueKey = cfg.node === 'peak' ? 'peak' : plate?.key ?? '';
    // The hover column exists when the block has a value AND at least one
    // comparison row can answer — NOT only when row 0 paints a badge: a
    // zero-delta primary row hides the badge but row 1's comparison must stay
    // reachable (PR-MEMTOP-029). ONE column over the painted block (title word
    // → value → badge, plus the gaps between them): a single element cannot
    // fire pointerleave/enter while the pointer travels inside the column, so
    // the popup never flickers between its parts. It is deliberately NOT the
    // whole control cover — the cover and the box's empty area stay
    // click-through for the heat unit under them (PR-MEMTOP-021). Width comes
    // from the widest row; jsdom / first paint fall back to a nominal width.
    const hasTip = hasValue && plateTipRows(valueKey) != null;
    const hitTestid = cfg.node === 'peak' ? 'topo-hit-l2-peak' : valueKey.replace(/^plate-/, 'topo-hit-');
    const paintedPx = fitted.value[valueKey] ?? UNIT_FONT_PX;
    const naturalW = measuredValueWidths.value[valueKey] ?? 0;
    const valueW = naturalW > 0 ? naturalW * (paintedPx / UNIT_FONT_PX) : FALLBACK_VALUE_W;
    const blockW =
      Math.max(word.abs.w, valueW, subtitleW, hasBadge ? CONTROL_BADGE_D : 0) + 4;
    const blockTop = Math.min(
      titleY - word.abs.h / 2,
      valueY - CONTROL_ROWS.valueH / 2,
      ...(hasBadge ? [badgeY - CONTROL_BADGE_D / 2] : []),
    );
    const blockBottom = Math.max(
      titleY + word.abs.h / 2,
      valueY + CONTROL_ROWS.valueH / 2,
      ...(hasBadge ? [badgeY + CONTROL_BADGE_D / 2] : []),
    );
    return {
      ...cfg,
      cx,
      titleH,
      titleY,
      /** Move the export glyph so its ink centre lands on the control's title centre. */
      wordTransform: `translate(${cx - (word.abs.x + word.abs.w / 2)} ${titleY - (word.abs.y + word.abs.h / 2)})`,
      word,
      subtitle: cfg.subtitle ?? null,
      subtitleY,
      subtitleFontPx: hasSubtitle && subtitlePx < UNIT_FONT_PX ? subtitlePx : null,
      value: hasValue
        ? { x: cx, y: valueY, text: text ?? '', key: valueKey, testid: valueTestid }
        : null,
      badge: hasBadge && diff
        ? {
            x: cx,
            y: badgeY,
            d: CONTROL_BADGE_D,
            arrow: controlArrow(cx, badgeY, CONTROL_BADGE_D, diff.tone),
            tone: diff.tone,
            text: diff.text,
            direction: diff.direction,
            sourceKey: diff.sourceKey,
            testid: diff.testid,
          }
        : null,
      hit: hasTip
        ? {
            x: cx - blockW / 2,
            y: blockTop,
            w: blockW,
            h: blockBottom - blockTop,
            sourceKey: diff?.sourceKey ?? valueKey,
            testid: diff ? diff.testid.replace(/^topo-diff-/, 'topo-hit-') : hitTestid,
          }
        : null,
    };
  }),
);


/* ===== Comparison hover popup (对比基线) =====
 * Row 0 paints the inline badge (no numbers on the SVG); hovering the block's
 * ONE hover column (an invisible rect over the title word + percentage value +
 * badge + the gaps between them) lists the current percentage + every
 * comparison row's own percentage and delta, so a single baseline shows its
 * values too. */

const compareTip = ref<{ entries: BaselineTipRow[]; x: number; y: number } | null>(null);
const TIP_MAX_W = 300;

/** Fixed-position popup beside the pointer, flipping to stay inside the viewport. */
const compareTipStyle = computed(() => {
  const tip = compareTip.value;
  if (!tip) return {};
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const toRight = tip.x + 12 + TIP_MAX_W <= vw;
  const below = tip.y < vh / 2;
  return {
    left: toRight ? `${tip.x + 12}px` : 'auto',
    right: toRight ? 'auto' : `${vw - tip.x + 12}px`,
    top: below ? `${tip.y + 12}px` : 'auto',
    bottom: below ? 'auto' : `${vh - tip.y + 12}px`,
  };
});

/** `plate-{node}-{slot}` → node; `peak` → null (the L2 peak). */
function plateNodeOf(sourceKey: string): TopologyPlateNodeId | null {
  if (!sourceKey.startsWith('plate-')) return null;
  const node = sourceKey.slice('plate-'.length).replace(/-\d+$/, '');
  return (TOPOLOGY_PLATE_NODE_IDS as readonly string[]).includes(node)
    ? (node as TopologyPlateNodeId)
    : null;
}

function plateTipRows(sourceKey: string): BaselineTipRow[] | null {
  const rows = (props.baselineRows ?? []).filter((r) => r.model);
  if (rows.length === 0) return null;
  const node = plateNodeOf(sourceKey);
  const current = node == null
    ? (sourceKey === 'peak' ? l2PeakPct.value : undefined)
    : plates.value.find((p) => p.key === sourceKey)?.value;
  if (current == null) return null;
  const entries: BaselineTipRow[] = [
    { label: t('compareCurrent', props.locale), value: formatAsidePct(current) },
  ];
  for (const row of rows) {
    const value = node == null
      ? row.model.nodes.find((n) => n.id === 'l2')?.peakPct
      : row.model.plates?.find((p) => p.node === node)?.value;
    if (value == null) continue;
    const diff = metricDiff(current, value);
    const show = diff != null && !asideRoundsToZero(diff.magnitude);
    entries.push({
      label: row.label,
      value: formatAsidePct(value),
      tone: show ? diff.tone : undefined,
      direction: show && diff
        ? t(diff.tone === 'increase' ? 'diffIncreased' : 'diffDecreased', props.locale)
        : undefined,
      delta: show ? formatAsidePct(diff.magnitude) : undefined,
    });
  }
  return entries.length > 1 ? entries : null;
}

function openPlateTip(e: PointerEvent, sourceKey: string) {
  const entries = plateTipRows(sourceKey);
  if (!entries) return;
  compareTip.value = { entries, x: e.clientX, y: e.clientY };
}
function movePlateTip(e: PointerEvent) {
  if (compareTip.value) compareTip.value = { ...compareTip.value, x: e.clientX, y: e.clientY };
}
function closePlateTip() {
  compareTip.value = null;
}

// A teleported FIXED popup does not follow its pointer target or the diagram:
// an aside scroll (stacked) or a wheel zoom (fullscreen) leaves the box pinned
// over unrelated content. Close it on the USER's own wheel gesture (capture
// catches the aside body's scroll and the diagram's zoom, neither of which
// bubble) and on resize, dropping both when the popup hides. NOT on `scroll`:
// scrolling a value into view dispatches its scroll event after the pointer
// enters, which killed a hover the browser had just opened (PR-E2E-025).
watch(compareTip, (tip) => {
  if (tip) {
    window.addEventListener('wheel', closePlateTip, { capture: true, passive: true });
    window.addEventListener('resize', closePlateTip);
  } else {
    window.removeEventListener('wheel', closePlateTip, true);
    window.removeEventListener('resize', closePlateTip);
  }
});
onBeforeUnmount(() => {
  window.removeEventListener('wheel', closePlateTip, true);
  window.removeEventListener('resize', closePlateTip);
});

/** `v-if="show"` mounts the root after setup — bind theme when the panel appears. */
watch(
  rootEl,
  (el) => {
    themeAttrObserver?.disconnect();
    themeAttrObserver = null;
    if (!el) {
      chromeLoadGen += 1;
      chromeHref.value = chromeUrl;
      isLight.value = false;
      eraseFill.value = 'rgb(45,45,45)';
      aivEraseFill.value = 'rgb(53,53,53)';
      return;
    }
    void syncChromeTheme();
    const root = el.closest('.pr-root');
    if (!root) return;
    themeAttrObserver = new MutationObserver(() => {
      void syncChromeTheme();
    });
    themeAttrObserver.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
  },
  { flush: 'post' },
);

onBeforeUnmount(() => {
  themeAttrObserver?.disconnect();
  themeAttrObserver = null;
  chromeLoadGen += 1;
});

/** Unique per instance: the panel renders twice at once (stacked + fullscreen overlay). */
const summaryId = useId();

/**
 * Accessible text alternative (PR-MEMTOP-011). `role="img"` exposes the diagram as a single
 * image, so its `<text>` values never reach the a11y tree on their own. This spells out the
 * same slots as `from → to: value`, read from the model — so it lists exactly what the diagram
 * draws: blank slots and slotless edges stay out.
 */
const summary = computed(() => {
  const names = new Map((props.model?.nodes ?? []).map((n) => [n.id, n.label]));
  const diffs = new Map(plateDiffs.value.map((d) => [d.sourceKey, d]));
  const parts: string[] = [];
  if (peakText.value) {
    parts.push(
      `${names.get('l2') ?? 'L2'}: ${peakText.value}${peakDiff.value ? ` (${peakDiff.value.direction} ${peakDiff.value.text})` : ''}`,
    );
  }
  const seen = new Set<string>();
  for (const v of values.value) {
    if (!v.text || seen.has(v.id)) continue;
    seen.add(v.id);
    const edge = props.model?.edges.find((e) => e.id === v.id);
    const from = (edge && names.get(edge.from)) ?? edge?.from ?? '';
    const to = (edge && names.get(edge.to)) ?? edge?.to ?? '';
    parts.push(from && to ? `${from} → ${to}: ${v.text}` : v.text);
  }
  // UI-49 in-box badges: one entry per plated unit (AIV × 2 chrome has one slot each).
  for (const p of plates.value) {
    if (seen.has(p.node)) continue;
    seen.add(p.node);
    const diff = diffs.get(p.key);
    parts.push(
      `${names.get(p.node) ?? p.node}: ${p.text}${diff ? ` (${diff.direction} ${diff.text})` : ''}`,
    );
  }
  return parts.join('; ');
});

/**
 * Measurement twin: an unpainted `<text>` carrying the same class, so `getComputedTextLength`
 * reports the label's natural width in chrome units (the viewBox is 448×423 px at 1:1).
 * jsdom has no SVG text metrics — the fit then stays at the base size.
 */
const measureTwin = ref<SVGTextElement | null>(null);
/** In-box plate and percentage text is 8px, not the edge twin's 6.3px. */
const measurePctTwin = ref<SVGTextElement | null>(null);

/** Per-slot type size, set only where a value outgrows its slot (PR-MEMTOP-010). */
const fitted = ref<Record<string, number>>({});

/** Natural width of each plate / peak value at the base type size — the compared
 *  block's hover column (PR-MEMTOP-029) spans the widest of its rows. Empty in
 *  jsdom (no SVG text metrics), where the column falls back to a nominal width. */
const measuredValueWidths = ref<Record<string, number>>({});
/** Natural width of the UB SIMT subtitle at the base type size. 0 until measured. */
const subtitleWidth = ref(0);

/** jsdom / first paint have no text metrics yet: keep the hover column wide
 *  enough for a typical `000.00%` readout. */
const FALLBACK_VALUE_W = 24;

watchEffect(() => {
  const edgeEl = measureTwin.value;
  const pctEl = measurePctTwin.value;
  const next: Record<string, number> = {};
  const widths: Record<string, number> = {};
  const measureWith = (el: SVGTextElement) => (text: string): number => {
    if (!text) return 0;
    el.textContent = text;
    return el.getComputedTextLength();
  };
  if (edgeEl && typeof edgeEl.getComputedTextLength === 'function') {
    const measure = measureWith(edgeEl);
    for (const v of values.value) {
      const px = fitFontSize(measure(v.text), v.id);
      if (px < BASE_FONT_PX) next[v.key] = px;
    }
  }
  if (pctEl && typeof pctEl.getComputedTextLength === 'function') {
    const measure = measureWith(pctEl);
    // In-box badges get their own, tighter wall table — they sit inside a box, not a corridor.
    for (const p of plates.value) {
      const w = measure(p.text);
      widths[p.key] = w;
      const px = fitFontSize(w, p.node, UNIT_FONT_PX, PLATE_MAX_W);
      if (px < UNIT_FONT_PX) next[p.key] = px;
    }
    const peak = measure(peakText.value ?? '');
    widths.peak = peak;
    const peakPx = fitFontSize(peak, 'l2-peak', UNIT_FONT_PX);
    if (peakPx < UNIT_FONT_PX) next.peak = peakPx;
    const subtitle = UNIT_CONTROLS.find((c) => c.subtitle)?.subtitle ?? '';
    subtitleWidth.value = measure(subtitle);
  }
  fitted.value = next;
  measuredValueWidths.value = widths;
});

function fitStyle(key: string): { fontSize: string } | undefined {
  const px = fitted.value[key];
  return px != null ? { fontSize: `${px}px` } : undefined;
}


/** Bar state. Per panel instance — the stacked aside and the root overlay each keep their own
 *  zoom, so covering the report (a re-mount) starts the fullscreen diagram at 100%. */
const viewport = ref<HTMLElement | null>(null);
/** The ladder stop the bar has committed to: the readout, and the ends it disables (PR-MEMTOP-015).
 *  It moves on the click, not over the tween, so a step is one ladder stop per click whatever the
 *  frame rate — and every instance of the bar agrees with what the user asked for. */
const zoom = ref(100);
/** The scale actually **painted**: `zoom` at rest, an in-flight value during a step (PR-MEMTOP-019).
 *  The stage is sized from this one, and so is everything read off the laid-out box. */
const paintedZoom = ref(100);
const zoomPct = computed(() => `${Math.round(zoom.value)}%`);
const zoomMin = ZOOM_MIN;
const zoomMax = ZOOM_MAX;

/** Only a diagram larger than its own box has anywhere to scroll to (PR-MEMTOP-013). Read off the
 *  *painted* scale, so the box is a scroll container exactly while the drawing overflows it: a step
 *  down to the fit hands the box back to the fitted rule on the frame it lands. */
const pannable = computed(() => paintedZoom.value > 100);

/** True for the length of a ladder step. The browser tests' settle hook, the way `ReportLayout`'s
 *  `data-aside-track-animating` is one for the aside track — a probe of the fitted geometry is only
 *  the committed one once the step has landed (PR-MEMTOP-019). */
const zoomAnimating = ref(false);

/** Drag the zoomed diagram (PR-MEMTOP-017). The box is already the scroll container, so a drag
 *  only writes `scrollLeft` / `scrollTop` — 1:1 with the pointer, no transform and no second copy
 *  of the offset, so the drag and the scrollbars cannot disagree. */
const dragging = ref(false);
let dragFrom = { x: 0, y: 0, left: 0, top: 0 };

/** §11.2.3.2 unit press (PR-MEMTOP-021/023): the unit box a primary press landed on, kept so
 *  `endPan` can tell a click from a drag. Past the fit the press captures the pointer
 *  (PR-MEMTOP-017), which retargets `pointerup` — and so the browser's `click` — to the viewport,
 *  where the box's own handler never runs. */
let unitPress: { id: MemoryHeatmapUnitId; x: number; y: number } | null = null;
/** Latched once the press travels past the slop, so a drag that returns to its origin is still a pan. */
let unitPressMoved = false;
/** A primary press that moves less than this on a unit box is that unit's selection, not a pan. */
const UNIT_CLICK_SLOP = 4;

/** The §11.2.3.2 hit box under a pointer event, when the six are selectable (PR-MEMTOP-021). */
function unitUnder(e: PointerEvent): { id: MemoryHeatmapUnitId; x: number; y: number } | null {
  if (!props.selectableUnits) return null;
  const hit = (e.target as Element | null)?.closest?.('[data-testid^="memory-unit-"]');
  const id = hit?.getAttribute('data-testid')?.slice('memory-unit-'.length);
  if (id == null || !(id in MEMORY_UNIT_BOXES)) return null;
  return { id: id as MemoryHeatmapUnitId, x: e.clientX, y: e.clientY };
}

/** A press that lands on the platform's own scrollbar must not start a pan: the thumb's press is
 *  reported on the box too, and driving `scrollLeft` from `clientX` alongside it would fight it.
 *  A **classic** bar sits in the band between the client box and the border box, so the check is
 *  measured from the border box — *not* from `offsetX`, which Chromium reports against the
 *  **content**, i.e. it walks with the pan and reads as a scrollbar once the diagram is scrolled
 *  right. Modern overlay bars are drawn over the drawing and cannot be told apart from it there;
 *  a press on one pans, and the drag's `grab` affordance is the same anywhere in the box. A box
 *  with no layout has no bars at all, so it skips the check rather than refusing every drag.
 *
 *  ponytail: mouse and pen only, on purpose. A touch drag is left to the platform — Chromium
 *  starts its own touch scroll and cancels this gesture (`pointercancel` in the template), which
 *  is the same pan without a `touch-action: none` that would disable pinch and native touch
 *  scrolling for everyone else. If touch ever needs the diagram's own 1:1 feel, that is the knob.
 *  `onPanStart` refuses touch outright so that stays true: a finger also reports `button === 0`,
 *  and capturing it here is a documented way to delay the `pointercancel` the handover rides on. */
function pressedScrollbar(el: HTMLElement, e: PointerEvent): boolean {
  if (el.clientWidth <= 0) return false;
  const box = el.getBoundingClientRect();
  return e.clientX - box.left >= el.clientWidth || e.clientY - box.top >= el.clientHeight;
}

function onPanStart(e: PointerEvent) {
  const el = viewport.value;
  // Recorded before the early returns below: the press is the selection's, whether or not there is
  // anywhere to pan (at the fit nothing is captured and the box's own `click` emits it).
  unitPress = unitUnder(e);
  unitPressMoved = false;
  // A finger reports `button === 0` too, and capturing it would delay the platform's takeover.
  if (e.pointerType === 'touch' || !el || !pannable.value || e.button !== 0) return;
  // A transparent custom scrollbar track lets the press fall through to the diagram: still
  // cancel the default text selection, or its autoscroll moves the box the thumb should own.
  if (pressedScrollbar(el, e)) {
    e.preventDefault();
    return;
  }
  // The chrome is an `<image>` and its values are `<text>`: without this a drag starts the
  // platform's own image drag / text selection, which outlives the pointer.
  e.preventDefault();
  dragging.value = true;
  dragFrom = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop };
  el.setPointerCapture?.(e.pointerId);
}

function onPanMove(e: PointerEvent) {
  const el = viewport.value;
  if (!el || !dragging.value) return;
  // A trusted move with no buttons held means a lost pointerup — recover instead of panning on.
  if (e.isTrusted && e.buttons === 0) {
    endPan();
    return;
  }
  // Latch the travel, not just the release point: a press that dragged away and came back is a pan
  // (PR-MEMTOP-023), so the selection cannot be decided from the final position alone.
  if (unitPress && !unitPressMoved) {
    unitPressMoved =
      Math.abs(e.clientX - unitPress.x) > UNIT_CLICK_SLOP ||
      Math.abs(e.clientY - unitPress.y) > UNIT_CLICK_SLOP;
  }
  el.scrollLeft = dragFrom.left - (e.clientX - dragFrom.x);
  el.scrollTop = dragFrom.top - (e.clientY - dragFrom.y);
  // A drag during a ladder step owns the offset (PR-MEMTOP-019): the placement stands down while
  // `dragging` (below), and the anchor is re-read here so the flight's remaining frames hold what
  // the pointer just put under the middle instead of yanking the diagram back to the middle the
  // step started with — the two gestures meeting would otherwise rubber-band every frame.
  if (zoomAnimating.value) stepAnchor = centerFraction(el);
}

function endPan(e?: PointerEvent) {
  const wasDragging = dragging.value;
  dragging.value = false;
  const press = unitPress;
  const moved = unitPressMoved;
  unitPress = null;
  unitPressMoved = false;
  // §11.2.3.2 (PR-MEMTOP-023): only a captured press needs this — its `click` lands on the
  // viewport, not the box — and only a press that barely moved is a selection rather than a pan.
  // `pointercancel` is not a selection either.
  if (!wasDragging || !press || moved || e?.type !== 'pointerup') return;
  if (Math.abs(e.clientX - press.x) > UNIT_CLICK_SLOP) return;
  if (Math.abs(e.clientY - press.y) > UNIT_CLICK_SLOP) return;
  emit('open-memory-unit', press.id);
}

/** Back to the scroll origin, so a diagram that was panned while zoomed in returns to its
 *  top-left corner rather than to an offset it can no longer show. */
function resetPan() {
  if (viewport.value) {
    viewport.value.scrollTop = 0;
    viewport.value.scrollLeft = 0;
  }
}

/** Scroll placement for a zoom step: content fraction + the viewport offset that fraction must
 *  stay under (box middle for bar clicks, pointer for wheel/pinch — PR-MEMTOP-018 / 020). */
type ZoomAnchor = { x: number; y: number; ox: number; oy: number };

/** The middle of the box as a fraction of what it can scroll (PR-MEMTOP-018), so a zoom step can
 *  put the same part of the drawing back under it.
 *
 *  Both halves come from the box's own scroll geometry, so there is no second copy of the stage's
 *  size or its offset to keep in step with the CSS: `scrollLeft` and `scrollWidth` already describe
 *  the content the bars move. Reading it as a fraction of the *scrollable* extent is also what makes
 *  it survive the stage being centred while it fits (`margin-inline: auto`), where `scrollWidth` is
 *  still the box's own width and the middle is exactly half of it. */
function centerFraction(el: HTMLElement): ZoomAnchor | null {
  // jsdom has no layout: no box means no middle to keep, and no extent to divide by.
  if (el.clientWidth <= 0 || el.clientHeight <= 0 || el.scrollWidth <= 0 || el.scrollHeight <= 0) {
    return null;
  }
  const ox = el.clientWidth / 2;
  const oy = el.clientHeight / 2;
  return {
    x: (el.scrollLeft + ox) / el.scrollWidth,
    y: (el.scrollTop + oy) / el.scrollHeight,
    ox,
    oy,
  };
}

/** Content under the pointer, kept under the same viewport pixel after the step (PR-MEMTOP-020).
 *  Must not reuse the bar's "middle of box" placement — that would yank the point to centre. */
function pointerAnchor(
  el: HTMLElement,
  clientX: number,
  clientY: number,
): ZoomAnchor | null {
  if (el.clientWidth <= 0 || el.clientHeight <= 0 || el.scrollWidth <= 0 || el.scrollHeight <= 0) {
    return null;
  }
  const box = el.getBoundingClientRect();
  const ox = clientX - box.left;
  const oy = clientY - box.top;
  return {
    x: (el.scrollLeft + ox) / el.scrollWidth,
    y: (el.scrollTop + oy) / el.scrollHeight,
    ox,
    oy,
  };
}

/** The anchor a running step holds on to: measured when the step began, re-applied on every frame.
 *  It is a property of the scale that was on screen then, so it is *kept* rather than derived — the
 *  placement it drives needs the incoming scale's own `scrollWidth`, a frame at a time. */
let stepAnchor: ZoomAnchor | null = null;
let cancelZoomAnim: (() => void) | null = null;

function stopZoomAnim() {
  cancelZoomAnim?.();
  cancelZoomAnim = null;
  zoomAnimating.value = false;
}

function stepZoom(dir: 1 | -1) {
  setZoom(nextZoom(zoom.value, dir));
}

/** A ladder step or continuous wheel/pinch target, tweened with the project's own motion
 *  (PR-MEMTOP-019): `animateProgress`, the same ease-in-out cubic as the timeline's zoom-to-fit,
 *  at `ZOOM_TWEEN_MS` — and, like it, instant when the platform asks for reduced motion. The
 *  committed stop still moves on the click / wheel tick; only the painted scale travels to it, so
 *  asking for 500% four times in quick succession is still four stops.
 *
 *  Mid-step, a new step cancels this one and takes a fresh measurement off whatever is painted, so
 *  a re-click / re-wheel grows the drawing from where it currently is rather than from where it was
 *  aimed.
 *
 *  `anchor` — omit to keep the box middle (bar clicks); pass a pointer anchor for wheel/pinch
 *  (PR-MEMTOP-020); pass `null` when there is no layout to measure. */
function setZoom(target: number, anchor?: ZoomAnchor | null) {
  const el = viewport.value;
  const from = paintedZoom.value;
  // Measured before the step, against the scale still on screen, and read back on every frame.
  stepAnchor = anchor !== undefined ? anchor : el ? centerFraction(el) : null;
  zoom.value = target;
  stopZoomAnim();
  if (from === target) {
    // Already there (适应窗口 on a fitted diagram): land it without a tween.
    stepAnchor = null;
    if (paintedZoom.value <= 100) resetPan();
    return;
  }
  zoomAnimating.value = true;
  cancelZoomAnim = animateProgress({
    from,
    to: target,
    durationMs: ZOOM_TWEEN_MS,
    onUpdate: (next) => {
      paintedZoom.value = next;
    },
    onDone: () => {
      cancelZoomAnim = null;
      zoomAnimating.value = false;
    },
  });
}

/**
 * Wheel / trackpad on the diagram (PR-MEMTOP-020). Pinches report as `wheel` + `ctrlKey`. Fine
 * trackpad-pinch ticks apply a **continuous** scale immediately (fingers stay in sync). Mouse-wheel
 * notches step the same **1.5× ladder** as the bar +/− controls and tween with `animateProgress`
 * (PR-MEMTOP-019). Two-finger / Shift horizontal pans when past the fit. Plain vertical wheel zooms
 * whenever `wheelGestures` is on (fullscreen — #185); otherwise unmodified vertical wheel bubbles
 * so the aside column can scroll.
 */
function onViewportWheel(e: WheelEvent) {
  const el = viewport.value;
  if (!el) return;

  const pinchOrMod = e.ctrlKey || e.metaKey;
  const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY);

  // Trackpad two-finger X, or Shift+wheel → horizontal pan when the drawing overflows.
  if ((horizontal || e.shiftKey) && pannable.value && !pinchOrMod) {
    e.preventDefault();
    el.scrollLeft += horizontal ? e.deltaX : e.deltaY;
    if (zoomAnimating.value) stepAnchor = centerFraction(el);
    return;
  }

  // Pinch / Ctrl/Cmd+wheel always zooms. Plain vertical zooms in fullscreen (`wheelGestures`)
  // even past the fit (#185); otherwise let the event bubble so the aside column can scroll.
  const wantZoom = pinchOrMod || props.wheelGestures;
  if (!wantZoom) return;

  e.preventDefault();
  let dy = e.deltaY;
  if (e.deltaMode === 1) dy *= 16;
  else if (e.deltaMode === 2) dy *= el.clientHeight || 400;

  const anchor = pointerAnchor(el, e.clientX, e.clientY);
  // Fine pixel deltas are trackpad pinch — continuous scale, paint now.
  if (Math.abs(dy) < ZOOM_WHEEL_TWEEN_MIN_DELTA) {
    const from = paintedZoom.value;
    const next = continuousZoomFromDelta(from, dy);
    if (next === from) return;
    stopZoomAnim();
    stepAnchor = anchor;
    zoom.value = next;
    paintedZoom.value = next;
    return;
  }

  // Notch-sized ticks (mouse wheel): one 1.5× ladder stop per notch, same as +/−.
  const next = nextZoom(zoom.value, dy < 0 ? 1 : -1);
  if (next === zoom.value) return;
  setZoom(next, anchor);
}

/** The offset `placeZoomStep` wrote last, so its own scroll events can be told apart from a user's:
 *  the placement writes `scrollLeft` / `scrollTop` too, and every one of those writes raises a
 *  `scroll` event that is not a pan (PR-MEMTOP-019). */
let lastPlacement = { left: 0, top: 0 };

/** Put the held content point back under its viewport offset at the scale now painted
 *  (PR-MEMTOP-018 middle / PR-MEMTOP-020 pointer). Runs **after** the render that carries the new
 *  `--pr-topo-zoom`, because it is the stage's new `scrollWidth` / `scrollHeight` that the
 *  placement is read from — hence a `flush: 'post'` watch rather than a derived value. */
function placeZoomStep() {
  // A live drag owns the offset (PR-MEMTOP-019): its writes and these are the same two properties,
  // so placing on a frame underneath the pointer would rubber-band the diagram back to the anchor
  // mid-gesture. The drag re-anchors the step as it moves (`onPanMove`), so the frames after it
  // ends carry on from where the pointer left the drawing rather than from where the step aimed.
  if (dragging.value) return;
  // Landed at or below the fit: the box stops being scrollable there (`pannable`), so there is no
  // fraction left to keep and the offset goes home instead of resting at a corner the box can no
  // longer show (PR-MEMTOP-015). Mid-step the anchor still holds — only the landing frame resets.
  if (zoom.value <= 100 && paintedZoom.value <= 100) {
    resetPan();
    return;
  }
  const el = viewport.value;
  if (!el || !stepAnchor) return;
  // `ox`/`oy` are the viewport pixels the content fraction must stay under — box middle for bar
  // steps, cursor offset for wheel/pinch. Using `clientWidth/2` for a pointer fraction would yank
  // the zoom point to centre.
  el.scrollLeft = stepAnchor.x * el.scrollWidth - stepAnchor.ox;
  el.scrollTop = stepAnchor.y * el.scrollHeight - stepAnchor.oy;
  lastPlacement = { left: el.scrollLeft, top: el.scrollTop };
}

/** The box was scrolled by something that is not the placement — a wheel, a classic thumb, a
 *  keyboard scroll — while a step is in flight. Those write the same two properties a drag does, so
 *  the next painted frame would yank them back to the step's own anchor: the rubber-band the drag
 *  path closed, for the other writers of `scrollLeft` / `scrollTop`. Re-reading the anchor holds
 *  what the user just put under the middle for the rest of the flight instead. The placement's own
 *  writes are recognised by `lastPlacement` and ignored, so this cannot fight the tween either. */
function onViewportScroll() {
  const el = viewport.value;
  if (!el || !zoomAnimating.value) return;
  if (el.scrollLeft === lastPlacement.left && el.scrollTop === lastPlacement.top) return;
  stepAnchor = centerFraction(el);
}

watch(
  paintedZoom,
  () => {
    placeZoomStep();
    // The anchor is only owed to a step in flight: once the painted scale *is* the committed one
    // this placement was its last, and the next step takes its own measurement.
    if (paintedZoom.value === zoom.value) stepAnchor = null;
  },
  { flush: 'post' },
);

/** **适应窗口** — back to the fitted scale, and back to the scroll origin so a diagram that was
 *  panned while zoomed in returns to its top-left corner rather than to a stale offset. */
function fitZoom() {
  setZoom(100);
}

onBeforeUnmount(stopZoomAnim);
</script>

<template>
  <div
    v-if="show"
    ref="rootEl"
    class="pr-topo"
    :style="{ '--pr-topo-zoom': paintedZoom / 100 }"
    data-testid="memory-topology-panel"
    :data-topo-zoom-animating="zoomAnimating ? 'true' : 'false'"
    @contextmenu="onContextMenu"
  >
    <div class="pr-topo__frame">
      <div
        ref="viewport"
        class="pr-topo__viewport"
        :class="{
          'pr-topo__viewport--pannable': pannable,
          'pr-topo__viewport--dragging': dragging,
        }"
        data-testid="topology-viewport"
        @pointerdown="onPanStart"
        @pointermove="onPanMove"
        @pointerup="endPan"
        @pointercancel="endPan"
        @scroll="onViewportScroll"
        @wheel="onViewportWheel"
      >
        <div class="pr-topo__stage">
          <svg
            class="pr-topo__svg"
            viewBox="16 16 416 391"
            role="img"
            :aria-label="t('memoryTopology', locale)"
            :aria-describedby="chromeFailed ? undefined : summaryId"
          >
            <image
              :href="chromeHref"
              x="0"
              y="0"
              width="448"
              height="423"
              @error="onChromeError"
            />

            <template v-if="!chromeFailed">
              <!-- §11.2.3.2 clickable units (PR-MEMTOP-021 / PR-MEMTOP-022): transparent hit boxes
                 over the chrome's own unit containers. Hover tints; the unit the heat panel is
                 showing keeps the selected tint, so diagram and tab strip read as one selection.
                 Drawn before the values so the box tint never covers a `GB/s` plate. -->
              <template v-if="selectableUnits">
                <rect
                  v-for="u in unitBoxes"
                  :key="`unit-hit-${u.id}`"
                  class="pr-topo__unit"
                  :class="{ 'pr-topo__unit--on': u.id === selectedUnit }"
                  :x="u.x"
                  :y="u.y"
                  :width="u.width"
                  :height="u.height"
                  :data-testid="`memory-unit-${u.id}`"
                  @click="emit('open-memory-unit', u.id)"
                />
                <!-- Keep the baked unit words white above the hover/selected tint. -->
                <g
                  class="pr-topo__unit-ink"
                  aria-hidden="true"
                >
                  <path
                    v-for="u in unitBoxes"
                    :key="`unit-ink-${u.id}`"
                    :d="MEMORY_UNIT_LABEL_GLYPHS[u.id].d"
                    fill="rgb(255,255,255)"
                    fill-rule="nonzero"
                  />
                </g>
              </template>

              <!-- L2 node anchor: the chrome paints the pillar, this keeps the node addressable. -->
              <rect
                data-testid="node-l2"
                class="pr-topo__l2"
                x="94"
                y="16"
                width="40"
                height="391"
              />

              <!-- VEC frame covers the export's SIMT column, the gap, and the green bar.
                 SIMT and SIMD are equal boxes inside it; the VEC word sits under them. -->
              <g
                class="pr-topo__unit-control"
                data-testid="vec-frame"
              >
                <rect
                  :x="VEC_FRAME.x"
                  :y="VEC_FRAME.y"
                  :width="VEC_FRAME.w"
                  :height="VEC_FRAME.h"
                  :rx="VEC_FRAME.rx"
                  :fill="VEC_FRAME.fill"
                />
                <rect
                  :x="VEC_FRAME.x + 0.5"
                  :y="VEC_FRAME.y + 0.5"
                  :width="VEC_FRAME.w - 1"
                  :height="VEC_FRAME.h - 1"
                  :rx="Math.max(0, VEC_FRAME.rx - 0.5)"
                  fill="none"
                  stroke="rgb(255, 255, 255)"
                  stroke-opacity="0.2"
                  stroke-width="1"
                />
              </g>

              <!-- ONE unit control, reused for every plated box (UI-49 + 对比基线): the export
                 word is covered and redrawn, then the value (when the model carries one) and the
                 comparison badge (when a diff exists) stack under it with fixed gaps. Three rows
                 with a badge, two with only a value, one with neither. Every box is vertically
                 centred.

                 The compared block carries ONE transparent hover column (PR-MEMTOP-029)
                 over its painted rows — title word, value, badge and the gaps between
                 them — so moving inside it never re-enters the target and the popup does
                 not flicker. The rest of the control stays click-through for the heat
                 unit underneath (PR-MEMTOP-021). -->
              <g
                v-for="c in unitControls"
                :key="c.id"
                class="pr-topo__unit-control"
                :data-testid="`unit-control-${c.id}`"
              >
                <rect
                  :x="c.box.x"
                  :y="c.box.y"
                  :width="c.box.w"
                  :height="c.box.h"
                  :rx="c.box.rx"
                  :fill="c.box.fill"
                />
                <rect
                  :x="c.box.x + 0.5"
                  :y="c.box.y + 0.5"
                  :width="c.box.w - 1"
                  :height="c.box.h - 1"
                  :rx="Math.max(0, c.box.rx - 0.5)"
                  fill="none"
                  stroke="rgb(255, 255, 255)"
                  stroke-opacity="0.2"
                  stroke-width="1"
                />
                <g
                  :transform="c.wordTransform"
                  :data-testid="`unit-title-${c.id}`"
                >
                  <path
                    :d="c.word.d"
                    :fill="c.word.fill"
                  />
                </g>
                <text
                  v-if="c.subtitle"
                  :x="c.cx"
                  :y="c.subtitleY"
                  text-anchor="middle"
                  dominant-baseline="middle"
                  class="pr-topo__pct"
                  :style="c.subtitleFontPx != null ? { fontSize: `${c.subtitleFontPx}px` } : undefined"
                  :data-testid="`unit-subtitle-${c.id}`"
                >{{ c.subtitle }}</text>
                <text
                  v-if="c.value"
                  :x="c.value.x"
                  :y="c.value.y"
                  text-anchor="middle"
                  dominant-baseline="middle"
                  class="pr-topo__pct"
                  :style="fitStyle(c.value.key)"
                  :data-testid="c.value.testid"
                >{{ c.value.text }}</text>
                <g
                  v-if="c.badge"
                  class="pr-topo__diff"
                  :class="`pr-topo__diff--${c.badge.tone}`"
                  :data-testid="c.badge.testid"
                >
                  <rect
                    class="pr-topo__diff-box"
                    :x="c.badge.x - c.badge.d / 2"
                    :y="c.badge.y - c.badge.d / 2"
                    :width="c.badge.d"
                    :height="c.badge.d"
                    :rx="c.badge.d / 2"
                  />
                  <path
                    class="pr-topo__diff-arrow"
                    :d="c.badge.arrow"
                    fill="none"
                    stroke-width="0.7"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </g>
                <!-- The compared block's ONE hover target: an invisible column over
                     the painted rows (PR-MEMTOP-029). Painted last so it catches the
                     pointer across the title/value/badge and the gaps between them. -->
                <rect
                  v-if="c.hit"
                  class="pr-topo__unit-hit"
                  :x="c.hit.x"
                  :y="c.hit.y"
                  :width="c.hit.w"
                  :height="c.hit.h"
                  fill="none"
                  :data-testid="c.hit.testid"
                  @pointerenter="c.hit && openPlateTip($event, c.hit.sourceKey)"
                  @pointermove="movePlateTip"
                  @pointerleave="closePlateTip"
                />
              </g>

              <g
                class="pr-topo__unit-control"
                :transform="vecFrameWordTransform"
                data-testid="unit-title-vec-frame"
              >
                <path
                  :d="VEC_FRAME_WORD.d"
                  :fill="VEC_FRAME_WORD.fill"
                />
              </g>

              <!-- Corridor arrows meet the inner SIMT / SIMD boxes (left edge x=361), not the
                 VEC frame. The export head's tip is local x=0.142, so tx=361.142 lands it on
                 that edge. The two blue UB↔SIMD links are redrawn inside the SIMD box
                 (y332–359); the chrome strokes they leave in the corridor are covered.
                 The group is pointer-transparent: these shapes overlap the UB heat-unit
                 hit box, which is painted underneath (PR-MEMTOP-021). -->
              <g
                class="pr-topo__unit-control"
                data-testid="vec-link-overlay"
              >
                <rect
                  data-testid="vec-link-erase-in"
                  x="316"
                  y="355.2"
                  width="37"
                  height="1.6"
                  :fill="aivEraseFill"
                />
                <rect
                  data-testid="vec-link-erase-out"
                  x="316"
                  y="364.7"
                  width="37"
                  height="6.8"
                  :fill="aivEraseFill"
                />
                <!-- Top SIMT↔SIMT link (y308): cover the gray chrome shaft, then redraw it
                 and both heads in the SIMD link blue. The cover starts at x309.2 so it
                 stays clear of the inner SIMT stroke (the stroke's outer edge is x308). -->
                <rect
                  data-testid="vec-link-simt-erase-ub"
                  x="309.2"
                  y="307.4"
                  width="6.8"
                  height="1.2"
                  fill="rgb(102,140,247)"
                />
                <rect
                  data-testid="vec-link-simt-erase-corridor"
                  x="316"
                  y="307.4"
                  width="37"
                  height="1.2"
                  :fill="aivEraseFill"
                />
                <path
                  data-testid="vec-link-simt-line"
                  d="M50 0L0 0"
                  stroke="rgb(57,121,249)"
                  stroke-linejoin="round"
                  stroke-width="1"
                  transform="matrix(-1,0,0,1,361,308)"
                />
                <path
                  data-testid="vec-link-simt-a-left"
                  d="M311.57 310.963L308.142 308.239C307.953 308.133 307.953 307.867 308.142 307.761L311.57 305.038C311.76 304.931 312 305.064 312 305.276L312 310.724C312 310.936 311.76 311.069 311.57 310.963Z"
                  fill="rgb(57,121,249)"
                />
                <path
                  data-testid="vec-link-simt-a"
                  d="M3.5703 5.9626L0.142423 3.2388C-0.0474744 3.1326 -0.0474744 2.86695 0.142423 2.76075L3.5703 0.037439C3.76019 -0.0687629 4 0.0635494 4 0.276223L4 5.72381C4 5.93622 3.76019 6.0688 3.5703 5.9626Z"
                  transform="matrix(-1,0,0,1,361.142,305)"
                  fill="rgb(57,121,249)"
                />
                <path
                  data-testid="vec-link-simt-b"
                  d="M3.5703 5.9626L0.142423 3.2388C-0.0474744 3.1326 -0.0474744 2.86695 0.142423 2.76075L3.5703 0.037439C3.76019 -0.0687629 4 0.0635494 4 0.276223L4 5.72381C4 5.93622 3.76019 6.0688 3.5703 5.9626Z"
                  transform="matrix(-1,0,0,1,361.142,318)"
                  fill="rgb(128,128,128)"
                />
                <path
                  data-testid="vec-link-simd-in"
                  d="M45 0L0 0"
                  stroke="rgb(57,121,249)"
                  stroke-linejoin="round"
                  stroke-width="1"
                  transform="matrix(-1,0,0,1,361,342)"
                />
                <path
                  data-testid="vec-link-simd-in-head"
                  d="M3.5703 5.9626L0.142423 3.2388C-0.0474744 3.1326 -0.0474744 2.86695 0.142423 2.76075L3.5703 0.037439C3.76019 -0.0687629 4 0.0635494 4 0.276223L4 5.72381C4 5.93622 3.76019 6.0688 3.5703 5.9626Z"
                  transform="matrix(-1,0,0,1,361.142,339)"
                  fill="rgb(57,121,249)"
                />
                <path
                  data-testid="vec-link-simd-out"
                  d="M361 354L320 354"
                  stroke="rgb(57,121,249)"
                  stroke-linejoin="round"
                  stroke-width="1"
                />
                <path
                  data-testid="vec-link-simd-out-head"
                  d="M319.57 370.963L316.142 368.239C315.953 368.133 315.953 367.867 316.142 367.761L319.57 365.038C319.76 364.931 320 365.064 320 365.276L320 370.724C320 370.936 319.76 371.069 319.57 370.963Z"
                  transform="translate(0 -14)"
                  fill="rgb(57,121,249)"
                />
              </g>
              <!-- AIC Scalar moved 2 down: erase the old export head under the new bottom border,
                 then redraw the SAME glyph with its tip on the new bottom border. -->
              <rect
                x="306.8"
                y="191"
                width="7.2"
                height="2.4"
                :fill="eraseFill"
              />
              <path
                class="pr-topo__edge-head"
                d="M3.7322 6.64897L0.148882 3.61163C-0.0496273 3.4932 -0.0496273 3.19697 0.148882 3.07854L3.7322 0.0417487C3.93071 -0.0766785 4.18139 0.0708648 4.18139 0.30802L4.18139 6.3827C4.18139 6.61955 3.93071 6.7674 3.7322 6.64897Z"
                transform="translate(0 2) matrix(0,1,1,0,307.027,189)"
                fill="rgb(128,128,128)"
              />
              <!-- AIV Scalar grew 5 up: the head coming into its top follows (same export glyph,
                 tip on the new top border); the taller box already covers the old head. -->
              <path
                class="pr-topo__edge-head"
                d="M3.5703 5.9626L0.142423 3.2388C-0.0474744 3.1326 -0.0474744 2.86695 0.142423 2.76075L3.5703 0.037439C3.76019 -0.0687629 4 0.0635494 4 0.276223L4 5.72381C4 5.93622 3.76019 6.0688 3.5703 5.9626Z"
                transform="translate(0 -5) matrix(0,-1,-1,-0,313.291,238.3)"
                fill="rgb(128,128,128)"
              />

              <text
                v-for="v in values"
                :key="v.key"
                :x="v.x"
                :y="v.y"
                text-anchor="middle"
                dominant-baseline="middle"
                class="pr-topo__edge"
                :style="fitStyle(v.key)"
                :data-testid="`edge-${v.key}`"
              >{{ v.text }}</text>

              <text
                ref="measureTwin"
                class="pr-topo__edge"
                x="-1000"
                y="-1000"
                opacity="0"
                aria-hidden="true"
              />
              <text
                ref="measurePctTwin"
                class="pr-topo__pct"
                x="-1000"
                y="-1000"
                opacity="0"
                aria-hidden="true"
              />
            </template>
          </svg>
        </div>
      </div>
    </div>

    <!-- Zoom / fullscreen (design: MemoryLoadAnalysisZoomFullscreen `缩放控件` + `放大全屏`).
         Frosted strip holds − / % / + / 定位; 全屏 is a sibling 28×28 chip. Shared wrapper
         covers the 8px gap so right-click there stays chrome (PR-MEMTOP-008c). -->
    <div
      v-if="!chromeFailed"
      class="pr-topo__controls"
    >
      <div
        class="pr-topo__bar"
        data-testid="topology-controls"
      >
        <button
          type="button"
          class="pr-topo__ctrl"
          data-testid="topology-zoom-out"
          :aria-label="t('zoomOut', locale)"
          :title="t('zoomOut', locale)"
          :disabled="zoom <= zoomMin"
          @click="stepZoom(-1)"
        >
          <!-- Design asset 496_52984 — filled rounded minus bar. -->
          <svg
            viewBox="0 0 14 14"
            width="14"
            height="14"
            aria-hidden="true"
          >
            <rect
              x="0.25"
              y="6.25"
              width="13.5"
              height="1.5"
              rx="0.75"
              fill="currentColor"
            />
          </svg>
        </button>

        <span
          class="pr-topo__zoom"
          data-testid="topology-zoom-percent"
          aria-live="polite"
        >{{ zoomPct }}</span>

        <button
          type="button"
          class="pr-topo__ctrl"
          data-testid="topology-zoom-in"
          :aria-label="t('zoomIn', locale)"
          :title="t('zoomIn', locale)"
          :disabled="zoom >= zoomMax"
          @click="stepZoom(1)"
        >
          <!-- Design asset 496_52982 — filled rounded plus. -->
          <svg
            viewBox="0 0 14 14"
            width="14"
            height="14"
            aria-hidden="true"
          >
            <path
              d="M6 7.5V12.75c0 .42.33.75.75.75s.75-.33.75-.75V7.5h5.25c.42 0 .75-.33.75-.75s-.33-.75-.75-.75H7.5V0.75C7.5.33 7.17 0 6.75 0S6 .33 6 .75V6H.75C.33 6 0 6.33 0 6.75s.33.75.75.75H6Z"
              fill="currentColor"
            />
          </svg>
        </button>

        <span
          class="pr-topo__bar-sep"
          aria-hidden="true"
        />

        <button
          type="button"
          class="pr-topo__ctrl pr-topo__ctrl--accent"
          data-testid="topology-zoom-fit"
          :aria-label="t('zoomFit', locale)"
          :title="t('zoomFit', locale)"
          @click="fitZoom"
        >
          <PrIcon name="topology-fit" />
        </button>
      </div>

      <button
        v-if="showFullscreen"
        type="button"
        class="pr-topo__ctrl pr-topo__ctrl--tile pr-topo__fullscreen"
        data-testid="topology-fullscreen"
        :aria-label="t('fullscreen', locale)"
        :title="t('fullscreen', locale)"
        @click="emit('open-fullscreen')"
      >
        <!-- Fit-window glyph shared with origin/master and the toolbar 适应窗口 icon. -->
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
    </div>

    <!-- The diagram's accessible text alternative — see `summary` (PR-MEMTOP-011). -->
    <span
      v-if="!chromeFailed"
      :id="summaryId"
      class="pr-topo__sr"
    >{{ summary }}</span>

    <!-- Multi-baseline badge popup (对比基线): teleported to `body`, so no panel
         or overlay overflow can crop it. -->
    <Teleport to="body">
      <div
        v-if="compareTip"
        class="pr-topo-compare-tip"
        role="tooltip"
        data-testid="topology-compare-tip"
        :data-theme="isLight ? 'light' : 'dark'"
        :style="compareTipStyle"
      >
        <div
          v-for="(entry, i) in compareTip.entries"
          :key="i"
          class="pr-topo-compare-tip__row"
          :class="{ 'pr-topo-compare-tip__row--current': i === 0 }"
          :data-testid="`topology-compare-tip-row-${i + 1}`"
        >
          <span class="pr-topo-compare-tip__label">{{ entry.label }}</span>
          <span class="pr-topo-compare-tip__value">{{ entry.value }}</span>
          <span
            v-if="entry.tone && entry.delta"
            class="pr-topo-compare-tip__delta"
            :class="`pr-topo-compare-tip__delta--${entry.tone}`"
          >
            <span
              class="pr-topo-compare-tip__badge"
              aria-hidden="true"
            >
              <PrIcon :name="entry.tone === 'increase' ? 'diff-up' : 'diff-down'" />
            </span>
            <span class="pr-topo-compare-tip__delta-text">{{ entry.delta }}</span>
          </span>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
/* Panel surface follows `--pr-bg-panel` (#395). Diagram artboard remaps for light via
 * `topoChromeTheme.ts` (single dark SVG asset). */
.pr-topo {
  position: relative;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 448px;
  min-width: 0;
  background: var(--pr-bg-panel, #262626);
  border-radius: 8px;
  padding: 16px 16px 60px;
}

/* Fit box for the diagram (PR-MEMTOP-013). `aspect-ratio` is the chrome's own 448×423, so at the
 * 100% zoom the box is exactly as tall as the diagram was when the `svg` was width-driven.
 *
 * Sized here, not on the scrollport: classic scrollbars eat the scrollport's client area, and a
 * stage that was `%` of that client area used to shrink when the bars appeared (layout jump on
 * zoom-in). This frame keeps a stable size; the stage reads it via `cqh` (PR-MEMTOP-013b). */
.pr-topo__frame {
  container-type: size;
  position: relative;
  flex: 0 0 auto;
  width: 100%;
  min-width: 0;
  min-height: 0;
  aspect-ratio: 416 / 391;
}

/* Scrollport filling the frame. `hidden`, not `auto`, while fitted: the box height comes from
 * `aspect-ratio` while the diagram's comes from its own intrinsic ratio, and the two agree only
 * to a rounding step (measured in Chrome: 511 vs 511.0625). A fitted diagram therefore sat a
 * fraction of a pixel over its own box — not enough for Chromium to treat as scrollable overflow,
 * but enough for a stray permanent scrollbar wherever a platform does not snap it the same way.
 * Nothing is ever cut off by the clip (at or below 100% the stage is at most the box).
 *
 * `place-items: center` is the fitted-state centring only, for a zoomed-*out* diagram; the
 * pannable state is a plain block, because a centred item that overflows leaves its start edge
 * unreachable by scrolling. */
.pr-topo__viewport {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  overflow: hidden;
}

/* Panning starts past the fit (PR-MEMTOP-015): only a zoomed-in diagram is larger than its box,
 * so it is the only one with anywhere to scroll to. A zoomed-in diagram can also be dragged
 * (PR-MEMTOP-017): the `grab` cursor says the surface moves under the pointer, and the drag is
 * wired to the same scroll offset as the bars. A fitted diagram has nothing to move, so it keeps
 * the plain cursor and the drag is a no-op there. */
.pr-topo__viewport--pannable {
  display: block;
  overflow: auto;
  cursor: grab;
}

.pr-topo__viewport--dragging {
  cursor: grabbing;
  /* Set at pointerdown, before the first move: the chrome's values are text and would otherwise
   * come out of the drag selected. */
  user-select: none;
}

/* The stage is the *diagram's* own box: `--pr-topo-zoom` (1 = fitted) times the *frame* height
 * (`100cqh`), with the width following the chrome ratio from that height, so the `svg` fills it
 * exactly. Sized from the frame rather than the scrollport so classic scrollbar gutters cannot
 * change the drawing's layout when they appear (PR-MEMTOP-013b).
 *
 * Height-driven on purpose. A stage that followed the *window* in both axes is only the diagram's
 * box where the window already has the chrome ratio — the stacked aside — and in the wide overlay
 * it was far wider than the drawing inside it: measured there at 125%, a 1955×963 stage around a
 * 799×963 diagram left 391px of the horizontal scroll range travelling through empty space. From
 * the height, the distance the window scrolls is the diagram's own overflow in both hosts.
 *
 * `margin-inline: auto` centres it while it fits and resolves to 0 once it overflows, so the
 * scroll origin is the diagram's own left edge rather than a letterbox. */
.pr-topo__stage {
  height: calc(100cqh * var(--pr-topo-zoom, 1));
  aspect-ratio: 416 / 391;
  margin-inline: auto;
}

.pr-topo__svg {
  max-width: 100%;
  max-height: 100%;
  width: 100%;
  height: auto;
  display: block;
  overflow: hidden;
}

/* Shared hit region for the strip + fullscreen chip, including the 8px gap between them:
   right-click there must stay chrome, not the diagram's open-details gesture (PR-MEMTOP-008c).
   Children keep their panel coordinates: bar right = 16 + (208 - 172) = 52px. */
.pr-topo__controls {
  position: absolute;
  right: 16px;
  bottom: 16px;
  width: 208px;
  height: 28px;
}

/* 缩放控件 — design strip fill is rgba(255, 255, 255, 0.05) over the panel card. */
.pr-topo__bar {
  position: absolute;
  left: 0;
  bottom: 0;
  box-sizing: border-box;
  width: 172px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  padding: 0;
  background: var(--pr-topo-bar, rgba(255, 255, 255, 0.05));
  border-radius: 6px;
  box-shadow: var(--pr-topo-bar-shadow, 0 4px 4px rgba(0, 0, 0, 0.25));
}

.pr-topo__bar > .pr-topo__ctrl:first-child {
  margin-left: 8px;
}

.pr-topo__bar-sep {
  position: absolute;
  left: 132px;
  top: 8px;
  width: 1px;
  height: 12px;
  background: var(--pr-topo-bar-sep, rgba(255, 255, 255, 0.2));
}

.pr-topo__zoom + .pr-topo__ctrl {
  margin-left: 18px;
}

.pr-topo__bar-sep + .pr-topo__ctrl {
  margin-left: 16px;
}

/* Sibling 28×28 放大全屏 chip at the card's right padding; 8px gap to the strip. */
.pr-topo__fullscreen {
  position: absolute;
  right: 0;
  bottom: 0;
  box-sizing: border-box;
  width: 28px;
  height: 28px;
}

.pr-topo__ctrl {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: var(--pr-topo-bar-ink, #b3b3b3);
  line-height: 0;
  cursor: pointer;
}

.pr-topo__ctrl:hover:not(:disabled) {
  color: var(--pr-topo-bar-ink-hover, #ffffff);
  background: var(--pr-topo-bar-hover, rgba(255, 255, 255, 0.08));
}

.pr-topo__ctrl:disabled {
  opacity: 0.4;
  cursor: default;
}

/* Design marks 适应窗口 (`定位`) with accent blue `#317AF7`. */
.pr-topo__ctrl--accent {
  color: var(--pr-playhead, #317af7);
}

.pr-topo__ctrl--accent .pr-icon {
  flex-basis: 13.36px;
  width: 13.36px;
  height: 16.19px;
}

.pr-topo__ctrl--accent:hover:not(:disabled) {
  color: var(--pr-topo-accent-hover, #5a9bff);
  background: rgba(49, 122, 247, 0.12);
}

/* Sibling 28×28 放大全屏 chip — same fill/shadow as the strip (design asset bakes glass). */
.pr-topo__ctrl--tile {
  width: 28px;
  height: 28px;
  border-radius: 6px;
  background: var(--pr-topo-bar, rgba(255, 255, 255, 0.05));
  box-shadow: var(--pr-topo-bar-shadow, 0 4px 4px rgba(0, 0, 0, 0.25));
}

.pr-topo__ctrl--tile:hover:not(:disabled) {
  color: var(--pr-topo-bar-ink-hover, #ffffff);
  background: var(--pr-topo-tile-hover, rgba(255, 255, 255, 0.1));
}

.pr-topo__zoom {
  flex: 0 0 31px;
  width: 31px;
  height: 18px;
  margin-left: 19px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  line-height: 18px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  color: var(--pr-topo-zoom-ink, #ffffff);
  white-space: nowrap;
}

/* Transparent anchor — the chrome supplies the pillar's fill. */
.pr-topo__l2 {
  fill: none;
}

/* §11.2.3.2 unit hit boxes (PR-MEMTOP-021). Transparent at rest so the chrome is unchanged; the
 * box only appears under the pointer or on the unit the heat panel is showing. The legend's own
 * blues keep the two surfaces one colour story (docs/ui/COLOR_TOKENS.md § Heatmap). */
.pr-topo__unit {
  fill: transparent;
  cursor: pointer;
}

/* White ink repainted over the hit box tint so unit words stay white (L1 vs L0C). */
.pr-topo__unit-ink {
  pointer-events: none;
}

.pr-topo__unit:hover {
  fill: color-mix(in srgb, var(--pr-heat-hi, #3f64ae) 35%, transparent);
}

/* Selected must beat `:hover` (0,2,0 vs 0,1,0) — otherwise hovering the active unit drops the
 * fill from 45% → 35% and reads as a deselection flicker (PR-MEMTOP-022). */
.pr-topo__unit--on,
.pr-topo__unit--on:hover {
  fill: color-mix(in srgb, var(--pr-heat-hi, #3f64ae) 45%, transparent);
  stroke: var(--pr-heat-lo, #afc6ff);
  stroke-width: 0.8;
}

/* The export's values measure 27.6 units wide and 4.25 units tall (cap height). Sizing follows
 * the cap height: 6.3px × 0.705 = 4.44 units, and 800 is the closest available stroke to the
 * export's (measured ink density ≈ SF 800). The system sans is wider per cap height than the
 * export's face (~1.2×) and real values are longer than its 27.6-unit placeholders, so a value
 * that would leave its corridor is scaled down per slot (`fitFontSize`, PR-MEMTOP-010). */
.pr-topo__edge {
  fill: #f9b766;
  font-size: 6.3px;
  font-weight: 800;
}

/* In-box labels and `%` values use the design's 8px / 700 type. Colour is the export's
 * pure white. One rule for the L2 plate, whichever source fills it (Peak% or `l2-hit`),
 * and for the in-box unit-utilization values and subtitles. */
/* The control's opaque cover + redrawn chrome must stay click-through: the
 * heat unit hit boxes are painted under it (PR-MEMTOP-021), and a cover that
 * took pointer events punched a hole in the UB target wherever a unit sits
 * inside another unit's container. Only the compared block's invisible hover
 * column goes live (PR-MEMTOP-029): it spans the painted rows (title word,
 * value, badge and the gaps between them) as ONE element, so moving inside it
 * never leaves/re-enters the target and the popup cannot flicker — while the
 * cover and the box's empty area keep handing clicks/hover to the heat unit. */
.pr-topo__unit-control {
  pointer-events: none;
}

.pr-topo__unit-hit {
  pointer-events: all;
}

.pr-topo__pct {
  fill: #fff;
  font-size: 8px;
  font-weight: 700;
}

/* Unit-control titles are the export's own outlined word paths (`unitWordPaths.ts`) —
 * exact chrome font, not an HTML text face. */

/* 对比基线 badge (PR-MEMTOP-027): `SummaryDiffIndicator`'s chrome re-created at the diagram's
 * own scale — the 1130 mockup's badge: a WHITE circle carrying a full tone arrow (shaft + head),
 * and the unsigned delta in WHITE at the value's own size and weight, right of the circle. Green
 * is the default (decrease); the increase class repaints the arrow red. */
.pr-topo__diff-box {
  fill: #ffffff;
}

.pr-topo__diff-arrow {
  stroke: #88c858;
}

.pr-topo__diff--increase .pr-topo__diff-arrow {
  stroke: #e7434a;
}

/* Visually hidden, still in the a11y tree: the diagram's text alternative (PR-MEMTOP-011).
 * Same declarations as `.pr-csv__sr`. */
.pr-topo__sr {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  border: 0;
}

/* Multi-baseline badge popup (对比基线): the house tooltip chrome, teleported to `body`. */
/* Same box as the shared baseline popup (1130 export): 12px radius, 12px inset,
 * 16px rows on an 8px pitch. Values right-align to one edge, delta chips start
 * at one left edge — two fixed columns so nothing shifts row to row. */
.pr-topo-compare-tip {
  position: fixed;
  z-index: 10000;
  box-sizing: border-box;
  width: max-content;
  min-width: 192px;
  max-width: 360px;
  display: grid;
  grid-template-columns: max-content 76px max-content;
  align-items: center;
  column-gap: 8px;
  row-gap: 8px;
  padding: 12px;
  border: 1px solid var(--pr-topo-tip-border, rgba(255, 255, 255, 0.05));
  border-radius: 12px;
  background: var(--pr-bg-panel, #262626);
  box-shadow: 0 0 16px rgba(0, 0, 0, 0.2);
  font-size: 12px;
  line-height: 16px;
  /* Teleported to `body` — inherit light tokens via data-theme (not under `.pr-root`). */
  --pr-bg-panel: #262626;
  --pr-topo-tip-border: rgba(255, 255, 255, 0.05);
  --pr-text: #e6e6e6;
  --pr-tab-inactive: #b3b3b3;
}

.pr-topo-compare-tip[data-theme='light'] {
  --pr-bg-panel: #ffffff;
  --pr-topo-tip-border: rgba(0, 0, 0, 0.08);
  --pr-text: #191919;
  --pr-tab-inactive: #666666;
  box-shadow: 0 0 16px rgba(0, 0, 0, 0.12);
}

.pr-topo-compare-tip__row {
  display: contents;
  white-space: nowrap;
}

/* The CURRENT percentage spans the value+delta columns and right-aligns to the
 * box's top-right corner (flush with the 12px inset). */
.pr-topo-compare-tip__row--current .pr-topo-compare-tip__value {
  grid-column: 2 / -1;
  text-align: right;
}

.pr-topo-compare-tip__label {
  color: var(--pr-tab-inactive, #b3b3b3);
  overflow: hidden;
  text-overflow: ellipsis;
}

.pr-topo-compare-tip__value {
  color: var(--pr-text, #ffffff);
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.pr-topo-compare-tip__delta {
  justify-self: start;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--pr-text, #e6e6e6);
  font-variant-numeric: tabular-nums;
}

.pr-topo-compare-tip__badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: rgba(136, 200, 88, 0.2);
  color: #88c858;
  line-height: 0;
}

/* The popup badge uses the SAME mask icons as SummaryDiffIndicator's inline and
 * popup chips (thick shaft, filled head), never a font arrow glyph. */
.pr-topo-compare-tip__badge :deep(.pr-icon) {
  flex: 0 0 8px;
  width: 8px;
  height: 8px;
}

.pr-topo-compare-tip__delta--increase .pr-topo-compare-tip__badge {
  background: rgba(231, 67, 74, 0.2);
  color: #e7434a;
}
</style>
