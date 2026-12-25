# Source / assembly (源码)

| | |
|--|--|
| **Id** | `source` |
| **Panel / component** | `SourceView` → `src/ui/SourceView/` ([SourceView.spec.md](../../src/ui/SourceView/SourceView.spec.md)) |
| **Capability** | `sourceTab` |
| **Phase** | M (compute); P2 (emulate ELF) |
| **Unification** | `adapt-mapper` |
| **Sept 30 (emulate)** | **in** when ELF Source* / AsmMetrics pack lights the gate ([DATA-53](../context/decisions/DATA.md)); gelu ships demo AsmMetrics ([DATA-61](../context/decisions/DATA.md) / #184) |

## Sketches

![Source correlation dual pane](../ui/source/930-legacy/v930-source/source-correlation.jpeg)

Component crop: [`src/ui/SourceView/visual/source-correlation.png`](../../src/ui/SourceView/visual/source-correlation.png).

## Purpose

Dual-pane **Source | SASS** correlation: source text with per-line metrics beside a shared disassembly listing with per-instruction metrics, linked by PC↔file/line maps. Compute fills from objdump/symbolizer/summary.db; emulate fills from ELF-gated aggregate CSVs. A metric column is hidden in a pane when every row shown there has an empty value; a recorded numeric zero counts as data. Assembly rows paint instruction / type / operand syntax colours (`PR-SOURCE-036`, [#299](https://github.com/IdeFrontend/profiling-report/issues/299), 1230 palette in [COLOR_TOKENS](../ui/COLOR_TOKENS.md#assembly-syntax)).

## View-model

| Field | Role | Required? |
|-------|------|-----------|
| `reportModel.sourceCorrelation` | Dual-pane model | **Required to show** (`mock: false`) |
| `files[]` | Source buffers (`id`, `path`, `text`, per-line metrics) | Optional — may be empty (assembly-only) or placeholder text |
| `assembly` | SASS listing + metrics | **Required** |
| `sourceToAsm` (per file) / `asmToSource` | Bidirectional maps (`Map`) | May be empty when unmapped |
| `navigateBy` | Metric ids for Navigate By | From columns |
| `mock` | Must be `false` on real packs | — |

## Hide rule

No real Source pack adapted → omit `sourceCorrelation` and `'sourceTab'` ([DATA-30](../context/decisions/DATA.md), [UI-37](../context/decisions/UI.md)). Do not show mock data on report packs. Do not invent Source panes from tracing JSON when aggregate views exist ([DATA-45](../context/decisions/interim/DATA.md#data-45), [DATA-53](../context/decisions/DATA.md)).

## Compute fill

**On-disk SSOT:** [compute/FORMAT.md](../formats/compute/FORMAT.md) — [`objdump.txt.md`](../formats/compute/objdump.txt.md), [`symbolizer.json.md`](../formats/compute/symbolizer.json.md), [`summary.db.md`](../formats/compute/summary.db.md).

| VM field | Source embed(s) | Join key(s) | Derivation |
|----------|-----------------|-------------|------------|
| `assembly.lines` | [`objdump.txt`](../formats/compute/objdump.txt.md) | PC address | Parse insn rows; address + text columns |
| `assembly` / source stall metrics | [`summary.db`](../formats/compute/summary.db.md) ([`pc_sampling`](../formats/compute/summary.db.md#pc_sampling) or [`PcSampling`](../formats/compute/summary.db.md#PcSampling)) | PC ↔ [`objdump.txt`](../formats/compute/objdump.txt.md) PC | Sampling Stall = sum of stall counters; optional `Instructions_Executed` / `Warp_Occupancy` columns when present |
| `assembly` / source SourceCounter metrics | [`summary.db`](../formats/compute/summary.db.md) ([`source_counter`](../formats/compute/summary.db.md#sourcecounter) / `SourceCounter`) | `address` ↔ [`objdump.txt`](../formats/compute/objdump.txt.md) PC ([DATA-68](../context/decisions/DATA.md)) | Named columns fill Instructions Executed, Cache Line Count, Cache Line Utilization, UB Bank Conflict, Active Threads (PR-SRC-022). Merge onto `PcSampling` by PC when both tables have rows. Unknown leftover numerics are ignored. Instruction time / type / live register stay on objdump / SASS |
| `files[].path` / `id` | [`symbolizer.json`](../formats/compute/symbolizer.json.md) | `Symbol.FileName` basename | One file per distinct basename; `id` = basename |
| `sourceToAsm` (per file) / `asmToSource` | [`symbolizer.json`](../formats/compute/symbolizer.json.md) + [`objdump.txt`](../formats/compute/objdump.txt.md) | PC + `Line > 0` | Unmapped when `Line <= 0` ([DATA-54](../context/questions/DATA.md)) |
| `files[].text` | [`.asc` / `.cpp` / `.h`](../formats/compute/symbolizer.json.md#source-text) pack embed | basename match to `FileName` | Else missing-embed placeholder; host may `resolveSourceFile` |
| `files[].referenceLines` | [`objdump.txt`](../formats/compute/objdump.txt.md) | `file.ext:line` source annotation + printed line | Detection input only: line → recorded text used to flag a host / workspace fill that is out of sync with the pack ([#374](https://github.com/IdeFrontend/profiling-report/issues/374)). Never rendered |

**Switch:** `adaptSourceCorrelation` → `adaptComputeSourceCorrelation` when `hasComputeSourcePack`. Called from `adaptPayloads` and `adaptEmulate`.

**Host:** optional `resolveSourceFile({ fileName, basename })` on `<ProfilingReport>` fills missing Ascend C after load ([MSTT_INTEGRATION](../architecture/MSTT_INTEGRATION.md) § `resolveSourceFile`). Library does not read the filesystem. Each filled file is checked against the pack's recorded lines (`objdump.txt` source annotations); a disagreement records `sourceMismatches` and the root shows the out-of-sync dialog ([#374](https://github.com/IdeFrontend/profiling-report/issues/374)).

**Assembly-only / missing source text:** missing `.asc` still lights the tab with placeholder text and keeps mapped metrics ([DATA-53](../context/decisions/DATA.md) shared UX with emulate).

## Emulate fill

**On-disk SSOT:** [emulate/FORMAT.md](../formats/emulate/FORMAT.md) — [`SourceInstructions.csv`](../formats/emulate/SourceInstructions.csv.md), [`DebugInfo.csv`](../formats/emulate/DebugInfo.csv.md), [`SourceFiles.csv`](../formats/emulate/SourceFiles.csv.md), [`SourceLines.csv`](../formats/emulate/SourceLines.csv.md), [`AsmMetrics.csv`](../formats/emulate/AsmMetrics.csv.md), [`SourceLineMetrics.csv`](../formats/emulate/SourceLineMetrics.csv.md). Producer contract: npu-simulator `source_assembly_data_format.md`.

**Gate:** non-empty [`SourceInstructions.csv`](../formats/emulate/SourceInstructions.csv.md) **or** non-empty [`AsmMetrics.csv`](../formats/emulate/AsmMetrics.csv.md) with `PC` + instruction text. `SourceFiles` / `SourceLines` optional. Do **not** light from [`IPCAsmMetrics.csv`](../formats/emulate/IPCAsmMetrics.csv.md) or hint CSVs alone. Packs without those embeds omit the tab; committed [`gelu.npu-rep`](../../data/gelu.npu-rep) ships demo AsmMetrics + SourceFiles/Lines so the tab is **in** (Source + SASS, [DATA-61](../context/decisions/DATA.md)). Sibling [`gelu_workspace.npu-rep`](../../data/gelu_workspace.npu-rep) omits `SourceLines` for the [UI-64](../context/decisions/UI.md) pick-workspace path.

### Join graph

```text
SourceInstructions ──DebugInfoId──► DebugInfo
       │                               ├──SourceFileId──► SourceFiles
       │                               └──SourceLineId──► SourceLines (legacy text)
       └──PC──► AsmMetrics ──(FileId, LineNum)──► source line

SourceLineMetrics ──(FileId, LineNum)──► source file metric rows
SourceLines ──(SourceFileId, SourceLineNum)──► complete file text
```

### VM field ← source

| VM field | Source embed(s) | Join key(s) | Derivation |
|----------|-----------------|-------------|------------|
| `assembly` rows | [`SourceInstructions.csv`](../formats/emulate/SourceInstructions.csv.md) (+ [`AsmMetrics.csv`](../formats/emulate/AsmMetrics.csv.md) by `PC`) | `SourceInstrAddr` = `PC` | Order by `(SourceInstrSection, SourceInstrAddr)`; Address = hex report PC; Assembly = `SourceInstrText` (prefer) / `InstrName`. Fallback listing from AsmMetrics alone when SourceInstructions absent |
| `assembly.lines` metrics | [`AsmMetrics.csv`](../formats/emulate/AsmMetrics.csv.md) | `PC` | MVP: ExecutionCount, TickCount, RelTime, WarpOccupancy, VectorUtilization. Optional **Cross-Instruction Bank Conflicts** from `UBCrossInstructionBankConflicts` when any row is non-null ([DATA-61](../context/decisions/DATA.md)). Optional **SIMD Stall Sampling** (`stackBar` + `stallBreakdown`) from [`SIMDStallsByAddr`](../formats/emulate/SIMDStallsByAddr.csv.md) / [`SIMDSamplingStats`](../formats/emulate/SIMDSamplingStats.csv.md) ([DATA-64](../context/decisions/DATA.md) / [UI-69](../context/decisions/UI.md)). NULL → unavailable; 0 stays 0. Unexecuted static insn may show `ExecutionCount = 0` |
| `files[]` | [`SourceFiles.csv`](../formats/emulate/SourceFiles.csv.md) | `SourceFileId` | One file per id; `id` = string id; `path` = `SourceFilePath`. Absent → `files: []` (assembly-only) |
| `files[].text` | [`SourceLines.csv`](../formats/emulate/SourceLines.csv.md) | `(SourceFileId, SourceLineNum)` | Complete file text when the current 4-column layout is present; each row is one physical line (indentation preserved). Legacy 2-column packs fall back to `DebugInfoId` → `SourceLineId` at `DebugInfoLineNum` and stay sparse. No text → missing-embed placeholder (same prefix as compute). No host auto-read of absolute producer paths |
| `files[].sparse` | [`SourceLines.csv`](../formats/emulate/SourceLines.csv.md) + [`SourceLineMetrics.csv`](../formats/emulate/SourceLineMetrics.csv.md) | line range / reported-line union | `false` for current packs with a complete `1..N` text range — the Source view shows the whole file and metrics stay sparse (unreported rows are blank). `true` for legacy packs or a truncated range: the view renders a mapped document of reported lines only, with two blank unnumbered rows between non-contiguous runs. Gap rows do not paint metric bars; a missing-embed banner stays on the first rendered row. A host-resolved full file also clears `sparse` |
| `files[].lines` metrics | [`SourceLineMetrics.csv`](../formats/emulate/SourceLineMetrics.csv.md) | `(FileId, LineNum)` | Sparse metric rows only (no dense zero-filled rows). Same MVP column ids as asm. Optional **VFCALL** (`vfCall`, `stackBar` + `vfCallBreakdown`) on the source file. When `SourceLineMetrics` carries `VfCallRetired` / `VfCallFrontendBound` / `VfCallBackendVecBound` / `VfCallBackendAsuBound`, a line shows only that row's own positive values and `NULL` stays blank, including on a SIMT-class line ([DATA-69](../context/decisions/DATA.md), [DATA-71](../context/decisions/DATA.md)). The exported row is the `VF`/`VFI` call line and is shown even when that line is scalar code ([DATA-72](../context/decisions/DATA.md)). Packs that omit those columns show the shared [`VfPMUSynthViewPerSubcore`](../formats/emulate/VfPMUSynthViewPerSubcore.csv.md) mix on a line mapped from an [`ExecutedInstructions`](../formats/emulate/ExecutedInstructions.csv.md) PC with `ExecInstrVfClass` or `ExecInstrVfSimtClass` not 0 ([UI-73](../context/decisions/UI.md)). Exported numbers are raw integer issue-slot counts and are shown as stored ([DATA-70](../context/decisions/DATA.md), [DATA-73](../context/decisions/DATA.md), [DATA-74](../context/decisions/DATA.md)). Assembly does not get the column |
| `sourceToAsm` (per file) / `asmToSource` | SourceInstructions ⟕ DebugInfo ⟕ SourceFiles | `LineNum > 0` + file present | Primary join is `DebugInfoId` → `DebugInfo`; if absent, `SourceLineMetrics.DebugInfoId`, then `AsmMetrics` `(FileId, LineNum)` by `PC`. 1:N source→asm; first valid map wins for asm→source. Unmapped clears selection (never invent line 1) |
| `navigateBy` | — | — | `executionCount`, `tickCount`, `relTime`, `warpOccupancy`, `vectorUtilization`, plus `ubCrossInstructionBankConflicts` / `simdStallSampling` / `vfCall` when those columns are attached |
| `mock` | — | — | Always `false` when gate passes |

**Address space:** launch-relative report PCs only (do not convert via `object_entry_pc` for UI joins).

**Deferred (interim):** [`DATA-53b`](../context/decisions/interim/DATA.md#data-53b) `IPCAsmMetrics`; [`DATA-53c`](../context/decisions/interim/DATA.md#data-53c) remaining richer metrics / function-BB / call stacks / charts (cross-instruction conflicts carved out by [DATA-61](../context/decisions/DATA.md); SIMD stall sampling by [DATA-64](../context/decisions/DATA.md); VF Top-down is the source VFCALL column, [UI-73](../context/decisions/UI.md), not a separate view); [`DATA-53d`](../context/decisions/interim/DATA.md#data-53d) full-file host resolver; [`DATA-53e`](../context/decisions/interim/DATA.md#data-53e) tick→ns; [`UI-53a`](../context/decisions/interim/UI.md#ui-53a) SASS chrome label. Stall sampling shipped ([DATA-64](../context/decisions/DATA.md) / [UI-69](../context/decisions/UI.md); interim [DATA-53a](../context/decisions/interim/DATA.md#data-53a) superseded).

**Switch:** `adaptSourceCorrelation` → `adaptEmulateSourceCorrelation` when `hasEmulateSourcePack` (after compute-pack check).

## Adapter

| Profile | Entry | Notes |
|---------|-------|-------|
| compute | `adaptPayloads` → `adaptSourceCorrelation` | Wired — `adaptComputeSourceCorrelation` |
| emulate | `adaptEmulate` → `adaptSourceCorrelation` | Wired — `adaptEmulateSourceCorrelation` when ELF gate passes ([DATA-53](../context/decisions/DATA.md)) |

## Fixtures

| Pack | Notes |
|------|--------|
| `data/gather_2d/out.npu-rep` | Producer-style compute: objdump + symbolizer + summary.db; **no** `.asc` |
| `data/gather_2d.npu-rep` | Same + embedded `gather_2d.asc` |
| `data/sample.lite.rep` | Multi-file `.cpp`/`.h` + shared objdump / symbolizer / summary.db |
| `data/out.rep` | No Source embeds → no tab |
| `data/gelu.npu-rep` | Emulate with demo `AsmMetrics` + SourceFiles/Lines (Source + SASS + Cross-Instruction Bank Conflicts; [DATA-61](../context/decisions/DATA.md) / #184) + SIMD Stall Sampling stack bars ([DATA-64](../context/decisions/DATA.md) / #183) + source **VFCALL** per-line `SourceLineMetrics` counts, including scalar call-site lines ([UI-73](../context/decisions/UI.md) / [DATA-72](../context/decisions/DATA.md) / #343) |
| `data/gelu_workspace.npu-rep` | Same as gelu without `SourceLines` — missing-embed placeholder + **Pick source workspace** ([UI-64](../context/decisions/UI.md)); fill from [`data/demo/gelu_custom.cpp`](../../data/demo/gelu_custom.cpp) |
| Synthetic unit CSVs | Emulate happy path / assembly-only / NULL metrics (unit tests) |

## Open

DATA-52 (pack `.asc` rule / single JSON), DATA-54 (`Line: 0`), DATA-55 (remaining compute Source metrics / fixtures), [DATA-68](../context/decisions/DATA.md) (SourceCounter named columns shipped, PR-SRC-022), UI-57–59 (dock / heat tint). Emulate Cross-Instruction Bank Conflicts ([DATA-61](../context/decisions/DATA.md)) and SIMD Stall Sampling ([DATA-64](../context/decisions/DATA.md) / [UI-69](../context/decisions/UI.md)) shipped; remaining emulate Source follow-ons ride interim [DATA-53b](../context/decisions/interim/DATA.md#data-53b)–[DATA-53e](../context/decisions/interim/DATA.md#data-53e) / [UI-53a](../context/decisions/interim/UI.md#ui-53a).

## Specs / code

- [source-correlation.spec.md](../../specs/core/source-correlation.spec.md) (`PR-SRC-*`)
- [adapt-emulate.spec.md](../../specs/core/adapt-emulate.spec.md) (`PR-ASIM-*`)
- [SourceView.spec.md](../../src/ui/SourceView/SourceView.spec.md) (`PR-SOURCE-*`)
- Adapters under `src/adapters/sourceCorrelation/`
