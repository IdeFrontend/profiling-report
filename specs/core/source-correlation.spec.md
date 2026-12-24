# Source Correlation

| spec-id-prefix |
|----------------|
| PR-SRC-*       |

Adapt report-pack payloads into `SourceCorrelationModel` for the 源码 tab (UI-37). `mockSourceCorrelation` remains a deterministic fixture for Source view tests; report adapters do not attach it.

```ts
adaptSourceCorrelation(payloads: Record<string, Uint8Array>): SourceCorrelationModel | null
mockSourceCorrelation(): SourceCorrelationModel
ensurePcSamplingSql(): Promise<void>
readPcSamplingDb(bytes: Uint8Array): Promise<PcSamplingRow[]>
```

## Unit contract

- Line numbers are **1-based**.
- Correlation maps: per-file `sourceToAsm: Map<sourceLine, asmLines[]>` and model `asmToSource: Map<asmLine, { fileId, line }>`.
- Current emulate packs carry the complete file text in `SourceLines.csv` as `SourceFileId,SourceLineNum,SourceLineId,SourceLine`; legacy packs have only `SourceLineId,SourceLine` and rely on `DebugInfo` for placement.
- Sparse emulate source files may set `lineCount` (max reported line) while `lines` stays sparse; dense listings omit `lineCount`.
- Sparse emulate source files set **sparse** so the view renders only reported lines; a complete `SourceLines` range or a host-resolved full file clears it.
- `mock: true` only on the deterministic fixture; real embeds set `mock: false`.

## Behavior

**Real path — compute multi-file.** When payloads include `objdump.txt` and at least one of `symbolizer.json` / `summary.db`, `adaptSourceCorrelation` builds a real model via `adaptComputeSourceCorrelation` (`mock: false`):

- Asm rows from `objdump.txt` (address + instruction text).
- Per-PC Sampling Stall (+ tooltip breakdown) from SQLite `summary.db` via sql.js (`await ensurePcSamplingSql()` before adapt when stalls are needed). Two producer schemas are accepted:
  - `PcSampling` — PC column `address` (integer, decimal) and counters `ibuf_empty`, `nop_cycles`, `scoreboard_not_ready`, `register_bank_conflict`, `resource_conflict`, `warp_level_sync`, `divergence_stack_spill`, `others` (gather_2d).
  - `pc_sampling` — PC column `pc_offset` (hex text such as `0x198`) and CamelCase counters (`IBuf_Empty`, …) (older fixtures).
  - Column names match exactly; case is significant, and the two schemas do not mix.
  - Absent individual counters count as 0 and add a warning; the report still loads.
  - Without a PC column, or without any counter, stall metrics are omitted and a warning is added; the report still loads.
  - Invalid addresses (negative, fractional, above 2^48) drop that row and add a warning.
  - Rows keep DB order; there is no sorting.
  - Missing / failed sql.js init, and corrupt / unsupported DBs, are ignored (warn + zero stalls); they do not abort report load.
  - Instructions Executed (count) and Warp Occupancy (0–1 fraction) stay 0 unless the table also has `Instructions_Executed` and `Warp_Occupancy`. Sample packs include them; gather_2d does not ([DATA-55](../../docs/context/questions/DATA.md)). Mapped source lines sum stall and instructions and average occupancy.
  - Section **SourceCounter** may also write `source_counter` / `SourceCounter` in the same `summary.db` ([DATA-68](../../docs/context/decisions/DATA.md)): join on `address` (integer PC → hex `pcOffset`; also `Address` / `pc_offset`). Named columns fill Instructions Executed, Active Threads, Cache Line Count, Cache Line Utilization (`%` stored as 0–1), and UB Bank Conflict on Source | SASS. When both `PcSampling` and `SourceCounter` have rows, merge by PC (stalls from `PcSampling`, named metrics from SourceCounter). Unknown leftover numerics are ignored — they are not stall reasons. Instruction time / type / live register stay on objdump / SASS. Columns attach only when at least one row has a value (PR-SRC-022).
- Optional PC→source sites from `symbolizer.json`; `Line <= 0` is treated as unmapped ([DATA-54](../../docs/context/questions/DATA.md)).
- Source text from a payload whose basename matches the symbolizer `FileName` (e.g. `gather_2d.asc`). Each distinct basename is its own file, in first-seen order; that file's id is the basename used in `asmToSource` hits.
- When that pack text is absent and `objdump.txt` has source annotations, adapt renders those snippets as sparse partial source text: the recorded lines become the file `text` (padded to the metrics line count), the file sets `sparse: true`, and the Source pane shows the incomplete-source banner. Mapped stall / instr / occupancy rollups are kept.
- When that pack text is absent and `objdump.txt` has no snippets, adapt still emits the file with a `// missing source embed: …` placeholder sized to the grown metrics line count and keeps mapped stall / instr / occupancy rollups so a host `resolveSourceFile` can fill the editor later without dropping them ([#175](https://github.com/IdeFrontend/profiling-report/issues/175)).
- `objdump.txt` source annotations (`file.ext:line` + the printed source line) fill `SourceFileModel.referenceLines` for mismatch detection ([#374](https://github.com/IdeFrontend/profiling-report/issues/374)). They also feed the sparse partial source fallback when pack text is absent; the placeholder remains only when no snippets exist.

**Real path — emulate ELF CSVs.** When payloads include non-empty `SourceInstructions.csv` **or** `AsmMetrics.csv` with `PC` + instruction text, `adaptSourceCorrelation` builds a real model via `adaptEmulateSourceCorrelation` (`mock: false`, [DATA-53](../../docs/context/decisions/DATA.md)):

- Asm rows from `SourceInstructions` (prefer) or `AsmMetrics` fallback; Address = hex report PC; Assembly = `SourceInstrText` / `InstrName`.
- MVP metrics from `AsmMetrics` / `SourceLineMetrics`: ExecutionCount (countBar), TickCount (countBar, raw ticks), RelTime (bar, producer 0–1), WarpOccupancy (bar, producer 0–1), VectorUtilization (bar, producer 0–100 stored as 0–1). NULL → unavailable; numeric 0 stays 0.
- Optional Cross-Instruction Bank Conflicts (`countBar`) from `UBCrossInstructionBankConflicts` when any adapted row is non-null ([DATA-61](../../docs/context/decisions/DATA.md)); omit the column otherwise. `UbBankConflictsCross` detail rows stay unused this slice.
- Optional SIMD Stall Sampling (`simdStallSampling`, `stackBar` + `stallBreakdown`) from `SIMDStallsByAddr` / `SIMDSamplingStats` / `SIMDStallsByLine` when any positive total exists ([DATA-64](../../docs/context/decisions/DATA.md) / [UI-69](../../docs/context/decisions/UI.md)).
- Optional source-only **VFCALL** (`vfCall`, `stackBar` + `vfCallBreakdown`) from Vector L1 rows of `VfPMUSynthViewPerSubcore` (else Types + ValuesPerSubcore). `SynthName` may be `syn_c_retired` and the other `syn_c_*` L1 labels, or the short gelu labels; the column shows the short labels. When `SourceLineMetrics` carries the four `VfCall*` columns, those values are raw integer Vector L1 issue-slot counts and the viewer shows them as stored ([DATA-70](../../docs/context/decisions/DATA.md), [DATA-73](../../docs/context/decisions/DATA.md), [DATA-74](../../docs/context/decisions/DATA.md)). A line shows only that row's own positive values; `NULL` stays blank, including on a SIMT-class line ([DATA-69](../../docs/context/decisions/DATA.md), [DATA-71](../../docs/context/decisions/DATA.md)). The exported row belongs to the source line of the `VF`/`VFI` call, which may be scalar code; the viewer does not drop it by instruction name ([DATA-72](../../docs/context/decisions/DATA.md)). Packs that omit those columns write the shared mix only onto source lines mapped from an `ExecutedInstructions` PC whose VF class is not 0 ([UI-73](../../docs/context/decisions/UI.md)). Older drafts may still export fractional per-line values; those stay fractional. Assembly does not get the column. No usable L1 values omits it.
- Text from `SourceLines` `(SourceFileId, SourceLineNum) → SourceLine` (current 4-column layout, indentation preserved). A contiguous `1..N` range is a complete file and renders as a normal full document with sparse metric rows (`sparse: false`); the source view shows every line and unreported metric cells stay blank.
- Instruction → line join: `SourceInstructions.DebugInfoId` → `DebugInfo`; when `DebugInfo.csv` is absent, fall back to `SourceLineMetrics.DebugInfoId`, then to `AsmMetrics` `(FileId, LineNum)` by `PC`. `LineNum > 0` only. Unmapped clears correlation.
- `SourceFiles` / `SourceLines` optional — assembly-only (`files: []`) or missing-embed placeholder (shared UX with compute).
- Legacy packs (`SourceLines` without file/line columns) render a **mapped document**: text is placed through `DebugInfo`, only reported lines carry a line number, and non-contiguous runs are separated by two blank unnumbered rows. Same fallback for a truncated line range (missing line numbers inside `1..N`). Metrics rows follow the collapsed order (no phantom zero rows), and caret / row selection translate between document rows and source lines. Gap rows do not paint metric bars. A caret on a gap row marks that same metrics row. A missing-embed banner stays on the first rendered row; a file with no reported lines renders that banner as the one shared row.
- Do **not** light from `IPCAsmMetrics` or hint CSVs alone ([DATA-53b](../../docs/context/decisions/interim/DATA.md#data-53b)).
- Deferred emulate slices: remaining richer metrics / BB / stacks ([DATA-53c](../../docs/context/decisions/interim/DATA.md#data-53c)), full-file resolve ([DATA-53d](../../docs/context/decisions/interim/DATA.md#data-53d)), tick→ns ([DATA-53e](../../docs/context/decisions/interim/DATA.md#data-53e)), SASS label ([UI-53a](../../docs/context/decisions/interim/UI.md#ui-53a)). Stall sampling shipped ([DATA-64](../../docs/context/decisions/DATA.md); [DATA-53a](../../docs/context/decisions/interim/DATA.md#data-53a) superseded).

**Fill mismatch.** When a host `resolveSourceFile` or a workspace pick fills a placeholder, `detectSourceMismatch` compares the local text at every recorded `referenceLines` line (from `objdump.txt` source annotations), ignoring trailing whitespace and CRLF. A difference — including a local file shorter than a recorded line — records a `SourceFileMismatch` in `SourceCorrelationModel.sourceMismatches` (first five differences kept as samples, plus a content signature over every mismatched line). A matching fill leaves the list absent. Packed text is never replaced or compared. Emulate packs are out of scope: their packed `SourceLines` text is never filled from a local workspace. [#374](https://github.com/IdeFrontend/profiling-report/issues/374)

**Real path — single JSON.** `SourceCorrelation.json` (and aliases) remain reserved; schema is still Product-TBD, so those embeds currently return `null` ([DATA-52](../../docs/context/questions/DATA.md)).

**No mock on the report.** When `adaptSourceCorrelation` returns null (or a `mock: true` model), `adaptPayloads` / `adaptEmulate` omit `sourceCorrelation` and do not advertise `'sourceTab'`. The 源码 control is absent.

**Chrome Trace–only.** `emptyReportViewModel` / `adaptChromeTrace` omit `sourceCorrelation` and do not advertise `'sourceTab'`.

**Mock shape.** At least one AscendC source file (`language: 'ascend-c'`; Sudu ≥ `0.0.130-alpha4`, ≥100 lines), one assembly buffer (≥40 SASS rows, kernel-ABI `path` like `sharpen[abi:…]`, sketch-scale Sampling Stall), non-empty `sourceToAsm` / `asmToSource`, and `navigateBy` metric ids matching column ids. Assembly `metricsColumns` order is Address · Assembly · Instructions Executed · Sampling Stall · Warp Occupancy (`text` for Address/Assembly).

## Acceptance Criteria

1. **PR-SRC-001** — `adaptSourceCorrelation` returns null on `out.rep` payloads.
2. **PR-SRC-002** — `mockSourceCorrelation` is deterministic with `mock: true` and bidirectional maps.
3. **PR-SRC-003** — `adaptRep(out.rep)` omits `sourceCorrelation` and `'sourceTab'` (no real embeds).
4. **PR-SRC-004** — `adaptChromeTrace` omits `sourceCorrelation` and `'sourceTab'`.
5. **PR-SRC-005** — gather_2d compute embeds (`objdump` + `symbolizer` + `summary.db` + `.asc`) yield `mock: false` with AscendC source text and asm stall metrics from `pc_sampling`.
6. **PR-SRC-006** — symbolizer `Line > 0` fills `sourceToAsm` / `asmToSource` (basename match on `FileName`); `Line: 0` stays unmapped (DATA-54 interim).
7. **PR-SRC-007** — `parseObjdump` extracts instruction rows from the gather_2d listing.
8. **PR-SRC-008** — `loadReportSource(gather_2d.npu-rep)` (leaf with `.asc` embed) yields `sourceCorrelation.mock === false` and non-empty maps.
9. **PR-SRC-009** — Distinct symbolizer basenames become separate source files; `Line <= 0` stays unmapped.
10. **PR-SRC-010** — Missing `.asc` embed with no objdump snippets keeps padded placeholder and mapped-line stall metrics; non-empty snippets render sparse partial source text.
11. **PR-SRC-011** — Partial counters and invalid addresses degrade.
12. **PR-SRC-012** — Emulate ELF CSVs yield `mock: false` with PC↔line maps and MVP metrics (NULL vs 0).
13. **PR-SRC-013** — AsmMetrics-only (no SourceFiles) lights assembly-only model.
14. **PR-SRC-014** — Missing SourceLines keeps missing-embed placeholder and mapped line metrics.
15. **PR-SRC-015** — IPCAsmMetrics / hints alone do not light the gate.
16. **PR-SRC-016** — `adaptSourceCorrelation` dispatches emulate ELF packs.
17. **PR-SRC-017** — `adaptEmulate` with ELF attaches `sourceCorrelation` + `'sourceTab'`.
18. **PR-SRC-018** — Sparse emulate lines render as mapped document.
19. **PR-SRC-019** — Located SourceLines build the full file text.
20. **PR-SRC-020** — Cross-instruction bank conflicts column when present (DATA-61).
21. **PR-SRC-021** — SIMD Stall Sampling stackBar when present (DATA-64).
22. **PR-SRC-022** — SourceCounter named columns (DATA-68) attach as own Source | SASS metrics (cache-line count / utilization, UB bank conflict, active threads) and roll up to mapped source lines (mean for counts-per-PC and utilization; sum for UB bank conflict). Leftover unknown numerics do not enter Sampling Stall. Merge onto `PcSampling` by PC when both tables have rows.
23. **PR-SRC-023** — `objdump.txt` source annotations fill `referenceLines` and render as sparse partial source text when pack text is absent (incomplete-source banner shown).
24. **PR-SRC-024** — Mismatch detection reports differing / missing lines.
25. **PR-SRC-025** — A filled file's mismatch lands in `sourceMismatches`.
26. **PR-SRC-026** — Source VFCALL column (UI-73). Segments are `SynthLevel` 1 only; a level-2 child and a level-0 `syn_c_*_pct` row stay out. Producer names `syn_c_retired`, `syn_c_frontend_bound`, `syn_c_backend_vec_bound`, and `syn_c_backend_asu_bound` map to the short labels. When the four `VfCall*` columns are present, positive per-line values are the line counts and a `NULL` line stays blank, including on a SIMT-class line (DATA-69 / DATA-71). Those counts are the producer's raw integer slot sums for the `VF`/`VFI` call line; the viewer shows the exported row and does not re-round, rescale, or drop it by instruction name (DATA-70 / DATA-72 / DATA-73 / DATA-74). Packs without those columns keep the shared mix on a VF-class line. Fractional exported values stay fractional.

## Dependencies

[UI-37](../../docs/context/decisions/UI.md), [compute FORMAT](../../docs/formats/compute/FORMAT.md), [emulate FORMAT](../../docs/formats/emulate/FORMAT.md), [source view](../../docs/views/source.md), [view-models](./view-models.spec.md), [DATA-52](../../docs/context/questions/DATA.md), [DATA-53](../../docs/context/decisions/DATA.md), [DATA-54](../../docs/context/questions/DATA.md), [DATA-55](../../docs/context/questions/DATA.md), [DATA-61](../../docs/context/decisions/DATA.md), [DATA-64](../../docs/context/decisions/DATA.md), [DATA-68](../../docs/context/decisions/DATA.md), [UI-69](../../docs/context/decisions/UI.md), [UI-73](../../docs/context/decisions/UI.md), [DATA-69](../../docs/context/decisions/DATA.md), [DATA-70](../../docs/context/decisions/DATA.md), [DATA-71](../../docs/context/decisions/DATA.md), [DATA-72](../../docs/context/decisions/DATA.md), [DATA-73](../../docs/context/decisions/DATA.md), [DATA-74](../../docs/context/decisions/DATA.md).

## Changelog

- **2026-12-24** — Emulate Vector Utilization renders as a `bar`, the same 0–1 percent bar as Warp Occupancy (DATA-53).
- **2026-12-24** — Producer answers for per-line VFCALL counts are final: `NULL` stays blank, values are raw integer slot counts on the `VF`/`VFI` call line, and the viewer does not re-round or rescale them (PR-SRC-026 / DATA-69 / DATA-70 / DATA-71 / DATA-72 / DATA-73 / DATA-74).
- **2026-12-23** — When `SourceLineMetrics` carries `VfCall*` columns, `NULL` stays blank and the shared fractional mix is not painted onto those lines (PR-SRC-026 / DATA-69a / DATA-71a).
- **2026-12-22** — Missing pack source with objdump snippets renders as sparse partial source text (`sparse: true`, incomplete-source banner); placeholder remains only when no snippets exist (#414).
- **2026-12-16** — Source VFCALL stack column on VF-class lines only (PR-SRC-026 / UI-73). Per-line `SourceLineMetrics` counts replace the shared mix. No aside. Level-2 children are not segments.
- **2026-12-16** — SourceCounter named columns ship as own Source | SASS metrics (PR-SRC-022 / DATA-68); leftover numerics no longer dump into Sampling Stall. Schema lock from the same day: producer `CREATE TABLE`; registry id is not DATA-65 (Speed Of Light).
- **2026-12-11** — Detect local source drift against pack snippets (#374): `SourceFileModel.referenceLines` from objdump annotations, `SourceCorrelationModel.sourceMismatches` after a fill (`PR-SRC-023`…`025`).
- **2026-12-09** — PR-SRC-021 locks DATA-64 precedence: non-empty `StallsJson` overrides the stats aggregate, `AsmMetrics.SIMDStallsJson` fills remaining PCs, and `SIMDStallsByLine` wins over `SourceLineMetrics.SIMDStallsJson`.
- **2026-12-08** — Optional SIMD Stall Sampling stackBar (DATA-64 / UI-69 / #183): PR-SRC-021.
- **2026-12-07** — Optional Cross-Instruction Bank Conflicts column (DATA-61 / #184): PR-SRC-020.
- **2026-11-26** — Emulate adapter uses the current `SourceLines` layout (`SourceFileId,SourceLineNum,SourceLineId,SourceLine`) as complete file text, with `AsmMetrics` / `SourceLineMetrics` mapping fallbacks (`PR-SRC-019`). Legacy 2-column packs keep the collapsed view.
- **2026-11-25** — Sparse gap rows hide metric bars, the caret row stays aligned with the metrics highlight, and a missing-embed banner stays on the first rendered row (`PR-SRC-018`).
- **2026-11-25** — Sparse emulate source renders a mapped document (`newTextModelFromLines`) with blank gap rows; metrics table follows the collapsed order (`PR-SRC-018`).
- **2026-11-17** — Emulate ELF Source path (`adaptEmulateSourceCorrelation`, DATA-53): PR-SRC-012…017.
- **2026-11-11** — Sampling Stall accepts both producer schemas (`PcSampling`/`address`, `pc_sampling`/`pc_offset`); partial counters, invalid addresses, and missing columns degrade with warnings (`PR-SRC-011`, [#212](https://github.com/IdeFrontend/profiling-report/pull/212)).
- **2026-10-28** — Missing `.asc` embed keeps metrics-aligned placeholder and stall rollups (`PR-SRC-010`, [#175](https://github.com/IdeFrontend/profiling-report/issues/175)).
- **2026-10-24** — Optional `pc_sampling` columns `Instructions_Executed` and `Warp_Occupancy` fill those Source / SASS metrics. Packs without the columns stay at 0.
- **2026-10-23** — PR-SRC-009: one source file per symbolizer basename.
- **2026-10-19** — Restore sql.js reader for `pc_sampling` (drop hand-rolled B-tree walker).
- **2026-10-16** — Hide 源码 unless a real Source pack adapts (`mock` is not shown).
- **2026-10-15** — Refresh gather_2d fixtures (symbolizer Line>0); `gather_2d.npu-rep` playground pack; PR-SRC-006/008; npu-compute PDF column list → DATA-55.
- **2026-10-15** — Compute multi-file adapt (`objdump` / `symbolizer` / `summary.db` / `.asc`); sql.js `pc_sampling` reader; PR-SRC-005–007.
- **2026-10-14** — Mock SASS density (≥40 rows), sketch-scale stalls, kernel-ABI assembly `path`.
- **2026-10-07** — Initial mock-first Source correlation adapter.
