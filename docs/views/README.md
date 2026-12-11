# Views — consumer surface catalog

Per-surface packets: **sketches + adapted view-model + compute/emulate fill** (including **column / slot / edge → view-model tables**). Profile **on-disk** schemas stay under [`../formats/`](../formats/) (`compute/`, `emulate/`). Adapter dispatch: [`../formats/ADAPTERS.md`](../formats/ADAPTERS.md). Product § → packet indexes: [`product-sections.md`](product-sections.md).

**New packet:** copy [`_template.md`](_template.md). Heading order is fixed (Sketches before View-model).

## Overview

```mermaid
flowchart LR
  Report[".npu-rep / .rep"] --> Parser
  Parser --> OpSelect["OP / Kernel selector"]
  OpSelect --> Stats["Report statistics"]
  OpSelect --> Roof["Roofline"]
  OpSelect --> Pipe["Pipe occupancy"]
  OpSelect --> Mem["Memory load diagram"]
  OpSelect --> StatTL["Statistical analysis"]
  OpSelect --> Swim["Block timeline"]
  Stats --> Hw["Hardware details"]
  Pipe --> PipeDet["Pipe details"]
  Mem --> MemDet["Memory / L2Cache details"]
  Swim --> EvDet["Event details + Relevant"]
```

## Catalog

| Id | File | Phase | Unification | Sept 30 | Sketch (primary) |
|----|------|-------|-------------|---------|------------------|
| `timeline` | [timeline.md](timeline.md) | M | `same-path` | **in** | `entry.jpeg` / task-* |
| `aicore-utilization` | [aicore-utilization.md](aicore-utilization.md) | M | `adapt-mapper` | **in** ([DATA-60](../context/decisions/DATA.md) / [UI-66](../context/decisions/UI.md)) | _(sketch gap — #180 comments)_ |
| `event-details` | [event-details.md](event-details.md) | M (+ Relevant P2) | `same-path` (producer `args`; compute mockup keys still gap) | **thin** strip; emulate bank-conflict args **in** when packed ([DATA-62](../context/decisions/DATA.md) / [UI-67](../context/decisions/UI.md)) | `930/ClickFloatingBottomBar/screenshot.png` |
| `report-summary` | [report-summary.md](report-summary.md) | M | `adapt-mapper` | **out** ([DATA-47](../context/decisions/DATA.md)) | `report-stats-open.jpeg` |
| `hardware-details` | [hardware-details.md](hardware-details.md) | M1 | `adapt-mapper` | **out** with summary ([DATA-47](../context/decisions/DATA.md)) | `hardware-more-detail.jpeg` |
| `pipe-occupancy` | [pipe-occupancy.md](pipe-occupancy.md) | M | `adapt-mapper` | **in** | `compute-load.jpeg` |
| `overview-charts` | [overview-charts.md](overview-charts.md) | M | `gap` | **hide** | OverviewCharts visual |
| `roofline` | [roofline.md](roofline.md) | M2 | `adapt-mapper` | **in** ([DATA-57a](../context/decisions/interim/DATA.md#data-57a)) | RooflinePanel visual |
| `speed-of-light` | [speed-of-light.md](speed-of-light.md) | M2 | `adapt-mapper` | **in** for emulate packs when `SpeedOfLightData.csv` is packed; npu-compute never carries it ([DATA-65](../context/decisions/DATA.md)) | `1130/RooflineThroughput` card chrome |
| `memory-topology` | [memory-topology.md](memory-topology.md) | M2 / M4 | `adapt-mapper` | compute **in** (`memoryDiagram`); emulate Architecture Diagram **in** on same chrome (`archDiagram`); Memory Utilization Heatmap **in** as its own carrier (`memoryHeatmap`, §11.2.3.2) | `memory-topology.svg` (`v930-chrome`); heat panel → `v930-sim/memory-topology-fullscreen` |
| `performance-hints` | [performance-hints.md](performance-hints.md) | M4 | `adapt-mapper` | **in** | `v930-sim` 性能提示 report panel |
| `source` | [source.md](source.md) | M / P2 | `adapt-mapper` | compute **in**; emulate **in** when ELF / AsmMetrics gate passes ([DATA-53](../context/decisions/DATA.md)); gelu demo AsmMetrics **in** ([DATA-61](../context/decisions/DATA.md)) | `v930-source/source-correlation.jpeg` |
| `baselines` | [baselines.md](baselines.md) | M | `out-of-scope` (host-owned; not a report embed surface) | **in** (profile-independent) | sketch gap |

### Stubs (second pass)

Surfaces still described in legacy [VIEW_DATA_REQUIREMENTS](../formats/VIEW_DATA_REQUIREMENTS.md) until extracted: time axis, lane gutter, swimlane canvas, measure mode. Intended sketches when known: `task-hover.jpeg`, `task-measure-mode.jpeg`.

## Mockup index

Source files under [`../ui/source/930/`](../ui/source/930/). Full design hierarchy: [`DESIGN_INDEX.md`](../ui/DESIGN_INDEX.md).

| File | Section |
| --- | --- |
| [`entry-overview.png`](../ui/source/930/EntryPoint/screenshot.png) | Entry + overall timeline chrome |
| [`npu-rep-layout.png`](../ui/source/930/EntryPoint/screenshot.png) | Container binary layout |
| [`report-stats.png`](../ui/source/930/OpenReportStatistics/screenshot.png) | Report statistics |
| [`hardware-details.png`](../ui/source/930/ReportStatisticsMoreHardwareInfo/screenshot.png) | Hardware details |
| [`roofline.png`](../ui/source/930/OpenReportStatistics/screenshot.png) | Roofline |
| [`pipe-occupancy.png`](../ui/source/930/ComputeLoadAnalysis/screenshot.png) | Pipe occupancy bars |
| [`pipe-details.png`](../ui/source/930/ComputeLoadAnalysisDetails/screenshot.png) | Pipe details list |
| [`memory-topology-annotated.png`](../../src/ui/StatsAside/MemoryTopologyPanel/memory-topology.svg) | Memory topology SVG (448×423, AIC + AIV × 2) |
| [`memory-load-heatmap.png`](../ui/source/930/MemoryLoadAnalysisZoomFullscreenFromStats/screenshot.png) | Historical dual-AIV memory-load dump (not current chrome) |
| [`statistical-analysis.png`](../ui/source/930/EntryPoint/screenshot.png) | Cube/Vector statistical tracks |
| [`kernel-block-timeline.png`](../ui/source/930/EntryPoint/screenshot.png) | Block timeline |
| [`event-details.png`](../ui/source/930/ClickFloatingBottomBar/screenshot.png) | Event / Relevant details |
| [`source-correlation.jpeg`](../ui/source/930-legacy/v930-source/source-correlation.jpeg) | Source \| SASS dual pane |

## SSOT rules

| Concern | Owner |
|---------|--------|
| Container / profiles / detection | [`../formats/README.md`](../formats/README.md) |
| Embed schemas | [`../formats/compute/`](../formats/compute/), [`../formats/emulate/`](../formats/emulate/) |
| Per-surface VM + fill + sketches + **field/slot/edge tables** | **this tree** |
| Product § → packet index (TOC only) | [`product-sections.md`](product-sections.md) |
| UX scenarios / interactions | [`../ui/UX_SPEC.md`](../ui/UX_SPEC.md), [`../ui/INTERACTIONS.md`](../ui/INTERACTIONS.md) |
| Component ACs | Co-located `src/ui/**/*.spec.md` — link here for data |

Do **not** fork hide rules by raw CSV name. Do **not** invent compute-shaped embeds from emulate tables ([DATA-45](../context/decisions/interim/DATA.md#data-45)). Do **not** defer field/slot tables to the product § index — own them in Compute/Emulate fill.

**Emulate packer checklist (embed → Sept 30 view):** [emulate/FORMAT Viewer packer](../formats/emulate/FORMAT.md#viewer-packer-sept-30).
