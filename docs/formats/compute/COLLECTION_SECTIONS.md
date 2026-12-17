# Compute collection Sections

Producer **npu-compute** groups metrics into **Sections**. Each Section currently supports **one** Replay Mode. Predefined **Sets** (`basic`, `full`, …) select groups of Sections; **Communication** belongs to **no Set**.

This page is the viewer SSOT for Section → Set → Replay Mode → on-disk embeds. Leaf embed schemas stay in the flat [`FORMAT.md`](FORMAT.md) inventory (`{basename}.md`).

## Replay modes

| Mode | Meaning |
|------|---------|
| **kernel** (default) | Replay target kernels inside one application run. Omit `--replay-mode` when using kernel. |
| **application** | Replay the whole application from start. Required for Communication. |

Hardware limits force multiple passes (replays) to collect every requested Section.

## Section matrix

| Section | Description (producer) | Set | Replay mode | Primary embeds |
|---------|------------------------|-----|-------------|----------------|
| **ArithmeticUtilization** | Cube FP/INT instruction vs Cube/Vector active-cycle ratios | `basic`, `full` | kernel | [`ArithmeticUtilization.csv`](ArithmeticUtilization.csv.md) |
| **Communication** | Communication / compute timeline; communication time and compute–communication overlap | — (none) | **application** | [`app_communication_summary.jsonl`](app_communication_summary.jsonl.md), [`CommunicationTrace.json`](CommunicationTrace.json.md) |
| **L2Cache** | L2 Cache access | `basic`, `full` | kernel | [`L2Cache.csv`](L2Cache.csv.md) |
| **Memory** | Main and on-chip memory access | `basic`, `full` | kernel | [`Memory.csv`](Memory.csv.md) |
| **MemoryL0** | L0 storage access | `basic`, `full` | kernel | [`MemoryL0.csv`](MemoryL0.csv.md) |
| **MemoryUB** | Unified Buffer access | `basic`, `full` | kernel | [`MemoryUB.csv`](MemoryUB.csv.md) |
| **Occupancy** | SIMT Warp activity timeline | `full` | kernel | [`SimtWarpOccupancy.json`](SimtWarpOccupancy.json.md) |
| **Pipeline** | Pipeline timeline (≤6 sampling groups) | `basic`, `full` | kernel | [`PipeTrace.json`](PipeTrace.json.md) |
| **PipeUtilization** | Compute and pipeline utilization | `basic`, `full` | kernel | [`PipeUtilization.csv`](PipeUtilization.csv.md) |
| **PmSampling** | SIMT instruction addresses + sampled state counts; disassembly / function info | `full` | kernel | [`summary.db`](summary.db.md), [`objdump.txt`](objdump.txt.md), [`symbolizer.json`](symbolizer.json.md) |
| **ResourceConflictRatio** | Pipeline wait vs Vector resource conflicts | `full` | kernel | [`ResourceConflictRatio.csv`](ResourceConflictRatio.csv.md) |
| **Roofline** | Theoretical compute / bandwidth + kernel work / traffic / duration | `full` | kernel | [`summary.jsonl`](summary.jsonl.md) (`Roofline` category) / [`HardwareInfo.jsonl`](HardwareInfo.jsonl.md) |
| **SourceCounter** | Instruction execution count, SIMT active threads, SIMT GM Pattern, SIMT/SIMD VF UB Bank conflicts | `full` | kernel | [`summary.db`](summary.db.md) (`source_counter` / `SourceCounter` — [DATA-68](../../context/decisions/DATA.md)), [`objdump.txt`](objdump.txt.md) |

## Report files tied to Sections (highlights)

| Embed | Section | Replay | Notes |
|-------|---------|--------|-------|
| [`app_communication_summary.jsonl`](app_communication_summary.jsonl.md) | Communication | application | Per-device compute / communication / overlap times ([DATA-67](../../context/decisions/DATA.md)). |
| [`CommunicationTrace.json`](CommunicationTrace.json.md) | Communication | application | Chrome Trace (µs) communication + compute timeline. Preferred §11.14 **communication** catalog name; legacy [`Communication.json`](Communication.json.md). |
| [`AicoreOccupancy.json`](AicoreOccupancy.json.md) | Any **kernel** Section | kernel | AICore / task / block occupancy Chrome Trace (µs). Preferred **occupancy** catalog name; legacy [`Occupancy.json`](Occupancy.json.md). Not the Occupancy Section’s warp file. |
| [`SimtWarpOccupancy.json`](SimtWarpOccupancy.json.md) | Occupancy | kernel | SIMT Warp activity Chrome Trace (µs). Preferred **warp occupy** catalog name; legacy [`SimtWarpOccpy.json`](SimtWarpOccpy.json.md). |
| [`summary.db`](summary.db.md) | CSV-producing Sections, **PmSampling**, and/or **SourceCounter** | kernel | Tables for mirrored CSV metrics, PC sampling, SourceCounter ([DATA-68](../../context/decisions/DATA.md)), and unit mapping ([DATA-66](../../context/decisions/DATA.md)). |
| [`PipeTrace.json`](PipeTrace.json.md) | Pipeline | kernel | Pipeline Chrome Trace (µs). |
| [`HardwareInfo.jsonl`](HardwareInfo.jsonl.md) | Any supported Section | kernel or application | Host / NPU hardware info. |
| [`summary.jsonl`](summary.jsonl.md) | Any supported Section | kernel or application | Kernel summaries / hints; application mode emits base call summaries. Roofline category lives here. |
| [`objdump.txt`](objdump.txt.md) | PmSampling or SourceCounter | kernel | Kernel disassembly. |
| `<Section-name>.csv` | ArithmeticUtilization, L2Cache, Memory*, PipeUtilization, … | kernel | Metric CSVs; `NA` = that field not collected. |

## Naming collisions (do not collapse)

1. **Communication** Section (application analytics + `CommunicationTrace.json`) ≠ legacy §11.14 basename `Communication.json` (kept as alias).
2. **Occupancy** Section → `SimtWarpOccupancy.json` ≠ **`AicoreOccupancy.json`** (legacy `Occupancy.json`; AICore / task / block CTEF from any kernel Section) ≠ PIPE **占用率** ([`PipeUtilization.csv`](PipeUtilization.csv.md)) ≠ emulate `AiCoreOccupancy.csv`.
3. **SourceCounter** tables in `summary.db` ≠ `pc_sampling` / `PcSampling` (both may share the same embed).

## Related

- Flat embed inventory: [`FORMAT.md`](FORMAT.md)
- UI fill crosswalk: [`METRICS_AND_TRACE.md`](METRICS_AND_TRACE.md)
- Timeline catalog: [DATA-56](../../context/decisions/DATA.md), [`timeline-traces`](../../../specs/core/timeline-traces.spec.md)
- Board: [#364](https://github.com/IdeFrontend/profiling-report/issues/364) (parent); answered children [#365](https://github.com/IdeFrontend/profiling-report/issues/365) ([DATA-67](../../context/decisions/DATA.md)), [#366](https://github.com/IdeFrontend/profiling-report/issues/366) ([DATA-68](../../context/decisions/DATA.md)), [#367](https://github.com/IdeFrontend/profiling-report/issues/367) ([DATA-66](../../context/decisions/DATA.md))
