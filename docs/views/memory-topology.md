# Memory topology / Architecture Diagram

| | |
|--|--|
| **Id** | `memory-topology` |
| **Panel / component** | `MemoryTopologyPanel` → `src/ui/StatsAside/MemoryTopologyPanel/` |
| **Capabilities** | Compute → **`memoryDiagram`**; emulate → **`archDiagram`**. Same chrome + VM; do **not** advertise emulate as `memoryDiagram`. |
| **Phase** | M2 (compute); M4 interim (emulate Architecture Diagram stand-in) |
| **Unification** | **One chrome + one `memoryTopology` VM + two adapters** |
| **Sept 30 (emulate)** | **in** — ArchDiagramMetrics → interim plated chrome; **UI title** = 内存负载分析 / Memory load analysis (same as compute). Heatmap (§11.2.3.2) also **in**, as its own surface (§ Memory Utilization Heatmap) |

## Architecture (normative)

| Piece | Rule |
|-------|------|
| **Chrome** | Exactly one SVG: `memory-topology.svg` (**448×423**, AIC above AIV × 2). No compute-only / emulate-only chrome. A dedicated biprof Architecture Diagram SVG / richer model is not built — no dedicated `ArchDiagramModel` ([DATA-48](../context/questions/DATA.md)). |
| **View model** | Exactly one carrier: `reportModel.memoryTopology` (`MemoryTopologyModel`). No separate emulate topology VM. |
| **Panel** | Exactly one: `MemoryTopologyPanel` — profile-agnostic overlays on chrome slots. |
| **Adapters** | Exactly two mappers: compute `buildMemoryTopology*` / `firstLabelledMemoryTopology`; emulate `topologyFromArchDiagramMetrics`. Shared node scaffold + plated edge ids; different CSV → field maps. |
| **Capabilities** | Compute sets `memoryDiagram` when topology is drawable. Emulate sets **`archDiagram`** when ArchDiagramMetrics yields drawable topology. Do **not** set `memoryDiagram` on emulate (that flag is compute Asc 内存负载). |

Full field tables: [§ edge-field-source](#edge-field-source) (compute) · [§ parameter-slot-map](#parameter-slot-map) (emulate).

## Sketches

![Memory topology chrome (448×423, AIC + AIV × 2)](../../src/ui/StatsAside/MemoryTopologyPanel/memory-topology.svg)

**AIV × 2** is one subblock. Compute paints a single `aiv_*` field per plate (no aiv0/aiv1 split). Emulate dual `aiv0_*` / `aiv1_*`: **sum** for `*_gbs` / `*_cnt`, **unweighted average** of scalar `*_ratio` when both present ([DATA-48a](../context/decisions/interim/DATA.md)). (GM↔L2 Main Read/Write remains aic+aiv **sum** — [DATA-40](../context/decisions/DATA.md) — a different axis.)

**Component crop:** ![Memory topology](../../src/ui/StatsAside/MemoryTopologyPanel/visual/memory-topology.png) (raster of the runtime SVG / `v930-chrome/memory-topology`). Historical dual-AIV product dump: [`v930/report-stats-scrolled`](../ui/source/930/MemoryLoadAnalysisZoomFullscreenFromStats/screenshot.png) (link only — not the current chrome).

## Purpose

Fixed memory-path chrome with data-driven edge labels (BW / hit rate / util):

- **Compute (M2):** selected-block Memory* / PipeUtilization fill under capability `memoryDiagram` (Asc 内存负载分析 / 内存拓扑).
- **Emulate (M4 Sept 30):** biprof **Architecture Diagram** (§11.2.3.1) from [`ArchDiagramMetrics.csv`](../formats/emulate/ArchDiagramMetrics.csv.md) under capability **`archDiagram`**, painted on the **same** chrome and `memoryTopology` carrier. UI title stays **内存负载分析** / Memory load analysis (`memoryAnalysis`); fullscreen **内存拓扑**. The **Memory Utilization Heatmap** (§11.2.3.2) rides the same fullscreen overlay as its own surface, from [`MemoryHeatmapLayout.csv`](../formats/emulate/MemoryHeatmapLayout.csv.md) + [`MemoryHeatmapCells.csv`](../formats/emulate/MemoryHeatmapCells.csv.md) — [§ Memory Utilization Heatmap](#heatmap).

## View-model

| Field | Role | Required? |
|-------|------|-----------|
| `reportModel.memoryTopology` | Nodes + edges with labels; optional `peakPct` / `plates` (formatted `label` + optional numeric `value`) | **Required to show** |
| capability `memoryDiagram` | Compute feature gate | Set when topology present (compute only) |
| capability `archDiagram` | Emulate feature gate | Set when ArchDiagramMetrics yields drawable topology |

## Hide rule

No drawable labels / L2 plate → hide diagram ([DATA-30](../context/decisions/DATA.md), PR-VM-018). Emulate: omit `archDiagram` when undrawable.

## Compute fill

| Adapted field | Embed | Columns / notes | Schema SSOT |
|---------------|-------|-----------------|-------------|
| `memoryTopology` | [`Memory.csv`](../formats/compute/Memory.csv.md), [`MemoryL0.csv`](../formats/compute/MemoryL0.csv.md), [`MemoryUB.csv`](../formats/compute/MemoryUB.csv.md), [`L2Cache.csv`](../formats/compute/L2Cache.csv.md), [`PipeUtilization.csv`](../formats/compute/PipeUtilization.csv.md) | Edge / plate map below; `buildMemoryTopology` | [METRICS](../formats/compute/METRICS_AND_TRACE.md), [compute/FORMAT](../formats/compute/FORMAT.md) |

The panel renders the official chrome [`memory-topology.svg`](../../src/ui/StatsAside/MemoryTopologyPanel/memory-topology.svg) (**448×423** simplified Figma export: AIC row above a combined **AIV × 2** row; static labels/arrows intact, sample values stripped) and overlays **real values** on that chrome's value slots — the [`summary.jsonl`](../formats/compute/summary.jsonl.md) category mean under `All`, that block's CSV row when a `block_id` is picked ([DATA-19](../context/decisions/DATA.md) / [DATA-29](../context/decisions/DATA.md)).

<a id="vm-derivation"></a>

### VM field ← source (join / derivation)

| VM field | Source embed(s) | Join key(s) | Derivation |
|----------|-----------------|-------------|------------|
| topology (All) | [`summary.jsonl`](../formats/compute/summary.jsonl.md) categories via `FILE_CATEGORY` | category name ↔ Memory / MemoryL0 / MemoryUB / L2Cache / PipeUtilization | `buildMemoryTopologyFromCategories` |
| topology (block) | [`Memory.csv`](../formats/compute/Memory.csv.md), [`MemoryL0.csv`](../formats/compute/MemoryL0.csv.md), [`MemoryUB.csv`](../formats/compute/MemoryUB.csv.md), [`L2Cache.csv`](../formats/compute/L2Cache.csv.md), [`PipeUtilization.csv`](../formats/compute/PipeUtilization.csv.md) | `block_id` = selected id on each CSV | `buildMemoryTopology(tables, blockId)` |
| `edges[].label` | per [EDGE_MAP](#edge-field-source) | _(column pick, not FK)_ | First present non-`NA` source column, except GM↔L2 Main Read/Write = **sum** aic+aiv; format `{n} GB/s` / KB / `%` |
| `nodes[l2].peakPct` | [`L2Cache.csv`](../formats/compute/L2Cache.csv.md) hit-rate cols | _(same as `l2-hit` edge)_ | DATA-21 column order |
| `plates` (in-box utils) | `PipeUtilization` ([`PipeUtilization.csv`](../formats/compute/PipeUtilization.csv.md)) | _(none)_ | `aiv_scalar_ratio` / `aiv_vec_ratio` / `aic_cube_ratio` / `aiv_simt_ratio` / `aic_scalar_ratio` → `{ratio×100}%` at the six in-box positions (`aiv_scalar`, `vec`, `cube`, `simt`, `aic_scalar`, `aiv_scalar_unit`; UI-49; SIMT is demo-only — real reports stay blank); the numeric `value` mirrors the printed 2dp percent so a comparison can diff it (PR-VM-029) |
| show / hide | — | — | `hasDrawableTopology`: plated label or L2 peak required (PR-VM-018) |

Code: `memoryTopology.ts` (`EDGE_MAP`, `PLATE_MAP`, `buildMemoryTopology*`).

<a id="edge-field-source"></a>

### Edge → field → source

Use this table for `MemoryTopologyPanel` labels. Bare `*_read_bw` = leaving the named resource; `*_write_bw` = arriving there.

| Display edge | Field | Source | Notes |
| --- | --- | --- | --- |
| GM → L2 | `aic_main_mem_read_bw(GB/s)` + `aiv_main_mem_read_bw(GB/s)` | [`Memory.csv`](../formats/compute/Memory.csv.md) | **DATA-40 (resolved):** the producer's **"Main Read"** — both sides **summed**, the same quantity the 带宽利用率 读 card shows (DATA-8). Read = leaving GM (`out.rep` 16.89, aiv-only there). A side that is `NA` contributes nothing; both `NA` → no label |
| GM ← L2 | `aic_main_mem_write_bw(GB/s)` + `aiv_main_mem_write_bw(GB/s)` | [`Memory.csv`](../formats/compute/Memory.csv.md) | **DATA-40 (resolved):** **"Main Write"**, likewise summed. Write = arriving at GM (≡ `aiv_ub_to_gm_bw`). The producer's row 32 lists the AIC **read** column by slip; the card's `aicore_gm_write_bw` side is the write column |
| L2 → L1 | `aiv_gm_to_ub_bw(GB/s)` | [`Memory.csv`](../formats/compute/Memory.csv.md) | **DATA-43 (resolved):** the plate is the producer's DATA-39 row `24` `GM -> UB` field, painted on the chrome's own AIC-row corridor slot ("display it according to svg spec"). `aic_l1_read_bw` therefore feeds **no** plate; it stays a [`Memory.csv`](../formats/compute/Memory.csv.md) 详情 column. `out.rep` NA |
| L2 ← L1 | `aic_l1_write_bw(GB/s)` | [`Memory.csv`](../formats/compute/Memory.csv.md) | Adapter edge exists; **diagram slot blank** pending UI-48 (export routes this corridor onto FixP) |
| L1 → L0A | `aic_l0a_read_bw(GB/s)` | [`MemoryL0.csv`](../formats/compute/MemoryL0.csv.md) | Keep master L1→L0A (operand buffer); `out.rep` NA |
| L1 → L0B | `aic_l0b_read_bw(GB/s)` | [`MemoryL0.csv`](../formats/compute/MemoryL0.csv.md) | Same |
| L0A → Cube | `aic_l0a_write_bw(GB/s)` | [`MemoryL0.csv`](../formats/compute/MemoryL0.csv.md) | Same |
| L0B → Cube | `aic_l0b_write_bw(GB/s)` | [`MemoryL0.csv`](../formats/compute/MemoryL0.csv.md) | Same |
| L0C → Cube | `aic_l0c_read_bw_cube(GB/s)` | [`MemoryL0.csv`](../formats/compute/MemoryL0.csv.md) | |
| Cube → L0C | `aic_l0c_write_bw_cube(GB/s)` | [`MemoryL0.csv`](../formats/compute/MemoryL0.csv.md) | |
| L0C → L1 | `L0C_to_L1_datas(KB)` | [`Memory.csv`](../formats/compute/Memory.csv.md) | **DATA-24:** Product-confirmed field. No 理论值 (Peak %) field exists — the producer's DATA-39 row `23` is `NA` ([DATA-41](../context/questions/DATA.md)) |
| L0C → L2 | `L0C_to_GM_datas(KB)` | [`Memory.csv`](../formats/compute/Memory.csv.md) | **DATA-25:** Product-confirmed field. No 理论值 (Peak %) field exists ([DATA-41](../context/questions/DATA.md)) |
| UB → L2 | `aiv_ub_to_gm_bw(GB/s)` | [`Memory.csv`](../formats/compute/Memory.csv.md) | **DATA-22:** Product answer; [`MemoryUB.csv`](../formats/compute/MemoryUB.csv.md) `aiv_ub_read_bw_gm` is not the collected field |
| L2 → UB | `aiv_gm_to_ub_bw(GB/s)` | [`Memory.csv`](../formats/compute/Memory.csv.md) | **DATA-23:** Product answer; [`MemoryUB.csv`](../formats/compute/MemoryUB.csv.md) `aiv_ub_write_bw_gm` is not the collected field |
| Vec → UB | `aiv_ub_write_bw_vector(GB/s)` | [`MemoryUB.csv`](../formats/compute/MemoryUB.csv.md) | `ub_read_*` = leaving UB (`out.rep` add 2:1) |
| UB → Vec | `aiv_ub_read_bw_vector(GB/s)` | [`MemoryUB.csv`](../formats/compute/MemoryUB.csv.md) | |
| L2Cache Hit Rate | total `*_hit_rate(%)` | [`L2Cache.csv`](../formats/compute/L2Cache.csv.md) / [`summary.jsonl`](../formats/compute/summary.jsonl.md) [`L2Cache.csv`](../formats/compute/L2Cache.csv.md) | **DATA-21:** use the **total** hit rate; fall back to first non-`NA` of `aic_total_hit_rate(%)`, `aiv_total_hit_rate(%)`, then read rates |
| **L2 Peak(%)** | same hit-rate columns as above | [`L2Cache.csv`](../formats/compute/L2Cache.csv.md) | **DATA-20 (resolved):** L2 box only = hit rate, its 100% reference is the hit rate itself (not a peak-relative percent) |
| **Scalar util (in-box)** | `aiv_scalar_ratio` | [`PipeUtilization.csv`](../formats/compute/PipeUtilization.csv.md) / [`summary.jsonl`](../formats/compute/summary.jsonl.md) `PipeUtilization` | **UI-49 (resolved):** printed `{ratio × 100}%` (DATA-28 own-busy-time ratio, not a peak-relative percent) in the AIV0 **and** AIV1 `Scalar` boxes — one field, one value, both rows |
| **Vec util (in-box)** | `aiv_vec_ratio` | [`PipeUtilization.csv`](../formats/compute/PipeUtilization.csv.md) / [`summary.jsonl`](../formats/compute/summary.jsonl.md) `PipeUtilization` | **UI-49 (resolved):** `{ratio × 100}%` in the AIV0 **and** AIV1 `Vec` boxes |
| **Cube util (in-box)** | `aic_cube_ratio` | [`PipeUtilization.csv`](../formats/compute/PipeUtilization.csv.md) / [`summary.jsonl`](../formats/compute/summary.jsonl.md) `PipeUtilization` | **UI-49 (resolved):** `{ratio × 100}%` in the AIC `Cube` box |
| AIC `Scalar`, AIV0/AIV1 `SIMT VF`, AIV0/AIV1 `SIMD VF`, `FixP` (in-box) | — | — | **UI-49 (resolved):** the producer's DATA-39 table marks all six rows **`NA`**, but its `SIMD VF` rows name the `Vec` position the `Vec` rows paint — so the remaining **four** positions have no field and nothing is drawn |

**NA (confirmed):** do not show `NA` labels; **do show 0**. Edge thickness stays static.

<a id="visualization-logic"></a>

### Visualization logic

- Static architecture template: GM/HBM → L2 → AIC (L1, L0A/B/C, Cube, FixP, Scalar) and AIV×2 (UB, Vec/SIMT/SIMD, Scalar).
- Overlay **GB/s** (or KB) on edges from the mapping tables. Hide `NA`; show `0`.
- Overlay **Peak (%)** on the **L2** unit as `{n}%` under **L2 Cache** (compute: hit rate DATA-20; emulate: `l2_cached_ratio`). **No other unit** carries a Peak(%). Compute in-box badges are **unit utilizations** (UI-49); emulate interim leaves those blank. In comparison mode the numeric `plates[].value` and `nodes[l2].peakPct` are diffed against the baseline model and only an arrow badge is added below the value; edge labels are never diffed ([MemoryTopologyPanel.spec.md](../../src/ui/StatsAside/MemoryTopologyPanel/MemoryTopologyPanel.spec.md), PR-MEMTOP-024..029).
- **Right-click (UI-35):** open memory CSV overlay (Memory / L2Cache / MemoryUB / MemoryL0), same as **详情**.
- Labels are **block-scoped** via the same block switcher as memory details ([DATA-19](../context/decisions/DATA.md)) on compute; emulate ArchDiagramMetrics is report-scoped.

Component ACs that also own these rules: [MemoryTopologyPanel.spec.md](../../src/ui/StatsAside/MemoryTopologyPanel/MemoryTopologyPanel.spec.md).

<a id="memory-load-details"></a>

### Details / CSV tabs（内存负载分析详情）— §11.2.6.1

Memory detail controls ([`v930/memory-load-detail`](../ui/source/930/MemoryLoadAnalysisDetails/screenshot.png)):

![Memory load details](../ui/source/930/MemoryLoadAnalysisDetails/screenshot.png)

| Control | Behavior |
| --- | --- |
| Tabs | `Memory L1` ([`Memory.csv`](../formats/compute/Memory.csv.md)), [`L2Cache.csv`](../formats/compute/L2Cache.csv.md), `Memory L0` ([`MemoryL0.csv`](../formats/compute/MemoryL0.csv.md)), `Memory UB` ([`MemoryUB.csv`](../formats/compute/MemoryUB.csv.md)) — hide tab if CSV absent. On the CSV field-list rendering, also `PipeUtilization` when present — the only source of the chrome's MTE utilizations (UI-38); when memory summary categories exist the surface lists those categories instead |
| Block switcher | One selector for every widget ([DATA-19](../context/decisions/DATA.md) / [DATA-29](../context/decisions/DATA.md)); `All` shows the [`summary.jsonl`](../formats/compute/summary.jsonl.md) category list, a picked id scopes the field list to that block's row |
| 查看全部 | Emit open-full-CSV intent; host/playground opens complete CSV in a new tab ([DATA-33d](../context/decisions/interim/DATA.md)) |

Searchable key–value / table of columns for the active tab + block. Show `NA` when present.

## Emulate fill (Architecture Diagram → same chrome)

| Adapted field | Embed | Columns / notes | Status |
|---------------|-------|-----------------|--------|
| `memoryTopology` (same carrier) | [`ArchDiagramMetrics.csv`](../formats/emulate/ArchDiagramMetrics.csv.md) | Parameter→slot + **gaps** below ([DATA-48a](../context/decisions/interim/DATA.md)); SSOT `ARCH_DIAGRAM_EDGE_MAP` / `ARCH_DIAGRAM_L2_PEAK_PARAM` / `ARCH_DIAGRAM_UNPLATED_HTML_BASES`; gelu HTML `*_gbs` ids = evidence toward [DATA-48](../context/questions/DATA.md) (open) | `adapt-mapper` |
| `memoryHeatmap` (own carrier) | [`MemoryHeatmapLayout.csv`](../formats/emulate/MemoryHeatmapLayout.csv.md) + [`MemoryHeatmapCells.csv`](../formats/emulate/MemoryHeatmapCells.csv.md) (+ optional [`CoreTypes.csv`](../formats/emulate/CoreTypes.csv.md)) | biprof §11.2.3.2 lattice + Total/Used/Free ([DATA-50](../context/decisions/DATA.md) / [DATA-51](../context/decisions/DATA.md)); no UbRw fallback | `adapt-mapper` |

<a id="parameter-slot-map"></a>

### ArchDiagramMetrics → slot (DATA-48a)

Single embed, EAV rows — **no FK join**. Map `ArchDiagramParameterName` → slot via the table below; value = `ArchDiagramParameterValue` (header lookup case-insensitive, same as 详情 EAV). Metric mode selects CSV suffix (`*_gbs` / `*_ratio` / `*_cnt`). Dual AIV0/AIV1 params: **sum** (gbs/cnt) or **unweighted average** of scalar `*_ratio` values when both present (`combineArchDiagramValues`; not weighted by request counts — DATA-48a). Reuse compute edge `from`/`to` node ids from `memoryTopology.ts`. No in-box util plates on this path. UI: metric dropdown on **StatsAside** above `MemoryTopologyPanel` when capability `archDiagram` (PR-STATS-037).

| VM field / slot | Source embed(s) | Join key(s) | Derivation |
|-----------------|-----------------|-------------|------------|
| `edges[gm-l2-read].label` | [`ArchDiagramMetrics.csv`](../formats/emulate/ArchDiagramMetrics.csv.md) | base `hbm_to_l2_syn` + mode suffix | operator/request: `{n} GB/s`; requests: integer |
| `edges[gm-l2-write].label` | same | `l2_to_hbm_syn` | same |
| `edges[l2-l1-read].label` | same | `aic_out_to_l1` | same |
| `edges[l1-l0a]` / `[l1-l0b]` | same | `aic_l1_to_l0a` / `aic_l1_to_l0b` | same |
| `edges[l0a-cube]` / `[l0b-cube]` | same | `aic_l0a_to_cube` / `aic_l0b_to_cube` | same |
| `edges[cube-l0c]` / `[l0c-cube]` | same | `aic_cube_to_l0c` / `aic_l0c_to_cube` | sole plate `cube-l0c` — reverse folds onto forward (prefer forward); `l0c-cube` label cleared after fold |
| `edges[l0c-ub]` | same | `aic_l0c_to_ub0`, `aic_l0c_to_ub1` | sum (gbs/cnt) / unweighted average (ratio) — L0C → FixPipe → UB (#391) |
| `edges[ub-l1]` | same | `aiv0_ub_to_l1`, `aiv1_ub_to_l1` | same merge — UB → MTE3 → L1 (#391) |
| `edges[l2-ub]` | same | `aiv0_out_to_ub`, `aiv1_out_to_ub` | sum (gbs/cnt) / unweighted average (ratio) |
| `edges[ub-l2]` | same | `aiv0_ub_to_out` / `aiv1_ub_to_out` | same merge |
| `edges[ub-vec]` / `[vec-ub]` | same | `aiv*_ub_to_simd` / `aiv*_simd_to_ub` | same merge |
| `nodes[l2].peakPct` | same | `l2_cached_ratio` | numeric peak % (mode-invariant) |
| capability | — | — | `archDiagram` when `hasDrawableTopology` (not `memoryDiagram`) |

SSOT table (corridor bases; append `_gbs` / `_ratio` / `_cnt` by mode):

| Slot / plate | Parameter base(s) |
|--------------|-------------------|
| `gm-l2-read` | `hbm_to_l2_syn` |
| `gm-l2-write` | `l2_to_hbm_syn` |
| `l2-l1-read` | `aic_out_to_l1` |
| `l1-l0a` / `l1-l0b` | `aic_l1_to_l0a` / `aic_l1_to_l0b` |
| `l0a-cube` / `l0b-cube` | `aic_l0a_to_cube` / `aic_l0b_to_cube` |
| `cube-l0c` / `l0c-cube` | `aic_cube_to_l0c` / `aic_l0c_to_cube` — fold reverse onto `cube-l0c` |
| `l0c-ub` | `aic_l0c_to_ub0`, `aic_l0c_to_ub1` — sum (gbs/cnt) / unweighted average (ratio) |
| `ub-l1` | `aiv0_ub_to_l1`, `aiv1_ub_to_l1` — same merge |
| `l2-ub` | `aiv0_out_to_ub`, `aiv1_out_to_ub` — sum (gbs/cnt) / unweighted average (ratio) |
| `ub-l2` | `aiv0_ub_to_out` / `aiv1_ub_to_out` |
| `ub-vec` | `aiv0_ub_to_simd` / `aiv1_ub_to_simd` |
| `vec-ub` | `aiv0_simd_to_ub` / `aiv1_simd_to_ub` |
| L2 `peakPct` | `l2_cached_ratio` |


<a id="html-gaps"></a>

### Explicit gaps (HTML inventory present, not plated)

| Gap | Why out |
|-----|---------|
| HTML bases `aic_l0c_to_all_syn`, `aic_l0c_to_l1`, `aic_l0c_to_out` | No Asc chrome plate (L0C→OUT / L1 / all) |
| `aiv{0,1}_out_to_simt` / `simt_to_out`, `ub_to_simt` / `simt_to_ub`, `cache_to_simt` / `simt_to_cache` | SIMT / DataCache corridors unplated (UI-38) |
| Corridor `*_ratio` / `*_cnt` on plated slots | Supported via metric-mode dropdown (not a gap) |
| HTML util ratios `aic_cube_ratio`, `aic_*_scalar_ratio`, `aiv{0,1}_simd/simt/scalar_ratio` | Emulate interim paints no UI-49 badges from ArchDiagramMetrics |

Code SSOT: `ARCH_DIAGRAM_EDGE_MAP` / `ARCH_DIAGRAM_UNPLATED_HTML_BASES` / `ARCH_DIAGRAM_L2_PEAK_PARAM` in `emulateMemoryTopology.ts`; locked by `PR-ASIM-008` / `PR-ASIM-008b`.

**2026-12-18 (#391):** `aic_l0c_to_ub0/1` and `aiv{0,1}_ub_to_l1` moved from the unplated gap list onto the chrome's existing **L0C → FixPipe → UB** and **UB → MTE3 → L1** links (`l0c-ub` / `ub-l1` overlay slots); both merge their dual-target params with the same sum/average rule.

Set capability **`archDiagram`** when `hasDrawableTopology` (do **not** advertise emulate as `memoryDiagram`). [`MemoryRWAccesses.csv`](../formats/emulate/MemoryRWAccesses.csv.md) is **not** a topology source: its rows carry no unit attribution here — the per-access tables feed the heat surface instead ([§ Memory Utilization Heatmap](#heatmap)).

<a id="heatmap"></a>

## Memory Utilization Heatmap (§11.2.3.2)

The fullscreen overlay's **right-hand panel** — its own surface beside the topology, not a second topology ([DATA-49](../context/decisions/DATA.md)). Panel: [`MemoryHeatmapPanel`](../../src/ui/StatsAside/MemoryHeatmapPanel/MemoryHeatmapPanel.spec.md); carrier `reportModel.memoryHeatmap`; capability **`memoryHeatmap`**.

| Piece | Rule |
|-------|------|
| Carrier | `memoryHeatmap?: MemoryHeatmapModel` — `units: { id, views[] }`; each view is one Layout buffer instance with lattice + capacity ([DATA-50](../context/decisions/DATA.md) / [DATA-51](../context/decisions/DATA.md)) |
| Capability | **`memoryHeatmap`** when Layout+Cells yield ≥1 view; independent of `memoryDiagram` / `archDiagram` |
| Tabs | Five, **always**: `L1 | UB | L0A | L0B | L0C` ([UI-60](../context/decisions/UI.md) — no L2Cache heat tab). Multi-core UB: view selector inside the tab |
| Grid | Layout `Width` × `Height`; `withData` iff `Read+Write > 0`; cell fill intensity `(Read+Write) / viewMax` via Free→Used blue ramp `#AFC6FF` → `#3F64AE` dark / `#DCE6F8` → `#578AEF` light (#200, 1230 GridState); cell tip = Start Address + Cell Size + Access Count (#194). Badge when `OutsideDeclared` |
| Legend | **Access Count** title + single Free→Used blue gradient strip with `0` / max-access-count labels (continuous intensity #200); hover 10% brush dims non-matching cells, centred **above** the grid |
| Footer | selected view name (`AIV0 UB` / `AIC L1`) under the grid |
| Metric | `Total / Used / Free` per [DATA-51](../context/decisions/DATA.md); omit when Total unknown. No instruction-count substitute in that slot |
| Selection | one `selectedMemoryUnit` for both surfaces: the diagram's selected unit (PR-MEMTOP-021/022) and the panel's active tab |
| Hide rule | no unit with a usable source → omit `memoryHeatmap` **and** the capability; the overlay is then the diagram alone (no reserved column) |

**Selection contract.** 全屏 defaults to the model's first unit (默认选中一个 memory); a click on a unit on the **stacked** diagram opens the overlay already on that unit (点击一个 memory 进来则直接对应显示相应的内容); either surface can move it afterwards; the overlay's leave clears it, so the heat surface is per session.

### Emulate fill

| Unit | Source | Status |
|------|--------|--------|
| L1 / UB / L0A / L0B / L0C | [`MemoryHeatmapLayout.csv`](../formats/emulate/MemoryHeatmapLayout.csv.md) + [`MemoryHeatmapCells.csv`](../formats/emulate/MemoryHeatmapCells.csv.md) (+ [`CoreTypes.csv`](../formats/emulate/CoreTypes.csv.md) for owner labels) | **in** — one view per Layout row ([DATA-50](../context/decisions/DATA.md)) |
| L2Cache | — | **no heat tab** ([UI-60](../context/decisions/UI.md); topology chrome / hit-rate plate only) |
| UbRw / UtilizationStates | — | **not** heat sources |

**Capacity.** Total = `OutsideDeclared ? span : DeclaredSize`; Used = N × `CellSize` (N = Cells rows for the view key); Free = Total − Used ([DATA-51](../context/decisions/DATA.md)).

## Adapter

| Profile | Entry | Notes |
|---------|-------|-------|
| compute | `buildMemoryTopology` / `firstLabelledMemoryTopology` | Capability **`memoryDiagram`** |
| emulate | `topologyFromArchDiagramMetrics` in `adaptEmulate` / `emulateMemoryTopology.ts` | Capability **`archDiagram`** when drawable; same chrome + VM |
| emulate (heat) | `memoryHeatmapFromTexts` in `adaptEmulate` / `emulateMemoryHeatmap.ts` | Capability **`memoryHeatmap`** when a unit has a source; own carrier (§ above) |
| compute (heat) | same `memoryHeatmapFromTexts` from `adaptRep` when Layout+Cells are packed | Same capability and carrier; omit both when Layout/Cells are absent ([DATA-50](../context/decisions/DATA.md)) |

## Related

- Spec: [MemoryTopologyPanel.spec.md](../../src/ui/StatsAside/MemoryTopologyPanel/MemoryTopologyPanel.spec.md); heat panel [MemoryHeatmapPanel.spec.md](../../src/ui/StatsAside/MemoryHeatmapPanel/MemoryHeatmapPanel.spec.md); emulate mapper [adapt-emulate](../../specs/core/adapt-emulate.spec.md)
- Product: compute §11.2.6; emulate Architecture Diagram §11.2.3.1; emulate Memory Utilization Heatmap §11.2.3.2
- Delivery: [milestone-4](../process/roadmap/milestone-4.md)
- Open: [DATA-48](../context/questions/DATA.md); heat lattice/capacity resolved [DATA-50](../context/decisions/DATA.md) / [DATA-51](../context/decisions/DATA.md)
- Catalog: [README](README.md)
