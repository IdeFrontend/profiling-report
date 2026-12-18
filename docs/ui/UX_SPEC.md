# UX Specification — Profiling Report

Complete user-experience specification for the Ascend OP profiling report viewer (`.npu-rep`), derived from design sketches in this folder.

**Related appendices**

| Doc | Role |
|-----|------|
| [DOMAIN_AND_USERS.md](../context/DOMAIN_AND_USERS.md) | Who the user is, pain points, glossary |
| [VIEW_DATA_REQUIREMENTS.md](../formats/VIEW_DATA_REQUIREMENTS.md) | Required inputs per chart/view; hide rules |
| [COLOR_TOKENS.md](COLOR_TOKENS.md) | Normative sketch colors |
| [UI_OVERVIEW.md](UI_OVERVIEW.md) | Layout regions |
| [INTERACTIONS.md](INTERACTIONS.md) | Low-level gestures and pointer rules |
| [FEATURE_MATRIX.md](FEATURE_MATRIX.md) | MVP vs Phase 2+ feature checklist |
| [COMPONENTS.md](../architecture/COMPONENTS.md) | Vue component and model names |

Sketch filenames below are relative to `docs/ui/`.

**Legend:** **M** = MVP · **P2** = Phase 2+

---

## 1. Purpose and scope

### User

Operator (OP) developer tuning Ascend / CANN kernels inside **MSTT** (and later similar Vue hosts). Goal: understand where time goes on AI Core pipes, whether utilization is balanced, and which intervals dominate latency. Full domain narrative, pain points, and glossary: [DOMAIN_AND_USERS.md](../context/DOMAIN_AND_USERS.md).

### In scope

- Library **Timeline** report shell opened on `.npu-rep`
- Right-side analytics modes shown in sketches (stats, PIPE, memory, hardware)
- Selection / hover / zoom behaviors that coordinate multiple panes

### Out of scope (host or other products)

- MSTT performance explorer tree and “add visualization” flows (context only — `source/930/EntryPoint/screenshot.png`)
- MindStudio Insight `.bin` operator Source/Cache graphs
- System-level Insight (training/cluster) timelines

### Phasing

- **MVP:** Timeline experience end-to-end (overview + swimlane + summary/PIPE + hover/select). **源码** only when the pack has real Source data; **详情** / **缓存** are not in the chrome ([UI-37](../context/decisions/UI.md)).
- **P2:** Roofline polish, hardware aside depth, deps extras, multiselect, context menu. Mid-row gutter 统计 deferred ([UI-47](../context/questions/deferred.md)).

Fidelity of lane content depends on trace richness. Product **target** is sketch-like multi-core lanes ([questions](../context/questions/) DATA-31); sample fixture may be thinner. UX still applies; empty or thinner data **hides** optional surfaces ([VIEW_DATA_REQUIREMENTS](../formats/VIEW_DATA_REQUIREMENTS.md)).

---

## 2. Usage scenarios

### S1 — Open report and get overview (M)

| | |
|--|--|
| **Goal** | See total time, high-level util, PIPE occupancy, and a readable timeline at a glance |
| **Trigger** | User opens a `.npu-rep` from MSTT results |
| **Steps** | 1) Host opens panel 2) Library loads models 3) Timeline tab active 4) Aside shows summary + PIPE 5) Swimlane + overview charts fill main pane |
| **Success** | User can answer “how long?” and “which pipes dominate?” without clicking events |
| **Sketches** | `source/930/EntryPoint/screenshot.png`, `source/930/EntryPoint/screenshot.png`, `source/930/EntryPoint/screenshot.png` |

### S2 — Find busy / idle regions on the timeline (M)

| | |
|--|--|
| **Goal** | Locate dense activity vs gaps across lanes |
| **Trigger** | After S1; user zooms/pans |
| **Steps** | Zoom around interest; pan; optionally expand gutter groups; scan colored blocks and idle gaps |
| **Success** | User identifies a time window and lanes worth inspecting |
| **Sketches** | `source/930/EntryPoint/screenshot.png`, `source/930/EntryPoint/screenshot.png` |

### S3 — Inspect one event (M)

| | |
|--|--|
| **Goal** | Learn name and timing of a specific interval |
| **Trigger** | Pointer over / click on a swimlane block |
| **Steps** | Hover → tooltip; click → selection + detail strip; click empty → clear |
| **Success** | User has name, start, duration, end without leaving Timeline |
| **Sketches** | `source/930/SearchHighlight/screenshot.png`, `source/930/EntryPoint/screenshot.png`, `source/930/EntryPoint/screenshot.png` |

### S4 — Compare utilization across cores / lanes (M)

| | |
|--|--|
| **Goal** | Spot imbalanced cores or pipes |
| **Trigger** | Viewing gutter util bars and PIPE aside |
| **Steps** | Read util bars in gutter; optionally switch Card-header metric (时钟周期 / 利用率) to compare alternate views; compare PIPE ranking in aside; expand a core to see child pipes |
| **Success** | User can point to hottest / coldest lanes under the chosen metric |
| **Sketches** | Util bars + metric dropdown in `source/930/EntryPoint/screenshot.png`; [`SwimlaneView/visual/metric-dropdown-closed.png`](../../src/ui/TimelineView/SwimlaneView/visual/metric-dropdown-closed.png) |

### S5 — Drill into PIPE / compute / memory metrics (M1)

| | |
|--|--|
| **Goal** | Rank pipes and inspect raw CSV counters for a selected block |
| **Trigger** | After S1; user needs more than bar chart |
| **Steps** | Read PIPE bars; if MIX, toggle Cube \| Vector; open compute detail tabs (PipeUtilization / ArithmeticUtilization / ResourceConflictRatio); type to filter field labels; open memory tabs + block switcher; optionally 查看全部 |
| **Success** | User ranks pipes and inspects raw fields without invented formulas |
| **Sketches** | Bars: [`v930/compute-load`](./source/930/ComputeLoadAnalysis/screenshot.png). Details: [`v930/compute-load-detail`](./source/930/ComputeLoadAnalysisDetails/screenshot.png), [`v930/memory-load-detail`](./source/930/MemoryLoadAnalysisDetails/screenshot.png) |
| **Components** | `PipeOccupancyPanel`; `SummaryCategoryList` (All); `CsvFieldListPanel` (picked block) — see [COMPONENTS](../architecture/COMPONENTS.md) |

### S6 — Analyze memory paths (M2)

| | |
|--|--|
| **Goal** | Understand bandwidth / path load across L1/L2/UB/GM |
| **Trigger** | After S1; topology is on the stacked 报告统计 scroll |
| **Steps** | View topology under PIPE; the diagram's own bar zooms it (**放大** / **缩小** / **适应窗口**, PR-MEMTOP-015) or opens **全屏**, which covers the report with the same diagram; the five heat units (`L1` / `UB` / `L0A` / `L0B` / `L0C`, [UI-60](../context/decisions/UI.md)) hover-highlight and are clickable — a click opens **全屏** with that unit's heat panel selected; **详情** opens memory CSV field list; correlate with timeline window |
| **Success** | User identifies memory-bound paths; the fullscreen right panel shows the selected unit's allocation grid (biprof §11.2.3.2) |
| **Sketches** | `source/930/MemoryLoadAnalysisDetails/screenshot.png`, `source/930/MemoryLoadAnalysisZoomFullscreen/screenshot.png`, `source/930-legacy/v930-sim/memory-topology-fullscreen.jpeg` |

### S7 — Review hardware context (P2)

| | |
|--|--|
| **Goal** | Confirm device / host / HBM context for the run |
| **Trigger** | “更多” on summary or hardware aside mode |
| **Steps** | Open hardware details; read chip / core / memory inventory |
| **Success** | User knows which NPU configuration produced the report |
| **Sketches** | `source/930/ReportStatisticsMoreHardwareInfo/screenshot.png`, `source/930/EntryPoint/screenshot.png` annotations |
| **Depends** | **Out of MVP** until further specs ([DATA-34](../context/decisions/DATA.md)) |

### S8 — Follow dependencies / multi-select (P2)

| | |
|--|--|
| **Goal** | Understand causal links or aggregate a time slice |
| **Trigger** | Select event with deps enabled; or marquee drag on the swimlane |
| **Steps** | Toggle dep links; select event → dependency mini-graph; marquee drag → summary table + axis Δt; context menu pin |
| **Success** | User sees predecessors/successors or slice aggregates |
| **Sketches** | `source/930/EntryPoint/screenshot.png`, `source/930/EntryPoint/screenshot.png`, `source/930/EntryPoint/screenshot.png` |

### S9 — Secondary tabs (源码 enabled)

| | |
|--|--|
| **Goal** | Switch between Timeline and Source |
| **Trigger** | User clicks **源码** when the pack has a real Source model (or the host passes `'sourceTab'` plus a non-mock model) |
| **Steps** | Load Source | SASS surface (`v930-source/source-correlation`); return to **时间线** restores view state |
| **Success** | Source opens with the real correlation model; packs without embeds hide 源码; **详情** / **缓存** are not in the chrome ([UI-37](../context/decisions/UI.md)) |
| **Sketches** | [`v930-source/source-correlation`](./source/930-legacy/v930-source/source-correlation.jpeg); tab chrome in `source/930/EntryPoint/screenshot.png` |
| **Data** | [source view packet](../views/source.md) · [compute FORMAT](../formats/compute/FORMAT.md) |

---

### S10 — Open emulate `.npu-rep` (M)

| | |
|--|--|
| **Goal** | Open an npu_emulate report with the same host path as compute |
| **Trigger** | User selects `report_*.npu-rep` packed by emulate (contains emulate `manifest.json`) |
| **Steps** | Host opens `.npu-rep` → library detects emulate profile ([PROC-8](../context/decisions/PROC.md)) → Timeline from `PipeTrace.json`; **no** summary cards / pid·opType·Blocks·更多 meta ([DATA-47](../context/decisions/DATA.md)); PIPE when PipesUtilization/hist packed; Architecture Diagram when ArchDiagramMetrics maps ([DATA-48a](../context/decisions/interim/DATA.md), interim plated chrome); Memory Utilization Heatmap when Layout+Cells are packed (fullscreen panel, five tabs, [DATA-50](../context/decisions/DATA.md) / [UI-60](../context/decisions/UI.md)); Roofline when points exist ([DATA-57a](../context/decisions/interim/DATA.md#data-57a); AnalysisState gates only when that CSV is packed; `roofline.json` fallback when the Roofline CSVs are absent); CANNBot on compute/memory sections when those mount; overview / hardwareDetails **hidden** (gaps) |
| **Success** | Swimlane usable; PIPE + arch diagram when CSVs present; heat panel on the fullscreen topology when Layout+Cells are packed; no summary cards/meta; CANNBot compute/memory payloads emit; no hard error for missing compute CSVs; no invented OpBasicInfo/PipeUtilization ([DATA-45](../context/decisions/interim/DATA.md#data-45), [DATA-47](../context/decisions/DATA.md)) |
| **Sketches** | Same Timeline chrome as S1; emulate surfaces per [views catalog](../views/README.md) / [product-sections emulate TOC](../views/product-sections.md#emulate-profile) |

---

## 3. Information architecture

### Host chrome (not library)

- Editor tab title: report filename (e.g. `result.npu-rep`; sometimes beside `trace.json`)
- Explorer: performance tuning / anomaly folders (`source/930/EntryPoint/screenshot.png`) — **host**

### Library chrome

| Element | MVP | Notes |
|---------|-----|-------|
| Secondary tabs: OP算子 / **概览** / **时间线** / 源码 | Timeline always; Overview only with operator rows (`OpBasicInfo.csv` or the `OpInfoSummary` fallback); Source only with real embeds. **详情** / **缓存** omitted ([UI-37](../context/decisions/UI.md)) | 概览 = operator table + 低利用率 (underutilization) dock; a new source without operator rows falls back to 时间线; 源码 hidden without data |
| Toolbar | Search, zoom, toggle aside | Extra icons P2 |
| Main Timeline layout | Gutter + overview + swimlane + aside + detail | See UI_OVERVIEW |

### Timeline regions → components

| Region | Component(s) |
|--------|----------------|
| Toolbar | `ReportToolbar` |
| Gutter | `LaneGutter` |
| Overview charts | `OverviewCharts` |
| Time axis | `TimeAxis` |
| Swimlane | `SwimlaneCanvas` |
| Aside stats / PIPE | `StatsSummaryPanel`, `PipeOccupancyPanel` |
| Aside hardware / memory / pipe list | P2 panels |
| Detail | `DetailPanel` (MVP); richer bottom dock P2 |
| Tooltip | `EventTooltip` |

---

## 4. Surface catalog — static vs interactive

Interactivity classes:

- **static** — display only for MVP
- **semi** — updates with shared state (time/scroll) but limited or no direct editing
- **interactive** — primary pointer/keyboard targets

| Surface | Class | Inputs | Updates / linked views | Phase |
|---------|-------|--------|------------------------|-------|
| Summary cards (time, compute, BW, util) | static (MVP) | —; P2: “更多” click | P2 → hardware aside | M / P2 |
| PIPE occupancy bars | static (MVP) | —; P2 optional: click → focus lanes | Display only MVP | M |
| Roofline chart | interactive | Hover points; legend titles toggle series; AIV/AIC heads toggle the group (axes fixed) | Tooltip on points | P2 |
| Overview Cube/Vector charts | semi | Follow time window; P2 brush | Aligned with swimlane/axis | M (brush P2) |
| Time axis + playhead | interactive | Click/drag playhead; pan zone | `timeWindow` / playhead | M |
| Swimlane event blocks | interactive | Hover, click, pan, zoom | Tooltip, selection, detail | M |
| Lane gutter | interactive | Expand/collapse; wheel scroll sync | Row set + `scrollY` | M |
| Event tooltip | interactive (transient) | Hover | Shows timing | M |
| Detail strip / bottom dock | interactive (selection-driven) | Cleared by empty click | Bound to selection | M / richer P2 |
| Pipe field list + search | interactive | Type filter, scroll | Filtered rows + substring highlight chip (UI-43) | M1 |
| Memory topology | semi / interactive | Zoom bar (缩小 / 放大 / 适应窗口) on the diagram; click nodes P2 | Field highlight | M2 |
| Memory field list + search | interactive | Type filter, scroll; block switcher; 查看全部 | Filtered rows + substring highlight chip (UI-43) | M1 |
| Hardware details | static / semi | Scroll | — | P2 |
| Dependency link curves | interactive | Toggle visibility; click link | Selection / detail | P2 |
| Context menu | interactive | Right-click | Pin / actions | P2 |
| Multi-select summary table | interactive | Marquee drag (unmodified) | Aggregate table + axis Δt | P2 |
| Display control (units / cycles) | interactive | Dialog controls | Axis unit labels | P2 |
| Secondary tabs | static | 源码 visible and disabled; no click | Timeline stays the only surface; 详情 / 缓存 not rendered ([UI-37](../context/decisions/UI.md)) | M |

---

## 5. Cross-view coordination (sync model)

Shared state aligns with `SwimlaneViewState` + selection/hover ([COMPONENTS.md](../architecture/COMPONENTS.md)):

```mermaid
flowchart TB
  ViewState["timeWindow scrollY selection hover search measureMode measureRange"]
  ViewState --> TimeAxis
  ViewState --> OverviewCharts
  ViewState --> SwimlaneCanvas
  ViewState --> LaneGutter
  Selection["selectedEvent"] --> DetailPanel
  Selection --> DepsLayer
  Hover["hoveredEvent"] --> EventTooltip
  Search["searchQuery"] --> SwimlaneHighlight
  Measure["measureRange"] -->|"local overlay only"| SwimlaneCanvas
```

### Sync rules

1. **Time window** — Zoom/pan updates `timeWindow`. `TimeAxis`, `OverviewCharts`, and `SwimlaneCanvas` always share the same window.
2. **Vertical scroll** — Wheel over swimlane/gutter updates `scrollY`; gutter labels and lanes stay row-aligned.
3. **Hover** — Sets `hoveredEventId` only. Does **not** change selection, detail strip, or aside content.
4. **Selection** — Click event sets `selectedEventId`, fills `DetailPanel`, may dim non-selected events. Empty click clears selection and detail. P2: drives dependency graph and link emphasis.
5. **Search** — Highlights or filters matching event names. Does not clear selection on MVP. P2: Enter jumps to next match (may move time window).
6. **Aside mode** — Switching summary ↔ PIPE ↔ compute details ↔ memory **preserves** timeline view state and selection.
7. **Lane expand/collapse** — Changes visible row set only; does not reset `timeWindow`.
8. **Playhead** — Visual marker; MVP may track click position or view center. Does not by itself change selection.
9. **Tab switch (P2)** — Leaving Timeline keeps serialized view state for restore when returning.
10. **Time-range measure (M2)** — `measureMode` / `measureRange` drive the swimlane overlay only. **Does not** change `timeWindow`. **Does not** recompute the aside or other views (cards, PIPE, details, memory, Roofline).
11. **Hover gap measure (default mode)** — hovering the free gap between adjacent events renders a transient, non-interactive Δt overlay only. **Does not** change `timeWindow`, selection, hover, or any other view; frozen (pan-captured) while panning; hidden in measure mode.
12. **Alt event measure (default mode)** — Alt+click anchor + Alt+hover Δt is a local, ephemeral overlay only. **Does not** change `timeWindow`, selection, hover, or any other view; clears on Alt release / Esc / toggle; hidden in measure mode.

---

## 6. Interaction flows

Gesture primitives: [INTERACTIONS.md](INTERACTIONS.md).

### Flow S1 (M)

1. Host opens `.npu-rep` → `ProfilingReport` loads.
2. On success: Timeline visible; aside = summary + PIPE; overview charts shown if `OverviewSeries` present else hidden.
3. User reads summary without further input.

### Flow S2 (M)

1. User Ctrl/Cmd+wheel or uses zoom slider → `timeWindow` shrinks/expands around cursor/center.
2. User pans (Shift+wheel or trackpad horizontal scroll) → window slides; charts/axis/swimlane move together.
3. User expands a core in gutter → child pipe lanes appear.

### Flow S3 (M)

1. Pointer enters event → tooltip with name/start/dur/end (`source/930/TaskHover/screenshot.png`).
2. Click → selection styling + `DetailPanel` (`source/930/EntryPoint/screenshot.png`).
3. Click background → clear selection and strip.

### Flow S4 (M)

1. User scans gutter % bars and PIPE aside ranking.
2. Optionally expands hottest core for pipe children.

### Flow S5 (M1)

1. MVP: read PIPE bars in aside.
2. Open pipe details list; type filter (e.g. `aic_mte3`) hides non-matching rows and highlights the matching substring ([UI-43](../context/decisions/UI.md)); inspect values (`source/930/ComputeLoadAnalysisDetails/screenshot.png`).

### Flow S6–S9

- **S6:** Aside → memory topology (static SVG + data-driven labels, [UI-38](../context/decisions/UI.md)) → zoom bar on the diagram (缩小 / 放大 / 适应窗口, PR-MEMTOP-015) → optional **全屏** overlay or details list.
- **S7:** Deferred — hardware aside **out of MVP** ([DATA-34](../context/decisions/DATA.md)).
- **S8:** Enable dep links → select event → mini-graph; or multi-select → table; right-click → pin (`source/930/EntryPoint/screenshot.png`, `source/930/EntryPoint/screenshot.png`).
- **S9:** Click **源码** → Source | SASS surface; return to **时间线** restores view state; **详情** / **缓存** are not in the chrome ([UI-37](../context/decisions/UI.md)).

---

## 7. Feedback, empty, and error UX

| Condition | UX |
|-----------|-----|
| No `OverviewSeries` | Hide `OverviewCharts` ([DATA-32](../context/decisions/DATA.md)) |
| Optional CSV / panel inputs missing | Hide related surface ([VIEW_DATA_REQUIREMENTS](../formats/VIEW_DATA_REQUIREMENTS.md)); Timeline still works if trace present |
| Summary formulas (DATA-33) | **Interim [DATA-33a](../context/decisions/interim/DATA.md):** duration; **[DATA-33h](../context/decisions/interim/DATA.md)** compute Cube\|Vector when `computeCard` exists; **[DATA-8](../context/decisions/DATA.md)** bandwidth 读\|写 (summed sides, score = measured ÷ peak); **DATA-9 / DATA-10** AICore dual 并行\|负载 when `parallelUtilization` / `parallelBalance` exist (else title + `N/A`) |
| Trace missing / invalid | Error state on root; emit `error`; do not show broken swimlane |
| All AIC fields `NA` (vector-only) | Show AIV-derived PIPE; do not invent Cube series |
| Search no matches | Neutral empty hint in toolbar/results; swimlane unchanged except clear highlights |
| Loading | Progress/placeholder in panel until `ready` |

---

## 8. Accessibility and density

- **DOM:** gutter labels, toolbar, aside panels, tooltips, detail strip — keyboard-focusable where practical.
- **Canvas/WebGL:** interval glyphs only; not the sole carrier of text.
- **Input:** mouse + wheel + toolbar, plus W/S/A/D zoom/pan and a shortcut-help popover (PyPTO parity; [UI-41](../context/decisions/UI.md)).
- **Density:** support zoom from full-trace overview to ns-scale intervals; labels appear when block width allows (FEATURE_MATRIX).

---

## 9. Traceability

| Scenario / surface | FEATURE_MATRIX (examples) | Components | Sketches |
|--------------------|---------------------------|------------|----------|
| S1 overview | Report summary, PIPE bars, Timeline tab | `ProfilingReport`, `StatsSummaryPanel`, `PipeOccupancyPanel` | `v930/entry`, `v930/report-stats-open` |
| S2 navigate | Zoom/pan, time axis | `ReportToolbar`, `TimeAxis`, `SwimlaneCanvas` | `swimlane`, `general` |
| S3 inspect | Hover tooltip, single select, detail | `EventTooltip`, `DetailPanel` | `v930/task-hover`, `v930/detail-strip-raised` |
| S4 util compare | Lane gutter util bars, PIPE | `LaneGutter`, `PipeOccupancyPanel` | overview sketches |
| S5 pipe drill | PIPE bars M; compute/memory field lists M1 | `PipeOccupancyPanel`, `SummaryCategoryList`, `CsvFieldListPanel` | `v930/compute-load`, `v930/compute-load-detail`, `v930/memory-load-detail` |
| S6 memory | Memory topology M2 (zoom bar + 全屏) | `MemoryTopologyPanel` | `v930-sim/memory-topology-zoom`, `v930-sim/memory-topology-fullscreen` |
| S7 hardware | Hardware details P2 | `HardwareDetailsPanel` | `sidebar_details` |
| S8 deps / multi | Deps, multiselect, context menu P2 | `SwimlaneCanvas` (dep curves in renderer), etc. | `swimlane_selection`, `_multiselect`, `_context_menu` |
| S9 tabs | OP算子 / 源码 tabs (M): 时间线 active, 源码 disabled, 详情 / 缓存 omitted | `ReportToolbar` | tab chrome in overviews |
| Overview charts | Cube/Vector charts | `OverviewCharts` | `v930/entry`, `v930/report-stats-open` |
| Roofline | Roofline P2 | `RooflinePanel` | `v930/entry`, `v930/report-stats-open` |

---

## 10. Open UX dependencies

| Topic | Question | UX impact until resolved |
|-------|----------|---------------------------|
| Trace richness | DATA-31, DATA-35 | Lane taxonomy may be thinner than sketches; hierarchy collapses to available threads |
| Overview series | DATA-32 | Charts hidden if no series |
| Summary formulas | DATA-33 / [DATA-33a](../context/decisions/interim/DATA.md) / [DATA-8](../context/decisions/DATA.md) / [DATA-33h](../context/decisions/interim/DATA.md) / [DATA-9](../context/decisions/DATA.md) / [DATA-10](../context/decisions/DATA.md) | Duration + compute/BW (BW per DATA-8); AICore dual columns when parallel fields present; BW peak/score via DATA-5–7 (`summary.jsonl` SOL 1600) |
| Hardware aside | DATA-34 / UI-30, UI-31 | **更多** always opens; missing HardwareInfo → **缺少 hardware info** |
| Dependencies | DATA-36 | S8 dep flows blocked |
