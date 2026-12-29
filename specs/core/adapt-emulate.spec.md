# Adapt Emulate

| spec-id-prefix |
|----------------|
| PR-ASIM-*      |

Map emulate leaf payloads into canonical `AdaptedReport` (`SwimlaneModel` + `ReportViewModel` + `capabilities`). Descriptive SSOT: [ADAPTERS.md](../../docs/formats/ADAPTERS.md) §4. Unification gaps: [VIEW_DATA_REQUIREMENTS.md](../../docs/formats/VIEW_DATA_REQUIREMENTS.md) profile fill.

```ts
adaptEmulate(payloads: Record<string, Uint8Array>): AdaptedReport
```

## Behavior

**Dispatch.** Invoked when `loadReportSource` detects emulate `manifest.json` ([PROC-8](../../docs/context/decisions/PROC.md)).

**Swimlane.** Prefer the §11.14 catalog when present ([DATA-56](../../docs/context/decisions/DATA.md) / [timeline-traces](./timeline-traces.spec.md)). Else when `PipeTrace.json` **or** one or more native `*_tracing_report_*.json` embeds are present, build `SwimlaneModel` via `chromeTraceToSwimlane` with `sourceTimeUnit: 'us'` ([DATA-46](../../docs/context/decisions/interim/DATA.md#data-46)). Multiple native core reports are **merged** with remapped pids ([PR-ASIM-007](#acceptance-criteria)). That native fallback also becomes the single **pipeTrace** entry in **timelineTraces** (with **selectedTimelineTraceId** and **timelineTraceModels**), so 流水视图显示 stays visible without a catalog ([DATA-56](../../docs/context/decisions/DATA.md), [#336](https://github.com/IdeFrontend/profiling-report/pull/336)). When absent, `swimlaneModel` is **null** and the timeline-trace fields are omitted (open still succeeds). Corrupt Trace JSON → throw.

**Summary chrome.** Emulate sets `reportModel.profile: 'emulate'`. Aside omits summary cards and the pid / opType / Blocks / 更多 meta row ([DATA-47](../../docs/context/decisions/DATA.md)). KernelInfo `name` / `op_name` / `op name` / `kernel_name` / `kernel name` may fill **`summary.opName` only** (tab-strip brand). Other KernelInfo attrs stay out of `summary`. KernelInfo may still be packed in `csvTexts`. Swimlane Card under Simulator is always **`Card0`** ([UI-71](../../docs/context/decisions/UI.md)).

**PIPE occupancy (Sept 30 / M4 / UI-54 / UI-55).** When `PipeUtilizationHist.csv` or `PipesUtilization.csv` is present, map into `pipeOccupancy` / `computeTables` without inventing `PipeUtilization.csv` ([DATA-45](../../docs/context/decisions/interim/DATA.md#data-45)). Prefer hist: `CoreName` → `side` `aic`/`aiv0`/`aiv1` (never average AIV cores); project Utilization onto sparse `aic_`/`aiv0_`/`aiv1_` `*_ratio` keys for 详情 and omit raw util CSV when hist projects.

**Architecture Diagram (Sept 30 / M4).** When `ArchDiagramMetrics.csv` is present, map into the **shared** `memoryTopology` carrier (same chrome / panel as compute) + `memoryTables` via interim [DATA-48a](../../docs/context/decisions/interim/DATA.md) / `ARCH_DIAGRAM_EDGE_MAP` (corridor **bases**; suffix by metric mode). Adapter snapshot defaults to `bandwidth_per_operator` (`*_gbs`); the aside rebuilds labels for `bandwidth_per_request` / `number_of_requests`. Dual AIV0/AIV1: **sum** gbs/cnt, **unweighted average** of scalar `*_ratio` (not (Σnum)/(Σden) — DATA-48a). Do **not** invent a second topology VM or chrome. Do **not** read `MemoryRWAccesses` here — the heat panel is its own carrier ([DATA-49](../../docs/context/decisions/DATA.md)). Omit diagram when nothing drawable.

**Memory Utilization Heatmap (biprof §11.2.3.2).** Fill `memoryHeatmap` from `MemoryHeatmapLayout` + `MemoryHeatmapCells` (+ optional `CoreTypes`) via `memoryHeatmapFromTexts` and advertise **`memoryHeatmap`** ([PR-VM-025](./view-models.spec.md), [DATA-50](../../docs/context/decisions/DATA.md) / [DATA-51](../../docs/context/decisions/DATA.md)). No UbRw fallback. Omit when no view is drawable.

**Swim CounterTracks ([DATA-57](../../docs/context/decisions/DATA.md) / [UI-61](../../docs/context/decisions/UI.md)).** Append CounterTrack Cards from every Trace **`ph:C`** with numeric `args` via `mergeCounterTracksFromTrace` (Card = `process_name`, lane = `ph:C` name, args = series; folder + `counterSeries` when N>1, default-collapsed; memory `%`+KB same multi-series; skip empty shells; same-`ts` keeps **last** per series; no Trace→`overviewSeries` — 统计分析 stays Sampling-only ([DATA-32](../../docs/context/decisions/DATA.md) / [DATA-39](../../docs/context/decisions/DATA.md))). Standalone CTEF JSON uses the same merge in `adaptChromeTrace`.

**AICore utilization (#180 / [DATA-60](../../docs/context/decisions/DATA.md) / [UI-66](../../docs/context/decisions/UI.md)).** After hardware nest, attach occupancy bars to matching `CoreN` folders. Prefer `aicore_utilization.json` `ph:"X"` (`ts`/`dur` µs; optional `args.utilization` for the tooltip); else `AiCoreOccupancy.csv` + `CoreTypes` with tick→µs via `KernelInfo.frequency_ghz`. One span per `(CoreId, CoreTypeId)` (duplicate rows of the same pair still min/max). Do not envelope across CoreIds. `CoreN` lanes paint up to three thin start/end bars (height is not coverage %), including while the Core folder is expanded. No sibling **AICore utilization** Card. Absent both embeds → no occupancy bars.

**Sub-Core Utilization (#181 / [DATA-63](../../docs/context/decisions/DATA.md) / [UI-68](../../docs/context/decisions/UI.md)).** When `UnitUtilization.csv` + KernelInfo tick scale are present, attach one CounterTrack series per `(CoreId, CoreTypeId)` onto the matching AIC / AIV0 / AIV1 unit folder (fixed `yMax` 100, step-after). Labels use `CoreTypes.csv` when present, else the occupancy default map `1`/`2`/`3`; unresolved ids are skipped. Same-`Tick` keeps last inside that series; each sample (incl. `Util === 0`) is a counter point at `Tick × ns/tick` with `v = Util × 100`. Unit folders under the first core start expanded; unit folders under a later core stay default-collapsed. The chart stays on the folder row while expanded. No sibling **Sub-Core utilization** Card. Missing CSV or tick scale → omit. Nest no-op → fallback Core → unit-chart tree.

**Roofline (DATA-57a).** When `AnalysisState` says `roofline` passed (or AnalysisState is absent) and `RooflinePoints` + compute/bandwidth peaks are packed, fill `reportModel.roofline` via `rooflineFromEmulatePayloads` (GOPS→TOps/s; per-unit dtype×bandwidth roofs matching producer HTML). `roofline.json` is fallback when CSVs are absent. Do **not** invent points from ExecutedInstructions / VectorUtilizations ([DATA-45](../../docs/context/decisions/interim/DATA.md#data-45)).

**Omit gap panels.** Do not invent FLOPS/BW summary cards from compute CSVs. Do not invent overview series from PipeUtilization ratios or Trace util pipes.

**Source | SASS (DATA-53 / DATA-61 / DATA-64).** `adaptEmulate` calls `adaptSourceCorrelation`. When ELF `SourceInstructions` / `AsmMetrics` gate passes, attach `sourceCorrelation` (`mock: false`) and advertise **`sourceTab`**. Assembly-only (no SourceFiles) is allowed. IPCAsmMetrics-only packs omit the tab ([UI-37](../../docs/context/decisions/UI.md)). Committed `gelu.npu-rep` ships demo AsmMetrics + SourceFiles/Lines/LineMetrics (+ Cross-Instruction Bank Conflicts + SIMD Stall Sampling stack bars) so Source + SASS light ([DATA-61](../../docs/context/decisions/DATA.md), [DATA-64](../../docs/context/decisions/DATA.md)); sibling `gelu_workspace.npu-rep` omits SourceLines for the UI-64 pick-workspace path (PR-ASIM-009b).

**Capabilities.** `dependencies` when present; **`archDiagram`** when ArchDiagramMetrics yields drawable `memoryTopology`; **`memoryHeatmap`** when a heat unit is drawable; **`sourceTab`** when a real (non-mock) Source model attaches. Do not set `memoryDiagram` for emulate (that flag is compute Asc 内存负载). **`roofline`** when emulate points exist.

**Errors.** Corrupt marker or unparseable PipeTrace → throw. Missing PipeTrace or optional analytics embeds → omit fields / null swimlane, do not throw.

## Acceptance Criteria

1. **PR-ASIM-001** — `adaptEmulate` produces non-null `swimlaneModel` from valid emulate `PipeTrace.json` (µs).
2. **PR-ASIM-002** — Without pipe util embeds, `pipeOccupancy` is empty and no synthetic `PipeUtilization.csv` is required; with `PipesUtilization` / hist, `pipeOccupancy` is non-empty.
3. **PR-ASIM-003** — Missing or present KernelInfo yields AdaptedReport without hard error (aside cards/meta stay off; name → `opName` is PR-ASIM-005).
4. **PR-ASIM-004** — Does not invent compute-shaped metric CSV payloads ([DATA-45](../../docs/context/decisions/interim/DATA.md#data-45)).
5. **PR-ASIM-005** — `profile` is `'emulate'`; KernelInfo name attrs → `summary.opName` only (no `taskDurationUs` / meta); missing name → `summary` `{}` ([DATA-47](../../docs/context/decisions/DATA.md)).
6. **PR-ASIM-006** — Missing Trace → `swimlaneModel === null` without throw; corrupt Trace JSON → throw.
7. **PR-ASIM-007** — When `PipeTrace.json` is absent, every native `core_*_tracing_report_*.json` (non–critical-path) is merged into one swimlane; pids are remapped so cores that each use `pid: 0` stay distinct. Cores are ordered by numeric core index when the basename matches `core_<n>_…`. The native fallback is exposed as the single **pipeTrace** `timelineTraces` entry (`selectedTimelineTraceId: 'pipeTrace'`, `timelineTraceModels.pipeTrace === swimlaneModel`); a present §11.14 catalog still wins, and a metrics-only pack omits the fields.
8. **PR-ASIM-008** — `ArchDiagramMetrics.csv` → drawable `memoryTopology` + capability **`archDiagram`**; empty/unmapped → omit (DATA-48a). Do not set `memoryDiagram` on emulate.
9. **PR-ASIM-008b** — `ARCH_DIAGRAM_EDGE_MAP` edge ids ⊆ `TOPOLOGY_SLOT_EDGE_IDS`; every mapped corridor **base** is outside `ARCH_DIAGRAM_UNPLATED_HTML_BASES` (no `_gbs`/`_ratio`/`_cnt` in the map); a full ArchDiagramMetrics fixture labels all plated edges + L2 peak (AIV pairs **sum** for gbs/cnt; **unweighted average** for ratio); metric modes rebuild labels; EAV headers case-insensitive.
9b. **PR-ASIM-008d** — `aic_l0c_to_ub0/1` (L0C→UB) and `aiv{0,1}_ub_to_l1` (UB→L1) plate `l0c-ub` / `ub-l1` via the existing merge rule.
10. **PR-ASIM-009** — gelu packs all five hint CSVs → `reportModel.performanceHints` joined (53 rows: 25 instruction + 20 source-line + 8 kernel) and capability **`performanceHints`**; demo AsmMetrics + SourceFiles/Lines lights **`sourceTab`** (Source + SASS) with Cross-Instruction Bank Conflicts ([DATA-61](../../docs/context/decisions/DATA.md)) and SIMD Stall Sampling stack bars ([DATA-64](../../docs/context/decisions/DATA.md)); demo `SpeedOfLightData.csv` (CUBE 22.0 / VECTOR 74.5 / MEMORY 38.25) plus a passing `speed_of_light` AnalysisState lights `speedOfLight.bars` with no `speedOfLight` capability ([DATA-65](../../docs/context/decisions/DATA.md)); demo SIMT warp and BUBBLES lanes nest under `Card0 → Core0` ([#467](https://github.com/IdeFrontend/profiling-report/issues/467) / [#468](https://github.com/IdeFrontend/profiling-report/issues/468)); demo `VfPMUSynthViewPerSubcore.csv` lights source **VFCALL** (each source line with exported `VfCall*` counts has its own mix, including scalar call-site lines — line 20 total 66, line 21 total 125, no shared shape; line 22 stays empty; not on Assembly) ([UI-73](../../docs/context/decisions/UI.md) / [DATA-72](../../docs/context/decisions/DATA.md)). **PR-ASIM-009b** — sibling `gelu_workspace.npu-rep` (no `SourceLines`) lights **`sourceTab`** with missing-embed Source text for the UI-64 workspace-pick path and the same SOL bars.
11. **PR-ASIM-010** — No hint embeds (or unresolvable `HintMsgId`s) → `performanceHints` field omitted and capability absent ([DATA-30](../../docs/context/decisions/DATA.md)).
12. **PR-ASIM-011** — RFC-4180 quoted `HintMessages` text with embedded commas survives `parseCsv` and the join resolves msg id 1 to the full text.
13. **PR-ASIM-012** — `SourceLineHints` without `SourceLines` → raw `sourceLineId`, no invented line numbers; `KernelHints` rows have no pc/sourceLineId; `PC` kept as exact decimal string.
14. **PR-ASIM-013** — ELF SourceInstructions / AsmMetrics → `sourceCorrelation.mock === false` and capability **`sourceTab`**.
15. **PR-ASIM-014** — Without ELF Source* / AsmMetrics (IPC-only synthetic) → omit `sourceCorrelation` and `'sourceTab'`.
16. **PR-ASIM-015** — Trace `ph:C` with multi-arg samples → one process per pid; memory util starts as a `memory_utilization` folder with `%` + KB children + `counterSeries`; after the emulate nest, a UB / L1 / L0* pipe whose only child is that folder paints the chart on the pipe row and keeps those two children; the pipe starts expanded under the first core and default-collapsed under a later core; same-`ts` keeps last per series; empty shells omitted; `overviewSeries` stays `[]` (DATA-57). Standalone Chrome Trace keeps the `memory_utilization` lane.
17. **PR-ASIM-016** — Unit-util `ph:C` → CounterTrack leaf named `unit_utilization` (arg in tip; no ×100); empty shells omitted.
18. **PR-ASIM-017** — Queue-util `ph:C` (PUSHQ and other pipes) → CounterTracks named by `ph:C` name with depth auto-Y; empty shells omitted.
19. **PR-ASIM-018** — Standalone `adaptChromeTrace` merges the same `ph:C` CounterTracks (DATA-57).
20. **PR-ASIM-019** — `Roofline*.csv` (or `roofline.json` fallback) → `reportModel.roofline` + capability when AnalysisState allows (DATA-57a).
21. **PR-ASIM-020** — `aicore_utilization.json` / Occupancy → per-core occupancy bars on `CoreN`; CSV fallback; JSON preferred; no `frequency_ghz` / both absent → no bars; multi-core stays separate (#180 / DATA-60 / UI-66).
22. **PR-ASIM-021** — `simd_bank_conflicts.npu-rep` Trace carries five `ph:"X"` events with `conflict_count` + `conflict_instructions` (`instr_id` 434/769/774/903/1017) for SIMD Bank Conflicts Parameters (#182 / DATA-62 / UI-67); viewer does not join `UBBankConflicts.csv`.
23. **PR-ASIM-022** — `UnitUtilization.csv` + CoreTypes + KernelInfo → per-`(CoreId, CoreType)` CounterTrack on AIC/AIV0/AIV1 (`yMax` 100); same-Tick keeps last inside that series; absent CoreTypes uses `1`/`2`/`3`, unresolved ids skipped (#181 / DATA-63 / UI-68).
24. **PR-ASIM-023** — Without UnitUtilization (or tick scale) → no Sub-Core CounterTrack chrome.
25. **PR-ASIM-024** — Emulate `reportModel.speedOfLight` (DATA-65 / #384) is read straight from the packed `SpeedOfLightData.csv` (`SolType` / `SolThroughput`): Cube / Vector / Memory rows in canonical order, `ratio = SolThroughput / 100`, absent / `NA` / non-numeric / negative rows omitted, a real 0 kept, and no usable row omits the model. Emulate never derives SOL from `PipeUtilizationHist` / `PipesUtilization`, `RooflinePoints`, `RooflineBandwidthPeaks`, or `roofline.json`. A packed `AnalysisState.csv` gates the snapshot (the latest `speed_of_light` row must have `AnalysisPassed = 1`; absent AnalysisState still adapts). No `speedOfLight` capability is added. This is the **only** producer of SOL: the npu-compute adapter never emits it (the view-models spec's npu-compute SOL AC).
26. **PR-ASIM-025** — Native `core_*_tracing_report_*.json` merge stamps remapped pid → core index; after counters, nest **Simulator → Card → Core → Unit → Pipe → Slot** ([UI-71](../../docs/context/decisions/UI.md)); a memory pipe whose only child is `memory_utilization` paints that chart on the pipe row (single-arg leaf, or multi-series with `%` + KB children); slot leaves keep the pipe token in the display name; occupancy bars attach to `CoreN`; Sub-Core counters attach to AIC / AIV0 / AIV1 unit folders.
27. **PR-ASIM-026** — Unsuffixed SIMT warp and bubble processes nest under the stamped core ([#467](https://github.com/IdeFrontend/profiling-report/issues/467) / [#468](https://github.com/IdeFrontend/profiling-report/issues/468)): `AIV{n}_SIMT_INSTR_WARP{nn}` → **AIV{n} → SIMT → WARP{nn} → slot**; `AIC_BUBBLES` / `AIV{n}_BUBBLES` → **Unit → BUBBLES**. Two cores keep separate lanes. Those names are not sibling Cards under Simulator. The adapted tree keeps the lanes; the report hides **BUBBLES**, **SIMT**, **SIMD**, **FC**, **PUSHQ_DISPATCH**, and **PUSHQ_SLOT** rows unless **experimentalLanes** is on ([UI-71](../../docs/context/decisions/UI.md)). **PUSHQ** and its queue charts stay visible.

## Edge Cases

- Marker + PipeTrace only → valid Sept 30 timeline-only report.
- Marker without PipeTrace → valid open, empty timeline.
- Compute leaf passed to adaptEmulate → out of scope (dispatcher must not call).

## Dependencies

[emulate-format](./emulate-format.spec.md), [view-models](./view-models.spec.md), [swimlane-model](./swimlane-model.spec.md), [load-report-source](./load-report-source.spec.md).

## Open

DATA-48 — Product-final ArchDiagramMetrics → Architecture Diagram slot map (interim DATA-48a); a dedicated `ArchDiagramModel` / biprof chrome rides this question.

Emulate Source follow-ons (IPC / richer metrics / tick→ns / SASS label): interim [DATA-53b](../../docs/context/decisions/interim/DATA.md#data-53b)–[DATA-53e](../../docs/context/decisions/interim/DATA.md#data-53e), [UI-53a](../../docs/context/decisions/interim/UI.md#ui-53a). Stall sampling shipped ([DATA-64](../../docs/context/decisions/DATA.md) / [UI-69](../../docs/context/decisions/UI.md)).

## Changelog
- **2026-12-29** — Adapted SIMT, BUBBLES, FC, PUSHQ_DISPATCH, and PUSHQ_SLOT lanes stay in the model; the report hides those rows unless experimental lanes are on. PUSHQ and its queue charts stay visible.
- **2026-12-23** — PR-ASIM-026: nest unsuffixed SIMT warp and BUBBLES processes under the stamped core (#467 / #468). PR-ASIM-009: gelu demo trace carries those lanes.
- **2026-12-24** — gelu source VFCALL uses per-line `SourceLineMetrics` counts on the exported call-site lines, including scalar code (DATA-72). Line 20 total 66, line 21 total 125; line 22 stays empty.
- **2026-12-16** — gelu demo `VfPMUSynthViewPerSubcore.csv` lights source VFCALL (UI-73). VF-class lines carry distinct `SourceLineMetrics` counts (line 20 total 66, line 21 total 125); line 22 stays empty. `gelu_workspace` does not pack the view.
- **2026-12-18** — PR-ASIM-008d: `aic_l0c_to_ub0/1` (L0C→UB) and `aiv{0,1}_ub_to_l1` (UB→L1) plated on `l0c-ub` / `ub-l1` (#391).
- **2026-12-16** — gelu / gelu_workspace demo `SpeedOfLightData.csv` + passing `speed_of_light` AnalysisState (DATA-65); PR-ASIM-009 / 009b assert SOL bars.
- **2026-12-15** — PR-ASIM-025: Simulator → Card → Core → Unit → Pipe → Slot nest (UI-71 / #354).
- **2026-12-11** — PR-ASIM-009b: `gelu_workspace.npu-rep` missing-embed Source + `data/demo/gelu_custom.cpp` for UI-64 workspace pick.
- **2026-12-10** — PR-ASIM-007: the native `core_*_tracing_report_*.json` fallback (single or merged cores) is exposed as the single **pipeTrace** timelineTrace (`selectedTimelineTraceId` / `timelineTraceModels`); a present §11.14 catalog still wins, and a metrics-only pack omits the fields (#336).
- **2026-12-08** — PR-ASIM-022 / 023: Sub-Core Utilization from UnitUtilization (#181 / DATA-63 / UI-68).
- **2026-12-09** — PR-ASIM-022: Sub-Core Card uses CounterTrack step-after (not variable-height interval bars).
- **2026-12-08** — PR-ASIM-021: `simd_bank_conflicts.npu-rep` demo bank-conflict timeline `args` (#182 / DATA-62 / UI-67).
- **2026-12-08** — gelu SIMD Stall Sampling stack bars (DATA-64 / #183); PR-ASIM-009 asserts `simdStallSampling`.
- **2026-12-07** — gelu demo AsmMetrics + Cross-Instruction Bank Conflicts (DATA-61 / #184); PR-ASIM-009 asserts `sourceTab`.
- **2026-12-02** — PR-ASIM-024 DATA-65 Speed Of Light model: Cube/Vector pipe occupancy (AIV0/AIV1 max) + duration-weighted Roofline memory join.
- **2026-12-11** — PR-ASIM-024 re-resolved for issue #384: SOL comes only from `SpeedOfLightData.csv`, with the packed `speed_of_light` AnalysisState gate; the PIPE / Roofline derivation is removed. SOL is emulate-only — the npu-compute adapter never emits it (PR-VM-030c).
- **2026-11-23** — PR-ASIM-019 Roofline AC registered (was orphan under Open after stack rebase onto master).
- **2026-11-20** — DATA-57 generic `ph:C` CounterTracks; PR-ASIM-015…018 (standalone + emulate; multi-arg leaves; memory util one KB-Y chart; no util-specific readers).
- **2026-11-20** — PR-ASIM-017: queue-util CT counters → swim CounterTracks with depth auto-Y (#206 / DATA-57).
- **2026-11-20** — PR-ASIM-016: unit-util CT counters → swim CounterTracks (#209 / DATA-57).
- **2026-11-18** — PR-ASIM-015: memory-util CT counters → swim CounterTracks (#208 / DATA-57 / UI-61).
- **2026-11-17** — Emulate Source | SASS via ELF CSVs (DATA-53): PR-ASIM-013 / PR-ASIM-014.
- **2026-11-02** — Heat SSOT is Layout+Cells (DATA-50/51); no UbRw fallback.
- **2026-10-01** — Memory Utilization Heatmap fills the separate `memoryHeatmap` carrier + capability (PR-VM-025, [DATA-49](../../docs/context/decisions/DATA.md)); former UbRw path superseded 2026-11-02.
- **2026-09-24** — DATA-48a ratio merge spelled as unweighted average; EAV headers case-insensitive (PR-ASIM-008b).
- **2026-09-23** — DATA-48a metric modes + AIV sum (gbs/cnt) / average (ratio); PR-ASIM-008b AC aligned.
- **2026-09-14** — Initial spec (docs pass; tests todo).
- **2026-09-15** — Sept 30 PIPE + interim summary; rename emulate.
- **2026-09-15** — `manifest.json` detection; optional PipeTrace (PR-ASIM-006).
- **2026-09-17** — M4 ArchDiagramMetrics → interim plated chrome (PR-ASIM-008 / DATA-48a).
- **2026-09-17** — Product lock: capability `archDiagram` (not `memoryDiagram`); heatmap deferred (later shipped on its own carrier — [DATA-49](../../docs/context/decisions/DATA.md)).
- **2026-09-17** — PR-ASIM-007: multi-core native tracing reports merged with remapped pids.
- **2026-09-18** — DATA-47: no summary cards / meta for emulate; drop KernelInfo → summary map.
- **2026-09-22** — M4 performance-hints join (PR-ASIM-009…012): `HintMessages` / `HintTypes` / `InstructionHints` / `KernelHints` / `SourceLineHints` → `performanceHints` + capability `performanceHints`.
- **2026-12-03** — PR-ASIM-020: AICore utilization Card from JSON / Occupancy CSV (#180 / DATA-60 / UI-66).
- **2026-12-22** — PR-ASIM-020 / 022 / 025: occupancy bars on `CoreN`, kept while the Core folder is expanded; Sub-Core CounterTracks on AIC / AIV0 / AIV1, kept while the unit folder is expanded; no sibling util Cards.
- **2026-12-22** — PR-ASIM-015 / 025: emulate memory pipes paint the utilization chart on the UB / L1 / L0* row; the `memory_utilization` folder is omitted when it is that pipe's only child.
