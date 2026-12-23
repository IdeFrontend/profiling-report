# Adapters — detect, dispatch

Hub for **how on-disk payloads become** `SwimlaneModel` + `ReportViewModel` + `capabilities[]`.

Container / profiles: [README.md](README.md). Compute schemas: [compute/FORMAT.md](compute/FORMAT.md). Source \| SASS: [compute/objdump.txt.md](compute/objdump.txt.md) / [symbolizer.json.md](compute/symbolizer.json.md) / [summary.db.md](compute/summary.db.md). Emulate: [emulate/FORMAT.md](emulate/FORMAT.md). **Per-surface fills:** [`../views/`](../views/).

---

## 1. Detection and dispatch

```text
bytes
  → parse container (npu-rep / cann-rep / standalone CTEF)
  → leaf payloads (name → Uint8Array)
  → if manifest.json (emulate profile or export catalog)
        → adaptEmulate(payloads)
     else
        → adaptCompute(payloads)   // adaptPayloads
  → AdaptedReport { swimlaneModel, reportModel, capabilities, … }
```

| Signal | Profile | Entry |
|--------|---------|--------|
| Standalone Chrome Trace `.json` | (trace-only) | `adaptChromeTrace` — empty report model ([PROC-3](../context/decisions/PROC.md)) |
| Leaf has emulate `manifest.json` | `emulate` | `adaptEmulate` ([PROC-8](../context/decisions/PROC.md)) |
| Otherwise | `compute` | `adaptPayloads` / `adaptCompute` |

Do **not** invent compute CSVs from emulate tables ([DATA-45](../context/decisions/interim/DATA.md#data-45)).

**Emulate embeds → lit views (Sept 30):** [emulate/FORMAT Viewer packer](emulate/FORMAT.md#viewer-packer-sept-30) (legacy anchor [#41-embeds-…](emulate/FORMAT.md#41-embeds-used-by-report-visualization-sept-30--m4)).

---

## 2. Capability → view packet

| Capability / surface | View packet | Compute | Emulate Sept 30 |
|----------------------|-------------|---------|-----------------|
| Timeline | [timeline](../views/timeline.md) | §11.14 catalog ([`CommunicationTrace.json`](compute/CommunicationTrace.json.md) / [`AicoreOccupancy.json`](compute/AicoreOccupancy.json.md) / [`SimtWarpOccupancy.json`](compute/SimtWarpOccupancy.json.md) / [`PipeTrace.json`](compute/PipeTrace.json.md) + legacy aliases) or classic [`trace.json`](compute/trace.json.md); Section matrix: [COLLECTION_SECTIONS](compute/COLLECTION_SECTIONS.md) | Same catalog when present; else [`PipeTrace.json`](emulate/PipeTrace.json.md) (µs) or null swimlane |
| Summary cards | [report-summary](../views/report-summary.md) | [`OpBasicInfo.csv`](compute/OpBasicInfo.csv.md) + [`summary.jsonl`](compute/summary.jsonl.md) | **out** ([DATA-47](../context/decisions/DATA.md)) |
| PIPE bars | [pipe-occupancy](../views/pipe-occupancy.md) | [`PipeUtilization.csv`](compute/PipeUtilization.csv.md) | [`PipesUtilization.csv`](emulate/PipesUtilization.csv.md) / [`PipeUtilizationHist.csv`](emulate/PipeUtilizationHist.csv.md) **in** |
| Overview | [overview-charts](../views/overview-charts.md) | [`Sampling.json`](compute/Sampling.json.md) | **hide** (no Sampling; Trace `ph:C` counters → swim CounterTracks ([DATA-57](../context/decisions/DATA.md))) |
| Swim CounterTracks | [timeline](../views/timeline.md) | — | Trace `ph:C` counters (generic CTEF; [DATA-57](../context/decisions/DATA.md)) |
| Sub-Core utilization | [timeline](../views/timeline.md) | [`UnitUtilization.csv`](emulate/UnitUtilization.csv.md) | Unit-folder CounterTrack step-after; chart stays while the folder is expanded (#181 / [DATA-63](../context/decisions/DATA.md) / [UI-68](../context/decisions/UI.md)) |
| AICore occupancy bars | [aicore-utilization](../views/aicore-utilization.md) | — | **in** — `aicore_utilization.json` and/or `AiCoreOccupancy.csv` on `CoreN`, kept while the Core folder is expanded ([DATA-60](../context/decisions/DATA.md) / [UI-66](../context/decisions/UI.md); [#180](https://github.com/IdeFrontend/profiling-report/issues/180)) |
| `roofline` | [roofline](../views/roofline.md) | [`ArithmeticUtilization.csv`](compute/ArithmeticUtilization.csv.md) + [`Memory.csv`](compute/Memory.csv.md) | **in** — `Roofline*.csv` (+ AnalysisState gate) / `roofline.json` fallback ([DATA-57a](../context/decisions/interim/DATA.md#data-57a)) |
| `memoryDiagram` | [memory-topology](../views/memory-topology.md) | Memory* ([`Memory.csv`](compute/Memory.csv.md) …) | compute only (Asc 内存负载) |
| `archDiagram` | [memory-topology](../views/memory-topology.md) | — | Emulate [`ArchDiagramMetrics.csv`](emulate/ArchDiagramMetrics.csv.md) **in** on the same chrome + `memoryTopology` VM ([DATA-48a](../context/decisions/interim/DATA.md)); not `memoryDiagram` |
| `memoryHeatmap` | [memory-topology](../views/memory-topology.md) | — | [`MemoryHeatmapLayout.csv`](emulate/MemoryHeatmapLayout.csv.md) + [`MemoryHeatmapCells.csv`](emulate/MemoryHeatmapCells.csv.md) (+ [`CoreTypes.csv`](emulate/CoreTypes.csv.md)); own VM / fullscreen right panel (§11.2.3.2); [DATA-50](../context/decisions/DATA.md) / [DATA-51](../context/decisions/DATA.md) |
| Performance hints | [performance-hints](../views/performance-hints.md) | **in** — [`summary.jsonl`](compute/summary.jsonl.md) `PerformanceHints` → `performanceHints` + capability (PR-VM-027 / #177) | **in** — [`HintMessages.csv`](emulate/HintMessages.csv.md) / [`HintTypes.csv`](emulate/HintTypes.csv.md) / [`InstructionHints.csv`](emulate/InstructionHints.csv.md) / [`KernelHints.csv`](emulate/KernelHints.csv.md) / [`SourceLineHints.csv`](emulate/SourceLineHints.csv.md) joined by `adaptEmulate` |
| `hardwareDetails` | _(stub)_ | [`HardwareInfo.jsonl`](compute/HardwareInfo.jsonl.md) | usually omit |
| `sourceTab` / Source correlation | [source](../views/source.md) | compute: [`objdump.txt`](compute/objdump.txt.md) + [`symbolizer.json`](compute/symbolizer.json.md) + [`summary.db`](compute/summary.db.md) (+ optional `.asc` via [`symbolizer.json.md#source-text`](compute/symbolizer.json.md#source-text)) **in**; index [FORMAT](compute/FORMAT.md) | emulate: [`SourceInstructions.csv`](emulate/SourceInstructions.csv.md) / [`AsmMetrics.csv`](emulate/AsmMetrics.csv.md) (+ optional [`SourceFiles.csv`](emulate/SourceFiles.csv.md) / [`SourceLines.csv`](emulate/SourceLines.csv.md) / [`DebugInfo.csv`](emulate/DebugInfo.csv.md) / [`SourceLineMetrics.csv`](emulate/SourceLineMetrics.csv.md)) **in** when ELF gate passes ([DATA-53](../context/decisions/DATA.md)); otherwise the tab is absent ([UI-37](../context/decisions/UI.md)) |
| `vfIpc` / `callStacks` | reserved | — | **out-of-scope** |

Fill tables live in the view packets — do not duplicate them here.

---

## 3. Implementation notes

- Code: `loadReportSource` → `isEmulateLeaf` ? `adaptEmulate` : `adaptPayloads`. `parseNpuRep160` requires `origin === 1`.
- Sample emulate leaf: `data/gelu.npu-rep` (sole committed fixture / playground sample).
- Packer (npu_emulate): emit `manifest.json`; convert ticks → µs for PipeTrace ([DATA-46](../context/decisions/interim/DATA.md#data-46)).
