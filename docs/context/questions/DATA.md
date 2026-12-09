# DATA questions

Open **DATA** questions (file/field/formula data mapping). Status enum, prefix taxonomy, and migration map: [README.md](README.md).

### DATA-31 — authoritative MVP fixture shape (was: Q4)

**Status:** `partial`

**Question:** Which fixture is authoritative for acceptance — the sketch-faithful Gantt (Card → Core → pipe hierarchy), or the flat AIV sample? Is there a golden report file Product will designate, and which properties must match (lane tree, values, chrome) versus which are pixel-cosmetic?

**Answer so far:** Product target = sketch-like Gantt (A). **CI fixture** = `out.rep` until golden — [`DATA-31a`](../decisions/interim/DATA.md).

### DATA-36 — dependencies encoding (was: Q9)

**Status:** `interim`

**Question:** How does the producer encode the dependency edges between timeline events — which Chrome Trace `args` keys, successor lists or predecessor lists, and how are ids made addressable? Are edges within one lane only, or also cross-lane?

**Interim:** [`DATA-36a`](../decisions/interim/DATA.md) successor-list encoding via Chrome Trace `args`.

### DATA-41 — AIC-row link values

<img src="../visual/questions/data-41.png" alt="DATA-41 AIC-row link values" width="900" height="900">

**Status:** `partial` — the field half is answered; only the fixture validation (b), and with it a sketch-ward check of the AIC row, remains.

**Question:** The **AIC row** of the memory diagram (L1 ↔ L0A / L0B ↔ Cube ↔ L0C) carries values in the sketch, and the chrome has a plate for all seven of its plated links — `l2-l1-read`, `l1-l0a`, `l1-l0b`, `l0a-cube`, `l0b-cube`, `cube-l0c`, `l0c-cube`. So: **(a)** which file and field is authoritative for each AIC-row plated link (answered below), and **(b)** is a fixture with non-`NA` AIC-row values available, so the row can be validated against the sketch? **(b)** is the live half, and it is about the six **L0/Cube** plates: on the product fixture [`sample.lite.rep`](../../../data/sample.lite.rep) every `MemoryL0.csv` `aic_l0a_*` / `aic_l0b_*` / `aic_l0c_*_cube` column is `NA` in every block of both embedded ops, and "hide `NA`" then hides the labels. The seventh plate, `l2-l1-read`, is not blank — it carries the producer's `GM -> UB` field ([DATA-43](../decisions/DATA.md)). (The 理论值 / 100% reference this question inherited from [DATA-20](../decisions/DATA.md) is closed: no such field exists, see below.)

**Answer so far (2026-09-15, from the producer's DATA-39 "Memory" table):**

- **(a) AIC-row fields — answered for six of the seven plates here, and for the seventh in the next bullet; all six are the fields already shipped.** The producer numbers the AIC row's slots `25`–`30` and maps each to exactly the field `EDGE_MAP` already uses: `25` L1 → L0A = `aic_l0a_read_bw(GB/s)`, `26` L1 → L0B = `aic_l0b_read_bw(GB/s)`, `27` L0A 写入其他单元 = `aic_l0a_write_bw(GB/s)`, `28` L0B 写入其他单元 = `aic_l0b_write_bw(GB/s)`, `29` Cube → L0C = `aic_l0c_write_bw_cube(GB/s)`, `30` L0C → Cube = `aic_l0c_read_bw_cube(GB/s)` — all `Summary.jsonl` → `MemoryL0`. (Rows `21`/`22` restate the Cube ↔ L0C pair, with the two directions swapped against rows `29`/`30` — [DATA-44](DATA.md).) The numbers were placed against the producer's own annotated figure, where `25`–`30` sit at exactly our `l1-l0a` … `l0c-cube` slot coordinates.
- **The `l2-l1-read` plate follows the producer's field (resolved 2026-09-15).** Row `24` labels the corridor plate at `(159.7, 235.5)` — our `l2-l1-read` slot, drawn `L2 → MTE2 → L1 (AIC)` — as **`GM -> UB`**, field **`aiv_gm_to_ub_bw(GB/s)`** from `Memory` (the same field [DATA-23](../decisions/DATA.md) gives the `l2-ub` plates). Product ruled to use that field, painted on the chrome's own slot ("display it according to svg spec"), so that plate reads `aiv_gm_to_ub_bw` and `aic_l1_read_bw` feeds no plate — it stays a Memory.csv 详情 column ([DATA-43](../decisions/DATA.md)). **(a) is now answered for all seven plates.**
- **The 理论值 has no field.** Row `23` — `L0C -> UB + L0C->L1` — is `NA` / `NA`, so the producer defines no 理论值 column for **L0C → L1** or **L0C → L2/GM**: the two slotless KB edges ([DATA-24](../decisions/DATA.md) / [DATA-25](../decisions/DATA.md)) keep their `*_datas(KB)` volume and get no 100% reference. That closes the part inherited from [DATA-20](../decisions/DATA.md).
- **(b) is still open:** no fixture with non-`NA` `MemoryL0.csv` values (`aic_l0a_read_bw` / `aic_l0b_read_bw` / `aic_l0a_write_bw` / `aic_l0b_write_bw` / `aic_l0c_read_bw_cube` / `aic_l0c_write_bw_cube`) has been offered, so the six L0/Cube plates still cannot be validated against the sketch. The corridor plate's field is settled and covered by `PR-VM-024`.

**Roots / evidence:** `EDGE_MAP` in [memoryTopology.ts](../../../src/adapters/memoryTopology.ts); the edge table in [memory-topology](../../views/memory-topology.md#edge-field-source); the AIC-row plates of the exported chrome ([memory-topology.svg](../../../src/ui/StatsAside/MemoryTopologyPanel/memory-topology.svg)); the sketch's AIC row in [`v930/report-stats-scrolled.jpeg`](../../ui/source/930/MemoryLoadAnalysisZoomFullscreenFromStats/screenshot.png); the producer's numbered figure `npu-compute/Questions/DATA questions/图片和附件/image 5.png` (OCR-matched slot by slot).

**Specs when answered:** [MemoryTopologyPanel.spec.md](../../../src/ui/StatsAside/MemoryTopologyPanel/MemoryTopologyPanel.spec.md), [view-models.spec.md](../../../specs/core/view-models.spec.md), [memory-topology](../../views/memory-topology.md#edge-field-source), [INPUT_FORMATS](../../formats/INPUT_FORMATS.md).

### DATA-44 — the DATA-39 table's Cube↔L0C direction slip

**Status:** `open`

**Question:** The producer's DATA-39 "Memory" table names the Cube ↔ L0C pair **twice, with the two directions swapped**: row `21` `L0C -> Cube` = `aic_l0c_write_bw_cube(GB/s)` and row `22` `Cube->L0C` = `aic_l0c_read_bw_cube(GB/s)`, while rows `29` `Cube -> L0C` and `30` `L0C -> Cube` give the same two fields the opposite way round. Both pairs cannot be right, and the choice decides two shipped plates (`cube-l0c` and `l0c-cube`). Which pair is authoritative for the **direction** — rows `29`/`30`, or rows `21`/`22`?

**Answer so far:** None from the producer. The shipped mapping follows **rows `29`/`30`**, on three grounds: the `*_write_bw_cube` suffix says the transfer is *into* L0C (Cube → L0C) and `*_read_bw_cube` *out of* it (L0C → Cube), which is exactly how [INPUT_FORMATS §3.5](../../formats/INPUT_FORMATS.md) reads the suffix rule; rows `29`/`30` are the numbered continuation of the AIC row's `25`–`28` slot list, which places them on the correct plate coordinates; and the same two rows are what [DATA-41](DATA.md) confirms 1:1 against the chrome's slots. Rows `21`/`22` look like a duplicate of the pair with the direction labels reversed, in the same table that already carries the (now resolved) row `24` and row `32` slips ([DATA-43](../decisions/DATA.md)). No behaviour changes while it is open.

**Roots / evidence:** the producer's `DATA questions` doc § DATA-39 "Memory", rows `21`/`22` against rows `29`/`30`, and its numbered figure `npu-compute/Questions/DATA questions/图片和附件/image 5.png`; `EDGE_MAP` in [memoryTopology.ts](../../../src/adapters/memoryTopology.ts) (`cube-l0c` → `aic_l0c_write_bw_cube`, `l0c-cube` → `aic_l0c_read_bw_cube`); the `**Value slots**` table of [MemoryTopologyPanel.spec.md](../../../src/ui/StatsAside/MemoryTopologyPanel/MemoryTopologyPanel.spec.md).

**Specs when answered:** [MemoryTopologyPanel.spec.md](../../../src/ui/StatsAside/MemoryTopologyPanel/MemoryTopologyPanel.spec.md), [view-models.spec.md](../../../specs/core/view-models.spec.md), [memory-topology](../../views/memory-topology.md#edge-field-source), [INPUT_FORMATS](../../formats/INPUT_FORMATS.md).

### DATA-48 — Emulate ArchDiagramMetrics → Architecture Diagram slots

**Status:** `interim`

**Interim:** [`DATA-48a`](../decisions/interim/DATA.md).

**Question:** Confirm the parameter-name → chrome slot map for emulate `ArchDiagramMetrics.csv` → **Architecture Diagram** (biprof §11.2.3.1; interim plated stand-in chrome). Are `hbm_to_l2_syn_gbs` / `l2_to_hbm_syn_gbs` / `aic_*` / `aiv*_` names authoritative? Dual AIV0/AIV1 plates: use both values or average? Which `*_gbs` / `l2_cached_ratio` are normative for Sept 30?

**Context:** Sept 30 (M4) lights Architecture Diagram from ArchDiagramMetrics — **not** the Memory Utilization Heatmap / `MemoryRWAccesses`. Data capability stays **`archDiagram`** (not compute `memoryDiagram`); interim UI reuses the plated Asc chrome (**448×423**, AIC + AIV × 2) titled **内存负载分析** / Memory load analysis (`memoryAnalysis`) and fullscreen **内存拓扑** ([DATA-48a](../decisions/interim/DATA.md), [memory-topology](../../views/memory-topology.md)). Slot-map names below stay open for Product. **Evidence (not a resolution):** gelu `source_assembly_report.html` Architecture Diagram SVG element ids on the Bandwidth-per-operator tab match the interim `*_gbs` / `l2_cached_ratio` names in DATA-48a / `ARCH_EDGE_MAP` (plus a larger inventory of unplated SIMT/cache/L0C→OUT edges). A dedicated biprof chrome / richer `ArchDiagramModel` is **not built** — the projection onto the plated stand-in stays until Product ships one, so that ask rides this slot-map question rather than a separate id.

**Specs when answered:** [ADAPTERS](../../formats/ADAPTERS.md), [emulate/FORMAT](../../formats/emulate/FORMAT.md), [memory-topology](../../views/memory-topology.md), [adapt-emulate](../../../specs/core/adapt-emulate.spec.md)

### DATA-52 — Source correlation embed schema

**Status:** `partial`

**Question:** What is the authoritative embed basename and JSON/CSV schema for `reportModel.sourceCorrelation` (`mock: false`)? Confirm whether the switch point stays `SourceCorrelation.json` (and aliases in `SOURCE_CORRELATION_EMBED_NAMES`), or Product prefers another name / multi-file pack (source text + asm + maps).

**Answer so far:** Compute packs ship a **multi-file** set inside `.npu-rep` — `objdump.txt` + `symbolizer.json` + `summary.db` (`pc_sampling`, type sqlite3) — not `SourceCorrelation.json` (`npu-compute性能优化` §11.4; gather_2d `sample [cTiIlO].zip` / `out.npu-rep`). Ascend C source (`.asc`) is still **outside** the producer leaf (zip root / absolute `FileName` in symbolizer); playground `gather_2d.npu-rep` embeds `.asc` for demos. Adapter: `adaptComputeSourceCorrelation`. **Packing rule — resolved (2026-11-26, [UI-64](../decisions/UI.md)):** only the `source-diff` demo fixtures omit embedded `.asc`; every other pack keeps packed source, so leaf source text stays optional rather than replacing packed text. Still open: whether a single-file `SourceCorrelation.json` remains a goal.

**Specs when answered:** [source-correlation](../../../specs/core/source-correlation.spec.md), [VIEW_DATA_REQUIREMENTS §15](../../formats/VIEW_DATA_REQUIREMENTS.md), [ADAPTERS](../../formats/ADAPTERS.md), [SourceView.spec.md](../../../src/ui/SourceView/SourceView.spec.md).

### DATA-54 — symbolizer `Line: 0` / missing line mapping

**Status:** `partial`

**Question:** In compute `symbolizer.json`, some PCs ship `Line: 0` while others have real lines. Is `0` “unknown line”, “whole function”, or a producer gap? How should Source↔SASS correlation behave for those sites — no map (current interim), map to function start, or refuse correlation?

**Answer so far:** Updated gather_2d sample maps **12/16** sites to lines `{27,36,37,38,39}`; **4** stay `Line: 0`. Interim: `Line <= 0` → unmapped; `Line > 0` → `sourceToAsm` / `asmToSource`. Symbolizer `FileName` may be an absolute build path — match by basename to a pack embed.

**Specs when answered:** [source-correlation](../../../specs/core/source-correlation.spec.md), [SourceView.spec.md](../../../src/ui/SourceView/SourceView.spec.md), [ADAPTERS](../../formats/ADAPTERS.md).

### DATA-55 — compute Source metrics beyond Sampling Stall

**Status:** `partial`

**Question:** Which pack embeds fill the Source / SASS metric columns named in `npu-compute性能优化` §11.4.2.3 — Instruction executed, Instruction time, sampling stall (+ reason breakdown), warp occupancy, Cache line count / utilization, live register, branch efficiency (asm also: Instruction type, register status)? Confirm Sampling Stall = sum of `pc_sampling` counters.

**Answer so far:** Spec lists stall reasons matching `summary.db` (`IBuf empty`, `Nop cycles`, `Scoreboard not ready`, … — § / PC Sampling). Warp occupancy via hibit SIMT API (doc §11.7). gather_2d pack today only ships stall counters in `summary.db`. Interim: `samplingStall` = sum of those columns (+ tooltip breakdown); other columns stay `0` / omitted until embeds exist.

**Specs when answered:** [source-correlation](../../../specs/core/source-correlation.spec.md), [compute/FORMAT](../../formats/compute/FORMAT.md), [VIEW_DATA_REQUIREMENTS §15](../../formats/VIEW_DATA_REQUIREMENTS.md).

<a id="data-58"></a>

### DATA-58 — Emulate Roofline* → RooflinePanel

**Status:** `interim`

**Interim:** [`DATA-57a`](../decisions/interim/DATA.md#data-57a) (interim id kept; question bare id moved here after DATA-57 collision).

**Question:** How should the viewer map npu-simulator Roofline embeds (`RooflineMetadata` / `RooflinePoints` / `RooflineComputePeaks` / `RooflineBandwidthPeaks`, optional `roofline.json`) into `reportModel.roofline` — axis units (GOP/s vs TOps/s), which dtype×bandwidth roofs to draw, AIC `tf32_hf32` legend id, point coloring, and CSV vs JSON precedence?

**Answer so far (2026-11-17):** Prefer packed `Roofline*.csv` gated by `AnalysisState` `roofline` passed; convert Y/peaks GOPS → TOps/s (`/1000`); draw the producer HTML all-on roof set (per-unit compute×bandwidth cross-product); new series id `aic-tf32-hf32`; point color by execution-mode heuristic; `roofline.json` fallback only. Point tip labels keep the full `FunctionName` (no 45-char truncate). See DATA-57a.

**Specs when answered:** [roofline](../../views/roofline.md), [emulate/FORMAT](../../formats/emulate/FORMAT.md), [adapt-emulate](../../../specs/core/adapt-emulate.spec.md) PR-ASIM-016, [view-models](../../../specs/core/view-models.spec.md), [RooflinePanel.spec.md](../../../src/ui/StatsAside/RooflinePanel/RooflinePanel.spec.md).

### DATA-64 — `app_communication_summary.jsonl` schema and UI

**Status:** `open`

**Question:** What is the exact record shape of producer `app_communication_summary.jsonl` (field names, types, time units), and should the viewer feed **new summary cards**, only **augment/replace** the existing `OpInfoSummary` duration-breakdown bar ([UI-33](../decisions/UI.md)), or both?

**Context:** Communication Section, application replay, no Set. Producer text: per-device computation / communication / overlap times when devices are identified. Inventory: [`app_communication_summary.jsonl.md`](../../formats/compute/app_communication_summary.jsonl.md), [COLLECTION_SECTIONS](../../formats/compute/COLLECTION_SECTIONS.md). Board: [#365](https://github.com/IdeFrontend/profiling-report/issues/365) (`needs-decision`, parent [#364](https://github.com/IdeFrontend/profiling-report/issues/364)).

**Specs when answered:** [`app_communication_summary.jsonl.md`](../../formats/compute/app_communication_summary.jsonl.md), [report-summary](../../views/report-summary.md), [view-models](../../../specs/core/view-models.spec.md), [FEATURE_MATRIX](../../ui/FEATURE_MATRIX.md).

### DATA-65 — `summary.db` SourceCounter tables

**Status:** `open`

**Question:** What are the authoritative `summary.db` table name(s) and columns for Section **SourceCounter** (instruction execution count, SIMT active thread count, SIMT GM Pattern, SIMT/SIMD VF UB Bank conflicts), and how do they join Source / SASS (PC key)? Extends [DATA-55](DATA.md).

**Context:** SourceCounter is Set `full`, kernel mode; `summary.db` also holds CSV mirrors and PmSampling. Stub: [`summary.db.md#sourcecounter`](../../formats/compute/summary.db.md#sourcecounter). Board: [#366](https://github.com/IdeFrontend/profiling-report/issues/366).

**Specs when answered:** [`summary.db.md`](../../formats/compute/summary.db.md), [source](../../views/source.md), [source-correlation](../../../specs/core/source-correlation.spec.md), [VIEW_DATA_REQUIREMENTS §15](../../formats/VIEW_DATA_REQUIREMENTS.md).

### DATA-66 — `summary.db` unit mapping table

**Status:** `open`

**Question:** What is the producer **单位映射表** (unit mapping table) inside `summary.db` — name, columns — and which UI surface consumes it? Do not confuse with Memory* CSV → topology `EDGE_MAP`.

**Context:** Called out with SourceCounter / expanded `summary.db` role. Stub: [`summary.db.md#unit-mapping`](../../formats/compute/summary.db.md#unit-mapping). Board: [#367](https://github.com/IdeFrontend/profiling-report/issues/367).

**Specs when answered:** [`summary.db.md`](../../formats/compute/summary.db.md), owning view packet once Product names the surface.
