# UI Overview

Written layout specification derived from design sketches in this folder. Filenames below are relative to `docs/ui/`.

For usage scenarios, static vs interactive surfaces, and cross-view sync, see **[UX_SPEC.md](UX_SPEC.md)**.

## Product chrome

Sketches place the viewer inside a VS Code–like IDE with:

- File tab: report filename (e.g. `result.npu-rep`; active), sometimes beside `trace.json`
- Secondary nav: **OP算子** (brand or multi-op selector) | **概览** (Overview; operator table + 低利用率 dock) | **时间线** (Timeline; default) | **源码**
- Left activity bar / explorer (host-owned in MSTT; not part of the Vue library shell)

**MVP:** **Timeline** is the primary view. **源码** appears only when the pack has a real Source | SASS model ([UI-37](../context/decisions/UI.md)). **详情** / **缓存** are not in the chrome (see [FEATURE_MATRIX.md](FEATURE_MATRIX.md)).

Primary overview sketch: `source/930/EntryPoint/screenshot.png`.

## Layout regions (Timeline)

```text
┌───────────────────────────────┬──────────────────┐
│  Toolbar (search, zoom, …)    │  Right analytics │
├──────────┬────────────────────┤  panel (full     │
│  Lane    │  Time axis         │  height)         │
│  gutter  │  Overview charts   │                  │
│  + util  │  Swimlane events   │                  │
├──────────┴────────────────────┴──────────────────┤
│  Bottom details (on selection) — Phase 2         │
└──────────────────────────────────────────────────┘
```

Toolbar sits **only** above the timeline (main column). StatsAside starts at the top of the right column, flush with the toolbar.

### 1. Toolbar

- Search field (event / op name)
- Zoom slider and zoom-to-fit
- Icon toggles (sketches): shortcuts help, report/stats, markers, show/hide dependency links, layer control, settings / display units

**MVP:** search + zoom (+/− / slider) + open/close right stats panel. Other icons: Phase 2+.

### 2. Time axis and overview charts

- Horizontal time ruler in milliseconds (sketches: ~0–18 ms)
- Vertical playhead / scrubber with precise timestamp (e.g. `00:06.456`)
- **统计分析** (`OverviewCharts`): stacked **area** charts (bright stroke + darker fill) for each `OverviewSeries` track, **scrollable with the swim body** (sticky copies of pinned tracks sit above the pinned-lane strip); time-aligned with the viewport window; tracks are **pinnable** (PyPTO counter parity)
- **Geometry (v930):** each chart track **16px** tall; **8px** vertical margin between tracks; gutter column width matches `LaneGutter`

**MVP:** time axis + zoom-linked overview charts from `Sampling.json` `ph:C` ([DATA-39](../context/decisions/DATA.md)) when `OverviewSeries` is present; otherwise **hide** ([DATA-32](../context/decisions/DATA.md)). See [VIEW_DATA_REQUIREMENTS.md](../formats/VIEW_DATA_REQUIREMENTS.md). Visual: [`OverviewCharts/visual/`](../../src/ui/TimelineView/OverviewCharts/visual/).

### 3. Left lane hierarchy

Product target tree ([UI-71](../context/decisions/UI.md) / [#354](https://github.com/IdeFrontend/profiling-report/issues/354)): **Onboard** (compute) or **Simulator** (emulate) → **Card → Core → Unit → Pipe → Slot**.

```text
Onboard | Simulator           ← only group header (40px)
└── Card0                     ← folder lane-row (always shown)
    └── Core0                 ← folder lane-row (always shown)
        └── Cube | AIV0       ← Unit folder
            └── SCALAR        ← Pipe leaf (or folder when slots/counters)
                └── SCALAR_SLOT00   ← Slot leaf when producer emits *_SLOTnn
        └── AIV0
            └── SIMT          ← emulate SIMT warps (#467)
                └── WARP00
                    └── WARP00_SLOT00
        └── AIC
            └── BUBBLES       ← emulate bubble lane (#468)
```

**Row chrome:** only the **Onboard / Simulator** root uses process group-header chrome. Card / Core / Unit / Pipe folders are **lane-style rows** (22px + chevron + util). Pipe/Slot leaves paint events. No Comm / Compute / HBM Storage category spacers. Emulate AICore occupancy paints thin bars on the `CoreN` row, including while that Core folder is expanded; Sub-Core utilization paints a CounterTrack on the AIC / AIV0 / AIV1 unit folder, including while that folder is expanded. Emulate UB / L1 / L0* pipes paint the memory utilization chart on the pipe row; expanding the pipe shows **Utilization (%)** and **Using Bytes (KB)**. The chart tip title is `UB Memory` / `L1 Memory` / `L0A Memory` and the same pattern for the other memory pipes.

**Lane names:** producer / synthetic model supplies explicit nodes ([DATA-35](../context/decisions/DATA.md)); viewer does not invent Card/Core hierarchy from flat `AIV0/PIPE_*` traces. Compute nesting applies `nestCardTree` (`CoreN.Unit/PIPE`) and product pid `groupN.veccoreM` (one Card0 per device; `groupN` is not a Card); emulate nests in the adapter when names parse, including unsuffixed `AIV{n}_SIMT_INSTR_WARP{nn}` and `AIC_BUBBLES` / `AIV{n}_BUBBLES`. The report hides **BUBBLES**, **SIMT**, **SIMD**, **FC**, **PUSHQ_DISPATCH**, and **PUSHQ_SLOT** swimlane rows unless **experimentalLanes** is on ([UI-71](../context/decisions/UI.md)); **PUSHQ** and its queue charts stay visible. The playground exposes that flag and starts it off. Sample `out.rep` stays thin AIV pipes until a golden arrives. Playground stress presets emit the Onboard tree.

Reference: `source/930/EntryPoint/screenshot.png`, `source/930/ReportStatisticsMoreHardwareInfo/screenshot.png` (expanded Core2.Cube).

### 4. Swimlane surface

- Color-coded duration rectangles on each lane, vertically centered between gutter-aligned row dividers
- **Multi-height lanes:** a titled leaf lane whose events overlap in time splits into non-overlapping **sub-rows** under one title (`source/930/MultipleTasksHeightIncreased/screenshot.png` — “Task 存在多个时，高度加高”); the lane grows to `rowCount × 22px`, each event vertically centered in its own sub-row band, one gutter title cell spanning them all
- Labels on blocks when width allows (`DC_PRELOAD_XN_IMM`, Aten ops, …): vertically centered in the block; horizontally centered in the on-screen (clipped) event rect
- Uniform lane background for all event-sequence rows (no zebra striping; `--pr-lane-fill`, `#1F1F1F` dark / `#F3F3F3` light); each lane paints `--pr-lane-divider` on top and bottom (dark `#3A3A3A`, light `rgba(0,0,0,0.04)`), so adjacent rows stack to a 2px seam; dividers continue from the left gutter across each lane. Timeline ↔ aside seam is `--pr-aside-seam` (dark `#3A3A3A`, light `rgba(0,0,0,0.12)`).
- **Pin lane (P2):** leaf-row pushpin in gutter (`source/930/ReportStatisticsMoreHardwareInfo/screenshot.png`); pinned duplicates in sticky strip at top (events only, no dep links; cross-card pin order) — see [`INTERACTIONS.md`](INTERACTIONS.md)
- Optional faint background bands (`ProfilerStep#N`) — Phase 2 / when data exists
- Dependency curves between blocks — Phase 2 (`source/930/EntryPoint/screenshot.png`)

Visual language should feel close to PyPTO swimlane (gutter and lanes share `--pr-lane-fill`, dense bars, idle gaps as empty space). Light chrome follows the 1230 `LightTheme_*` screens ([COLOR_TOKENS](COLOR_TOKENS.md)).

### 5. Right analytics panel

Modes observed in sketches:

| Mode | Sketch | Content | Phase |
|------|--------|---------|------:|
| Report statistics | `v930/report-stats-open`, `v930/compute-load`, `v930/compute-load-detail`, `v930/memory-load-detail` | Total time; PIPE bars + Cube\|Vector (MIX); compute/memory detail tabs; block + 查看全部 | M / M1 |
| Roofline (within stats aside or sibling) | `source/930/OpenReportStatistics/screenshot.png`, `source/1130/RooflineThroughput/screenshot.png` | Log-log bottleneck chart | M2 |
| Memory topology | `source/930/MemoryLoadAnalysisZoomFullscreen/screenshot.png`, changelog #5 | Static SVG + data-driven edge labels | M2 |
| Hardware details | `source/930/ReportStatisticsMoreHardwareInfo/screenshot.png` | Host CPU, NPU chip, AI Core counts, HBM | Out of MVP ([DATA-34](../context/decisions/DATA.md)) |
| Pipe field list | `source/930/ComputeLoadAnalysis/screenshot.png`, `source/930/ComputeLoadAnalysisDetails/screenshot.png` | Searchable PipeUtilization columns (filter + highlight, UI-43) | M1 |
| Memory analysis | `source/930/MemoryLoadAnalysisZoomFullscreen/screenshot.png` | **Static SVG** + **data-driven edge labels** ([UI-38](../context/decisions/UI.md)) | P2 |

**MVP:** Summary tiles that have clear data + PIPE bars when CSV present; **hide** anything without inputs ([VIEW_DATA_REQUIREMENTS](../formats/VIEW_DATA_REQUIREMENTS.md)). Overview charts hidden until series exist. Colors: [COLOR_TOKENS.md](COLOR_TOKENS.md).

### 6. Bottom / selection details

On event select (`source/930/EntryPoint/screenshot.png`):

- Op / instruction name, start → duration
- Related paths / PC (when present)
- Mini dependency graph (in / current / out) with depth filters

**MVP:** compact detail strip (name, start, duration, end) — bottom dock or right sub-panel. Full dependency UI → Phase 2.

## Theme and i18n

- Dark IDE-aligned surfaces (sketches are dark)
- Chinese labels match product mocks; host sets `locale` (`zh-CN` default, `en` twin catalog) — see [LOCALIZATION.md](LOCALIZATION.md)
- Color coding is normative — [COLOR_TOKENS.md](COLOR_TOKENS.md)

## Host vs library chrome

| Owned by host (MSTT) | Owned by library |
|----------------------|------------------|
| VS Code tab title, explorer tree | Secondary Timeline tabs (when implemented) |
| Theme CSS variables injection | Toolbar inside report |
| Opening `.npu-rep` / Chrome Trace `.json` | All layout regions above |

Explorer annotation in `source/930/EntryPoint/screenshot.png` (anomaly detection / performance tuning folders) is **host tree UX**, not part of the Vue report component.
