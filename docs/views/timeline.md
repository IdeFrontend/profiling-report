# Timeline

| | |
|--|--|
| **Id** | `timeline` |
| **Panel / component** | `ProfilingReport` / `TimelineView` / `SwimlaneCanvas` → `src/ui/ProfilingReport/`, `src/ui/TimelineView/` |
| **Capability** | _(none)_ — shell; optional `dependencies` for P2 links |
| **Phase** | M |
| **Unification** | `same-path` (`chromeTraceToSwimlane`) |
| **Sept 30 (emulate)** | **in** |

## Sketches

![Entry / timeline chrome](../ui/source/930/EntryPoint/screenshot.png)

![Task hover](../ui/source/930/TaskHover/screenshot.png)

![Task click detail](../ui/source/930/TaskClickedBottomBarOthersDimmed/screenshot.png)

## Purpose

Primary Gantt / swimlane of OP execution over time. Opens from `.npu-rep` or standalone Chrome Trace; aside analytics are independent.

<a id="entry-op-shell"></a>

## Entry / OP selector (docx §11.2.2)

![Entry overview](../ui/source/930/EntryPoint/screenshot.png)

| # | UI | Behavior / data |
| --- | --- | --- |
| 1 | Report file | Open `report_<timestamp>_<rand id>.npu-rep` (product). Clicking the report opens the visualization pane. |
| 2 | OP 算子 selector | Choose among operators / kernels packaged in the report (docx: “npu-rep 中包含的 … 文件个数的选择”). Drives which metric rows / nested payloads feed all downstream views. |

**Rendering rules**

- Left explorer shows profiling run folders; selecting the report file loads the viewer.
- Top dropdown filters the active OP / kernel name.
- Main chrome includes **时间线** (active) and **源码** (disabled). **详情** / **缓存** are not in the strip ([UI-37](../context/decisions/UI.md)). Timeline is the primary swimlane surface.

Owning root ACs: [ProfilingReport.spec.md](../../src/ui/ProfilingReport/ProfilingReport.spec.md) (multi-op OP selector **PR-ROOT-005**).

## View-model

| Field | Role | Required? |
|-------|------|-----------|
| `SwimlaneModel` (`processes`, `minTime`, `maxTime`) | Lanes + time range | **Required** for Timeline |
| `ReportViewModel` | Aside analytics | Optional — Timeline works without |
| `capabilities` | Gates P2 surfaces | Optional |

Minimum: parseable Chrome Trace → non-empty time range (lanes may be thin).

## Hide rule

Hard error only if the source cannot be parsed. Empty events → empty lanes (still valid). Aside panels hide independently ([DATA-30](../context/decisions/DATA.md)).

## Compute fill

| Adapted field | Embed | Columns / notes | Schema SSOT |
|---------------|-------|-----------------|-------------|
| `SwimlaneModel` | §11.14 catalog when present ([`CommunicationTrace.json`](../formats/compute/CommunicationTrace.json.md) / [`Communication.json`](../formats/compute/Communication.json.md) / [`AicoreOccupancy.json`](../formats/compute/AicoreOccupancy.json.md) / [`Occupancy.json`](../formats/compute/Occupancy.json.md) / [`SimtWarpOccupancy.json`](../formats/compute/SimtWarpOccupancy.json.md) / SimtWarp legacy / [`PipeTrace.json`](../formats/compute/PipeTrace.json.md), µs); else classic [`trace.json`](../formats/compute/trace.json.md) (ns) | CTEF `ph:X` events; catalog present → 流水视图显示 radios, single file included ([DATA-56](../context/decisions/DATA.md)); 统计分析 (Sampling) only for **pipeTrace** / catalog-absent | [compute/FORMAT](../formats/compute/FORMAT.md), [COLLECTION_SECTIONS](../formats/compute/COLLECTION_SECTIONS.md), [METRICS](../formats/compute/METRICS_AND_TRACE.md) |

<a id="structure"></a>

### Structure (docx §11.2.8)

| UI region | Content |
| --- | --- |
| Left tree | Hierarchical **Onboard** (compute) / **Simulator** (emulate) → Card → Core → Unit → Pipe → Slot ([UI-71](../context/decisions/UI.md)) with utilization % bars. Emulate SIMT warps nest as **AIV → SIMT → WARPnn → slot**; bubble lanes nest as **AIC / AIV → BUBBLES**. Those **BUBBLES**, **SIMT**, **SIMD**, and **FC** rows, plus **PUSHQ_DISPATCH** and **PUSHQ_SLOT** rows, stay hidden unless **experimentalLanes** is on; **PUSHQ** and its queue charts stay visible. The playground exposes the flag and starts it off. Only the root is a group header; nested folders are lane-style expandable rows. Emulate memory pipes paint the utilization chart on the UB / L1 / L0* row |
| Main pane | Gantt / swimlane blocks on a time or **时钟周期** axis |
| Selection | Click block → bottom **详情** ([event-details](event-details.md) §11.2.8.1) |
| Dependencies | Curved connectors between related blocks |

<a id="vm-derivation"></a>

### VM field ← source (join / derivation)

| VM field | Source embed(s) | Join key(s) | Derivation |
|----------|-----------------|-------------|------------|
| processes / threads | CTEF `ph:M` metadata | `pid` / `tid` | `process_name` / `thread_name`; else `Process {pid}` / `tid-{tid}` |
| events | CTEF `ph:X` | _(none)_ | `ts`+`dur` → `startTime`/`duration` in ns |
| event `id` | `args.event_id` if unique | — | else synthetic `e-<seq>` |
| dependencies | `args.dependencies`; async `ph:s`/`f` | pair by id | successor refs on events |
| lane `utilization` | pipe occupancy + thread names | pipe `colorKey` ↔ `laneColorKey(thread.name)` | `withPipeLaneUtilizations` mean ratio |

Code: `swimlaneFromPayloads` → `chromeTraceToSwimlane` → `withPipeLaneUtilizations`.

<a id="sample-binding"></a>

### Sample data binding (local)

Docx field table is **empty**. Behavior from mockups + sample [`trace.json`](../formats/compute/trace.json.md):

| Need | Sample source |
| --- | --- |
| Lane identity | `thread_name` metadata (`AIV0/PIPE_FIX/status`, …) |
| Intervals | `ph:"X"` events (`ts`, `dur`, `name`, `cat`, `args`) |
| Pipe busy states | `args.state_PIPE_*` on pipe-state records |

Utilization % per row and nested `ProfilerStep#*` / ISA-like labels in the mockup exceed the sample trace richness — full binding remains TBD.

## Emulate fill

| Adapted field | Embed | Columns / notes | Status |
|---------------|-------|-----------------|--------|
| `SwimlaneModel` | §11.14 catalog when present (`CommunicationTrace` / `Communication` / `AicoreOccupancy` / `Occupancy` / `SimtWarpOccupancy` / SimtWarp legacy / [`PipeTrace.json`](../formats/emulate/PipeTrace.json.md), µs, one model per file); else [`PipeTrace.json`](../formats/emulate/PipeTrace.json.md) or `*_tracing_report_*.json` (not critical_path) | Producer converts ticks → µs ([DATA-46](../context/decisions/interim/DATA.md#data-46)). Without a catalog the native trace is exposed as the one **pipe trace** 流水视图显示 row, so the selector stays visible; a metrics-only pack has none ([DATA-56](../context/decisions/DATA.md)). Mem util CounterTracks from Trace `ph:C` paint on the emulate memory pipe row ([DATA-57](../context/decisions/DATA.md) / [UI-71](../context/decisions/UI.md)). AICore occupancy bars on `CoreN` (including while expanded) from `aicore_utilization.json` / `AiCoreOccupancy` ([DATA-60](../context/decisions/DATA.md) / [UI-66](../context/decisions/UI.md)) | `same-path` + CounterTracks + Core occupancy bars |

<a id="emulate-vm-derivation"></a>

### Emulate VM field ← source (join / derivation)

| VM field | Source embed(s) | Join key(s) | Derivation |
|----------|-----------------|-------------|------------|
| `SwimlaneModel` | §11.14 catalog when present; else [`PipeTrace.json`](../formats/emulate/PipeTrace.json.md) or native tracing JSON | _(same CTEF path)_ | Catalog replaces the native merge (µs, one model per file). Else `sourceTimeUnit: 'us'; multi-file native traces → `mergeNativeChromeTraces` (remap pids). The native fallback is the one **pipe trace** menu row; classic `trace.json` is not a menu row |
| CounterTrack leaves | Trace `ph:C` (all numeric args) | process = `process_name`; leaf = arg key | `mergeCounterTracksFromTrace` — step-after area, per-track auto Y, data-driven tip rows ([UI-61](../context/decisions/UI.md) / [DATA-57](../context/decisions/DATA.md)) |
| Sub-Core utilization CounterTracks | [`UnitUtilization.csv`](../formats/emulate/UnitUtilization.csv.md) + [`CoreTypes.csv`](../formats/emulate/CoreTypes.csv.md) + [`KernelInfo.csv`](../formats/emulate/KernelInfo.csv.md) | `(CoreId, CoreTypeId)` → name | Attach one step-after CounterTrack per `(CoreId, AIC|AIV0|AIV1)` onto the matching unit folder (`yMax` 100, `v = Util × 100`); the chart stays on that folder while it is expanded. Labels use `CoreTypes.csv` when present, else the occupancy default `1`/`2`/`3`; unresolved ids are skipped ([UI-68](../context/decisions/UI.md) / [DATA-63](../context/decisions/DATA.md) / #181). Hide when CSV or tick scale missing |
| AICore occupancy bars | [`aicore_utilization.json`](../formats/emulate/aicore_utilization.json.md) / [`AiCoreOccupancy.csv`](../formats/emulate/AiCoreOccupancy.csv.md) | `(CoreId, CoreType)` | Thin start/end bars on `CoreN`, kept while the Core folder is expanded — see [aicore-utilization](aicore-utilization.md) ([DATA-60](../context/decisions/DATA.md) / [UI-66](../context/decisions/UI.md)) |
| events / lanes | same as compute CTEF | — | `chromeTraceToSwimlane`; X args `utilization` / `vector_utilization` → `SwimEvent.utilization` |
| null swimlane | — | — | No trace embed → metrics-only report (no hard error); UnitUtilization / occupancy alone can still create a fallback Core tree; 时间线 names the missing trace source and the aside still renders |

Code: `adaptEmulate` / `adaptChromeTrace` + `mergeCounterTracksFromTrace` + `attachEmulateUtilizationLanes` (Sub-Core counters + AICore occupancy bars).

## Adapter

| Profile | Entry | Notes |
|---------|-------|-------|
| compute | `adaptCompute` / `adaptPayloads` | §11.14 catalog when present; else classic [`trace.json`](../formats/compute/trace.json.md) (ns) — [DATA-56](../context/decisions/DATA.md) |
| emulate | `adaptEmulate` | Requires [`manifest.json`](../formats/emulate/manifest.json.md); catalog or [`PipeTrace.json`](../formats/emulate/PipeTrace.json.md)/native merge; CounterTracks ([DATA-57](../context/decisions/DATA.md)); Sub-Core util on unit folders ([DATA-63](../context/decisions/DATA.md) / #181); AICore occupancy bars on Core lanes, including while expanded ([DATA-60](../context/decisions/DATA.md)); absent trace and no util embeds → null swimlane |
| CTEF-only | `adaptChromeTrace` | Empty report model ([PROC-3](../context/decisions/PROC.md)) |

## Related

- UX: [UX_SPEC](../ui/UX_SPEC.md) S1, S10
- FEATURE_MATRIX: Timeline / open `.npu-rep`
- Specs: [ProfilingReport.spec.md](../../src/ui/ProfilingReport/ProfilingReport.spec.md), [SwimlaneCanvas.spec.md](../../src/ui/TimelineView/SwimlaneView/SwimlaneCanvas/SwimlaneCanvas.spec.md)
- Product docx §: 11.2.2 (entry / OP), 11.2.8 (structure + binding)
- Decisions: [DATA-46](../context/decisions/interim/DATA.md#data-46), [DATA-56](../context/decisions/DATA.md), [DATA-57](../context/decisions/DATA.md), [DATA-59](../context/decisions/DATA.md), [DATA-60](../context/decisions/DATA.md), [UI-61](../context/decisions/UI.md), [UI-62](../context/decisions/UI.md), [UI-66](../context/decisions/UI.md), [PROC-3](../context/decisions/PROC.md), [PROC-8](../context/decisions/PROC.md)
- Overlay packet: [aicore-utilization](aicore-utilization.md)
