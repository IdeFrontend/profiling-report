# gelu — npu_emulate export sample

Primary committed emulate fixture and playground sample (sibling [`gelu_workspace.npu-rep`](gelu_workspace.npu-rep) covers the UI-64 pick-workspace path). Real producer pack from npu_emulate (`0000_gelu_npu_emulated.db`). Timeline uses the producer basename `core_0_tracing_report_0.json` (adapter also accepts normative `PipeTrace.json`).

| Item | Value |
|------|--------|
| Packed | [`gelu.npu-rep`](gelu.npu-rep) (~7.6 MiB, Git LFS; the Vercel install runs [`scripts/checkout-lfs.sh`](../scripts/checkout-lfs.sh) to pull it) |
| SHA-256 | `afb33a8b3812b0c642370c7b400d2367b98d04520af1878c42189604a29928d4` |
| Exported | `2026-09-21T12:05:51.821657+00:00` (Source AsmMetrics / UbBankConflictsCross demo embeds injected 2026-12-07 for [#184](https://github.com/IdeFrontend/profiling-report/issues/184); SourceFiles/Lines/LineMetrics added 2026-12-11 for the same issue / [DATA-61](../docs/context/decisions/DATA.md); SIMD Stall Sampling StallsJson + reason types refreshed 2026-12-08 for [#183](https://github.com/IdeFrontend/profiling-report/issues/183) / [DATA-64](../docs/context/decisions/DATA.md); Speed Of Light `SpeedOfLightData.csv` + passing `speed_of_light` AnalysisState injected 2026-12-16 for [DATA-65](../docs/context/decisions/DATA.md) / [#384](https://github.com/IdeFrontend/profiling-report/issues/384); VF Top-down `VfPMUSynthViewPerSubcore.csv` injected 2026-12-16 for [UI-73](../docs/context/decisions/UI.md) / [#343](https://github.com/IdeFrontend/profiling-report/issues/343); SIMT warp and BUBBLES timeline lanes injected 2026-12-23 for [#467](https://github.com/IdeFrontend/profiling-report/issues/467) / [#468](https://github.com/IdeFrontend/profiling-report/issues/468)) |
| Contract DB objects | 125 (102 tables + 23 views), 162390 rows total |
| Leaf embeds | `manifest.json` + **63** CSVs + `core_0_tracing_report_0.json` + `aicore_utilization.json` |

## Unpack (local only — not committed)

```bash
python3 data/scripts/unpack_rep.py data/gelu.npu-rep /tmp/gelu-out
# After editing embeds:
# python3 data/scripts/pack_rep.py /tmp/gelu-out data/gelu-repacked.npu-rep
```

## Viewer behavior (§4.1)

Detected as **emulate** via export-catalog `manifest.json` ([PROC-8](../docs/context/decisions/PROC.md)).

| Embed | Surface |
|-------|---------|
| `core_0_tracing_report_0.json` | Timeline (native name; µs contract [DATA-46](../docs/context/decisions/interim/DATA.md#data-46)); Trace `ph:C` mem util paints on the UB / L1 / L0* pipe row ([DATA-57](../docs/context/decisions/DATA.md) / [UI-71](../docs/context/decisions/UI.md) / #208) |
| `aicore_utilization.json` / `AiCoreOccupancy.csv` | `CoreN` occupancy bars (AIC / AIV0 / AIV1), kept while the Core folder is expanded — [DATA-60](../docs/context/decisions/DATA.md) / [UI-66](../docs/context/decisions/UI.md) / [#180](https://github.com/IdeFrontend/profiling-report/issues/180) |
| `KernelInfo.csv` | Packed when present; **not** used for summary chrome ([DATA-47](../docs/context/decisions/DATA.md)) |
| `PipeUtilizationHist.csv` / `PipesUtilization.csv` | PIPE occupancy |
| `ArchDiagramMetrics.csv` | Architecture Diagram (`archDiagram`, interim plated chrome [DATA-48a](../docs/context/decisions/interim/DATA.md)) |
| `MemoryHeatmapLayout.csv` + `MemoryHeatmapCells.csv` | Memory Utilization Heatmap (§11.2.3.2) — producer lattice + capacity (demo embeds from FALite pack, 2026-10-29; [DATA-50](../docs/context/decisions/DATA.md)) |
| `UbRwAccesses.csv` | Packed; **not** a heat source (no Layout/Cells → omit `memoryHeatmap`) |
| `HintMessages.csv` / `HintTypes.csv` / `InstructionHints.csv` / `KernelHints.csv` / `SourceLineHints.csv` | Performance hints (packed CSVs; manifest `row_count` is 0 except `HintTypes`) |
| `SpeedOfLightData.csv` | Speed Of Light card (Cube / Vector / Memory) — [DATA-65](../docs/context/decisions/DATA.md); gated by a passing `speed_of_light` row in `AnalysisState.csv` |
| `VfPMUSynthViewPerSubcore.csv` | Source **VFCALL** stack from per-line `SourceLineMetrics` counts, including scalar call-site lines — [UI-73](../docs/context/decisions/UI.md) / [DATA-72](../docs/context/decisions/DATA.md); not on `gelu_workspace.npu-rep` |

## Packed embeds (66)

63 CSVs + `manifest.json`, plus:

- `core_0_tracing_report_0.json` (Chrome Trace — timeline)
- `aicore_utilization.json`

Performance-hint CSVs in the pack: `HintMessages.csv`, `HintTypes.csv`, `InstructionHints.csv`, `KernelHints.csv`, `SourceLineHints.csv`.

Heat CSVs added 2026-10-29 for playground / unit smoke of the Layout+Cells path: `MemoryHeatmapLayout.csv`, `MemoryHeatmapCells.csv`.

Mem util CounterTrack pipes injected 2026-11-18 into `core_0_tracing_report_0.json` (populated `*_UB/L0*/L1_UTILIZATION` + `memory_utilization` `ph:C`; util % + `Using Bytes (KB)` sized to gelu heat DeclaredSize; bursty fill/plateau/drain over the busy 1.8–6.4 µs window) for playground / #208 smoke.

Source | SASS demo embeds injected 2026-12-07 from `ExecutedInstructions` aggregation: `AsmMetrics.csv` (924 PCs with `ExecutionCount` / `TickCount` / `RelTime` + non-null `UBCrossInstructionBankConflicts` on memory-ish PCs; `WarpOccupancy`, `VectorUtilization`, and `UBBankConflicts` left empty) and `UbBankConflictsCross.csv` (12 detail rows, data-only). Also ships demo `SourceFiles` / `SourceLines` / `SourceLineMetrics` (AscendC-ish `gelu_custom.cpp`, FileId/LineNum on AsmMetrics) so both Source and SASS panes show Cross-Instruction Bank Conflicts. [DATA-61](../docs/context/decisions/DATA.md) / #184.

**Workspace-pick sibling:** [`gelu_workspace.npu-rep`](gelu_workspace.npu-rep) is the same leaf with `SourceLines` omitted (`SourceFiles` + `SourceLineMetrics` + AsmMetrics maps kept; catalog `total_rows` 162307). Source pane shows the missing-embed placeholder and **Pick source workspace** ([UI-64](../docs/context/decisions/UI.md)). On-disk text lives at [`demo/gelu_custom.cpp`](demo/gelu_custom.cpp) — in playground open `gelu_workspace.npu-rep`, go to 源码, pick a folder that contains `gelu_custom.cpp` (e.g. `data/demo/`).

SIMD Stall Sampling demo embeds refreshed 2026-12-08: `SIMDStallsByAddr.csv` filled with multi-reason `StallsJson` (totals from `SIMDSamplingStats`) + `SIMDStallReasonTypes.csv` so Assembly stack bars paint ([DATA-64](../docs/context/decisions/DATA.md) / #183).

Speed Of Light demo embeds injected 2026-12-16: `SpeedOfLightData.csv` (CUBE 22.0 / VECTOR 74.5 / MEMORY 38.25) plus a passing `speed_of_light` row in `AnalysisState.csv`, so playground `?fixture=gelu` mounts the standalone SOL card ([DATA-65](../docs/context/decisions/DATA.md) / [#384](https://github.com/IdeFrontend/profiling-report/issues/384)). The same inject is on `gelu_workspace.npu-rep`.

SIMT and bubble demo lanes injected 2026-12-23 into `core_0_tracing_report_0.json`: `AIV0` / `AIV1` `SIMT_INSTR_WARP00` and `WARP01` (slots `WARPnn_SLOT00` / `SLOT01`) plus `AIC_BUBBLES` / `AIV0_BUBBLES` / `AIV1_BUBBLES` with `BUBBLE` events, so the adapted Timeline nests `Core0 → AIV → SIMT → WARPnn` and `Core0 → AIC|AIV → BUBBLES` ([#467](https://github.com/IdeFrontend/profiling-report/issues/467) / [#468](https://github.com/IdeFrontend/profiling-report/issues/468)). The playground hides those rows, plus `FC`, `PUSHQ_DISPATCH`, and `PUSHQ_SLOT` rows, until **Experimental lanes** is on. `PUSHQ` and its queue charts stay visible. The same trace inject is on `gelu_workspace.npu-rep` and [`aicore_util.npu-rep`](aicore_util.npu-rep). `TraceBubbles.csv` stays empty; the timeline reads the trace processes.

VF Top-down demo embed injected 2026-12-16: `VfPMUSynthViewPerSubcore.csv` (11 rows). Vector L1 nodes on core types AIV0 and AIV1 average to retired 60, frontend_bound 40, backend_vec_bound 20, backend_asu_bound 8 (total **128**). A level-2 `vec_issue` child and an AIC `retired` row are packed and are not segments. That average is the fallback only. Each source line with exported counts sets its own `VfCallRetired`, `VfCallFrontendBound`, `VfCallBackendVecBound`, and `VfCallBackendAsuBound` on `SourceLineMetrics`, including scalar call-site lines ([DATA-72](../docs/context/decisions/DATA.md)), and no two of those lines share a segment shape (line 20 is 45 / 11 / 7 / 3, line 21 is 39 / 58 / 18 / 10). Line 22 stays empty ([UI-73](../docs/context/decisions/UI.md) / [#343](https://github.com/IdeFrontend/profiling-report/issues/343)). `gelu_workspace.npu-rep` does not carry this view.
