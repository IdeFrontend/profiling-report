/** Canonical models — see docs/architecture/COMPONENTS.md */

/** Points at `thread.events[index]` where `thread.id === tid`. */
export interface EventRef {
  tid: string;
  index: number;
}

export interface EventDependencies {
  predecessors: EventRef[];
  successors: EventRef[];
}

export interface SwimEvent {
  id: string;
  name: string;
  startTime: number;
  duration: number;
  /** Omit when both lists would be empty. */
  dependencies?: EventDependencies;
  args?: Record<string, unknown>;
  /** Collapsed-folder summary bar: number of leaf tasks this union interval covers. */
  taskCount?: number;
  /**
   * Source leaf lane display name — set on single-event summary bars so the tooltip
   * can show which hidden lane the event came from.
   */
  laneName?: string;
  /**
   * Underlying leaf event when `taskCount === 1` — used to select that event on
   * summary-bar expand (the summary id itself is never selected).
   */
  sourceEvent?: SwimEvent;
  /**
   * Underlying leaf events when `taskCount > 1` — used to multi-select every
   * nested leaf covered by this summary bar on expand (summary id never selected).
   */
  sourceEvents?: SwimEvent[];
}

/** Stable card-category key for i18n (通信 / 计算 / 储存HBM). */
export type LaneCategoryKey = 'comm' | 'compute' | 'hbm';

/** One CounterTrack sample: `v` is the Y-domain value; optional `abs` is producer absolute (KB). */
/**
 * CounterTrack sample. `v` drives the lane Y series; optional `values` keeps every
 * numeric `ph:C` arg at that timestamp for a data-driven hover tip.
 */
export type SwimCounterPoint = {
  t: number;
  v: number;
  /** Full numeric args snapshot from the Chrome Trace counter event (tip rows). */
  values?: Record<string, number>;
};

/** Chrome-like CounterTrack samples on a swim leaf (Trace `ph:C`). */
export interface SwimCounterSeries {
  /** Canonical ns timestamps; `v` in the track's Y domain (auto-scaled). */
  points: SwimCounterPoint[];
  /** Per-track auto Y max (Chrome CounterTrack); must be > 0. */
  yMax: number;
  /** Optional stroke/fill override; else `colorForThread`. */
  colorHex?: string;
}

/** One AICore occupancy span on a Core folder (paint-only; not a hit-tested event). */
export interface SwimOccupancyBar {
  /** Sub-core label: AIC / AIV0 / AIV1. */
  name: string;
  startTime: number;
  duration: number;
  colorHex: string;
  /** Optional coverage % for the Core-lane tooltip; does not set bar height. */
  utilization?: number;
}

export interface SwimThread {
  id: string;
  name: string;
  utilization?: number;
  /** Leaves hold intervals; folders use []. Counter leaves keep []. */
  events: SwimEvent[];
  /** Non-empty ⇒ folder (lane-style gutter row); omit/empty ⇒ leaf. */
  children?: SwimThread[];
  /** When set, UI localizes the gutter label via `laneComm` / `laneCompute` / `laneHbm`. */
  categoryKey?: LaneCategoryKey;
  /**
   * Collapsed folder only: gray summary bars — the disjoint union of all descendant
   * leaf intervals. Expanded folders omit it. Viewer-built, never on producer models.
   */
  summaryEvents?: SwimEvent[];
  /**
   * CounterTrack leaf (mutually exclusive with non-empty `events`): step-after area
   * chart in the lane band. Built from Chrome Trace `ph:C` counters.
   */
  counter?: SwimCounterSeries;
  /**
   * CounterTrack folder overlay: every series paints on the folder row.
   * Multi-series memory pipes paint this only while rest-collapsed.
   * Sub-Core unit folders set `counterOverlayPersistent` so the chart stays
   * while the folder is expanded.
   */
  counterSeries?: SwimCounterSeries[];
  /**
   * Sub-Core unit folder: keep the `counterSeries` chart on the folder row
   * when the folder is expanded (pipe children stay visible below).
   */
  counterOverlayPersistent?: boolean;
  /**
   * Core folder: thin occupancy bars (AIC / AIV0 / AIV1), kept while expanded.
   * Hover hit-tests a bar; bars are not selected.
   */
  occupancyBars?: SwimOccupancyBar[];
}

export interface SwimProcess {
  id: string;
  /** Card name (sketch) or flat CTEF process name. */
  name: string;
  utilization?: number;
  /** Top children under the card (comm / compute / hbm) or flat CTEF threads. */
  threads: SwimThread[];
}

export interface SwimlaneModel {
  processes: SwimProcess[];
  /**
   * Earliest event `startTime` (ns). Display origin for axis/cursor/tooltip/detail
   * (PyPTO / Perfetto default: left edge shows 0). Also WebGL `timeBase` / utilization.
   */
  minTime: number;
  maxTime: number;
  /**
   * When true, layout skips Card header bands (sticky pinned-lane strip).
   * Viewer-built only — adapters must not set this on producer models.
   */
  skipCardHeaders?: boolean;
  metadata?: Record<string, unknown>;
}

/**
 * 整体耗时 segmented bar + hover breakdown (`StatsSummaryPanel/visual/duration-card.png`).
 * Bar widths = overhead / compute / communication share of their sum.
 * Overlap is tooltip-only. Sources (OpInfoSummary, µs): `compute_overhead_time`,
 * `communication_time`, `compute_communication_overlap_time`. Application
 * Communication jsonl may overlay communication / overlap (DATA-67). Compute
 * time is `Task Duration(us) − communication − overhead` (not a producer column).
 */
export interface DurationBreakdown {
  overheadUs: number;
  computeUs: number;
  communicationUs: number;
  /** 通算重叠时间 — tooltip only; not a bar segment. */
  overlapUs?: number;
}

export interface SummaryMetrics {
  opName?: string;
  opType?: string;
  /** Task duration in microseconds as in OpBasicInfo, or converted — adapter documents unit. */
  taskDurationUs?: number;
  /** OpBasicInfo `Current Freq`. Parsed; not shown on the aside shell. */
  currentFreq?: number;
  /**
   * Rated frequency from OpBasicInfo. Populated when present;
   * not shown on the StatsAside shell (v930 header is 进程 / 算子类型 / Blocks).
   */
  ratedFreq?: number;
  /** OpBasicInfo `Pid` / `PID` — aside meta **进程**. */
  pid?: string;
  /** OpBasicInfo `Block Dim` — aside meta **Blocks** and duration secondary (DATA-1, UI-32). */
  blockDim?: string | number;
  /** OpBasicInfo `Mix Block Dim` (Vector core count on MIX; NA when non-MIX). */
  mixBlockDim?: string | number;
  /**
   * 头开销/计算/通信 breakdown for the duration card bar + hover list.
   * Set from OpInfoSummary when `communication_time` and `compute_overhead_time`
   * are both collected, or from `app_communication_summary.jsonl` communication
   * with overhead 0 when OpInfoSummary overhead is absent (DATA-67 / UI-32).
   */
  durationBreakdown?: DurationBreakdown;
  /** DATA-1: `HardwareInfo.jsonl` core count for `Op Type` (cube/vector/mix). */
  coreCount?: number;
  /** Product (NPU-Compute): AIC measured compute, TFLOPS (summary.jsonl `aic_flops`). */
  aicFlops?: number;
  /** Product (NPU-Compute): AIV measured compute, TFLOPS (summary.jsonl `aiv_flops`). */
  aivFlops?: number;
  /** Product (NPU-Compute): AIC theoretical compute, TFLOPS. */
  aicFlopsTheoretical?: number;
  /** Product (NPU-Compute): AIV theoretical compute, TFLOPS. */
  aivFlopsTheoretical?: number;
  /** Product (NPU-Compute): GM theoretical bandwidth, GB/s (SOL 1600). */
  gmBwTheoreticalGBs?: number;
  /** Product (NPU-Compute): GM measured read bandwidth, GB/s. */
  gmReadBw?: number;
  /** Product (NPU-Compute): GM measured write bandwidth, GB/s. */
  gmWriteBw?: number;
  /** Product (NPU-Compute): GM bandwidth usage rate, %. */
  gmBwUsageRate?: number;
  /** Product (NPU-Compute): AI Core parallel utilization, fraction 0..1. */
  parallelUtilization?: number;
  /** Product (NPU-Compute): AI Core load balance, fraction 0..1. */
  parallelBalance?: number;
}

/** Product (NPU-Compute) summary.jsonl category: flat field list per metric group. */
export interface SummaryCategory {
  id: string;
  title: string;
  fields: { key: string; value: string }[];
}

/**
 * DATA-8: one measured row on an I/O bandwidth card. Values in GB/s; UI shows GB/s (UI-34).
 * `aicore` = the producer's `OpInfoSummary` value, already summed over aic + aiv.
 */
export interface BandwidthSideRow {
  /**
   * `aic` / `aiv` = the per-side `Memory` columns (classic `.rep` fallback).
   * `aicore` = the producer's already-summed `OpInfoSummary` side (DATA-8) and the per-block
   * `bandwidthCardsFromRows` sum. Construction-only: never render `aicore` as a Cube/Vector label.
   */
  side: 'aic' | 'aiv' | 'aicore';
  measuredGBs: number;
  peakGBs: number;
}

/** DATA-8: 输入/输出带宽. Omit the card when both sides are NA. */
export interface BandwidthCardModel {
  id: 'input' | 'output';
  sides: BandwidthSideRow[];
}

/** DATA-2..4 / UI-33: 算力情况 card row (aic = cube, aiv = vector). */
export interface ComputeSideRow {
  side: 'aic' | 'aiv';
  measuredTflops: number;
  peakTflops: number;
}

/** Omit when no side has both measured and peak (DATA-33h). */
export interface ComputeCardModel {
  sides: ComputeSideRow[];
}

/** PIPE bar toggle group: compute Cube|Vector, or emulate Cube|Vector 0|Vector 1 ([UI-54](../../docs/context/decisions/UI.md)). */
export type PipeOccupancySide = 'cube' | 'vector' | 'aic' | 'aiv0' | 'aiv1';

export interface PipeOccupancyItem {
  id: string;
  label: string;
  ratio: number;
  colorKey: string;
  /**
   * Toggle grouping (`v930/compute-load` / UI-54).
   * Compute: Cube = `aic_*`, Vector = `aiv_*` — never blend across sides.
   * Emulate: `aic` / `aiv0` / `aiv1` from hist `CoreName` — never average AIV cores.
   */
  side?: PipeOccupancySide;
  /** Mean non-NA `*_time(us)` for this family (DATA-33f); omit when all NA. */
  absoluteValue?: number;
}

export interface OverviewSeries {
  id: string;
  label: string;
  points: { t: number; v: number }[];
}

/** M1 searchable CSV detail tab (`v930/compute-load-detail` / `v930/memory-load-detail`, COMPONENTS CsvTableModel). */
export interface CsvTableModel {
  fileName: string;
  headers: string[];
  rows: Record<string, string>[];
  /** Distinct block_id values in fixture order (DATA-19 / DATA-29). */
  blockIds: string[];
}

/** M2 interim roofline point (DATA-37*). */
export interface RooflinePoint {
  id: string;
  label: string;
  /** Arithmetic intensity I = w/q (Ops/Byte). */
  intensity: number;
  /** Achieved performance P = w/t (TOps/s). */
  performance: number;
  style: 'solid' | 'hollow';
  /** Series color — points match their dtype roof. */
  color: string;
  seriesId?: string;
}

export interface RooflineMixLabel {
  id: string;
  label: string;
  percent: number;
}

/** One theoretical roof (AIV/AIC × dtype). */
export interface RooflineSeries {
  id: string;
  group: 'aiv' | 'aic';
  label: string;
  color: string;
  /** Peak compute plateau (TOps/s) — `p_peak`. */
  peakComputeTops: number;
  /** Peak bandwidth (GB/s) — `b_peak`; product default 1600 (= 1.6 T/s). */
  peakBandwidthGBs: number;
  /** Rising (memory-bound) segment style. */
  slopeStyle: 'solid' | 'dashed';
}

/**
 * Roofline chart model (npu-compute §11.8). Prefer a Roofline category in
 * HardwareInfo.jsonl, else the same object in summary.jsonl; else roofs from
 * §11.8.1 + GM from ArithmeticUtilization + Memory. Omit when no points.
 * Tabs (内存单元/通路/搬运) omitted.
 */
export interface RooflineViewModel {
  points: RooflinePoint[];
  mixLabels: RooflineMixLabel[];
  series: RooflineSeries[];
}

/** DATA-65: one Speed Of Light row (NVIDIA Nsight Compute analogue). */
export type SpeedOfLightBarId = 'cube' | 'vector' | 'memory';

export interface SpeedOfLightBar {
  id: SpeedOfLightBarId;
  /** Raw fraction (`SolThroughput / 100`); may exceed 1 — display clamps. */
  ratio: number;
}

/**
 * DATA-65: Speed Of Light view. Bars come straight from the producer's
 * `SpeedOfLightData.csv` (Cube / Vector / Memory, each metric calculated
 * independently) — never derived from Roofline metrics. Emulate-only: the
 * npu-compute profile carries no SOL and always omits it. Omit when empty.
 */
export interface SpeedOfLightModel {
  bars: SpeedOfLightBar[];
}

export interface HardwareField {
  key: string;
  value: string;
}

export interface HardwareSection {
  id: string;
  title: string;
  fields: HardwareField[];
}

/** M1 interim hardware details (DATA-34a). */
export interface HardwareDetailsModel {
  sections: HardwareSection[];
}

/** M2 memory-topology node (change-log #5, UI-38). */
export interface MemoryTopologyNode {
  id: string;
  /** Display label, e.g. GM, L2 Cache, Cube, UB, Vec. */
  label: string;
  /** DATA-20: unit Peak(%). L2 only — hit rate from L2Cache.csv (DATA-21 interim). */
  peakPct?: number;
}

/** M2 memory-topology buffer link (change-log #5). */
export interface MemoryTopologyEdge {
  id: string;
  from: string;
  to: string;
  /** Data-driven GB/s (or KB) label; omit when the mapped CSV value is NA/missing. */
  label?: string;
}

/** Units that carry a UI-49 in-box utilization badge: the `MemoryTopologyNode` ids with a producer
 *  field (DATA-39). A subset of the node ids, so a hand-built model cannot smuggle in a unit the
 *  panel has no badge slot for — the adapter's `TOPOLOGY_PLATE_NODE_IDS` tuple is checked against
 *  this union, and a new entry here fails typecheck in the panel until it gets coordinates. */
export type MemoryTopologyPlateNodeId =
  | 'aiv_scalar'
  | 'vec'
  | 'cube'
  | 'simt'
  | 'aic_scalar'
  | 'aiv_scalar_unit';

/** UI-49: unit-utilization badge painted inside a unit's own box, e.g. Scalar `33.24%`. */
export interface MemoryTopologyPlate {
  /** Unit the badge sits in. */
  node: MemoryTopologyPlateNodeId;
  /** `{n}%` of the unit's own utilization (DATA-28 ratio, not a peak-relative percent). */
  label: string;
  /**
   * Numeric percent behind `label` — `Number((ratio × 100).toFixed(2))`, e.g. `33.24` — from the
   * same PipeUtilization ratio, so baseline comparison can diff plates without parsing strings.
   * Optional: a hand-built / host model carrying only `label` stays valid and paints no delta.
   * The compute adapters always fill it.
   */
  value?: number;
}

/** M2 memory topology: static node set + data-driven buffer-link labels. */
export interface MemoryTopologyModel {
  nodes: MemoryTopologyNode[];
  edges: MemoryTopologyEdge[];
  /** UI-49 in-box badges; omit when none of the mapped ratios is collected. */
  plates?: MemoryTopologyPlate[];
}

/**
 * Memory units that carry a §11.2.3.2 heat tab — five clickable units on the topology
 * chrome (`MemoryTopologyPanel`). L2 Cache stays on the diagram (hit-rate plate) but has
 * no heat tab (UI-60). A subset of the `MemoryTopologyNode.id` space, so a unit the
 * chrome gives no box to cannot be named here.
 */
export type MemoryHeatmapUnitId = 'l1' | 'ub' | 'l0a' | 'l0b' | 'l0c';

/** Access state of one heat-grid block — `intensity > 0` → withData (#200). */
export type MemoryHeatmapBlockState = 'withData' | 'withoutData';

/** One block of a unit's heat grid (Accessed / Not accessed; continuous intensity #200). */
export interface MemoryHeatmapBlock {
  /** Row-major position in the unit's grid; stable identity for the grid cells. */
  index: number;
  state: MemoryHeatmapBlockState;
  /**
   * Traffic intensity in `[0, 1]` — `(Read+Write) / viewMax` for the selected view
   * ([ui-answers-memory-heatmap](../../ui-answers-memory-heatmap.md) §4). `0` when the
   * view max is 0 or the cell has no traffic (#200).
   */
  intensity: number;
  /**
   * Per-cell access count (`ReadAddresses + WriteAddresses`) for the SA cell tip
   * (Accesses Count / 访问次数). `0` when the cell has no Cells row / no traffic (#194).
   */
  accessCount: number;
}

/**
 * One buffer instance (Layout row): `(CoreId, CoreTypeId, MemoryType)`.
 * UB on AIV0 and AIV1 are separate views — the panel selects among them (DATA-50).
 */
export interface MemoryHeatmapView {
  coreId: number;
  coreTypeId: number;
  /** `CoreTypes.CoreTypeName` when packed (e.g. `AIV0`). */
  ownerName?: string;
  /** Layout `MemoryName` (e.g. `UB`, `L1`). */
  memoryName: string;
  columns: number;
  rows: number;
  /** Layout `CellSize` (bytes per lattice cell) — tip + capacity Used ([DATA-50]). */
  cellSize: number;
  /**
   * Layout `BaseAddress` (bytes). Cell start = `baseAddress + index * cellSize`
   * ([DATA-50]). `0` when the column is missing / empty.
   */
  baseAddress: number;
  /** Full lattice, row-major — missing Cells rows are `withoutData`. */
  blocks: MemoryHeatmapBlock[];
  /**
   * Capacity (DATA-51): Total = `OutsideDeclared ? span : DeclaredSize`; Used = N × `CellSize`
   * (N = Cells rows for this view key); Free = Total − Used (may be negative). Omit Total/Free
   * when DeclaredSize is unknown and the view is not outside-declared.
   */
  totalBytes?: number;
  usedBytes?: number;
  freeBytes?: number;
  /** Layout `OutsideDeclared` — badge the view; grid already follows the observed window. */
  outsideDeclared?: boolean;
}

/** Per-tab heat data. A unit with no Layout view is omitted from `MemoryHeatmapModel.units`. */
export interface MemoryHeatmapUnit {
  id: MemoryHeatmapUnitId;
  /** One or more buffer instances; length > 1 for multi-core UB. */
  views: MemoryHeatmapView[];
}

/**
 * biprof §11.2.3.2 Memory Utilization Heatmap (emulate). Its own carrier beside
 * `memoryTopology` — the heat panel is a second surface, not a second topology (DATA-49).
 * Omit the field (and the `memoryHeatmap` capability) when nothing is drawable.
 */
export interface MemoryHeatmapModel {
  units: MemoryHeatmapUnit[];
}

/**
 * M4 performance-hint row (docs/views/performance-hints.md) joined from the
 * emulate hint CSVs. One item per joined row — CSV order preserved.
 */
export interface PerformanceHintItem {
  /** `HintMessages.HintMsgText` (RFC-4180 quoted fields decoded by parseCsv). */
  message: string;
  /** `HintTypes.HintTypeName` via `HintTypeId`; omit when unresolved. */
  typeName?: string;
  /** `SourceLineHints.SourceLineId` — raw id string; no `SourceLines` on gelu. */
  sourceLineId?: string;
  /** `InstructionHints.PC` — exact decimal digits, never a JS number. */
  pc?: string;
  origin: 'instruction' | 'sourceLine' | 'kernel';
}

/** One row of the 概览 operator table (`OpBasicInfo.csv`, every row). */
export interface ReportOperatorRow {
  opName?: string;
  opType?: string;
  taskDurationUs?: number;
  blockDim?: string | number;
  mixBlockDim?: string | number;
  demangledName?: string;
  gridSize?: string | number;
  blockSize?: string | number;
  /** `ReportOperator.id` of the nested pack this row came from; absent for a leaf pack. */
  sourceOperatorId?: string;
}

export interface ReportViewModel {
  summary: SummaryMetrics;
  pipeOccupancy: PipeOccupancyItem[];
  overviewSeries: OverviewSeries[];
  /** `OpBasicInfo.csv` rows across the operator pack; omit when none. */
  operatorRows?: ReportOperatorRow[];
  /** Compute-load tabs: PipeUtilization | ArithmeticUtilization | ResourceConflictRatio. */
  computeTables: CsvTableModel[];
  /** Memory tabs: Memory.csv | L2Cache | MemoryL0 | MemoryUB. */
  memoryTables: CsvTableModel[];
  /** Raw CSV text by basename for 查看全部 (DATA-33d). */
  csvTexts: Record<string, string>;
  /** DATA-8 输入/输出带宽 cards; omit when no usable BW is collected. */
  bandwidthCards?: BandwidthCardModel[];
  /** DATA-33h 算力情况; omit when no side has measured + peak. */
  computeCard?: ComputeCardModel;
  /** Interim DATA-37*; omit when no GM point. */
  roofline?: RooflineViewModel;
  /** DATA-65 Speed Of Light (standalone section); emulate-only, omit for npu-compute / no usable row. */
  speedOfLight?: SpeedOfLightModel;
  /** Interim DATA-34a; omit when empty. */
  hardwareDetails?: HardwareDetailsModel;
  /** M2 memory topology (change-log #5); omit when no label data. */
  memoryTopology?: MemoryTopologyModel;
  /** biprof §11.2.3.2 Memory Utilization Heatmap; omit when no unit has a usable source. */
  memoryHeatmap?: MemoryHeatmapModel;
  /** M4 性能提示 dock; omit when no joined hint rows (DATA-30). */
  performanceHints?: PerformanceHintItem[];
  /** Product (NPU-Compute): summary.jsonl metric categories (block-mean) for the detail surface. */
  summaryCategories?: SummaryCategory[];
  /**
   * Source profile. Emulate omits summary cards + pid/optype/blocks/更多 meta (DATA-47).
   * Omit or `'compute'` for hardware packs.
   */
  profile?: 'compute' | 'emulate';
  /**
   * Source ↔ assembly correlation for the 源码 tab (UI-37). Present on report packs
   * (real embeds or mock fallback); omitted for Chrome Trace–only loads.
   */
  sourceCorrelation?: SourceCorrelationModel;
}

/**
 * One column in a Source / SASS metrics table.
 * SASS uses `text` for Address + Assembly (table-only pane — no Sudu).
 */
export interface SourceMetricsColumn {
  id: string;
  label: string;
  /**
   * `countBar`: absolute count with max-relative fill.
   * `stackBar`: absolute count with max-relative stacked fills (one color per
   *   `stallBreakdown` reason — emulate SIMD Stall Sampling — or per
   *   `vfCallBreakdown` L1 node — source VFCALL).
   * `bar`: 0..1 fraction shown as % (e.g. RelTime, Warp Occupancy).
   */
  kind: 'number' | 'percent' | 'bar' | 'countBar' | 'stackBar' | 'text';
}

export interface SourceStallBreakdown {
  metric: string;
  value: number;
  percent: number;
}

/** Per-line metrics for a source or assembly buffer (1-based line). */
export interface SourceLineMetrics {
  line: number;
  values: Record<string, number | string | null>;
  stallBreakdown?: SourceStallBreakdown[];
  /**
   * Per-line VF Top-down L1 mix. When `SourceLineMetrics` carries `VfCall*`
   * columns, only that row's positive values are used (DATA-69). Packs
   * without those columns use the shared `VfPMUSynthViewPerSubcore` mix.
   * Not stall reasons.
   */
  vfCallBreakdown?: SourceStallBreakdown[];
}

/** One pack-recorded source line that disagrees with the local file text. */
export interface SourceMismatchSample {
  line: number;
  /** Text recorded in the pack (`objdump.txt` source annotation). */
  expected: string;
  /** Local text at that line; `null` when the local file is shorter. */
  actual: string | null;
}

/** A filled placeholder file whose local text is out of sync with the pack. */
export interface SourceFileMismatch {
  fileId: string;
  path: string;
  /** Number of pack-recorded lines checked (including lines past the local file end). */
  comparedLines: number;
  /** Number of checked lines whose text differs (or that the local file lacks). */
  mismatchedLines: number;
  /** First few differences, capped for the notification. */
  samples: SourceMismatchSample[];
  /** Digest over every mismatched line's number, expected and actual text. */
  signature: string;
}

/** One editable buffer (high-level source file or the SASS listing). */
export interface SourceFileModel {
  id: string;
  path: string;
  language?: string;
  text: string;
  metricsColumns: SourceMetricsColumn[];
  /**
   * Per-line metrics. May list only rows with data. Without `sparse`, a set
   * `lineCount` makes the metrics table iterate `1..lineCount`; lines without a
   * metric row stay blank (no invented zeros). With `sparse`, the table and the
   * editor use the collapsed document (reported lines plus blank gap rows) and
   * do not invent a row per skipped source line. Dense asm listings omit
   * `lineCount` and use `lines.length`.
   */
  lines: SourceLineMetrics[];
  /**
   * Max reported source line (1-based). Without `sparse`, this is the metrics
   * table extent. With `sparse`, the table and the editor use the collapsed
   * document; `lineCount` only sizes the padded `text` fallback.
   */
  lineCount?: number;
  /**
   * Emulate fallback: only the reported lines are known, so the editor renders
   * a mapped document (reported lines + blank gap rows between runs) instead of
   * the padded `text`. Metrics rows follow the same collapsed order. Cleared
   * when `SourceLines` carries the complete file text.
   */
  sparse?: boolean;
  /**
   * Pack-authoritative source snippets, keyed by 1-based line. Compute fills it
   * from `objdump.txt` source annotations. Feeds mismatch detection and, when
   * pack text is absent and snippets exist, becomes sparse partial source text
   * (`text` padded, `sparse: true`, incomplete-source banner).
   */
  referenceLines?: ReadonlyMap<number, string>;
  /**
   * Source line (1-based) → assembly line numbers. On source files only;
   * omitted / empty on the assembly buffer.
   */
  sourceToAsm?: Map<number, number[]>;
}

/**
 * Dual-pane Source | SASS model. `mock: true` when the adapter filled from the
 * deterministic fixture rather than real embeds.
 */
export interface SourceCorrelationModel {
  files: SourceFileModel[];
  assembly: SourceFileModel;
  /** Assembly line (1-based) → source file + line. */
  asmToSource: Map<number, { fileId: string; line: number }>;
  navigateBy: string[];
  mock: boolean;
  /**
   * Placeholder files a host / workspace pick filled with text that disagrees
   * with the pack's recorded snippets. Empty / omitted when every fill matches.
   */
  sourceMismatches?: SourceFileMismatch[];
}

export type ViewFullCsvPayload = {
  fileName: string;
  text: string;
};

export type ReportCapability =
  | 'roofline'
  | 'dependencies'
  | 'memoryDiagram'
  | 'archDiagram'
  | 'memoryHeatmap'
  | 'hardwareDetails'
  | 'performanceHints'
  | 'sourceTab'
  | 'cacheTab'
  | 'aicpu';

export interface RepEmbeddedFile {
  name: string;
  type: number;
  origin: number;
  offset: number;
  length: number;
}

export interface RepHeader {
  magic: string;
  version: number;
  fileInfoCount: number;
  fileLength: number;
  repLength: number;
  offset: number;
}

export interface ParsedRep {
  header: RepHeader;
  files: RepEmbeddedFile[];
  /** Raw payloads keyed by basename */
  payloads: Record<string, Uint8Array>;
}

/** A selectable operator packaged in a multi-operator container. */
export interface ReportOperator {
  /** Stable id — nested FileInfo name (e.g. `op1.npu.rep`); unique in the pack. */
  id: string;
  /** Display label in the top-left OP selector: short name of the pack's first
   * operator row (`add_custom`), falling back to the archive stem (`op1`). */
  label: string;
}

/**
 * 流水视图显示 timeline kinds (DATA-56). `stat` is omitted until a matched embed
 * exists; `pipeTrace` also carries the emulate native fallback.
 */
export type TimelineTraceKind = 'communication' | 'occupancy' | 'warpOccupy' | 'pipeTrace';

/** A selectable timeline source present in the leaf pack. */
export interface TimelineTraceOption {
  id: TimelineTraceKind;
  /**
   * Actual basename(s) found in the pack, preserving producer casing; merged
   * native core traces join with `+`.
   */
  embedName: string;
}

export interface AdaptedReport {
  /** `null` when the source has no timeline (metrics-only pack, no `trace.json`). */
  swimlaneModel: SwimlaneModel | null;
  reportModel: ReportViewModel;
  capabilities?: ReportCapability[];
  /** Multi-operator packs only: selectable operators (omit for single-op sources). */
  operators?: ReportOperator[];
  /** Adapted report per operator id (multi-op only). */
  operatorReports?: Record<string, AdaptedReport>;
  /** Currently selected operator id (multi-op only; defaults to the first). */
  selectedOperatorId?: string;
  /**
   * Present timeline sources: §11.14 catalog embeds (Communication / Occupancy /
   * PipeTrace / SimtWarp), or the emulate native trace as the single `pipeTrace`
   * row. Omit when the selector list is empty (no §11.14 catalog embed and no
   * emulate native trace); a classic `trace.json` leaf renders a timeline but no
   * row. Toolbar shows the radio selector whenever the list is non-empty (a
   * single file included).
   */
  timelineTraces?: TimelineTraceOption[];
  /** Active timeline id (when `timelineTraces` is set). */
  selectedTimelineTraceId?: TimelineTraceKind;
  /** Pre-adapted swimlane per timeline id (when `timelineTraces` is set). */
  timelineTraceModels?: Record<string, SwimlaneModel>;
}

export interface SelectedEvent {
  id: string;
  name: string;
  startTime: number;
  duration: number;
  endTime: number;
  args?: Record<string, unknown>;
}

/** Auto wall-time scale (UI-40): s / ms / µs / ns from viewport or axis density. */
export type TimeScaleUnit = 's' | 'ms' | 'us' | 'ns';

/**
 * User preference (UI-40 / UI-45): wall time with auto s/ms/µs/ns, or derived CPU clocks.
 * Clocks require OpBasicInfo currentFreq/ratedFreq (MHz).
 */
export type TimeDisplayMode = 'time' | 'cycles';

/** Which selection dependency curves (and undimmed neighbors) to show. */
export type DependencyMode = 'all' | 'predecessors' | 'successors';

/** Hop count from the selection. `1` = immediate neighbors; `-1` = no hop cap (link count still budgeted). */
export const DEFAULT_DEPENDENCY_DEPTH = 1;
/** Lower clamp: the sentinel itself, since `-1` means "walk the whole chain". */
export const MIN_DEPENDENCY_DEPTH = -1;
/** Upper clamp — beyond this the BFS is indistinguishable from `-1` and just wastes time. */
export const MAX_DEPENDENCY_DEPTH = 100;

export function normalizeDependencyDepth(n: number): number {
  if (!Number.isFinite(n)) return DEFAULT_DEPENDENCY_DEPTH;
  const d = Math.trunc(n);
  if (d < MIN_DEPENDENCY_DEPTH) return MIN_DEPENDENCY_DEPTH;
  if (d > MAX_DEPENDENCY_DEPTH) return MAX_DEPENDENCY_DEPTH;
  return d;
}

/** M2 timeline measure range — times in the same ns units as SwimlaneViewState. */
export interface MeasureRange {
  startTime: number;
  endTime: number;
}

/** Interaction state — not part of the immutable report model (COMPONENTS). */
export interface SwimlaneViewState {
  startTime: number;
  endTime: number;
  scrollY: number;
  selectedEventId: string | null;
  hoveredEventId: string | null;
  /** Marquee multi-selection; mutually exclusive with `selectedEventId`. Local overlay only. */
  multiSelectedIds: string[];
  searchQuery: string;
  asideVisible: boolean;
  playheadTime: number | null;
  /** M2 度量模式 — local overlay only; does not recompute the aside */
  measureMode: boolean;
  measureRange: MeasureRange | null;
  /** Leaf lane ids in pin order (session-local); sticky strip duplicates. */
  pinnedLaneIds: string[];
  /**
   * Overview series ids (`OverviewSeries.id`) in pin order (session-local).
   * Sticky duplicates sit above the pinned-lane strip (PyPTO counter-pin parity).
   */
  pinnedOverviewIds: string[];
}

export interface SwimlaneViewWindow {
  startTime: number;
  endTime: number;
  scrollY: number;
}

/** Imperative timeline backend — Canvas MVP; WebGL later (COMPONENTS). */
export interface SwimlaneRenderer {
  attach(canvas: HTMLCanvasElement): void;
  resize(devicePixelWidth: number, devicePixelHeight: number, dpr: number): void;
  setModel(model: SwimlaneModel): void;
  setView(view: SwimlaneViewWindow): void;
  setSelection(selectedId: string | null, hoveredId: string | null): void;
  setSearchQuery(query: string): void;
  /** Optional: hosts that omit this keep default `all`. */
  setDependencyMode?(mode: DependencyMode): void;
  /** Optional: hosts that omit this keep default hop depth. */
  setDependencyDepth?(depth: number): void;
  /** Optional: when false, skip dependency curves (selection muting still applies). */
  setPaintDependencies?(enabled: boolean): void;
  /** Optional: leaf lane under the pointer; hosts that omit this paint no row hover. */
  setHoveredLane?(laneId: string | null): void;
  /** Optional: rest-collapsed Card/folder ids (paint-only; does not rebuild meshes). */
  setCollapsedIds?(ids: readonly string[]): void;
  /** Optional: marquee multi-selection ids; empty clears the dim. */
  setMultiSelection?(ids: string[]): void;
  contentHeight(): number;
  eventScreenRect(eventId: string): { x: number; y: number; w: number; h: number } | null;
  findEvent(id: string): SwimEvent | null;
  render(): void;
  hitTest(x: number, y: number): string | null;
  dispose(): void;
}

/** A saved comparison report (对比基线) — host-owned list, the library only renders and selects. */
export interface Baseline {
  /** Opaque identity, unique per host list and stable while the entry stays;
   *  hosts mint ids with the barrel's `newBaselineId`. */
  id: string;
  name: string;
  /** Host-meaningful identity (absolute path / URI). The library never opens
   *  it; browser hosts fabricate a display pseudo-path. */
  path: string;
  /**
   * The baseline's operator records, in pack order (MSTT: the pack's
   * operators; bundled web hosts fill demo values on the host side). The
   * aside Operator dropdown lists them by `id`; absent = the dropdown offers
   * only Not selected.
   */
  operators?: ReportOperator[];
  /**
   * Demo data marker: the host seeds this entry from its synthetic fixtures
   * (the bundled demo list, or a demo host's browsed pick), so the web host
   * fills the demo operators and reseeds comparison values. A real report
   * opened from any path — `/data/...` is an ordinary absolute path on Linux
   * too — leaves it unset. The fact lives on the entry, never in the path.
   */
  demo?: true;
  /**
   * Pick timestamp in epoch ms (a host mtime or the pick moment). Drives the
   * derived display title (`baselineDisplayTitle`). Only a REAL positive
   * instant counts: `0` is the unknown-mtime sentinel, NaN/negative are
   * broken — all three fall to the embedded OPPROF stamp instead of
   * shadowing it.
   */
  pickedAt?: number;
}

/** What the host file dialog resolved after the picker + press; `null` = cancelled. */
export interface BaselinePick {
  path: string;
  /** Display name; the root falls back to the path basename when omitted. */
  name?: string;
  /** File mtime (epoch ms) — the derived title's timestamp; defaults to the pick moment. */
  pickedAt?: number;
}

/**
 * The selected baseline's adapted pack, supplied by the host: it adapts the
 * baseline bytes itself via the public `loadReportSource` and tags the result
 * with the baseline id it belongs to. The root ignores a payload whose id does
 * not match the current selection. The library never reads the filesystem.
 */
export interface BaselineReportData {
  baselineId: string;
  report: AdaptedReport;
}

/** Every checked baseline's adapted pack, keyed by baseline id (host-owned). */
export type BaselineReports = Record<string, BaselineReportData>;

/**
 * One comparison row in the aside (对比基线, 1130 baseline rows): the report a
 * row compares against + the pack operator it compares from. A row holds one
 * distinct `(baselineId, operatorId)` pair — the same report may repeat with
 * different operators, so the aside's row cap is the SUM of the checked
 * baselines' operator counts (the `+` disables once every pair is used, the
 * row setters resolve a taken pair to the next free operator, and a switch
 * onto a report with NO free pair is a no-op — a pair is never duplicated).
 * The FIRST row is the primary and drives the aside, the rest surface only in
 * the per-value hover popups.
 *
 * Host-owned like the checked set (the viewer renders and emits
 * `update:baselineRows`); `operatorId` is `''` until picked, which resolves to
 * the pack operator matching the open report's `opName`, else the first.
 */
export interface BaselineRow {
  /** Row identity — stable across baseline/operator switches so the row never remounts. */
  id: string;
  baselineId: string;
  operatorId: string;
}
