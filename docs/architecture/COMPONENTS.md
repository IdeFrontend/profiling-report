# Reusable Components and Models

Normative catalog of models, adapters, renderer APIs, and Vue components for the profiling-report library. Aligns with [ARCHITECTURE.md](ARCHITECTURE.md) (shared UI + adapters) and [FEATURE_MATRIX.md](../ui/FEATURE_MATRIX.md).

**Legend:** **M** = MVP · **P2** = Phase 2+ (named now; not required to implement yet)

## Layering

```text
    adapters  →  domain models  →  Vue ui + swimlane renderer
```

| Layer | Ships | Public? |
|-------|-------|---------|
| Adapters | Format → models | Yes (`parseRep`, `loadReportSource`, …) |
| Domain | Canonical DTOs + pure helpers | Types yes; helpers via deep import |
| `SwimlaneRenderer` | Imperative timeline backend | Deep import (advanced hosts) |
| Vue UI | `ProfilingReport` and panels | Yes — `ProfilingReport` is the default host entry |

```text
ProfilingReport
├─ ReportToolbar (+ measure toggle M2)
├─ ReportLayout (main | aside)
│  ├─ TimelineView
│  │  ├─ TimeOverviewBar
│  │  ├─ TimeAxis → AxisRuler, CursorTimestamp
│  │  ├─ OverviewCharts
│  │  └─ SwimlaneView → LaneGutter, SwimlaneCanvas (dep curves), Card strips + swim cursor
│  └─ StatsAside
│     ├─ StatsSummaryPanel
│     ├─ PipeOccupancyPanel (+ Cube|Vector toggle M1)
│     ├─ CsvFieldListPanel (compute + memory detail tabs M1)
│     ├─ SummaryCategoryList (All-scope summary.jsonl detail M1)
│     ├─ RooflinePanel (M2)
│     ├─ SpeedOfLightPanel (M2, DATA-65)
│     ├─ MemoryTopologyPanel (M2)
│     └─ HardwareDetailsPanel (M1 interim DATA-34a)
├─ DetailPanel → DetailSummary, DetailParameter (P2), DetailRelevant (P2)
├─ EventTooltip (overlay)
├─ ContextMenu (P2 overlay)
└─ MultiSelectSummary (P2 overlay)
```

Full tree with visual-pack marks: [`src/ui/COMPONENT_TREE.md`](../../src/ui/COMPONENT_TREE.md).

## Design principles

1. **Models are format-agnostic; adapters are format-specific.** UI never switches on “`npu-rep` vs PyPTO”.
2. **One interactive timeline surface** (`SwimlaneRenderer`). Lane labels, tooltips, and gutters stay DOM where possible (a11y, i18n, hit-testing simplicity).
3. **Report panels consume view-models**, not CSV column names or raw Chrome Trace events.
4. **Compose small components** — avoid a god-root like PyPTO `swimGraphComplete.vue`.
5. **P2 names freeze the roadmap** without blocking MVP API freeze for core models and `ProfilingReport` props.

---

## Canonical models

### `SwimlaneModel` (M)

Root timeline document: `processes[]`, `minTime`, `maxTime` (**nanoseconds**), optional `metadata`.

**Why:** Single contract for every adapter. Shared swimlane UI and renderer depend only on this shape ([ARCHITECTURE](ARCHITECTURE.md)). Adapters convert CSV µs / Chrome Trace units into ns before UI.

### `SwimProcess` / `SwimThread` / `SwimEvent` (M)

- **Process** — Card / top group: `id`, `name`, optional `utilization`, `threads[]` (comm / compute / hbm / flat CTEF lanes)
- **Thread** — lane or nested folder: `id`, `name`, optional `utilization`, `events[]`, optional `children[]`, optional `categoryKey` (`comm` \| `compute` \| `hbm`) for localized gutter labels ([LOCALIZATION](../ui/LOCALIZATION.md))
  - **Leaf** = no / empty `children` → paints events (may be `[]` spacer)
  - **Folder** = non-empty `children` → lane-style gutter row (chevron + util); events ignored
- **Event** — interval: `id`, `name`, `startTime`, `duration`, optional `dependencies`, `args`

**Why:** Matches Onboard/Simulator → Card → Core → Unit → Pipe → Slot ([UI-71](../context/decisions/UI.md)). Only the root `SwimProcess` uses group-header chrome. Optional `args` / `dependencies` hold format extras. Missing utilization → gutter without bars. Flat CTEF stays valid (no `children`).

### `ReportViewModel` (M)

OP-report analytics bundle: `summary`, optional `computeCard` (DATA-33h), optional `bandwidthCards[]` (DATA-33g), `pipeOccupancy[]`, optional `overviewSeries[]`, optional `roofline`, optional `speedOfLight` (DATA-65 standalone SOL carrier), and later optional sections for P2 panels.

**Why:** Separates Ascend OP report chrome from the timeline. PyPTO-only hosts can omit it; the `npu-rep` adapter always fills what CSVs allow.

### `SummaryMetrics` (M)

Op name/type, task duration, optional raw frequency / `coreCount` / meta fields, and AICore **并行使用率** / **负载均衡度** fractions (`parallelUtilization` / `parallelBalance`, **DATA-9 / DATA-10**). **Do not** put compute TFLOPS on `summary` — those live on `computeCard` (DATA-33h). I/O BW is `BandwidthCardModel[]` on `ReportViewModel` ([DATA-33g](../context/decisions/interim/DATA.md)), not `summary.ioBandwidth`.

**Why:** `StatsSummaryPanel` must not invent formulas; adapter maps clear columns plus documented DATA-33g / DATA-33h / DATA-9–10 fields.

### `BandwidthCardModel` (M, DATA-33g)

`{ id: 'input' | 'output', sides: { side, measuredGBs, peakGBs }[] }`. Peak is the sketch 1600 GB/s constant until Product supplies a field. UI displays GB/s (UI-34). Optional on `ReportViewModel` (omit when unused). UI collapses to one **带宽利用率** card with **读 \| 写** (aggregation OPEN).

**Why:** Hide-if-NA per side. Same card chrome as duration. Layout follows refreshed `summary-cards.png`.

### `ComputeCardModel` (M, DATA-33h)

`{ sides: { side: 'aic' | 'aiv', measuredTflops, peakTflops }[] }`. UI labels **Cube** / **Vector**. Optional on `ReportViewModel`.

**Why:** Separate cube/vector columns per UI-33 / Product “分开统计”.

### `PipeOccupancyItem` (M)

`{ id, label, ratio, colorKey, side?: 'cube' | 'vector' }` for PIPE bars. `colorKey` maps to [COLOR_TOKENS](../ui/COLOR_TOKENS.md).

**Why:** Stable panel props; color keys align gutter/timeline/legend without hard-coding hex in three places. M1 Cube|Vector toggle filters by `side`.

### `CsvTableModel` (M1)

`{ fileName, headers: string[], rows: Record<string, string>[], blockIds: string[] }` for searchable detail tabs. Adapter also exposes raw CSV text for 查看全部.

**Why:** One panel component serves PipeUtilization / ArithmeticUtilization / ResourceConflictRatio / Memory* / L2Cache.

### `OverviewSeries` (M)

`{ id, label, points: { t, v }[] }` for overview chart tracks. Filled from product `Sampling.json` `ph:C` counters ([DATA-39](../context/decisions/DATA.md)) — one series per counter name present.

**Why:** Isolates the time-series source from PIPE ratios ([DATA-32](../context/decisions/DATA.md)). `OverviewCharts` hides when the array is empty.

### `SwimlaneViewState` (M / M2)

Visible `[startTime, endTime]`, `scrollY`, `selectedEventId`, `hoveredEventId`, `searchQuery`, aside visibility. **M2:** `measureMode: boolean`, `measureRange: { startUs: number, endUs: number } | null`.

**Why:** Interaction state is not part of the immutable report model; unit-testable; host may persist zoom/selection. Measure range is a local overlay; it does not drive aside recompute.

### `SelectedEvent` (M)

Emit payload: `id`, `name`, `startTime`, `duration`, `endTime`, optional `args` subset.

**Why:** Stable MSTT/host contract for selection without exposing full `SwimEvent` mutability.

### `ReportCapability` (M)

String union flags, e.g. `roofline` | `dependencies` | `memoryDiagram` | `hardwareDetails` | `sourceTab` | `cacheTab` | `aicpu`.

**Why:** Feature gating without `if (format === 'pypto')` in components. Host/adapter declares what data exists.

### `RepManifest` / `RepEmbeddedFile` (M, adapter-internal)

Parsed `.rep` file table (name, type, origin, offset, length) before decoding payloads.

**Why:** Keeps binary container details ([REP_FORMAT](../formats/REP_FORMAT.md)) out of Vue and out of `SwimlaneModel`.

### Not in shared core

- Insight `.bin` structures — stay in MindStudio Insight.
- PyPTO Mix/wrap/AICPU-specific graphs — live in a future adapter’s private types until mapped into `SwimEvent` / capabilities.

---

## Adapters and renderer (non-Vue)

### `RepAdapter` / hardware path (M)

`ArrayBuffer` → `{ swimlaneModel, reportModel, capabilities? }` for **hardware** leaves (and classic fixtures). Entry: `loadReportSource` → `adaptPayloads`.

**Why:** Sole module that knows hardware CSVs + `PipeTrace.json` / `trace.json`. Profile detection hub: [ADAPTERS.md](../formats/ADAPTERS.md).

### `adaptEmulate` (M4 / Sept 30)

Simulator leaf payloads (`manifest.json` + optional `PipeTrace.json` + PipesUtilization/hist + `ArchDiagramMetrics` + optional `Roofline*.csv`) → same `AdaptedReport`. Sept 30: Timeline + PIPE + Architecture Diagram (`archDiagram`, interim plated chrome) + Roofline when points exist ([DATA-57a](../context/decisions/interim/DATA.md#data-57a); AnalysisState gates only when that CSV is packed); summary cards/meta **out** ([DATA-47](../context/decisions/DATA.md)); no inventing compute CSVs ([DATA-45](../context/decisions/interim/DATA.md#data-45)). Delivery: [milestone-4](../process/roadmap/milestone-4.md).

**Why:** Same UI models; different sources ([emulate/FORMAT.md](../formats/emulate/FORMAT.md)).

### `ChromeTraceToSwimlane` (M)

Chrome Trace Event Format → `SwimlaneModel`.

**Why:** Shared by hardware adapter, simulator adapter, and standalone CTEF (including a thin PyPTO path).

### `SwimlaneRenderer` interface (M)

```ts
interface SwimlaneRenderer {
  setModel(model: SwimlaneModel): void;
  setView(view: { startTime: number; endTime: number; scrollY: number }): void;
  /** Device-pixel backing store; `dpr` = window.devicePixelRatio (CSS↔device bridge). */
  resize(devicePixelWidth: number, devicePixelHeight: number, dpr: number): void;
  render(): void;
  /** Device-pixel coordinates (host multiplies CSS pointer by `dpr`). */
  hitTest(x: number, y: number): string | null; // event id
  dispose(): void;
}
```

**Why:** Swap Canvas ↔ WebGL without rewriting `SwimlaneCanvas` or e2e selectors on Vue chrome ([SWIMLANE_IMPLEMENTATIONS](../archive/research/SWIMLANE_IMPLEMENTATIONS.md)). Device-pixel hit-test and buffer sizing keep edges 1:1 with the display.

### `CanvasSwimlaneRenderer` (M)

Canvas 2D implementation of `SwimlaneRenderer`. Uniform `#1f1f1f` / light `#f3f3f3` event-sequence backgrounds (no zebra) with `--pr-lane-divider` on the top and bottom of each row, aligned to the gutter (dark `#3a3a3a`, light `rgba(0,0,0,0.04)`). Adjacent rows stack those edges into a 2px seam.

**Why:** Adequate for sample-scale traces; ships MVP.

### `WebGlSwimlaneRenderer` (P2 → implemented)

WebGL2 interval backend with sudu-style analytical horizontal coverage AA combined with SDF round-rect via `min(hCoverage, rrShape)`, one mesh carries every event, including duration-0 ticks (the only degenerate encoded pair); `ICACHE_MISS` ticks also pack a separate red mesh (`missChunks`, `ICACHE_MISS_COLOR` #e7434a) drawn over the hit mesh in the same row pass (#291). Blend is chosen per row: dark durable-only rows use the pre-tick additive mode `(ONE, ONE, ONE, ONE)` with alpha 0 in the FS, so nothing is composited and each pixel accumulates the coverage of every durable event that intersects it; tick rows and light lane planes use premultiplied source-over `(ONE, ONE_MINUS_SRC_ALPHA)` so a tick's gap-derived alpha accumulates into a density band and light pastels do not wash to white. Events within a lane never nest or intersect (mutually exclusive spans), so the additive half cannot overdraw. Dependency curves draw separately with premultiplied source-over `(ONE, ONE_MINUS_SRC_ALPHA, ONE, ONE_MINUS_SRC_ALPHA)` (their `CURVE_FS` emits `{vColor·a, a}`). Same uniform lane fill and top+bottom 1px dividers as Canvas. Used by default from `SwimlaneCanvas` with a Canvas2D overlay for labels/selection; falls back to `CanvasSwimlaneRenderer` when WebGL2 is unavailable. The mouse-follow cursor bar is a DOM overlay in `SwimlaneView` (under Card strips), not stroked by the renderers.

**Why:** Named interface stays stable; WebGL path ships for dense traces.

---

## Vue components

### `ProfilingReport` (M)

Root entry: accepts `source` (bytes / parsed rep) **or** prebuilt `swimlaneModel` / `reportModel`, plus `theme`, `locale`, `capabilities`, `experimentalLanes` (default false; hides emulate BUBBLES, SIMT, SIMD, FC, PUSHQ_DISPATCH, and PUSHQ_SLOT swimlane rows; PUSHQ and its queue charts stay visible), `environment` (`'vscode'` routes environment-dependent actions to the host, e.g. title-row 性能分析 → Problems; `'browser'`/omitted keeps them internal), the source-workspace hook `pickSourceWorkspace` (requests every file with a path, fills `// missing source embed:` files only; [UI-64](../context/decisions/UI.md)), and the host-owned baselines contract (`baselines` / `baselineRows` / `pickBaselineFile` / `recentBaselines` / `baselineReports` — the host-adapted packs keyed by baseline id, one per comparison row). Owns `SwimlaneViewState`. Emits `ready` | `select` | `error` | `view-full-csv` | `open-hardware-details` | `open-pipe-details` (forwarded from StatsAside) | `open-performance-hints-in-problems` (title-row 性能分析 under `environment: 'vscode'`) | `open-user-guide` | `export-html` (single-file HTML from original `source`; hidden unless `allowHtmlExport` is true — default false) | `perform-optimization` (`{ report_path: string; op_name: string }` from the **Optimize** button in either Overview or the stats aside) | `update:baselines` (the picker's checked set — every toggle and 添加报告文件 / **Add report file**) | `update:baselineRows` (the aside's comparison rows — add / remove / report / operator edits; 基线对比 / **Compare baselines** defaults one row when none exist, 取消对比 / **Cancel comparison** clears them; the root prunes rows whose baseline leaves the checked list; the host persists). Both buttons share a 1s cooldown. `perform-optimization` replaces the deprecated Overview `optimize` event. Overview supplies the selected row’s OpName and the stats aside supplies the report summary’s OpName. `select(null)` means "no single selection" — it also fires when a marquee commit swaps the single selection for a multi-selection (contract: `src/ui/ProfilingReport/ProfilingReport.spec.md`).

**Why:** Single integration surface for MSTT (and later hosts). Encapsulates adapter invocation when `source` is provided.

### `ReportToolbar` (M / M2)

Search, zoom slider, zoom-to-fit, toggle stats aside, shortcut-help popover, HTML export (`export-html`; opt-in via `allowHtmlExport`, hidden in bundled report-shell), trailing user-guide help button (`open-user-guide`; the host opens the validated URL). **M2:** measure-mode (度量模式) caliper toggle. **Baselines:** flag control after the aside toggle when the host passes `pickBaselineFile`. **Compare chrome:** on the Source tab, 源码对比 stays visible and is disabled until `compareAvailable` is true. In compare mode the band carries two inline `CardMetricSelect`s: `compare-report-select` lists only checked baselines (labelled by `baselineDisplayTitle`) and emits `update:primaryBaselineId`; `compare-operator-select` lists the selected baseline's operators (labelled by `ReportOperator.label`, falling back to the id) and emits `update:compareOperatorId`. The report pick resets the operator; the operator pick swaps only the right pane.

**Why:** Chrome must not sit inside the canvas hit-test path; matches FEATURE_MATRIX toolbar.

### `BaselinePicker` (M)

Toolbar popover for comparison baselines (对比基线; 基线 / **Baseline**) — a checkbox view of the host's `recentBaselines`: one row per report (16px design checkbox with a white checkmark + the derived display title + dimmed path). Every toggle and 添加报告文件 / **Add report file** applies immediately via `update:baselines` (the checked set IS the host list). 基线对比 / **Compare baselines** emits `compare-baselines` with the checked set and closes the popover (disabled with nothing checked); while comparing, the same right-hand slot is 取消对比 / **Cancel comparison**, which emits `cancel-comparison`, stays open and leaves the checked set untouched. There is no Add baseline step. Row titles derive via `baselineDisplayTitle`: a generated boilerplate id (OPPROF run id / uuid / the `b-…` fallback) is replaced by the report filename + the pick timestamp (`YYYY-MM-DD HH:mm`; `Baseline.pickedAt` / the pick's mtime / the OPPROF name's embedded stamp). A host-hook pick joins as a checked entry (a path already in `recentBaselines` reuses that row's id and operators; only a path with no row mints a fresh id; `pickedAt`); entries checked but missing from the recent list render as extra rows. Transient popover — no OK/Cancel; dismiss via × / second press / outside pointerdown / Escape (the 显示控制 contract), and the exposed `close()` lets the root dismiss it when the aside bar is used. Hidden when the hook is absent.

**Why:** The baseline list and the comparison rows are host-owned (library renders and forwards, host persists — ARCHITECTURE host-persistence rule; the bundled web hosts keep them session-only, the playground's **baselines** link opens the picker); the picker emits every checked-set change immediately plus the compare / cancel intents, and the aside's comparison rows are edited and emitted whole via `update:baselineRows`.

### `ReportLayout` (M)

CSS grid: gutter | main | aside (+ detail strip region). The `.pr-main` right edge is `--pr-aside-seam` (dark `#3A3A3A`, light `rgba(0,0,0,0.12)` from 1230 报告统计).

**Why:** Implements sketch regions ([UI_OVERVIEW](../ui/UI_OVERVIEW.md)) without coupling panel internals.

### `LaneGutter` (M)

Hierarchical folder/leaf labels and utilization mini-bars, scroll-synced with the timeline. Open-angle stroke chevrons on **folders** and util % inside pill bars. Card expand chrome is owned by full-width strips in `SwimlaneView` (gutter Card row is a height spacer only). Row `--pr-lane-divider` top and bottom borders align with swimlane horizontal dividers (light `rgba(0,0,0,0.04)`); adjacent rows stack to a 2px seam. Spec: [`LaneGutter.spec.md`](../../src/ui/TimelineView/SwimlaneView/LaneGutter/LaneGutter.spec.md).

**Why:** DOM text for a11y/i18n; avoids baking labels into WebGL. Hierarchy comes from `SwimProcess` / `SwimThread`.

### `TimeAxis` (M)

Ticks and playhead aligned to `SwimlaneViewState` time window. Canonical times are **nanoseconds**. **Two-tier auto ([UI-40](../context/decisions/UI.md)):** axis/cursor chrome from viewport/density `timeScaleUnit`; tooltip/detail/Δt use per-value magnitude. No manual ms/µs/ns dropdown; display mode is **Time (auto)** or **CPU clocks** when OpBasicInfo freq is present — derived per [UI-45](../context/decisions/UI.md) (tooltip + detail only; axis/cursor stay wall time).

**Why:** Shared alignment for overview charts and swimlane; playhead per INTERACTIONS.

### `OverviewCharts` (M)

Renders `OverviewSeries` as the **统计分析** block **above** the swimlane (below the time axis); **hidden** when empty ([DATA-32](../context/decisions/DATA.md) / [DATA-39](../context/decisions/DATA.md)), and when 流水视图显示 is on communication / occupancy / warpOccupy ([DATA-56](../context/decisions/DATA.md)).

**Geometry / style (v930/entry):** track height **16px**; **8px** gap between tracks; gutter labels share Timeline gutter width; area fill (~0.45 opacity) + bright stroke polyline per [COLOR_TOKENS](../ui/COLOR_TOKENS.md).

**Why:** Matches sketch density above Card/core swimlanes; Sampling counters drive tracks when present.

### `SwimlaneCanvas` (M / M2)

Mounts `SwimlaneRenderer`, maps pointer events to `hitTest` (CSS local × `devicePixelRatio`), updates hover/selection in view state. Chooses WebGL+overlay or Canvas fallback once and mounts **only** that canvas set. Sizes via `ResizeObserver` `devicePixelContentBoxSize` → `resize(deviceW, deviceH, dpr)`; CSS canvases stay `width/height: 100%`; paint waits until device buffer size is ≥ 1×1. Unmodified drag marquees a multi-selection; pan is Shift+wheel / horizontal trackpad scroll. **M2:** when `measureMode`, drag sets `measureRange` instead of marqueeing; draws shaded band + Δt.

**Why:** Thin Vue wrapper over imperative rendering — keeps LOD/WebGL out of the Vue reactivity graph.

### `EventTooltip` (M)

Hover overlay: name, start, duration, end.

**Why:** Required by [INTERACTIONS](../ui/INTERACTIONS.md); portal/overlay so it is not clipped by canvas.

### `DetailPanel` (M)

Selection details dock. MVP shows **DetailSummary** (name + timing); Parameter and Relevant columns are P2 stubs with design crops.

**Why:** Delivers select→detail without waiting on dependency data (DATA-36). Full dock chrome matches `v930/detail-strip-raised`.

### `SourceView` (M)

Single-pane 源码 tab: correlated source editor with the metrics and assembly panes. The pane bar carries one **Pick source workspace** button (`t('sourceWorkspacePick')`, `data-testid="source-workspace-hint"`) as its last control at the right edge while `workspaceAvailable` is true, Sudu has no load error, and the model has at least one path-bearing source file (`sourceResolveRequests(model).length > 0`) (`PR-SOURCE-040`). Emits `pick-workspace`; the root requests every file with a path and replaces placeholder text, leaving packed text authoritative. Empty and all-pathless models keep panes and View options but render no workspace controls even with the hook. A missing-source placeholder draws the `pr-sudu-pane__no-content` card in the code plane, with the icon pick inside it while the model is path-bearing (`PR-SOURCE-037`); the pane-bar pick stays visible for that placeholder, and the placeholder boots no Sudu editor (`PR-SOURCE-038`). The button stays after every file resolves. Sudu execution needs the host's `suduWorkerUrl` (same-origin).

**Why:** Source text may live outside a compute leaf ([UI-64](../context/decisions/UI.md)); the view stays presentational and asks the root for a workspace.

### `SourceDiffView` (M)

Two-pane 源码对比: left = open report, right = a comparison baseline. Compare is enabled by any checked baseline; the root resolves the nested default pair — the first checked baseline whose pack has a source correlation, else the first checked baseline ([UI-65](../context/decisions/UI.md)). The report and operator selectors live in the toolbar chrome, not in this view: the report list is the checked baselines and the operator list belongs to the selected baseline. A baseline with no source correlation or no files renders the left pane plus an explicit empty right pane (`source-diff-baseline-empty`, hint `sourceDiffBaselineEmpty`), with no workspace button. Each pane carries its own workspace pick at the right edge of the pane bar, after Navigate By: `currentWorkspaceAvailable` (left) and `baselineWorkspaceAvailable` (right), both requiring `pickSourceWorkspace` and at least one path-bearing source file on that side (empty or all-pathless sides hide their pick). Pane-bar labels are `sourceImport` for visible text, `title`, and `aria-label`; `workspaceTitle` props (`sourceWorkspacePick` / `sourceWorkspaceBaselinePick`) still gate visibility and label the no-content card pick. Test ids are `source-diff-workspace-pick-left` / `source-diff-workspace-pick-right`. Real source text carries no overlay; a missing-source placeholder instead shows the code-plane no-content card with its own pick (`PR-DIFF-231`). Emits `pick-current-workspace` / `pick-baseline-workspace`; the baseline fill stays in a local overlay keyed `${baselineId}:${operatorId}` and never mutates the cached pack, and the right pick follows the host hook and a path-bearing baseline: it stays while packed source text or fully resolved files are shown, and a missing hook, a pathless/empty baseline, a load error, an empty workspace title, or the placeholder's own no-content card pick hides it. The two source-diff demo files per operator are a renamed kernel variant plus one shared helper: the shared name pairs by exact path and the renamed one by basename.

**Why:** The right side may omit source even when the open report carries it; an independent pick keeps both panes readable without changing the cached baseline.

### `StatsAside` (M / M1)

Right analytics column. **Shell:** title + chart icon, title-row **性能分析** link (when hints exist; left of close) → emit `open-performance-hints`, close → emit `close` on the **report** shell only (parent clears `asideVisible`; overlay headers omit × — PR-STATS-006b), meta one-liner (**进程** / **算子类型** / **Blocks** when present), **更多** always opens (UI-30, UI-31): `HardwareDetailsPanel` when data exists, else **缺少 hardware info**; emit `open-hardware-details`. A **comparison row list** sits under the meta line **only while comparison rows exist** (the Block switcher's chrome; 基线对比 / **Compare baselines** started the comparison — selecting baselines alone leaves it hidden; UI-63 resolved), one `基线N` per `baselineRows` entry with its own report + operator dropdowns, `+` to add and `−` on every row but the first; rows are capped by the sum of the checked baselines' operator counts: the same report can repeat with a different operator, and `+` disables only when every (baseline, operator) pair is already used. Row 0 is the primary: a host-adapted `baselineReports` pack paints tone badges with deltas on the summary cards, PIPE rows, details and topology, resolved through that row's Operator select (the pack's operators; the default is the operator **matching the open report's opName**, else the first; a flat pack falls back to `summary.opName`). The other rows are compared separately (never averaged) and surface only in the per-value **hover popups** — the current value + every row's own value + delta. Rows are host-owned (`update:baselineRows`); row labels title through `baselineDisplayTitle` (filename + timestamp instead of a generated id). A pointerdown on the bar emits `baseline-bar-down` (capture), which the root uses to close the baselines popover. The bundled web glue synthesizes demo multi-operator packs so the dropdowns and popups drive per-operator comparison values. **Stacked report:** summary **2×2** sketch (duration, AICore dual 并行\|负载 from DATA-9/10, compute Cube\|Vector, bandwidth), Roofline (M2 interim DATA-37*) when points exist, SpeedOfLightPanel (its own section per DATA-65) when the carrier has bars, PIPE occupancy (+ Cube|Vector for MIX) with **详情** → compute CSV overlay, MemoryTopologyPanel with fit-window **全屏** → root overlay and **详情** → memory CSV overlay. No mode-tab switcher. Overlay header back returns to the stack (close omitted while drilled in).

**Why:** Single aside host for report chrome and analytics modes; emits keep hide/hardware intent out of presentational children.

### `StatsSummaryPanel` (M)

Cards from `SummaryMetrics`.

**Why:** Report-specific; omit when `reportModel` is absent.

### `PipeOccupancyPanel` (M / M1)

Horizontal bars from `PipeOccupancyItem[]`. **M1:** Cube | Vector segmented control when `OpType == MIX` ([`v930/compute-load`](../ui/source/930/ComputeLoadAnalysis/screenshot.png)).

**Why:** Highest-value `.rep` analytics panel in sketches; data from `PipeUtilization.csv` via adapter.

### `CsvFieldListPanel` (M1)

Searchable field list with CSV tabs, optional block switcher, **查看全部** emit (`view-full-csv`). Search hides non-matching headers and paints the matching substring as a flush navy chip. Used for compute-load details (#3) and memory details (#4) when a block is picked.

**Why:** One reusable panel for all M1 CSV drill-downs; hide empty tabs.

### `SummaryCategoryList` (M1)

Searchable `summary.jsonl` category tabs + field list for **All** block scope in compute/memory 详情. Same search filter + navy match chip as `CsvFieldListPanel` (UI-43).

**Why:** Product reports default to summary categories under **All**; without this panel's search, 详情 looked search-less until a block was picked.

### `RooflinePanel` (M2)

Log-log roofline chart from `RooflineViewModel` (DATA-37a–f interim). Axes Ops/Byte × TOps/s; roof polyline; GM point(s); op-mix labels; hover tooltip. Clicking a measured point or a ridge square pins that tooltip, and hovering another marker opens a second tip without closing the pin (PR-ROOF-016). A selected square keeps the other roofs dimmed, the same as hovering that square. The pinned tip has a copy button for its label and values. Legend chart titles toggle each series; AIV/AIC heads toggle the whole group and stay on while any child is on. When the legend scrolls horizontally, those heads stay pinned at the left of the scrollport (issue #482). 内存单元 / 通路 / 搬运 tabs remain omitted (DATA-37f). Mounted on the StatsAside stacked report after the duration card; hide when no points. The **Speed Of Light (SOL) [%]** card is a separate `SpeedOfLightPanel` section after Roofline, never a tab of this panel (DATA-65 / issue #384).

**Why:** FEATURE_MATRIX / sketches; the DATA-37 chart math lives on one chart, and the DATA-65 SOL card is its own section.

### `SpeedOfLightPanel` (M2)

Standalone **Speed Of Light (SOL) [%]** card (DATA-65 / issue #384): Cube / Vector / Memory bars on a 0–100% track with hatched remainders, integer percent labels, and a raw-percent hover tip. The bars are read directly from the producer's `SpeedOfLightData.csv` — the panel never derives SOL from Roofline, pipe utilization, or bandwidth rows. SOL is emulate-only: npu-compute reports never carry it, so the section is always hidden for them (no placeholder). Mounted on the StatsAside stacked report directly after the Roofline section; hide when the carrier has no bars. No capability flag.

**Why:** npu-emulate issue [#384](https://github.com/IdeFrontend/profiling-report/issues/384) — the producer calculates the three metrics independently, so they must not be re-derived or buried under the Roofline performance model.

### `MemoryTopologyPanel` (M2)

Static SVG memory path diagram with **data-driven edge labels** from Memory* CSVs ([UI-38](../context/decisions/UI.md), changelog #5). Mounted on the stacked 报告统计 below PIPE and again in the root **全屏** overlay; stacked **详情** / right-click open the memory CSV overlay; overlay right-click does not.

**Why:** The official chrome (`memory-topology.svg`, `v930-chrome/memory-topology`, 448×423 AIC + AIV × 2) carries the static geometry and labels; the panel only positions the adapter's values on that chrome's slots ([panel spec](../../src/ui/StatsAside/MemoryTopologyPanel/MemoryTopologyPanel.spec.md)). Hosts must serve `dist/memory-topology.svg` at the web root (`/memory-topology.svg`); the package exports it as `@huawei/profiling-report/memory-topology.svg` for copy/deploy.

### `HardwareDetailsPanel` (M1 interim DATA-34a)

Sectioned key–value list from `HardwareDetailsModel`. Prefer HardwareInfo.jsonl; else OpBasicInfo. Never invent peaks/cores/HBM.

**Why:** 更多 drill-down while Product DATA-34 inventory remains open.

### Dependency curves (P2; spec `DependencyLinksLayer`)

Predecessor/successor Bezier curves on selection. Drawn by `WebGlSwimlaneRenderer` (instanced polyline) or `CanvasSwimlaneRenderer` (2D stroke); not a Vue overlay. Spec + crops live in `src/ui/TimelineView/SwimlaneView/DependencyLinksLayer/`.

**Why:** Separate from interval fill so Canvas/WebGL backends stay simple; needs dep encoding (DATA-36).

### `ContextMenu` / `MultiSelectSummary` (P2)

Pin/context actions and multi-select aggregate table. `MultiSelectSummary` is implemented: an unmodified drag on `SwimlaneCanvas` commits a marquee (measure mode wins the gesture; pan moved to Shift+wheel / trackpad horizontal scroll). A single persistent `<footer class="pr-dock">` shell in `ProfilingReport` swaps `DetailPanel` and `MultiSelectSummary` content without remounting, so height survives mode switches. The axis Δt chrome follows the live drag and is cleared on commit. `ContextMenu` is still a stub.

**Why:** Listed in FEATURE_MATRIX; not MVP.

---

## Explicitly out of this library

| Concern | Owner |
|---------|--------|
| VS Code performance explorer / tree | MSTT host |
| Secondary tabs OP算子 / 概览 / 源码 | Library chrome: **概览** (Overview) when the pack carries operator rows (`OpBasicInfo.csv` or the `OpInfoSummary` fallback); **源码** when the pack has a real Source model; **详情** / **缓存** omitted ([UI-37](../context/decisions/UI.md)) |
| Insight `.bin` viewing | MindStudio Insight |
| PyPTO compute-graph three-column shell | pypto-tools until/unless adapted |

---

## Related docs

- [ARCHITECTURE.md](ARCHITECTURE.md) — packaging and adapter strategy
- [FEATURE_MATRIX.md](../ui/FEATURE_MATRIX.md) — MVP vs P2 features
- [views/README.md](../views/README.md) — per-view sketches + VM + fills
- [VIEW_DATA_REQUIREMENTS.md](../formats/VIEW_DATA_REQUIREMENTS.md) — legacy redirect + unextracted surfaces
- [COLOR_TOKENS.md](../ui/COLOR_TOKENS.md) — normative colors
- [UX_SPEC.md](../ui/UX_SPEC.md) — scenarios and sync model
- [INTERACTIONS.md](../ui/INTERACTIONS.md) — hover/select/zoom behavior
- [METRICS_AND_TRACE.md](../formats/compute/METRICS_AND_TRACE.md) — compute embed column detail
- [ADAPTERS.md](../formats/ADAPTERS.md) — profile detect → adapt
- [formats/README.md](../formats/README.md) — container hub
- [SWIMLANE_IMPLEMENTATIONS.md](../archive/research/SWIMLANE_IMPLEMENTATIONS.md) — Canvas vs WebGL
