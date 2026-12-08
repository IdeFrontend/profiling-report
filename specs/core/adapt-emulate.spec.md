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

**Swimlane.** Prefer the §11.14 catalog when present ([DATA-56](../../docs/context/decisions/DATA.md) / [timeline-traces](./timeline-traces.spec.md)). Else when `PipeTrace.json` **or** one or more native `*_tracing_report_*.json` embeds are present, build `SwimlaneModel` via `chromeTraceToSwimlane` with `sourceTimeUnit: 'us'` ([DATA-46](../../docs/context/decisions/interim/DATA.md#data-46)). Multiple native core reports are **merged** with remapped pids ([PR-ASIM-007](#acceptance-criteria)). When absent, `swimlaneModel` is **null** (open still succeeds). Corrupt Trace JSON → throw.

**Summary chrome.** Emulate does **not** populate `reportModel.summary` from KernelInfo (or any embed). Set `reportModel.profile: 'emulate'`. Aside omits summary cards and the pid / opType / Blocks / 更多 meta row ([DATA-47](../../docs/context/decisions/DATA.md)). KernelInfo may still be packed in `csvTexts` when present.

**PIPE occupancy (Sept 30 / M4 / UI-54 / UI-55).** When `PipeUtilizationHist.csv` or `PipesUtilization.csv` is present, map into `pipeOccupancy` / `computeTables` without inventing `PipeUtilization.csv` ([DATA-45](../../docs/context/decisions/interim/DATA.md#data-45)). Prefer hist: `CoreName` → `side` `aic`/`aiv0`/`aiv1` (never average AIV cores); project Utilization onto sparse `aic_`/`aiv0_`/`aiv1_` `*_ratio` keys for 详情 and omit raw util CSV when hist projects.

**Architecture Diagram (Sept 30 / M4).** When `ArchDiagramMetrics.csv` is present, map into the **shared** `memoryTopology` carrier (same chrome / panel as compute) + `memoryTables` via interim [DATA-48a](../../docs/context/decisions/interim/DATA.md) / `ARCH_DIAGRAM_EDGE_MAP` (corridor **bases**; suffix by metric mode). Adapter snapshot defaults to `bandwidth_per_operator` (`*_gbs`); the aside rebuilds labels for `bandwidth_per_request` / `number_of_requests`. Dual AIV0/AIV1: **sum** gbs/cnt, **unweighted average** of scalar `*_ratio` (not (Σnum)/(Σden) — DATA-48a). Do **not** invent a second topology VM or chrome. Do **not** read `MemoryRWAccesses` here — the heat panel is its own carrier ([DATA-49](../../docs/context/decisions/DATA.md)). Omit diagram when nothing drawable.

**Memory Utilization Heatmap (biprof §11.2.3.2).** Fill `memoryHeatmap` from `MemoryHeatmapLayout` + `MemoryHeatmapCells` (+ optional `CoreTypes`) via `memoryHeatmapFromTexts` and advertise **`memoryHeatmap`** ([PR-VM-025](./view-models.spec.md), [DATA-50](../../docs/context/decisions/DATA.md) / [DATA-51](../../docs/context/decisions/DATA.md)). No UbRw fallback. Omit when no view is drawable.

**Swim CounterTracks (#208 / [DATA-57](../../docs/context/decisions/DATA.md)).** When the Trace carries populated memory-utilization counter pipes (`<AIC|AIV0|AIV1>_<UB|L0A|L0B|L0C|L1>_UTILIZATION` with `ph:C` `memory_utilization`), append a **Memory utilization** process of CounterTrack leaves via `mergeMemoryUtilCounterTracks` ([UI-61](../../docs/context/decisions/UI.md)). `args["Utilization (%)"]` → point `v` (0..1 fractions ×100; values in (1, 100] stay as percent); optional finite `args["Using Bytes (KB)"]` → point `abs`; same-`ts` multi-`C` keeps **last** (whole sample); series `colorHex` `#E7434A`; empty util processes are skipped. Do **not** mirror Trace util pipes into `reportModel.overviewSeries` — 统计分析 stays Sampling-only ([DATA-32](../../docs/context/decisions/DATA.md) / [DATA-39](../../docs/context/decisions/DATA.md)).

**Sub-Core Utilization (#181 / [DATA-59](../../docs/context/decisions/DATA.md) / [UI-62](../../docs/context/decisions/UI.md)).** When `UnitUtilization.csv` + KernelInfo tick scale are present, append a **Sub-Core utilization** process of AIC/AIV0/AIV1 leaves via `mergeSubCoreUtilization`. Positive-`Util` rows become step intervals until the next sample tick (`Util` → `SwimEvent.utilization`); `Util === 0` is idle (no bar); same-`Tick` keeps last; last positive bar is not stretched to model `maxTime`; bar height is utilization (not CounterTracks). Missing CSV or tick scale → omit. Trace X args `utilization` / `vector_utilization` also set `SwimEvent.utilization` in `chromeTraceToSwimlane`.

**Roofline (DATA-57a).** When `AnalysisState` says `roofline` passed (or AnalysisState is absent) and `RooflinePoints` + compute/bandwidth peaks are packed, fill `reportModel.roofline` via `rooflineFromEmulatePayloads` (GOPS→TOps/s; per-unit dtype×bandwidth roofs matching producer HTML). `roofline.json` is fallback when CSVs are absent. Do **not** invent points from ExecutedInstructions / VectorUtilizations ([DATA-45](../../docs/context/decisions/interim/DATA.md#data-45)).

**Omit gap panels.** Do not populate `hardwareDetails` from invented compute CSVs. Do not invent FLOPS/BW summary cards. Do not invent overview series from PipeUtilization ratios or Trace util pipes.

**Source | SASS (DATA-53).** `adaptEmulate` calls `adaptSourceCorrelation`. When ELF `SourceInstructions` / `AsmMetrics` gate passes, attach `sourceCorrelation` (`mock: false`) and advertise **`sourceTab`**. Assembly-only (no SourceFiles) is allowed. Gelu-without-ELF and IPCAsmMetrics-only packs omit the tab ([UI-37](../../docs/context/decisions/UI.md)).

**Capabilities.** `dependencies` when present; **`archDiagram`** when ArchDiagramMetrics yields drawable `memoryTopology`; **`memoryHeatmap`** when a heat unit is drawable; **`sourceTab`** when a real (non-mock) Source model attaches; **`roofline`** when emulate points exist. Do not set `memoryDiagram` for emulate (that flag is compute Asc 内存负载).

**Errors.** Corrupt marker or unparseable PipeTrace → throw. Missing PipeTrace or optional analytics embeds → omit fields / null swimlane, do not throw.

## Acceptance Criteria

1. **PR-ASIM-001** — `adaptEmulate` produces non-null `swimlaneModel` from valid emulate `PipeTrace.json` (µs).
2. **PR-ASIM-002** — Without pipe util embeds, `pipeOccupancy` is empty and no synthetic `PipeUtilization.csv` is required; with `PipesUtilization` / hist, `pipeOccupancy` is non-empty.
3. **PR-ASIM-003** — Missing or present KernelInfo yields AdaptedReport without hard error; summary chrome stays empty.
4. **PR-ASIM-004** — Does not invent compute-shaped metric CSV payloads ([DATA-45](../../docs/context/decisions/interim/DATA.md#data-45)).
5. **PR-ASIM-005** — `reportModel.summary` is `{}` and `profile` is `'emulate'` even when KernelInfo attrs are present ([DATA-47](../../docs/context/decisions/DATA.md)).
6. **PR-ASIM-006** — Missing Trace → `swimlaneModel === null` without throw; corrupt Trace JSON → throw.
7. **PR-ASIM-007** — When `PipeTrace.json` is absent, every native `core_*_tracing_report_*.json` (non–critical-path) is merged into one swimlane; pids are remapped so cores that each use `pid: 0` stay distinct. Cores are ordered by numeric core index when the basename matches `core_<n>_…`.
8. **PR-ASIM-008** — `ArchDiagramMetrics.csv` → drawable `memoryTopology` + capability **`archDiagram`**; empty/unmapped → omit (DATA-48a). Do not set `memoryDiagram` on emulate.
9. **PR-ASIM-008b** — `ARCH_DIAGRAM_EDGE_MAP` edge ids ⊆ `TOPOLOGY_SLOT_EDGE_IDS`; every mapped corridor **base** is outside `ARCH_DIAGRAM_UNPLATED_HTML_BASES` (no `_gbs`/`_ratio`/`_cnt` in the map); a full ArchDiagramMetrics fixture labels all plated edges + L2 peak (AIV pairs **sum** for gbs/cnt; **unweighted average** for ratio); metric modes rebuild labels; EAV headers case-insensitive.
10. **PR-ASIM-009** — gelu packs all five hint CSVs → `reportModel.performanceHints` joined (53 rows: 25 instruction + 20 source-line + 8 kernel) and capability **`performanceHints`**.
11. **PR-ASIM-010** — No hint embeds (or unresolvable `HintMsgId`s) → `performanceHints` field omitted and capability absent ([DATA-30](../../docs/context/decisions/DATA.md)).
12. **PR-ASIM-011** — RFC-4180 quoted `HintMessages` text with embedded commas survives `parseCsv` and the join resolves msg id 1 to the full text.
13. **PR-ASIM-012** — `SourceLineHints` without `SourceLines` → raw `sourceLineId`, no invented line numbers; `KernelHints` rows have no pc/sourceLineId; `PC` kept as exact decimal string.
14. **PR-ASIM-013** — ELF SourceInstructions / AsmMetrics → `sourceCorrelation.mock === false` and capability **`sourceTab`**.
15. **PR-ASIM-014** — Without ELF Source* / AsmMetrics (IPC-only / gelu-shaped) → omit `sourceCorrelation` and `'sourceTab'`.
16. **PR-ASIM-015** — Trace `ph:C` on `AIV0_UB_UTILIZATION` (etc.) → one swim CounterTrack leaf per populated pipe under **Memory utilization**; fraction util scaled to percent; optional `Using Bytes (KB)` → `abs`; same-`ts` keeps last (incl. abs); `colorHex` `#E7434A`; metadata-only util pids omitted; `overviewSeries` stays `[]`; no memory-util counters → no counter process (#208 / DATA-57).
17. **PR-ASIM-016** — Passing `Roofline*.csv` (+ AnalysisState) → non-empty `roofline` + capability `roofline`; GOPS→TOps/s; dtype×bandwidth series include `aic-tf32-hf32`; AIC `fp32` maps to `aic-fp32` (not `aic-int32-fp32`) and sorts after `tf32_hf32`; failed AnalysisState omits; JSON fallback when CSVs absent ([DATA-57a](../../docs/context/decisions/interim/DATA.md#data-57a)).
18. **PR-ASIM-017** — `UnitUtilization.csv` + CoreTypes + KernelInfo → **Sub-Core utilization** process with AIC/AIV0/AIV1 step bars; `SwimEvent.utilization` from `Util`; same-Tick keeps last (#181 / DATA-59 / UI-62).
19. **PR-ASIM-017b** — Without UnitUtilization (or tick scale) → no Sub-Core utilization process.

## Edge Cases

- Marker + PipeTrace only → valid Sept 30 timeline-only report.
- Marker without PipeTrace → valid open, empty timeline.
- Compute leaf passed to adaptEmulate → out of scope (dispatcher must not call).

## Dependencies

[emulate-format](./emulate-format.spec.md), [view-models](./view-models.spec.md), [swimlane-model](./swimlane-model.spec.md), [load-report-source](./load-report-source.spec.md).

## Open

DATA-48 — Product-final ArchDiagramMetrics → Architecture Diagram slot map (interim DATA-48a); a dedicated `ArchDiagramModel` / biprof chrome rides this question.

Emulate Source follow-ons (stalls / IPC / richer metrics / tick→ns / SASS label): interim [DATA-53a](../../docs/context/decisions/interim/DATA.md#data-53a)–[DATA-53e](../../docs/context/decisions/interim/DATA.md#data-53e), [UI-53a](../../docs/context/decisions/interim/UI.md#ui-53a).

## Changelog
- **2026-12-08** — PR-ASIM-017 / 017b: Sub-Core Utilization variable-height bars from UnitUtilization (#181 / DATA-59 / UI-62).
- **2026-11-18** — PR-ASIM-015: memory-util CT counters → swim CounterTracks; optional `Using Bytes (KB)` → `abs`; `colorHex` `#E7434A` (#208 / DATA-57 / UI-61).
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
- **2026-11-17** — Emulate Roofline from `Roofline*.csv` / `roofline.json` (PR-ASIM-016 / DATA-57a).
