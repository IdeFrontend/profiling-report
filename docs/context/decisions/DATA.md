# DATA decisions

Product-final answers to **DATA** questions (file/field/formula data mapping) that have left the open list. Each entry keeps the **same bare id** as its question in [questions/](../questions/), plus a `Was` reference to the pre-merge id.

Normative truth lives in the owning **specs** (linked per entry); this log is the traceability record, not the source of truth.

Format and statuses: [README.md](README.md).

---

## DATA-1 (was: HQ 1)

- **Resolved:** 2026-09-01
- **Question:** The **N 次迭代 / 核** (N iterations / core) line — which field?
- **Decision:** Label = `OpBasicInfo.csv` `Block Dim` / *core count*, where core count depends on `Op Type`: **cube** → `HardwareInfo.jsonl` `aic_cube_count` (also `ai_cube_count`); **vector** → `ai_vector_count` (also `aic_vector_count`); **mix** → `ai_core_count`. Duration secondary is `{blockDim} Blocks / {coreCount} 核` (UI-32).
- **Specs:** [report-summary](../../views/report-summary.md#field-mapping), [view-models](../../../specs/core/view-models.spec.md)
- **Source:** Product answer doc `355b2688f3684479b0b2b038a3b64513.docx` (2026-08-31); duration secondary wording from NPU-Compute.md (2026-09-04). Implemented in `summary.coreCount` + `{blockDim} Blocks / {coreCount} 核` (`StatsAside.vue`).

---

## DATA-2 (was: HQ 2)

- **Resolved:** 2026-09-04
- **Question:** **172** (measured TFLOPS) — which file, which field(s), and the formula?
- **Decision:** Viewer reads precomputed `summary.jsonl` → `category: OpInfoSummary` → `aic_flops` (AIC) and `aiv_flops` (AIV), split cube \| vector (UI-33). Producer computes these from `ArithmeticUtilization.csv` + `aic/aiv_time(us)`.
- **Specs:** [view-models](../../../specs/core/view-models.spec.md), [npu-rep](../../../specs/core/npu-rep.spec.md)
- **Source:** NPU-Compute.md (2026-09-04); implemented as `summary.aicFlops` / `aivFlops`.

---

## DATA-3 (was: HQ 3)

- **Resolved:** 2026-09-04
- **Question:** **320** (peak TFLOPS) — which file and field? Or a fixed number per chip?
- **Decision:** `summary.jsonl` → `category: OpInfoSummary` → `aic_flops_theoretical` / `aiv_flops_theoretical` (TFLOPS).
- **Specs:** [view-models](../../../specs/core/view-models.spec.md), [npu-rep](../../../specs/core/npu-rep.spec.md)
- **Source:** NPU-Compute.md (2026-09-04); implemented as `summary.aicFlopsTheoretical` / `aivFlopsTheoretical`.

---

## DATA-4 (was: HQ 4)

- **Resolved:** 2026-08-31
- **Question:** The **90** (score) — what is the formula? `measured / peak × 100`?
- **Decision:** `score = measured / peak × 100%` per side (cube / vector). Peak from DATA-3.
- **Specs:** [report-summary](../../views/report-summary.md#data-33h)
- **Source:** Product answer doc (2026-08-31).

---

## DATA-5 (was: HQ 5)

- **Resolved:** 2026-09-04
- **Question:** **1.6 TB/s** (peak) — which file and field?
- **Decision:** Peak = `summary.jsonl` → `category: OpInfoSummary` → `aicore_gm_bw_theoretical(GB/s)` = SOL fixed **1600 GB/s**.
- **Specs:** [view-models](../../../specs/core/view-models.spec.md), [npu-rep](../../../specs/core/npu-rep.spec.md)
- **Source:** NPU-Compute.md (2026-09-04); `bandwidthCardsFromSummary` (fallback 1600).

---

## DATA-6 (was: HQ 6)

- **Resolved:** 2026-09-04
- **Question:** Is the peak the same for aic, aiv, input, and output?
- **Decision:** **Yes** — 1600 GB/s for aic, aiv, input, and output.
- **Specs:** [view-models](../../../specs/core/view-models.spec.md)
- **Source:** NPU-Compute.md (2026-09-04).

---

## DATA-7 (was: HQ 7)

- **Resolved:** 2026-09-04
- **Question:** **81** (score) — what is the formula? It is not `0.08 / 1.6`.
- **Decision:** `score = 实测带宽 / 理论带宽 × 100%` (measured / theoretical). Combined GM uses `(aicore_gm_read_bw + aicore_gm_write_bw) / aicore_gm_bw_theoretical(GB/s)`; per-side uses the matching measured value as numerator.
- **Specs:** [view-models](../../../specs/core/view-models.spec.md)
- **Source:** NPU-Compute.md (2026-09-04).

---

## DATA-8 (was: HQ 8)

- **Resolved:** 2026-09-10
- **Question:** Do the I/O bandwidth cards come from `Report.csv`? If yes, list the column names.
- **Decision:** **No.** Cards read `summary.jsonl` → `category: OpInfoSummary`: measured read `aicore_gm_read_bw(GB/s)` and measured write `aicore_gm_write_bw(GB/s)`, each the producer's **sum** of the `category: Memory` sides (`aic_main_mem_read_bw + aiv_main_mem_read_bw`, likewise write). Peak = `aicore_gm_bw_theoretical(GB/s)` = SOL **1600 GB/s**, shared by every side (DATA-6). Each direction's 读/写 **score = that direction's measured ÷ peak**. The card does **not** use `aicore_gm_bw_usage_rate(%)`: the producer computes that field independently as the mean of the non-`NA` per-path `GM_to_UB` / `UB_to_GM` / `GM_to_L1` / `L1_to_GM` `_bw_usage_rate(%)` columns, so it is not the 读/写 shares. `Report.csv` is named "SOL/平均带宽" in producer notes but has **no schema** and is unused.
- **Specs:** [report-summary](../../views/report-summary.md#field-mapping), [VIEW_DATA_REQUIREMENTS](../../formats/VIEW_DATA_REQUIREMENTS.md) §7, [view-models](../../../specs/core/view-models.spec.md), [StatsAside.spec.md](../../../src/ui/StatsAside/StatsAside.spec.md)
- **Source:** `npu-compute性能优化.docx` 报告统计信息 table + NPU-Compute.md Q5–Q7 (2026-09-10); exact field list re-confirmed by `Questions/DATA questions/DATA questions.md` DATA-8 and `Questions/NPU-Compute.md` Q5/Q7 (2026-09-11).

---

## DATA-9 (was: HQ 9)

- **Resolved:** 2026-09-04
- **Question:** **82%** (average core utilization) — which file, which field, and the formula?
- **Decision:** Card is **AI Core 并行使用率** from `summary.jsonl` → `OpInfoSummary` → `aicore_parallel_utilization` (fraction 0–1). Load balance = `aicore_parallel_balance` (1 − σ/μ across blocks). UI: dual columns on the AICore card.
- **Specs:** [view-models](../../../specs/core/view-models.spec.md), [npu-rep](../../../specs/core/npu-rep.spec.md), [StatsAside](../../../src/ui/StatsAside/StatsAside.spec.md) (PR-STATS-011c)
- **Source:** NPU-Compute.md (2026-09-04); implemented as `summary.parallelUtilization` / `parallelBalance`.

---

## DATA-10 (was: HQ 10)

- **Resolved:** 2026-09-04
- **Question:** **启用 n/m 核** / sketch **负载均衡度** — which fields?
- **Decision:** Hide the former **启用 n/m 核** label. Sketch **负载均衡度** = `summary.jsonl` `OpInfoSummary` `aicore_parallel_balance` (fraction 0–1), shown as a dual column beside **并行使用率** on the AICore card (same chrome as BW 读\|写).
- **Specs:** [view-models](../../../specs/core/view-models.spec.md), [npu-rep](../../../specs/core/npu-rep.spec.md), [StatsAside](../../../src/ui/StatsAside/StatsAside.spec.md) (PR-STATS-011c)
- **Source:** NPU-Compute.md (2026-09-04); implemented as `summary.parallelBalance`.

---

## DATA-18 (was: HQ 18)

- **Resolved:** 2026-08-31
- **Question:** The number **inside** the PIPE bar — time or cycles?
- **Decision:** Show **cost time**: mean of non-`NA` `*_time(us)` for the same family/side as the ratio (`PipeUtilization.csv`). Not cycles.
- **Specs:** [pipe-occupancy](../../views/pipe-occupancy.md#cube-occupancy), [decisions/interim/](../decisions/interim/) `DATA-33f`
- **Source:** Product answer doc (2026-08-31).

---

## DATA-19 (was: HQ 19)

- **Resolved:** 2026-09-11
- **Question:** A CSV holds one row per `block_id`. On the summary PIPE bars, do we average all blocks? On the 详情 overlays, only the selected block? Does picking a block scope **only PIPE** or every summary widget?
- **Decision:** **One block selector, one scope.** Every surface carries a block selector with options **All | 0 | 1 | 2 …** (one per `block_id`), default **All**. **`All`** reads the aggregate from `summary.jsonl` (`category: PipeUtilization`); a specific id reads **that block's row** from the per-block CSV (`PipeUtilization.csv`). The selector scopes **every** summary and detail widget — not PIPE alone. The aggregation used for `All` is [DATA-28](../decisions/DATA.md); the shared per-widget rule is [DATA-29](../decisions/DATA.md).
- **Specs:** [VIEW_DATA_REQUIREMENTS](../../formats/VIEW_DATA_REQUIREMENTS.md) §8.1, [report-summary](../../views/report-summary.md), [pipe-occupancy](../../views/pipe-occupancy.md), [memory-topology](../../views/memory-topology.md), [roofline](../../views/roofline.md), [view-models](../../../specs/core/view-models.spec.md)
- **Source:** `npu-tools` `Questions/DATA questions/DATA questions.md` DATA-19 (2026-09-11).

---

## DATA-21 (was: HQ 21)

- **Resolved:** 2026-09-04
- **Question:** **L2Cache Hit Rate** on the GM↔L2 arrow — read, write, or total? AIC, AIV, or both?
- **Decision:** Use the **total** hit rate from `summary.jsonl` → `category: L2Cache`. When `summary.jsonl` is absent, fall back to the first non-`NA` of `aic_total_hit_rate(%)`, `aiv_total_hit_rate(%)`, `aic_read_hit_rate(%)`, `aiv_read_hit_rate(%)`.
- **Specs:** [npu-rep](../../../specs/core/npu-rep.spec.md)
- **Source:** NPU-Compute.md (2026-09-04).

---

## DATA-22 (was: HQ 22)

- **Resolved:** 2026-09-10
- **Question:** **UB → L2/GM** — which file and field?
- **Decision:** `summary.jsonl` → `category: Memory` → `aiv_ub_to_gm_bw(GB/s)` (the `Memory.csv` column). Do **not** use `MemoryUB.csv` `aiv_ub_read_bw_gm(GB/s)` — it is **not the collected field**: the producer does not emit it (the classic `.rep` sample has no such column; the product sample's `0.0` values are uncollected).
- **Specs:** [memory-topology](../../views/memory-topology.md#edge-field-source), [INPUT_FORMATS](../../formats/INPUT_FORMATS.md) §3.6, [VIEW_DATA_REQUIREMENTS](../../formats/VIEW_DATA_REQUIREMENTS.md) §11
- **Source:** NPU-Compute.md Q22 (2026-09-10); implemented in `memoryTopology.ts`.

---

## DATA-23 (was: HQ 23)

- **Resolved:** 2026-09-10
- **Question:** **L2/GM → UB** — which file and field?
- **Decision:** `summary.jsonl` → `category: Memory` → `aiv_gm_to_ub_bw(GB/s)` (the `Memory.csv` column). Do **not** use `MemoryUB.csv` `aiv_ub_write_bw_gm(GB/s)` — **not the collected field**: the producer does not emit it (the classic `.rep` sample has no such column; the product sample's `0.0` values are uncollected).
- **Specs:** [memory-topology](../../views/memory-topology.md#edge-field-source), [INPUT_FORMATS](../../formats/INPUT_FORMATS.md) §3.6, [VIEW_DATA_REQUIREMENTS](../../formats/VIEW_DATA_REQUIREMENTS.md) §11
- **Source:** NPU-Compute.md Q23 (2026-09-10); implemented in `memoryTopology.ts`.

---

## DATA-24 (was: HQ 24)

- **Resolved:** 2026-09-10
- **Question:** **L0C → L1** — show it? Which field?
- **Decision:** Show `L0C_to_L1_datas(KB)` (`summary.jsonl` → `category: Memory`; the `Memory.csv` column) when present. The edge carries **no 理论值 (Peak %)**: the producer's DATA-39 row `23` (`L0C -> UB + L0C->L1`) is `NA` / `NA`, so there is no field for a 100% reference (the AIC-row half of [DATA-41](../questions/DATA.md) — the row's fixture validation — is what stays open).
- **Specs:** [memory-topology](../../views/memory-topology.md#edge-field-source), [INPUT_FORMATS](../../formats/INPUT_FORMATS.md) §3.4
- **Source:** NPU-Compute.md Q24 (2026-09-10); field re-confirmed by `Questions/DATA questions/DATA questions.md` DATA-24 (2026-09-11); implemented in `memoryTopology.ts`.

---

## DATA-25 (was: HQ 25)

- **Resolved:** 2026-09-11
- **Question:** **L0C → L2/GM** — show it? Which field? Is the sketch's single **LOC** node one arrow or three?
- **Decision:** **Show** the edge. Value = `summary.jsonl` → `category: Memory` → `L0C_to_GM_datas(KB)` (the `Memory.csv` column). The edge carries **no 理论值 (Peak %)**: the producer's DATA-39 row `23` is `NA` / `NA`, so no field holds a 100% reference (the open half of [DATA-41](../questions/DATA.md) is only the AIC-row fixture validation). The LOC node stays a **single** source node; the producer keeps L0C → UB hidden (already [DATA-26](../decisions/DATA.md)) so only L0C → L1 and L0C → L2/GM are drawn.
- **Specs:** [memory-topology](../../views/memory-topology.md#edge-field-source), [INPUT_FORMATS](../../formats/INPUT_FORMATS.md) §3.4, [view-models](../../../specs/core/view-models.spec.md)
- **Source:** `npu-tools` `Questions/DATA questions/DATA questions.md` DATA-25 (2026-09-11); implemented in `memoryTopology.ts`.

---

## DATA-26 (was: HQ 26)

- **Resolved:** 2026-09-04
- **Question:** **L0C → UB** — show it? Which field?
- **Decision:** Do **not** show L0C → UB.
- **Specs:** [npu-rep](../../../specs/core/npu-rep.spec.md)
- **Source:** NPU-Compute.md (2026-09-04).

---

## DATA-27 (was: HQ 27)

- **Resolved:** 2026-09-04
- **Question:** Dual-Die / Remote memory — show those arrows? Which fields?
- **Decision:** Do **not** show Dual-Die / remote memory arrows.
- **Specs:** [npu-rep](../../../specs/core/npu-rep.spec.md)
- **Source:** NPU-Compute.md (2026-09-04).

---

## DATA-28 (was: HQ 28)

- **Resolved:** 2026-09-11
- **Question:** A CSV often has many `block_id` rows. For a single summary number, which aggregation is correct — **mean**, **max**, **first block**, or **selected block**? How are `NA`/empty rows treated?
- **Decision:** Use the `summary.jsonl` aggregate. By its producer definition (`summarize_npu_rep.py`) the default is the **mean of non-`NA` values across `block_id`**; `--block N` takes that block's row verbatim (no aggregation). `NA`/empty values stay the string `"NA"` and are excluded from the mean; identical rows are deduped. A specific block therefore comes from that block's CSV row, and `All` from the summary ([DATA-19](../decisions/DATA.md) / [DATA-29](../decisions/DATA.md)). Compute-load families are shown **Cube and Vector separately** — Cube `aic_cube_ratio` / `aic_mte2_ratio` / `aic_mte1_ratio` / `aic_fixpipe_ratio` / `aic_scalar_ratio`, Vector `aiv_vec_ratio` / `aiv_mte2_ratio` / `aiv_mte3_ratio` / `aiv_scalar_ratio`, all from `summary.jsonl` `category: PipeUtilization`. The producer still wants a general aggregation-description doc; no rule here changes if that lands.
- **Specs:** [VIEW_DATA_REQUIREMENTS](../../formats/VIEW_DATA_REQUIREMENTS.md) §8 / §8.1, [view-models](../../../specs/core/view-models.spec.md)
- **Source:** `npu-tools` `Questions/DATA questions/DATA questions.md` DATA-28 and `Questions/NPU-Compute.md` § summary.jsonl (2026-09-11).

---

## DATA-29 (was: HQ 29)

- **Resolved:** 2026-09-11
- **Question:** Does one aggregation rule apply to **every** widget (cards, PIPE, Roofline, memory diagram), or are there per-surface exceptions?
- **Decision:** **One consistent rule, no exceptions.** Every widget uses the same block selector (**All | 0 | 1 | 2 …**, default **All**): `All` sources `summary.jsonl`, a specific id sources that block's CSV row ([DATA-19](../decisions/DATA.md)), with the `All` aggregation of [DATA-28](../decisions/DATA.md). This replaces the earlier split ("summary stays mean-across-blocks, detail is block-scoped").
- **Specs:** [VIEW_DATA_REQUIREMENTS](../../formats/VIEW_DATA_REQUIREMENTS.md) §8.1, [report-summary](../../views/report-summary.md), [pipe-occupancy](../../views/pipe-occupancy.md), [memory-topology](../../views/memory-topology.md), [roofline](../../views/roofline.md), [view-models](../../../specs/core/view-models.spec.md)
- **Source:** `npu-tools` `Questions/DATA questions/DATA questions.md` DATA-29 (2026-09-11).

---

## DATA-30 (was: Q3)

- **Resolved:** 2026-07-31
- **Question:** Required embeds / missing-data behavior?
- **Decision:** Minimal open; **hide** missing panels.
- **Specs:** [VIEW_DATA_REQUIREMENTS](../../formats/VIEW_DATA_REQUIREMENTS.md)

---

## DATA-32 (was: Q5)

- **Resolved:** 2026-07-31 (wording refreshed 2026-09-09; amended 2026-11-18)
- **Question:** Overview charts data source?
- **Decision:** **Hide** overview charts when `overviewSeries` is empty. When Sampling.json has usable `ph:C` counters, [DATA-39](./DATA.md) fills the series; otherwise the adapter returns `[]` and the block stays hidden. Emulate Trace util pipes do **not** fill overview — they are swim CounterTracks ([DATA-57](./DATA.md)).
- **Specs:** [VIEW_DATA_REQUIREMENTS](../../formats/VIEW_DATA_REQUIREMENTS.md), [DATA-39](./DATA.md), [DATA-57](./DATA.md)

---

## DATA-33 (was: Q6)

- **Resolved:** 2026-09-04
- **Question:** Report summary formulas?
- **Decision:** `summary.jsonl` is canonical. Duration = `OpInfoSummary` `Task Duration(us)` (OpBasicInfo wins when that row is present). **整体耗时 segments** (2026-10-26, `OpInfoSummary`, µs): `communication_time` = 通信时间, `compute_overhead_time` = 头开销时间, `compute_communication_overlap_time` = 通算重叠时间 (tooltip only). **计算时间** = max(0, displayed task duration − communication − overhead) — there is no compute-time column. Omit the bar when either bar source is absent / `null`. Compute card = `aic_flops`/`aiv_flops` (measured) + `aic_flops_theoretical`/`aiv_flops_theoretical` (peak), score = measured/peak×100%; I/O BW = the `OpInfoSummary` sides `aicore_gm_read_bw` / `aicore_gm_write_bw` (the aic + aiv `Memory` sums) with peak `aicore_gm_bw_theoretical(GB/s)` = **1600 GB/s** (see the DATA-8 / DATA-19 / DATA-28 / DATA-29 entries above for the source fields and block scope); avg-core-util = **AI Core 并行使用率** (`aicore_parallel_utilization`/`aicore_parallel_balance`). Classic `.rep` without `summary.jsonl` keeps CSV fallbacks (`OpBasicInfo.csv`, `Memory.csv`) and has no duration bar.
- **Specs:** [view-models](../../../specs/core/view-models.spec.md), [npu-rep](../../../specs/core/npu-rep.spec.md), [report-summary](../../views/report-summary.md)
- **Source:** NPU-Compute.md (2026-09-04); npu-compute PDF `OpInfoSummary` example (耗时显示, 2026-10-23). Supersedes interim `DATA-33a`, `DATA-33e`, `DATA-33g`.

---

## DATA-34 (was: Q7)

- **Resolved:** 2026-08-20
- **Question:** Hardware details sidebar source?
- **Decision:** **`HardwareInfo.jsonl`** is the details source. Not required to open Timeline; **更多** always opens the overlay — show `hardwareDetails` when present, else **缺少 hardware info**. Aside meta is **进程** / **算子类型** / **Blocks**.
- **Specs:** [hardware-details](../../views/hardware-details.md#section-fields), [report-summary](../../views/report-summary.md), [decisions/interim/](../decisions/interim/) `DATA-34a`

---

## DATA-35 (was: Q8)

- **Resolved:** 2026-07-31
- **Question:** Lane hierarchy mapping?
- **Decision:** Producer/stress fixed naming (A); no viewer heuristics inventing Card/Core from AIV pipes. Nested gutter renders explicit `children`.
- **Specs:** [METRICS_AND_TRACE](../../formats/compute/METRICS_AND_TRACE.md)

---

## DATA-39

- **Resolved:** 2026-09-08
- **Was:** open question DATA-39 (OverviewSeries producer)
- **Question:** OverviewSeries producer for 统计分析 tracks?
- **Decision:** Product embed = `Sampling.json` (case variants). Emit **one** `OverviewSeries` track for **every** distinct Chrome Trace `ph:"C"` counter `name` present (`id` = `label` = counter `name` as shipped — no rename / invent Vector or 通信). Points: `{ t: ts×1e3 (µs→canonical ns), v: args.value }` for events with a finite `args.value`; points sorted by `t`; series order = first-seen name order. No embed / no `ph:C` → `[]` → **hide** ([DATA-32](./DATA.md)). Do **not** invent series from `PipeUtilization`.
- **Specs:** [VIEW_DATA_REQUIREMENTS](../../formats/VIEW_DATA_REQUIREMENTS.md) §3, [overview-charts](../../views/overview-charts.md), [METRICS_AND_TRACE](../../formats/compute/METRICS_AND_TRACE.md), [view-models](../../../specs/core/view-models.spec.md) PR-VM-003, [OverviewCharts](../../../src/ui/TimelineView/OverviewCharts/OverviewCharts.spec.md)
- **Source:** Product (2026-09-08). Supersedes interim [`DATA-39a`](interim/DATA.md) and [`DATA-32a`](interim/DATA.md).

---

## DATA-38 (was: Q24 / HQ 39)

- **Resolved:** 2026-09-14
- **Question:** Card-header **时钟周期 / Clock Cycle** gutter bars — which file, fields, and formula? Cycle counts, pipe `*_time(us)`, or swimlane events?
- **Decision:** Card-header dropdown offers **exactly two** modes: **利用率 / Utilization** (Product 耗时占比) and **时钟周期 / Clock Cycles**. **barWidth** is the **same** for both — event coverage over the model span `[minTime, maxTime]` (switching the dropdown changes **labels only**). Utilization label = `` `${barWidth}%` ``. Clock Cycles **label** = absolute pipe clock cycles from mapped `PipeUtilization.csv` `*_total_cycles` (column map in [gutter-metrics.spec.md](../../../specs/core/gutter-metrics.spec.md)); **not** `*_time(us)` as the displayed quantity, **not** wall-time→cycles conversion, **not** event PMU `pmu_info['total cycle']`, **not** timeline CPU-clocks ([UI-45](./UI.md)). When a per-pipe `*_total_cycles` column is absent, **derive** that column as `mean(timeCol) × (mean(side_total_cycles)/mean(side_time(us)))` for the **matching** aic/aiv side, then mean across available columns for MIX keys. Multi-`block_id` aggregation for cycle labels follows [DATA-28](./DATA.md) (mean of non-`NA`). Leaf label = mapped key raw; **folders sum distinct** `laneColorKey` cycle raws among descendant leaves for the **label** only (same-key multi-core siblings count once; folder barWidth stays mean coverage). Concurrent-pipe **oversum** across **distinct** pipes (e.g. VECTOR+SCALAR) on folder labels is **accepted**; N-core copies of one pipe-family column are **not**. `cacheHit` / `task` stay withdrawn. Label units: [UI-46](./UI.md).
- **Specs:** [gutter-metrics.spec.md](../../../specs/core/gutter-metrics.spec.md), [METRICS_AND_TRACE](../../formats/compute/METRICS_AND_TRACE.md), [VIEW_DATA_REQUIREMENTS](../../formats/VIEW_DATA_REQUIREMENTS.md), [FEATURE_MATRIX](../../ui/FEATURE_MATRIX.md), [LaneGutter.spec.md](../../../src/ui/TimelineView/SwimlaneView/LaneGutter/LaneGutter.spec.md)
- **Source:** Product (2026-09-11) confirmed the two-mode selector (时钟周期 + 耗时占比). Product (2026-09-14) confirmed the full formula: absolute mapped `PipeUtilization.csv` `*_total_cycles` labels (per-column derive when missing), shared event-coverage **barWidth**, folder label **sum of distinct pipe keys** (concurrent-pipe oversum accepted; no N-core duplication), and bare cycle integers ([UI-46](./UI.md)). Supersedes interim [`DATA-38a`](interim/DATA.md).

---

## DATA-20

- **Resolved:** 2026-09-14
- **Was:** Peak(%) box colors (open question DATA-20, `partial`)
- **Question:** Which file and field gives the **Peak(%)** badge of each memory-diagram **box** (GM, L2, L1, L0A, L0B, L0C, Cube, FixP, UB, Vec, Scalar) and of each **理论值 edge** (L0C → L1, L0C → L2/GM), and what is the box's/edge's 100% reference?
- **Decision:** **L2 only — and it is not a peak-relative percent.** The L2 plate shows **hit rate** (命中率) from `L2Cache.csv` ([DATA-21](../decisions/DATA.md); first non-`NA` of `aic_total_hit_rate(%)`, `aiv_total_hit_rate(%)`, `aic_read_hit_rate(%)`, `aiv_read_hit_rate(%)`), rendered as `{n}%` in the export's in-box plate under **L2 Cache** via `nodes.l2.peakPct`. **No other unit carries a Peak(%) badge:** the exported chrome has no plate for GM / L1 / L0A / L0B / L0C / Cube / FixP / UB / Vec / Scalar, and the adapter defines no field for one — `TOPOLOGY_PEAK_PLATE_EDGE_ID = 'l2-hit'` is the only peak plate, and `peakPct` is set for the `l2` node only. Whether any other unit *should* show such a badge was split out as [UI-49](./UI.md) — **resolved 2026-09-15** (see the Update below). The **理论值 / 100% reference** half went the same way: it does not exist for the **L0C → L1** / **L0C → L2/GM** edges either, since the producer's DATA-39 row `23` is `NA` / `NA` (2026-09-15) — those slotless KB edges keep their `*_datas(KB)` volume and get no reference rate ([DATA-24](./DATA.md) / [DATA-25](./DATA.md)). The AIC-row field mapping moved to [DATA-41](../questions/DATA.md).
- **Specs:** [memory-topology](../../views/memory-topology.md#edge-field-source), [view-models](../../../specs/core/view-models.spec.md), [MemoryTopologyPanel.spec.md](../../../src/ui/StatsAside/MemoryTopologyPanel/MemoryTopologyPanel.spec.md), [FEATURE_MATRIX](../../ui/FEATURE_MATRIX.md)
- **Source:** Code audit + sketch re-OCR (2026-09-14). **Code:** the export's only in-box plate is the L2 pillar plate, and `peakPct` is produced for `l2` alone — so no other unit *can* render a `%` value, and that (not the sketch) is what makes the shipped truth "L2 only". **Sketch (corrected 2026-09-14):** the earlier reading of this decision — "the only Peak badge in `visual/memory-topology.png` is the L2 pillar plate" — was **wrong**. Re-OCR of the sketch's in-box slots with the crop re-cut tall enough to cover the full 540 units finds **nine** further badges: AIV0/AIV1/AIC Scalar **57.90% / 56.06% / 0.00%**, AIV0/AIV1 SIMT **0.00%**, AIV0/AIV1 SIMD **2.18%**, CUBE **0.00%**, FixP **0.00%**. So the sketch and the panel disagree on nine in-box badges, and the design half of this question is **not** closed — it stays open as [UI-49](./UI.md), together with the fact that the sketch's badges carry no stated 100% reference. (UI-49 was resolved 2026-09-15 — see the Update below.) The same re-audit found link values the export never plated ([DATA-42](./DATA.md), **resolved** 2026-09-15 — no producer field for any of them). Confirmed against the running app on `sample.lite.rep`: the L2 plate (L2 `0.60%`), ten link magnitudes, and — once this decision's own follow-ups shipped — the UI-49 in-box unit badges and the DATA-43 `l2-l1-read` plate. The AIC row's six L0/Cube plates stay blank there (that gap is [DATA-41](../questions/DATA.md)).
- **Update (2026-09-15):** the nine badges' own fields are now known from the producer's DATA-39 table — AIV0/AIV1 `Scalar` = `aiv_scalar_ratio`, AIV0/AIV1 `Vec` = `aiv_vec_ratio`, `Cube` = `aic_cube_ratio` (`PipeUtilization`), the other six `NA` rows. So they are **plain unit-utilization ratios**, not peak-relative percents: the "no stated 100% reference" half of this decision is answered (the reference is the pipe itself, [DATA-28](./DATA.md)). The design half — the chrome has no plate for any of them — was split out as [UI-49](./UI.md) and is **resolved 2026-09-15**: the three fielded units are painted in their own boxes at the sketch's positions (the four field-less positions stay blank), so no unit gains a peak badge.

---

## DATA-40

- **Resolved:** 2026-09-15
- **Was:** topology edge value aggregation vs the BW card (open question DATA-40, `open` + interim [`DATA-40a`](interim/DATA.md))
- **Question:** A memory-diagram **edge** and the **带宽利用率 读/写 card** can describe the same GM↔L2 direction and show different numbers, because the edge took the **first present non-`NA` candidate** (`aic_main_mem_read_bw` before `aiv_main_mem_read_bw`) while the card showed the **sum** of the aic + aiv sides ([DATA-8](./DATA.md)). Which does the plate show — one side, or the summed traffic? And for an edge fed by several candidate columns, is the rule first non-`NA`, the sum, or the mean?
- **Decision:** **The GM↔L2 plates show the aic + aiv sides summed** — the producer's **Main Read** and **Main Write** (DATA-39 rows 31 / 32, at exactly the `gm-l2-read` (74.5, 255.9) and `gm-l2-write` (75.3, 277.8) slots): read = `aic_main_mem_read_bw(GB/s)` + `aiv_main_mem_read_bw(GB/s)`, write = `aic_main_mem_write_bw(GB/s)` + `aiv_main_mem_write_bw(GB/s)`, both from `Memory.csv` / `summary.jsonl` `category: Memory`. The edge and the card therefore agree (same quantity, both `SUMMARY`-style sums). A side that is `NA` contributes nothing to the sum; both `NA` → no label (hide `NA`, show `0` otherwise unchanged). **Every other edge keeps first-present-non-`NA`** — they name one link, not a direction with two producer sides, and no other edge has a summed producer field. `EDGE_MAP` sources gained an `aggregate: 'sum'` mode to express this without a second resolver.
- **Note (producer-doc slip):** row 32 lists Main Write as `aic_main_mem_read_bw + aiv_main_mem_write_bw`; the AIC side is plainly the **write** column (`aic_main_mem_write_bw`), which is also the side of `OpInfoSummary.aicore_gm_write_bw` ([DATA-8](./DATA.md)). Product confirmed the shipped formula (2026-09-15) in [DATA-43](./DATA.md).
- **Specs:** [view-models](../../../specs/core/view-models.spec.md) § Memory topology + PR-VM-011, [memory-topology](../../views/memory-topology.md#edge-field-source), [INPUT_FORMATS](../../formats/INPUT_FORMATS.md) § Memory load, [MemoryTopologyPanel.spec.md](../../../src/ui/StatsAside/MemoryTopologyPanel/MemoryTopologyPanel.spec.md)
- **Source:** Product (2026-09-15) via the producer's `DATA questions` doc, § DATA-39 "Memory" (rows 31 / 32 = **Main Read** / **Main Write**, source `Summary.jsonl -> Memory`). Supersedes interim [`DATA-40a`](interim/DATA.md). Fixture evidence: on `sample.lite.rep` op1 the arrow now prints `1092.00 GB/s` (560 + 532) / `936.00 GB/s` (480 + 456) instead of the AIC half; on `out.rep` the AIC side is `NA`, so the plate keeps reading `16.89 GB/s`.

---

## DATA-42

- **Resolved:** 2026-09-15
- **Was:** open question DATA-42 (link values the sketch stacks and the export never plates)
- **Question:** The sketch paints **16 `GB/s` link positions** the export has no plate for (L2↔UB column in all three rows, the UB↔SIMD column, and below L0C). Which file and field feeds each of them — and is the stack a real requirement (should the export grow one plate per link), or design filler the panel is right to drop?
- **Decision:** **No producer field exists for any of them — the export's 13 plated corridors are the complete set, and the panel is right to drop the rest.** The producer's DATA-39 "Memory" table carries a row per design position with a `字段` / `数据来源` column, and every position that is **not** one of the 13 plated corridors is marked **`NA` / `NA`**: `SIMT VF Write GM` (row 10), `L2Cache -> SIMT` (10'), `FIXP L0C write GM` (11), `UB -> SIMT(DCache)` / `SIMT -> UB(DCache)` (13/14), `UB -> SIMT` / `SIMT -> UB` (15/16), `UB -> SIMD` / `SIMD -> UB` (16'/16''), `L0C -> UB` (17), `L0C -> UB + L0C -> L1` (23), and their `Same No.` repeats (12/12'/18/19/20). The only rows that carry a field are the already-plated links, the three unit-utilization ratios ([UI-49](./UI.md)), and the GM↔L2 pair ([DATA-40](./DATA.md)). So the sketch's extra stack is **not implementable** — there is nothing to read — and the panel keeps drawing exactly the plated corridors. The design-side wording ("no slot") in [MemoryTopologyPanel.spec.md](../../../src/ui/StatsAside/MemoryTopologyPanel/MemoryTopologyPanel.spec.md) already described this outcome; it is now the producer-confirmed one.
- **Specs:** [MemoryTopologyPanel.spec.md](../../../src/ui/StatsAside/MemoryTopologyPanel/MemoryTopologyPanel.spec.md), [memory-topology](../../views/memory-topology.md#edge-field-source), [INPUT_FORMATS](../../formats/INPUT_FORMATS.md)
- **Source:** Product (2026-09-15) via the producer's `DATA questions` doc, § DATA-39 "Memory" (the `字段` / `数据来源` columns; `NA` for every unplated link position). Supersedes the `**No slot**` interim reading in the panel spec. Annotated coverage figure: [`memory-topology-missing-values.png`](../visual/memory-topology-missing-values.png) — every value the export cannot paint, marked on the official chrome (the nine in-box badges in red, the unplated link stack in orange, the panel's own blank AIC-row slots in blue).

---

## DATA-43

- **Resolved:** 2026-09-15
- **Was:** open question DATA-43 (the DATA-39 "Memory" table's two row slips)
- **Question:** Two rows of the producer's DATA-39 "Memory" table contradict the column map the rest of the table (and our adapter) uses, and they decide two shipped values. **(1)** Row `24` — `GM -> UB`, `aiv_gm_to_ub_bw(GB/s)` — its number sits on the AIC row's corridor plate at `(159.7, 235.5)`, the slot the chrome draws as `L2 → MTE2 → L1` and `EDGE_MAP` fed `aic_l1_read_bw(GB/s)`, while [DATA-23](./DATA.md) already gives `aiv_gm_to_ub_bw` to the two AIV `l2-ub` plates. Which is right for that plate? **(2)** Row `32` — `Main Write` = `aic_main_mem_read_bw + aiv_main_mem_write_bw`: is the AIC `read` column a slip, or is it genuinely part of Main Write?
- **Decision:**
  1. **Use the producer's field on the chrome's own slot.** The AIC-row corridor plate (`l2-l1-read`) reads `Memory.csv` `aiv_gm_to_ub_bw(GB/s)` — the same `GM -> UB` field the two AIV `l2-ub` plates carry ([DATA-23](./DATA.md)) — and is painted where the SVG chrome puts it ("display it according to svg spec"). **Slot and direction are unchanged** (`from: l2`, `to: l1`; the chrome still draws `L2 → MTE2 → L1`); only the value source moved, so the AIC row shows a third `aiv_gm_to_ub_bw` plate instead of a unique `aic_l1_read_bw` one. `aic_l1_read_bw(GB/s)` therefore feeds **no** plate — it stays visible in the Memory.csv 详情 **CSV field list** — and a block whose only populated column is that one has no drawable label (no change to `hasDrawableTopology`).
  2. **Main Write is the summed write sides**, exactly as shipped: `aic_main_mem_write_bw(GB/s)` + `aiv_main_mem_write_bw(GB/s)` ([DATA-40](./DATA.md)). The row-32 `read` column is a producer-doc slip.
- **Specs:** [view-models](../../../specs/core/view-models.spec.md) PR-VM-011 / PR-VM-024, [MemoryTopologyPanel.spec.md](../../../src/ui/StatsAside/MemoryTopologyPanel/MemoryTopologyPanel.spec.md) (`l2-l1-read` slot note), [memory-topology](../../views/memory-topology.md#edge-field-source), [INPUT_FORMATS](../../formats/INPUT_FORMATS.md) §3.4
- **Source:** Product (2026-09-15), answering the two items of the DATA-43 question. Row `24` placement evidence: the producer's numbered figure `npu-compute/Questions/DATA questions/图片和附件/image 5.png` (the `24` box OCRs at `(160, 236)` — the `l2-l1-read` slot — beside the grey `MTE2 -> …` link label). Row `32` corroboration: `OpInfoSummary.aicore_gm_write_bw` is the AIC **write** side ([DATA-8](./DATA.md)). Implemented as `EDGE_MAP` `l2-l1-read` → `Memory.csv` `aiv_gm_to_ub_bw(GB/s)`. A **third** row inconsistency found while processing this table — rows `21`/`22` label the Cube↔L0C pair in the opposite direction to rows `29`/`30` for the same two fields — is filed separately as [DATA-44](../questions/DATA.md); the shipped mapping follows rows `29`/`30` (and the `*_write_bw_cube` / `*_read_bw_cube` suffix rule) in the meantime.

---

## DATA-47

- **Resolved:** 2026-09-18; **amended** 2026-12-15
- **Was:** open question DATA-47 (Emulate KernelInfo → summary cards)
- **Question:** Which `KernelInfo.csv` attributes map to `ReportViewModel.summary` for emulate Sept 30 (op name, type, `taskDurationUs`, block dim, pid)? Exact formulas for ticks → `taskDurationUs` when frequency is absent?
- **Decision:** Emulate does **not** drive summary cards or the pid / 算子类型 / Blocks / 更多 meta header. `adaptEmulate` sets `profile: 'emulate'`; `StatsAside` omits the card group and meta row entirely (including summary CANNBot). **Amendment (2026-12-15):** KernelInfo `name` / `op_name` / `op name` / `kernel_name` / `kernel name` may fill **`summary.opName` only** — for the single-op tab-strip brand (and related identity), not for aside cards or meta. Other KernelInfo attrs (duration, block dim, …) stay out of `summary`. KernelInfo remains packed for catalog / tick scale / `csvTexts`. Swimlane Card folder under Simulator is always **`Card0`** ([UI-71](./UI.md)), not the kernel name. Compute packs keep UI-30/31 **更多** and summary cards unchanged.
- **Specs:** [adapt-emulate](../../../specs/core/adapt-emulate.spec.md) PR-ASIM-005, [StatsAside.spec.md](../../../src/ui/StatsAside/StatsAside.spec.md) PR-STATS-007, [report-summary](../../views/report-summary.md), [emulate/FORMAT](../../formats/emulate/FORMAT.md), [ADAPTERS](../../formats/ADAPTERS.md), [view-models](../../../specs/core/view-models.spec.md), [ReportToolbar](../../../src/ui/ReportToolbar/ReportToolbar.spec.md) PR-TOOLBAR-014
- **Source:** Product (2026-09-18); brand/`opName` amendment Product chat (2026-12-15). Supersedes interim [`DATA-47a`](interim/DATA.md).


---

## DATA-49

- **Resolved:** 2026-10-01
- **Was:** open question DATA-49 (emulate Architecture Diagram model / chrome vs memory heatmap)
- **Question:** After Sept 30, keep the lossy `MemoryTopologyModel` projection of ArchDiagramMetrics onto the Asc plated chrome, or introduce a dedicated `ArchDiagramModel` + biprof Architecture Diagram SVG for unit ratios / per-AIV / SIMT / counts? And does the Memory Utilization Heatmap (`MemoryRWAccesses`) stay a **separate** surface (capability `memoryHeatmap`), not folded into Architecture Diagram?
- **Decision:**
  1. **The heatmap is its own surface, not a second topology.** `ReportViewModel.memoryHeatmap` is a separate carrier beside `memoryTopology`, filled by `memoryHeatmapFromTexts` and advertised as capability **`memoryHeatmap`** (never `memoryDiagram` / `archDiagram`). It renders as the **right-hand panel of the memory-topology 全屏 overlay** ([`MemoryHeatmapPanel`](../../../src/ui/StatsAside/MemoryHeatmapPanel/MemoryHeatmapPanel.spec.md)), driven by one shared `selectedMemoryUnit` mirrored between the diagram's clickable units and the panel's tabs. Heat SSOT is Layout+Cells ([DATA-50](DATA.md) / [DATA-51](DATA.md)).
  2. **No dedicated `ArchDiagramModel` / biprof chrome.** The emulate Architecture Diagram **stays** the projection of `ArchDiagramMetrics` onto the shared plated chrome (`memoryTopology` carrier, capability `archDiagram`, [DATA-48a](interim/DATA.md)); a richer model is not built, so the slot-map question stays open as [DATA-48](../questions/DATA.md).
- **Specs:** [memory-topology § Memory Utilization Heatmap](../../views/memory-topology.md), [view-models](../../../specs/core/view-models.spec.md) PR-VM-025, [adapt-emulate](../../../specs/core/adapt-emulate.spec.md), [ADAPTERS](../../formats/ADAPTERS.md), [emulate/FORMAT](../../formats/emulate/FORMAT.md), [FEATURE_MATRIX](../../ui/FEATURE_MATRIX.md), [UX_SPEC](../../ui/UX_SPEC.md), [product-sections](../../views/product-sections.md), [MemoryHeatmapPanel.spec.md](../../../src/ui/StatsAside/MemoryHeatmapPanel/MemoryHeatmapPanel.spec.md), [ProfilingReport.spec.md](../../../src/ui/ProfilingReport/ProfilingReport.spec.md)
- **Source:** Product (2026-10-01) via the memory-heatmap plan ("its own surface, not a second topology") + the Sept 30 M4 lock (Architecture Diagram and heatmap are separate product surfaces).

## DATA-50

- **Resolved:** 2026-11-02
- **Was:** open question DATA-50 (`MemoryType` / heat grid geometry)
- **Question:** How does the producer attribute heat cells to memory units, size the lattice, and treat multi-core UB / L2 / UtilizationStates / UbRw?
- **Decision:**
  1. **SSOT:** `MemoryHeatmapLayout.csv` + `MemoryHeatmapCells.csv`. Do not paint from `MemoryRWAccesses` or `UbRwAccesses`. Missing Layout/Cells → omit `memoryHeatmap`.
  2. **`MemoryType`:** 1 UB, 2 L0A, 3 L0B, 4 L0C, 5 L1 (not `CoreTypeId`). Unknown ids may appear as `TYPE_<n>` and are **not** L2. There is **no** L2 heat unit — Product removed the blank L2Cache tab ([UI-60](./UI.md)).
  3. **View key:** `(CoreId, CoreTypeId, MemoryType)` — one independent view per Layout row. Multi-core UB (AIV0/AIV1) must **not** merge; the panel offers a view selector. Capacity metrics are per selected view.
  4. **Grid:** `Width`×`Height` cells; `CellSize` bytes/cell; cell address `BaseAddress + (CellRow*Width+CellCol)*CellSize`. `withData` iff `ReadAddresses+WriteAddresses > 0`; missing Cells rows are untouched. Counts are coverage (see producer format), not allocation state.
  5. **`OutsideDeclared=1`:** draw the supplied grid and badge the view; do not re-clip to `DeclaredSize`.
  6. **`MemoryUtilizationStates`:** out of scope for the spatial lattice / Total/Used/Free (timeline-only if used later).
- **Specs:** [memory-topology](../../views/memory-topology.md), [emulate/FORMAT](../../formats/emulate/FORMAT.md), [ADAPTERS](../../formats/ADAPTERS.md), [view-models](../../../specs/core/view-models.spec.md) PR-VM-025, [MemoryHeatmapPanel.spec.md](../../../src/ui/StatsAside/MemoryHeatmapPanel/MemoryHeatmapPanel.spec.md)
- **Source:** Producer answers `ui-answers-memory-heatmap.md` (2026-11-02) + `profiling_report_guide.md` §17 + `npusim/.../memory_heatmap_format.md`. Supersedes [`DATA-50a`](interim/DATA.md#data-50a).

## DATA-51

- **Resolved:** 2026-11-02
- **Was:** open question DATA-51 (Total / Used / Free)
- **Question:** Which fields supply the heat-panel capacity line?
- **Decision:**
  1. Scoped to selected view `K=(CoreId, CoreTypeId, MemoryType)`. Let `span=Width*Height*CellSize`, `N=` Cells rows for `K`.
  2. **Total** = `OutsideDeclared ? span : DeclaredSize`. If `DeclaredSize` is NULL/unknown and not outside-declared, omit Total (never invent 0).
  3. **Used** = `N * CellSize` (touched-cell footprint). Do not sum coverage counts or use UtilizationStates.
  4. **Free** = `Total − Used` when Total is known. No reservation field; sketch `Used:20KB / Free:0KB` does not override the formula.
  5. Without Layout: omit the capacity caption entirely. Do not put 已用指令条数 in that slot.
  6. **Placement:** persistent caption under the grid (UI choice endorsed by producer; format requires communicating total/used/free).
- **Specs:** [memory-topology](../../views/memory-topology.md), [view-models](../../../specs/core/view-models.spec.md) PR-VM-025, [MemoryHeatmapPanel.spec.md](../../../src/ui/StatsAside/MemoryHeatmapPanel/MemoryHeatmapPanel.spec.md)
- **Source:** Producer answers `ui-answers-memory-heatmap.md` (2026-11-02) + format “Deriving the rest”. Supersedes [`DATA-51a`](interim/DATA.md#data-51a).

## DATA-53

- **Resolved:** 2026-11-17
- **Was:** open question DATA-53 (Emulate AsmMetrics / SourceFiles → Source tab)
- **Question:** For emulate packs, which tables map into Source | SASS when an ELF / `--object-file` is present, how do PC ↔ source line joins populate `sourceToAsm` / `asmToSource`, and does gelu-without-ELF stay tab-absent?
- **Decision:**
  1. **Gate:** Light `'sourceTab'` when non-empty `SourceInstructions.csv` **or** non-empty `AsmMetrics.csv` with `PC` + instruction text. Do **not** light from `IPCAsmMetrics`, hint CSVs, or empty ELF tables alone. Packs without those embeds stay tab-absent ([UI-37](UI.md)). *(Fixture note: committed `gelu.npu-rep` later gained demo AsmMetrics under [DATA-61](./DATA.md#data-61) / #184, so gelu now lights the tab with Source + SASS demo text — the gate rule is unchanged.)*
  2. **Assembly-only OK (shared with compute):** `SourceFiles` / `SourceLines` are optional. Missing source text uses the same missing-embed placeholder path as compute; empty `files[]` is allowed when no file identity exists. Usable SASS pane remains.
  3. **Maps:** Build from `SourceInstructions` ⟕ `DebugInfo` ⟕ `SourceFiles` ⟕ `SourceLines`; when `DebugInfo` is absent, fall back to `SourceLineMetrics.DebugInfoId` and `AsmMetrics` `(FileId, LineNum)`. `asmToSource` uses the first valid `(FileId, LineNum)` with `LineNum > 0`; `sourceToAsm` is 1:N. Unmapped clears correlation; never invent line 1. Report/launch-relative PCs only (no `object_entry_pc` conversion for UI joins).
  4. **Metrics MVP (both panes):** `ExecutionCount` (countBar), `TickCount` (countBar, raw ticks), `RelTime` (bar, producer 0–1), `WarpOccupancy` (bar, producer fraction 0–1), `VectorUtilization` (bar — producer 0–100 stored as 0–1 for UI bar kind) from `AsmMetrics` / `SourceLineMetrics`. Preserve NULL as unavailable; numeric 0 stays 0. Do **not** invent compute Sampling Stall. Optional Cross-Instruction Bank Conflicts column: [DATA-61](./DATA.md#data-61).
  5. **Source text:** Current packs carry the complete file text in `SourceLines` (`SourceFileId,SourceLineNum,SourceLineId,SourceLine`) and render the full document with sparse metric rows; legacy 2-column packs keep the sparse mapped document. No automatic host read of absolute producer paths; optional `resolveMissingSourceFiles` may fill placeholders later ([DATA-53d](interim/DATA.md#data-53d)).
  6. **Adapter:** `adaptSourceCorrelation` → `adaptEmulateSourceCorrelation` after the compute-pack check. Attach only when `mock: false`.
  7. **Deferred (interim):** `IPCAsmMetrics` ([DATA-53b](interim/DATA.md#data-53b)), remaining richer metrics / function-BB / call stacks / charts ([DATA-53c](interim/DATA.md#data-53c)), tick→ns ([DATA-53e](interim/DATA.md#data-53e)), SASS chrome label ([UI-53a](interim/UI.md#ui-53a)). Stall sampling shipped as [DATA-64](./DATA.md#data-64) ([DATA-53a](interim/DATA.md#data-53a) superseded).
- **Specs:** [source](../../views/source.md), [source-correlation](../../../specs/core/source-correlation.spec.md), [adapt-emulate](../../../specs/core/adapt-emulate.spec.md), [emulate/FORMAT](../../formats/emulate/FORMAT.md), [ADAPTERS](../../formats/ADAPTERS.md), [SourceView.spec.md](../../../src/ui/SourceView/SourceView.spec.md)
- **Source:** npu-simulator `source_assembly_data_format.md` (feature/roofline-data); Product lock 2026-11-17 (assembly-only + MVP metrics + design+implement). Follow-up on [#301](https://github.com/IdeFrontend/profiling-report/pull/301) (2026-12-01): count columns render as `countBar`, not `number`. Follow-up (2026-12-24): `VectorUtilization` renders as `bar`, the same 0–1 percent bar as `WarpOccupancy`, so the column draws the row line.

## DATA-56

- **Resolved:** 2026-11-12 (revised 2026-12-03 — the toolbar control stays visible for a single catalog file; revised 2026-12-09 — preferred producer basenames + `occupancy` kind; revised 2026-12-10 — the emulate native trace also keeps it visible; revised 2026-12-17 — preferred occupancy basename `AicoreOccupancy.json`)
- **Question:** Which CTEF embeds feed 流水视图显示, and how does the viewer switch among them?
- **Decision:**
  1. Catalog (µs CTEF): preferred `CommunicationTrace.json` (legacy `Communication.json`) → **communication 通信**; preferred `SimtWarpOccupancy.json` (legacy `SimtWarpOccpy.json` / `SimtWarpOccupy.json` / `simt_warp_occupancy.json`) → **warp occupy**; preferred `AicoreOccupancy.json` (legacy `Occupancy.json`) → **occupancy** (AICore / task / block; distinct from warp occupy, PIPE 占用率, and emulate `AiCoreOccupancy.csv`); `PipeTrace.json` → **pipe trace**.
  2. Menu is **single-select** (times are inconsistent across traces). Show the toolbar control whenever the selector list is non-empty: ≥1 §11.14 catalog file, or the emulate native `core_*_tracing_report_*.json` trace, which the adapter exposes as the single **pipe trace** row. A one-element list keeps the control visible (its menu holds the one checked row); hide it when the selector list is empty (no §11.14 catalog embed and no emulate native trace) — a classic `trace.json` leaf renders a timeline but no menu row (item 4). Omit unmatched options (including design **stat** until a matched embed exists).
  3. Default selection prefers **pipeTrace** when present.
  4. Classic `trace.json` (ns) remains the legacy fallback when the catalog is empty — not a menu row. The emulate native trace **is** a menu row (the **pipe trace** kind); multiple native core reports merge into that one row.
  5. **统计分析** (`overviewSeries` from [`Sampling.json`](../../formats/compute/Sampling.json.md) / `sampling.json`) shows only while the active timeline is **pipeTrace**, or when the catalog is absent (legacy classic swimlane). Switching to **communication** / **occupancy** / **warpOccupy** hides the charts even when Sampling counters exist.
- **Specs:** [timeline-traces](../../../specs/core/timeline-traces.spec.md), [timeline](../../views/timeline.md), [overview-charts](../../views/overview-charts.md), [ReportToolbar](../../../src/ui/ReportToolbar/ReportToolbar.spec.md), [ProfilingReport](../../../src/ui/ProfilingReport/ProfilingReport.spec.md), [COLLECTION_SECTIONS](../../formats/compute/COLLECTION_SECTIONS.md)
- **Source:** `npu-compute性能优化` §11.14 多流水显示; design `1130/流水显示筛选`; follow-up on [#218](https://github.com/IdeFrontend/profiling-report/pull/218) (2026-11-19); single-file control revision on [#335](https://github.com/IdeFrontend/profiling-report/issues/335) (2026-12-03); producer Section/file rename inventory [#364](https://github.com/IdeFrontend/profiling-report/issues/364) (2026-12-09); emulate native trace revision on [#336](https://github.com/IdeFrontend/profiling-report/pull/336) (2026-12-10); occupancy basename `AicoreOccupancy.json` [#425](https://github.com/IdeFrontend/profiling-report/issues/425) (2026-12-17).

---

## DATA-57

- **Resolved:** 2026-11-17 (revised 2026-11-20 — generic CTEF counters + memory util collapse)
- **Was:** Product chat lock for [#208](https://github.com/IdeFrontend/profiling-report/issues/208) / [#209](https://github.com/IdeFrontend/profiling-report/issues/209) / [#206](https://github.com/IdeFrontend/profiling-report/issues/206) (no prior open-question row)
- **Question:** How should Trace `ph:C` counters (memory / unit / queue util and others) map into the viewer — OverviewCharts vs swim CounterTracks?
- **Decision:**
  1. **Surface:** Chrome Trace **`ph:C`** events become **swim CounterTrack leaves** (`SwimThread.counter`), not `reportModel.overviewSeries`. Compute 统计分析 stays **`Sampling.json` only** ([DATA-39](./DATA.md) / [DATA-32](./DATA.md)). Do not mirror Trace counters into overview.
  2. **Generic CTEF (Chrome hierarchy):** One CounterTrack **process** (Card) per pid (`process_name` when present). One **lane** per `ph:C` `name` (== `thread_name`). Numeric **`args` keys** are series on that lane: one leaf when N=1; a **folder** with `counterSeries` + child leaves (arg-key names) when N>1. Multi-series folders are **default-collapsed** (`metadata.defaultCollapsedIds`). No util-pipe whitelist, no memory/unit/queue-specific readers, no fraction→percent scaling.
  3. **Memory util:** Same multi-series path — `%` and `Using Bytes (KB)` are sibling series under `memory_utilization` (no KB-only leaf collapse). After the emulate hardware nest, a UB / L1 / L0* pipe whose only child is that folder hoists the series onto the pipe row. That pipe starts expanded under the first core and default-collapsed under every later core. Standalone Chrome Trace keeps the `memory_utilization` lane.
  4. **Points:** `t = ts ×` source-unit factor (emulate Trace µs→ns); `v` = that series’ arg value; optional `values` = full numeric-args snapshot for the hover tip. Same-`ts` multi-`C` → **keep last** per series. Per-series `yMax` = max sample; collapsed overlay uses shared max (auto-Y; [UI-61](./UI.md)). Skip pids with no numeric samples.
  5. **Paths:** `mergeCounterTracksFromTrace` runs for emulate packs **and** standalone `adaptChromeTrace` JSON so the same Trace bytes match Perfetto.
- **Specs:** [adapt-emulate](../../../specs/core/adapt-emulate.spec.md) PR-ASIM-015…018, [swimlane-model](../../../specs/core/swimlane-model.spec.md), [timeline](../../views/timeline.md), [emulate/FORMAT](../../formats/emulate/FORMAT.md), [ADAPTERS](../../formats/ADAPTERS.md), [UI-61](./UI.md)
- **Source:** Product answers 2026-11-17 (placement B; counter tracks not overview); revised 2026-11-20 to generic `ph:C` + memory util one-chart (PR #244 follow-up).
- **Amendment (2026-12-22):** emulate swimlanes drop the nested `memory_utilization` folder when it is the memory pipe's only child; the two series stay children of UB / L1 / L0*.
- **Note:** A parallel PR briefly used bare id DATA-57 for emulate Roofline; that claim was withdrawn. Roofline continues as open [DATA-58](../questions/DATA.md#data-58) / interim [DATA-57a](./interim/DATA.md#data-57a). This DATA-57 decision remains swim CounterTracks only.

---

## DATA-37 (was: Q11)

- **Resolved:** 2026-10-19 (revised 2026-11-27 — product Roofline object lives on `summary.jsonl`; revised 2026-12-24 — single-sided Op Type shows only that executor)
- **Question:** Which file, field, and formula feeds each element of the Roofline chart (axes, GM/L2 points, roofs, mix labels, tabs)?
- **Decision:**
  1. **Axes:** Prefer a `Roofline` category (`w`, `t`, `q`, `p_peak`, `b_peak`). `HardwareInfo.jsonl` wins when it has that line; otherwise the same object in `summary.jsonl`. Intensity `I = w / q` (Ops/Byte); performance `P = w / t` (ops/s → TOps/s via `/ 1e12`). Else GM from ArithmeticUtilization + Memory: `P = fops / timeUs / 1e6`, `I = fops / ((read+write KB) × 1024)` (a single-sided Op Type uses that executor; otherwise Vector preferred, Cube when Vector fops absent).
  2. **Roofs:** Multi-series AIV/AIC dtype roofs. Theoretical = `min(p_peak, b_peak × I / 1000)` with default `b_peak = 1600` GB/s. When JSON absent, `p_peak` from §11.8.1 formulas (cube/vector counts × frequency) or product example ceilings. A single-sided Op Type (`vector` / AIV / vec, or `cube` / AIC) shows only that executor's roofs and points. `AIC` matches that alias as its own token, so `AiCore` stays unrecognized. `MIX`, blank, or unrecognized Op Type keep both groups. The side comes from Op Type, not from HardwareInfo cube/vector counts. Sparse JSON still fills missing dtypes of the visible side. Unused-side JSON points do not hide a GM chart the visible side can still build. Op-mix labels follow the visible executor.
  3. **L2 measured point:** **Omit** (no L2 byte traffic field).
  4. **Op-mix:** Normalize non-zero Vector `aiv_vec_{fp32,fp16,int32,int16,misc}_ratio` (or Cube `aic_cube_*`) to %; dominant series colors the GM point. A single-sided Op Type uses that executor's ratios.
  5. **Tabs 内存单元 / 通路 / 搬运:** **Omit** (single chart; multi-series legend replaces tabs).
  6. **Capability:** Adapter derives `roofline` when points exist; host `capabilities` overrides wholesale.
- **Specs:** [roofline](../../views/roofline.md), [view-models](../../../specs/core/view-models.spec.md) PR-VM-009, [RooflinePanel.spec.md](../../../src/ui/StatsAside/RooflinePanel/RooflinePanel.spec.md), [FEATURE_MATRIX](../../ui/FEATURE_MATRIX.md)
- **Source:** Product npu-compute §11.8 + screenshot `docs/ui/source/930-legacy/v930/roofline-card-2026-10-15.png` (2026-10-15). Supersedes interim DATA-37a…f and aliases DATA-11…DATA-17.

---

## DATA-11 (was: HQ / Q11 axes)

- **Resolved:** 2026-10-19
- **Decision:** Axes are Ops/Byte × TOps/s (not pipe busy rates). See [DATA-37](./DATA.md#data-37-was-q11).
- **Specs:** [roofline](../../views/roofline.md)
- **Source:** Same as DATA-37. Former crop: `docs/context/visual/questions/data-11.png`.

---

## DATA-12 (was: HQ X Ops/Byte)

- **Resolved:** 2026-10-19
- **Decision:** `I = w / q` from the Roofline category (`HardwareInfo.jsonl`, else `summary.jsonl`), else GM `fops / bytes` — [DATA-37](./DATA.md#data-37-was-q11).
- **Specs:** [roofline](../../views/roofline.md)
- **Source:** Same as DATA-37. Former crop: `docs/context/visual/questions/data-12.png`.

---

## DATA-13 (was: HQ Y TOps/s)

- **Resolved:** 2026-10-19
- **Decision:** `P = w / t / 1e12` from the Roofline category (`HardwareInfo.jsonl`, else `summary.jsonl`), else GM `fops / timeUs / 1e6` — [DATA-37](./DATA.md#data-37-was-q11).
- **Specs:** [roofline](../../views/roofline.md)
- **Source:** Same as DATA-37. Former crop: `docs/context/visual/questions/data-13.png`.

---

## DATA-14 (was: HQ roof lines)

- **Resolved:** 2026-10-19
- **Decision:** Multi-series `min(p_peak, b_peak × I / 1000)`, default `b_peak = 1600` — [DATA-37](./DATA.md#data-37-was-q11).
- **Specs:** [roofline](../../views/roofline.md)
- **Source:** Same as DATA-37. Former crop: `docs/context/visual/questions/data-14.png`.

---

## DATA-15 (was: HQ L2 bytes)

- **Resolved:** 2026-10-19
- **Decision:** **Omit** the L2 measured point — [DATA-37](./DATA.md#data-37-was-q11).
- **Specs:** [roofline](../../views/roofline.md)
- **Source:** Same as DATA-37. Former crop: `docs/context/visual/questions/data-15.png`.

---

## DATA-16 (was: HQ mix labels)

- **Resolved:** 2026-10-19
- **Decision:** Normalize non-zero Vector/Cube dtype ratios to % — [DATA-37](./DATA.md#data-37-was-q11).
- **Specs:** [roofline](../../views/roofline.md)
- **Source:** Same as DATA-37. Former crop: `docs/context/visual/questions/data-16.png`.

---

## DATA-17 (was: HQ roofline tabs)

- **Resolved:** 2026-10-19
- **Decision:** **Omit** tabs; single multi-series chart — [DATA-37](./DATA.md#data-37-was-q11).
- **Specs:** [roofline](../../views/roofline.md)
- **Source:** Same as DATA-37. Former crop: `docs/context/visual/questions/data-17.png`.

---

## DATA-59

- **Resolved:** 2026-11-25
- **Was:** Product chat lock for CounterTrack gutter utilization bars (no prior open-question row)
- **Question:** What should the Card gutter **利用率** bar show for Trace `ph:C` CounterTracks (`memory_utilization`, `exec_queue_utilization`, …)? Average over the full time range? Hide chrome when no metric applies?
- **Decision:**
  1. **Ratio / percent series only.** A CounterTrack leaf contributes a utilization bar iff its series key is a utilization/percent quantity: name contains `%`, or matches `utilization` / `利用率`, **except** queue-depth / bytes keys (`queue`, `KB`, `bytes`) which are **not** utilization. Classify by the leaf `name` (arg key for multi-series children; `ph:C` name for N=1).
  2. **Aggregate.** Time-weighted mean of the step-after series over the full model span `[minTime, maxTime]` (hold each sample until the next; last sample holds to `maxTime`) — same window as [DATA-38](./DATA.md), not the zoomed viewport. Do **not** use a plain arithmetic mean of samples.
  3. **Scale.** `barWidth` / label use percent 0–100. When `yMax ≤ 1`, treat samples as 0–1 fractions and ×100; when `yMax > 1`, treat samples as already-percent (tip parity — no extra invent-scale). Label `` `${barWidth}%` ``; threshold red &lt; 50% and 50% midline apply (same as pipe util).
  4. **Absolute series.** Queue depth, `Using Bytes (KB)`, and other non-ratio counters get **no** gutter bar (omit `bar` — empty util slot). Do **not** invent peak/yMax-normalized fill under **利用率**. Peak stays on the chart (`yMax`) / hover tip.
  5. **Folders.** Multi-series counter folders (`counterSeries`) take the **mean of ratio children only**; absolute siblings stay bar-less. Folder with only absolute children → omit folder bar.
  6. **Availability.** Offer Card **utilization** iff at least one leaf under that Card yields a utilization value (interval event-coverage, or a ratio counter mean). Absolute-only counter Cards do **not** get utilization. **clockCycle** unchanged. Empty `availableGutterMetrics` → hide the Card metric selector ([UI-62](./UI.md)); never fake `0%` coverage bars on counter leaves.
  7. **Pipes unchanged.** Interval lanes keep event-coverage util ([DATA-38](./DATA.md)).
- **Specs:** [gutter-metrics](../../../specs/core/gutter-metrics.spec.md), [utilization](../../../specs/core/utilization.spec.md), [LaneGutter.spec.md](../../../src/ui/TimelineView/SwimlaneView/LaneGutter/LaneGutter.spec.md), [SwimlaneView.spec.md](../../../src/ui/TimelineView/SwimlaneView/SwimlaneView.spec.md), [DATA-57](./DATA.md), [UI-62](./UI.md)
- **Source:** Product chat 2026-11-25 (average util for ratio series; hide bar + selector when no metric).

---

## DATA-60

- **Resolved:** 2026-12-03
- **Was:** Product chat lock for [#180](https://github.com/IdeFrontend/profiling-report/issues/180) (no prior open-question row); previously Sept 30 **out-of-scope**
- **Question:** Is emulate AICore Utilization (MHTML §11.2.3.3 / guide §3) in scope, and which embeds / formulas fill it?
- **Decision:**
  1. **In scope** for the emulate viewer. Surface packet [aicore-utilization](../../views/aicore-utilization.md).
  2. **Meaning:** `AiCoreOccupancy` = first-to-last instruction interval per `(CoreId, CoreTypeId)`; gaps inside the span are included — **not** pipeline busy time. `aicore_utilization.json` `%` = component span ÷ overall first-to-last span (time **coverage**). Coverage may appear in the Core-lane tooltip; it does **not** set occupancy bar height ([UI-66](./UI.md)).
  3. **Source shape — one span per `(core, component)`.** JSON: **one** `ph:"X"` per `(pid/core, component)` (`ts`/`dur` + optional `args.utilization`). Duplicate JSON events last-win **per (core, component)**. CSV: **one** envelope (`min TickStart` / `max TickEnd`) per `(CoreId, CoreTypeId)` pair — do **not** envelope across CoreIds. Blank / non-integer `CoreId` rows are skipped. This is **not** a Trace `ph:C` multi-sample time series ([DATA-57](./DATA.md)). Gelu is single-core (`CoreId` 0) with three occupancy spans (AIC / AIV0 / AIV1).
  4. **Source priority:** prefer [`aicore_utilization.json`](../../formats/emulate/aicore_utilization.json.md) when present; else [`AiCoreOccupancy.csv`](../../formats/emulate/AiCoreOccupancy.csv.md) + [`CoreTypes.csv`](../../formats/emulate/CoreTypes.csv.md). CSV tick→µs via `KernelInfo.frequency_ghz` (`µs = ticks / (frequency_ghz × 1000)`); missing frequency → omit CSV path. Ignore misleading JSON `displayTimeUnit: "ns"` (µs axis; [DATA-46](./interim/DATA.md#data-46) class). JSON core identity: `ph:"M"` `process_name` for that `pid` (`"Core 0"` → `Core0`), else numeric `pid` or pid strings `Core 0` / `Core0`, else missing pid → `Core0`.
  5. **Labels:** AIC / AIV0 / AIV1 via `CoreTypes.csv` when present; else default map `CoreTypeId` `1`/`2`/`3` → those names (gelu). Omit occupancy chrome when neither embed yields usable rows ([DATA-30](./DATA.md)). Do not invent missing cores or components.
  6. **Not** Compute AICore summary cards; **not** Trace `ph:C` memory CounterTracks ([DATA-57](./DATA.md)); **not** a sibling **AICore utilization** Card.
- **Specs:** [aicore-utilization](../../views/aicore-utilization.md), [timeline](../../views/timeline.md), [emulate/FORMAT](../../formats/emulate/FORMAT.md), [ADAPTERS](../../formats/ADAPTERS.md), [UI-66](./UI.md)
- **Source:** Product 2026-12-03 (in scope; restore UI from [#180](https://github.com/IdeFrontend/profiling-report/issues/180) comments) + `profiling_report_guide.md` §3 + gelu fixture check.

---

## DATA-61

- **Resolved:** 2026-12-07
- **Was:** [#184](https://github.com/IdeFrontend/profiling-report/issues/184) (Emulate Cross-Instruction Bank Conflicts — data yes, UI no; no prior open-question row)
- **Question:** How should emulate Cross-Instruction UB bank conflicts (`UbBankConflictsCross` / `UBCrossInstructionBankConflicts`) appear in the viewer?
- **Decision:**
  1. **Surface:** Source | SASS metric column **Cross-Instruction Bank Conflicts** (`ubCrossInstructionBankConflicts`, `countBar`) on both panes — not a dedicated conflict view. Absolute conflict counts fill like Instructions Executed / Instruction Ticks (max-relative blue bar + numeric label; NULL unavailable; 0 stays blank).
  2. **Source fields:** `AsmMetrics.UBCrossInstructionBankConflicts` (by PC) and `SourceLineMetrics.UBCrossInstructionBankConflicts` (by FileId/LineNum). NULL → unavailable; numeric 0 stays 0 (same NULL/0 rule as [DATA-53](./DATA.md#data-53) MVP).
  3. **Presence:** Attach the column (and Navigate By id) only when at least one adapted asm or source metric row has a non-null value. Packs with the header absent or all cells empty omit the column.
  4. **Out of scope this slice:** `UbBankConflictsCross` detail rows (`ConflictInstrs` / `ConflictCount` / core ids) — no conflict-pair UI. Per-instruction scatter/gather `UBBankConflicts` and other richer AsmMetrics columns stay deferred ([DATA-53c](./interim/DATA.md#data-53c)).
  5. **Fixture:** Committed [`gelu.npu-rep`](../../../data/gelu.npu-rep) injects demo `AsmMetrics` (924 PCs from `ExecutedInstructions`) + `SourceFiles` / `SourceLines` / `SourceLineMetrics` (demo AscendC text + FileId/LineNum maps) + a small `UbBankConflictsCross` sample so playground / `PR-ASIM-009` can exercise both panes without a producer ELF pack. Sibling [`gelu_workspace.npu-rep`](../../../data/gelu_workspace.npu-rep) omits `SourceLines` (keeps `SourceFiles` + metrics/maps) so playground can exercise **Pick source workspace** against [`data/demo/gelu_custom.cpp`](../../../data/demo/gelu_custom.cpp) ([UI-64](./UI.md) / `PR-ASIM-009b`).
- **Specs:** [source](../../views/source.md), [source-correlation](../../../specs/core/source-correlation.spec.md), [adapt-emulate](../../../specs/core/adapt-emulate.spec.md), [AsmMetrics](../../formats/emulate/AsmMetrics.csv.md), [SourceLineMetrics](../../formats/emulate/SourceLineMetrics.csv.md), [UbBankConflictsCross](../../formats/emulate/UbBankConflictsCross.csv.md), [SourceView.spec.md](../../../src/ui/SourceView/SourceView.spec.md)
- **Source:** Product UI Spec on [#184](https://github.com/IdeFrontend/profiling-report/issues/184) (kirillp, 2026-11-06): per-instruction parameters → Source/Assembly column "Cross-Instruction Bank Conflicts".

## DATA-62

- **Resolved:** 2026-12-08
- **Was:** Product UI Spec comment on [#182](https://github.com/IdeFrontend/profiling-report/issues/182) (no prior open-question row; guide §10 🟡 “data without visualization”)
- **Question:** How does emulate SIMD Bank Conflicts (Scatter/Gather) reach the viewer — join `UBBankConflicts` / `SharedPatterns`, or another payload?
- **Decision:**
  1. **Delivery:** producer attaches `conflict_count` and `conflict_instructions` on the timeline event’s CTEF / `PipeTrace` (or merged tracing JSON) **`args`**. The swimlane adapter copies `args` through; no viewer join of [`UBBankConflicts.csv`](../../formats/emulate/UBBankConflicts.csv.md).
  2. **Analyzer tables** (`UBBankConflicts`, `SharedPatterns`, `UbRwAccesses`) stay catalog / producer inputs. Gelu often omits / empties `UBBankConflicts`. Playground / unit smoke uses the tiny non-LFS pack [`simd_bank_conflicts.npu-rep`](../../../data/simd_bank_conflicts.npu-rep) (five events with demo `conflict_*` args — see [`simd_bank_conflicts.README.md`](../../../data/simd_bank_conflicts.README.md)).
  3. **Not** a Source | SASS metric column in this slice (distinct from Cross-Instruction / [#184](https://github.com/IdeFrontend/profiling-report/issues/184), which lands as its own decision — do not reuse this id). Hint text that mentions bank conflicts stays on the performance-hints dock.
  4. **Hide:** missing keys → omit those parameter rows ([DATA-30](./DATA.md)); do not invent zeros.
- **Specs:** [event-details](../../views/event-details.md), [PipeTrace.json.md](../../formats/emulate/PipeTrace.json.md), [UBBankConflicts.csv.md](../../formats/emulate/UBBankConflicts.csv.md), [emulate/FORMAT](../../formats/emulate/FORMAT.md), [UI-67](./UI.md)
- **Source:** Product comment on [#182](https://github.com/IdeFrontend/profiling-report/issues/182#issuecomment-6686995061) (kirillp, 2026-11-06).

---

## DATA-63

- **Resolved:** 2026-12-08 (revised 2026-12-09 — CounterTrack surface)
- **Was:** Product direction on [#181](https://github.com/IdeFrontend/profiling-report/issues/181) Sub-Core Utilization (no prior open-question row)
- **Question:** Which embeds fill Sub-Core Utilization, and how are samples turned into swim chrome?
- **Decision:**
  1. **Primary embed:** [`UnitUtilization.csv`](../../formats/emulate/UnitUtilization.csv.md) (`Tick`, `Util`, `CoreId`, `CoreTypeId`) joined to [`CoreTypes.csv`](../../formats/emulate/CoreTypes.csv.md) for component labels (AIC / AIV0 / AIV1). When `CoreTypes.csv` is absent, use the same default map as occupancy: `CoreTypeId` `1`/`2`/`3` → AIC / AIV0 / AIV1. Unresolved `CoreTypeId` rows are skipped. One series per `(CoreId, CoreTypeId)`. Blank / non-integer `CoreId` rows are skipped. Samples from another CoreId never merge into a series.
  2. **Time base:** Tick → ns via [`KernelInfo.csv`](../../formats/emulate/KernelInfo.csv.md) `frequency_ghz` (`ns/tick = 1/freq`), else `exec_time_ns / exec_time_ticks`. Missing tick scale → omit Sub-Core charts ([DATA-30](./DATA.md)).
  3. **CounterTrack points:** Same-`Tick` multi-rows keep **last** `Util` **inside that `(CoreId, CoreTypeId)` series**. Each sample (including `Util === 0`) is a step point at `t = Tick × ns/tick`, `v = Util × 100` (fixed `yMax` 100). Blank `Tick`/`Util` cells are skipped (`Number('') === 0` trap). No stretch to swimlane `maxTime`; Chrome step-after holds the last sample.
  4. **Not overview:** Do not mirror UnitUtilization into `overviewSeries`.
  5. **Not** Trace X → `SwimEvent.utilization` / variable-height instruction bars (withdrawn with the CounterTrack surface — [UI-68](./UI.md)). **Not** a sibling **Sub-Core utilization** Card.
- **Specs:** [timeline](../../views/timeline.md), [adapt-emulate](../../../specs/core/adapt-emulate.spec.md) PR-ASIM-022, [UnitUtilization.csv.md](../../formats/emulate/UnitUtilization.csv.md), [UI-68](./UI.md)
- **Source:** Product comment on #181 (2026-11-06); revised 2026-12-09 to reuse CounterTrack paint (AICore / Trace util parity).

## DATA-64

- **Resolved:** 2026-12-08
- **Was:** [#183](https://github.com/IdeFrontend/profiling-report/issues/183) (Emulate SIMD Stall Sampling — data yes, UI no; no prior open-question row)
- **Question:** How should emulate SIMD Stall Sampling (`SIMDSamplingStats` / `SIMDStallsByAddr` / `SIMDStallReasonTypes` / `SIMDStallsByLine`) appear in the viewer?
- **Decision:**
  1. **Surface:** Source | SASS metric column **SIMD Stall Sampling** (`simdStallSampling`, `stackBar`) — Assembly pane is the primary Product surface ([#183](https://github.com/IdeFrontend/profiling-report/issues/183) comment); Source pane attaches the same column when `SIMDStallsByLine` (or `SourceLineMetrics.SIMDStallsJson`) has data.
  2. **Values:** cell total = sum of per-reason sample counts; `stallBreakdown` carries `{ metric, value, percent }` for the stacked bar and hover tip.
  3. **Join / precedence:** non-empty `SIMDStallsByAddr.StallsJson` (reason-name → count JSON) wins per PC; else aggregate `SIMDSamplingStats` ⟕ `ExecutedInstructions.SourceInstrAddr` (reason labels from `SIMDStallReasonTypes`, else the reason id string). `AsmMetrics.SIMDStallsJson` fills remaining PCs. Source lines: `SIMDStallsByLine.StallsJson`, else `SourceLineMetrics.SIMDStallsJson`. Empty `{}` / missing → no sample for that key.
  4. **Presence:** attach the column (and Navigate By id) only when at least one asm or source row has a positive total. Omit otherwise ([DATA-30](./DATA.md)).
  5. **Out of scope this slice:** timeline overlay / dedicated stall view; inventing compute-style `samplingStall` from empty packs.
  6. **Fixture:** [`gelu.npu-rep`](../../../data/gelu.npu-rep) ships multi-reason `SIMDStallsByAddr.StallsJson` (totals from producer `SIMDSamplingStats`) + `SIMDStallReasonTypes` so playground stack bars paint.
- **Specs:** [source](../../views/source.md), [source-correlation](../../../specs/core/source-correlation.spec.md), [adapt-emulate](../../../specs/core/adapt-emulate.spec.md), [SIMDStallsByAddr](../../formats/emulate/SIMDStallsByAddr.csv.md), [SIMDSamplingStats](../../formats/emulate/SIMDSamplingStats.csv.md), [SIMDStallReasonTypes](../../formats/emulate/SIMDStallReasonTypes.csv.md), [SIMDStallsByLine](../../formats/emulate/SIMDStallsByLine.csv.md), [SourceView.spec.md](../../../src/ui/SourceView/SourceView.spec.md), [UI-69](./UI.md)
- **Source:** Product UI Spec on [#183](https://github.com/IdeFrontend/profiling-report/issues/183#issuecomment-6687242557) (kirillp, 2026-11-06): Assembly column with multi-color horizontal bars per stall reason + hover tip.

## DATA-65

- **Resolved:** 2026-12-11 (re-resolved for issue [#384](https://github.com/IdeFrontend/profiling-report/issues/384); supersedes the 2026-12-02 Roofline → Throughput tab lock from issue [#328](https://github.com/IdeFrontend/profiling-report/issues/328))
- **Question:** Where do the **Speed Of Light (SOL)** metrics come from, how are they read, and where is the SOL card surfaced?
- **Decision:**
  1. **Source.** SOL is the producer's `SpeedOfLightData` table, packed as `SpeedOfLightData.csv` when non-empty. Only the simulator (npu_emulate, the `emulate` profile) produces it; npu-compute (device) reports never carry it. The producer calculates the three metrics independently; the viewer **must not derive them** from Roofline, `PipeUtilization`, `Memory`, or bandwidth rows. Contract: npu-simulator [`sol_data_format.md`](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/docs/sol_data_format.md).
  2. **Table.** `SolType` (`CUBE` / `VECTOR` / `MEMORY`) identifies the metric; `SolThroughput` (`REAL`) is its percentage of the corresponding hardware peak. Each metric appears at most once, and a metric that could not be computed has **no row** (it is never written as 0). A real 0 is valid data; `NA`, blank, and non-numeric cells are absent; a negative throughput is invalid telemetry and is skipped.
  3. **View-model.** `reportModel.speedOfLight.bars` carries one row per present metric in **Cube / Vector / Memory** order as `{ id, ratio }`, where `ratio = SolThroughput / 100` (a raw fraction that may exceed 1). The adapter does not clamp; no usable row → no model.
  4. **Placement.** The SOL card is its **own** stacked section (title `光速（SOL）[%]` zh-CN / `Speed Of Light (SOL) [%]` en) in `StatsAside`, directly after **Roofline 性能模型** / **Roofline performance model**. It is **not** a Roofline tab and never lives inside the Roofline performance model. The section mounts whenever `speedOfLight.bars` is non-empty; there is no capability gate and no dependency on `roofline.points`.
  5. **Scope and gating.** Only the `emulate` profile reads the CSV from the open operator's leaf; there are no block rows, so the block selector never rewrites SOL. For **npu-compute** the section is always hidden: `adaptPayloads` never reads `SpeedOfLightData.csv`, never derives bars from any device metric, and never emits the carrier (no placeholder card). When `AnalysisState.csv` is packed, the latest `speed_of_light` entry must have `AnalysisPassed = 1` — a failed entry must not render rows left from an earlier snapshot; an absent `AnalysisState` still adapts.
  6. **Labels.** Bar and axis labels are **integer percents** (`50%`, `0%`, `100%`) per the 1130 design — an explicit exception to [PR-STATS-060](../../../src/ui/StatsAside/StatsAside.spec.md); the tooltip keeps the aside's two-decimal format for the **raw** value (e.g. `150.00%`), and only the painted width / integer label clamp to 0–100%.
  7. **Localization.** zh-CN shows the **光速（SOL）[%]** title and **Cube / Vector / 内存** rows; en keeps **Speed Of Light (SOL) [%]** and **Cube / Vector / Memory**. `Cube` / `Vector` stay English in both locales.
- **Specs:** [speed-of-light](../../views/speed-of-light.md), [view-models](../../../specs/core/view-models.spec.md) PR-VM-030 / PR-VM-030b / PR-VM-030c, [adapt-emulate](../../../specs/core/adapt-emulate.spec.md) PR-ASIM-024, [SpeedOfLightPanel.spec.md](../../../src/ui/StatsAside/SpeedOfLightPanel/SpeedOfLightPanel.spec.md) PR-SOL-001 / PR-SOL-002 / PR-SOL-003, [StatsAside.spec.md](../../../src/ui/StatsAside/StatsAside.spec.md) PR-STATS-071, [SpeedOfLightData.csv](../../formats/emulate/SpeedOfLightData.csv.md), [COMPONENTS](../../architecture/COMPONENTS.md)
- **Source:** Issue [#384](https://github.com/IdeFrontend/profiling-report/issues/384) (npu-emulate team) against the npu-simulator SOL data contract; supersedes the 2026-12-02 product lock for the 1130 Roofline → Throughput tab (issue [#328](https://github.com/IdeFrontend/profiling-report/issues/328)).

## DATA-68

- **Resolved:** 2026-12-09 (registry id assigned 2026-12-16 — board [#366](https://github.com/IdeFrontend/profiling-report/issues/366) originally asked this as DATA-65, which `master` already owns for Speed Of Light)
- **Was:** board [#366](https://github.com/IdeFrontend/profiling-report/issues/366) (no prior open-question row)
- **Question:** What are the authoritative `summary.db` table name(s) and columns for Section **SourceCounter**, and how do they join Source / SASS (PC key)?
- **Decision:**
  1. **Table:** Section **SourceCounter** writes one SQLite table in [`summary.db`](../../formats/compute/summary.db.md). Prefer name **`source_counter`**; also accept **`SourceCounter`** (same dual-spelling pattern as `pc_sampling` / `PcSampling`). Distinct from PC-sampling stall tables; both may coexist in one DB.
  2. **Join key:** column **`address`** (integer PC; also accept `Address`). Normalize to hex `pcOffset` the same way as `PcSampling.address` for joins to [`objdump.txt`](../../formats/compute/objdump.txt.md) / symbolizer.
  3. **Producer `CREATE TABLE` → Source | SASS metrics.** Authoritative columns are the producer SQLite schema (`address`, `avg_cache_lines_num`, `avg_cache_line_utilization`, `ub_bank_conflict`, `instructions_executed`, `active_threads`). Issue [#366](https://github.com/IdeFrontend/profiling-report/issues/366) named SIMT GM Pattern and SIMT/SIMD VF UB Bank conflicts; those map onto this table, they are not extra columns:

     | Producer column | Issue #366 name | Fills |
     |---|---|---|
     | `instructions_executed` | instruction execution count | Instructions Executed |
     | `active_threads` | SIMT active thread count | SIMT active thread count |
     | `avg_cache_lines_num` | SIMT GM Pattern | Cache line count (GM Pattern) |
     | `avg_cache_line_utilization` | SIMT GM Pattern | Cache line Utilization (%) |
     | `ub_bank_conflict` | SIMT/SIMD VF UB Bank conflicts | UB bank conflict count (one column; producer does not split SIMT vs SIMD VF). Distinct from emulate Cross-Instruction ([DATA-61](./DATA.md#data-61)) |

     Instruction time, instruction type, and live register are **not** SourceCounter columns; they stay on objdump / SASS / other Source fields.

  4. **Stalls / warp occupancy stay elsewhere:** Sampling Stall = sum of `pc_sampling` / `PcSampling` counters. Warp occupancy remains on the SIMT Occupancy / hibit path, not this table. Open [DATA-55](../questions/DATA.md) stays `partial` for warp occupancy / branch efficiency / register status / fixtures.
  5. **Reader spelling:** match columns case-insensitively after normalizing spaces / dots / underscores; do not invent alternate `CREATE TABLE` names beyond the dual table title above. `readPcSamplingDb` maps named columns to their own Source | SASS metrics and, when `PcSampling` also has rows, merges by PC. Leftover unknown numerics are ignored — they are not stall reasons. Sampling Stall stays the sum of `pc_sampling` / `PcSampling` counters.
- **Specs:** [`summary.db.md`](../../formats/compute/summary.db.md), [source](../../views/source.md), [source-correlation](../../../specs/core/source-correlation.spec.md), [VIEW_DATA_REQUIREMENTS §15](../../formats/VIEW_DATA_REQUIREMENTS.md), [COLLECTION_SECTIONS](../../formats/compute/COLLECTION_SECTIONS.md)
- **Source:** npu-compute SourceCounter SQLite writer (`CREATE TABLE SourceCounter…`); [#366](https://github.com/IdeFrontend/profiling-report/issues/366).

## DATA-66

- **Resolved:** 2026-12-16
- **Was:** [docs/context/questions/DATA.md](../questions/DATA.md) DATA-66; board [#367](https://github.com/IdeFrontend/profiling-report/issues/367)
- **Question:** What is the producer **单位映射表** (unit mapping table) inside `summary.db` — name, columns — and which UI surface consumes it?
- **Decision:**
  1. **Table:** `FieldUnitMap`. Created when at least one CSV with data records is imported into [`summary.db`](../../formats/compute/summary.db.md). SourceCounter also inserts its column units into this table.
  2. **Schema:** `field_name TEXT PRIMARY KEY`, `unit TEXT` (`NULL` when the column has no unit). CSV headers such as `time(us)` are split: the SQLite metric column is `time`, and `FieldUnitMap` stores `field_name='time'`, `unit='us'`. A unit conflict across CSVs (same field, different unit) keeps the first successful table and skips the conflicting CSV.
  3. **Consuming surface:** **none as a dedicated UI.** This is adapter metadata so a `summary.db` CSV-mirror reader can reconstitute unit-suffixed keys (`time` + `us` → `time(us)`). It is not Source, memory topology (`EDGE_MAP`), or timeline chrome.
  4. **Viewer today** still prefers the packed CSVs ([SCHEMA.md](../../formats/compute/SCHEMA.md)); `FieldUnitMap` stays unused until a CSV-mirror DB path exists. Relationship: shared by CSV-producing Sections, PmSampling, and SourceCounter in the same embed.
- **Specs:** [`summary.db.md`](../../formats/compute/summary.db.md), [COLLECTION_SECTIONS](../../formats/compute/COLLECTION_SECTIONS.md), [compute SCHEMA](../../formats/compute/SCHEMA.md)
- **Source:** [#367](https://github.com/IdeFrontend/profiling-report/issues/367#issuecomment-7616840744) (wk8123, 2026-12-11) pointing at producer `summary_db.md`; npu-compute `FieldUnitMap` writer / sqlite finalizer tests.

## DATA-67

- **Resolved:** 2026-12-16 (registry id — board [#365](https://github.com/IdeFrontend/profiling-report/issues/365) originally asked this as DATA-64, which `master` already owns for emulate SIMD Stall Sampling)
- **Was:** [docs/context/questions/DATA.md](../questions/DATA.md) DATA-64 (colliding id, retired); board [#365](https://github.com/IdeFrontend/profiling-report/issues/365)
- **Question:** What is the exact record shape of producer `app_communication_summary.jsonl`, and how should the viewer consume it?
- **Decision:**
  1. **Embed:** [`app_communication_summary.jsonl`](../../formats/compute/app_communication_summary.jsonl.md) — one JSON object per line. Communication Section, application replay, **no Set**. Also accept the legacy basename `app_summary.jsonl` if a pack still ships it.
  2. **Records.** Two categories:
     - **`DeviceCommunicationSummary`** — one row per device. `Scope` is `"Device"`; `Device Id` is a non-negative integer.
     - **`AppCommunicationSummary`** — optional whole-run row. `Scope` is `"All Devices"`; `Device Id` is `"All"`; may carry `Status` (e.g. `"complete"`).
  3. **Duration fields** (all microseconds; numeric or `"NA"` when the interval is unavailable — an overlap that depends on a missing interval is also `"NA"`):
     | Field | Meaning |
     |---|---|
     | `Compute Duration(us)` | Length of compute intervals on the fusion tracks |
     | `Communication Duration(us)` | Length of communication intervals |
     | `Overlap Duration(us)` | Length of their intersection |
  4. **UI.** Feed the **existing** 整体耗时 duration-breakdown bar ([UI-32](./UI.md) / [UI-33](./UI.md)) — not new summary cards. Display stays **ms** with 2 decimals (screenshot on [#365](https://github.com/IdeFrontend/profiling-report/issues/365#issuecomment-7616741383)). Map `Communication Duration(us)` → 通信, `Overlap Duration(us)` → 通算重叠 (tooltip). `Compute Duration(us)` is the fusion-track envelope, **not** the 计算 bar segment — 计算 stays the remainder of the displayed task duration (parser below). This jsonl has **no** 头开销 field; `OpInfoSummary.compute_overhead_time` remains the 头开销 source when present, else 0 when the jsonl supplies 通信. Reports have no Device Id: prefer the All Devices row unless that row is all-zero while a Device row has a collected duration; else the first Device row. `NA` / missing bar sources omit the breakdown ([DATA-30](./DATA.md)).
  5. **Parser** overlays communication / overlap onto the existing 整体耗时 bar (`readAppCommunicationSummary` / PR-VM-026b). Jsonl `Compute Duration(us)` is the fusion-track envelope and is **not** the 计算 segment — 计算 stays the remainder of the displayed task duration so the three bar parts sum to the card total. Distinct from per-op `OpInfoSummary` `communication_time` / overlap in [`summary.jsonl`](../../formats/compute/summary.jsonl.md). Reports have no Device Id: prefer the All Devices row unless it is all-zero while a Device row has a collected duration; else the first Device row.
- **Specs:** [`app_communication_summary.jsonl.md`](../../formats/compute/app_communication_summary.jsonl.md), [report-summary](../../views/report-summary.md), [COLLECTION_SECTIONS](../../formats/compute/COLLECTION_SECTIONS.md), [view-models](../../../specs/core/view-models.spec.md), [UI-32](./UI.md)
- **Source:** [#365](https://github.com/IdeFrontend/profiling-report/issues/365#issuecomment-7616655180) (wk8123, 2026-12-11) producer `app_communication_summary.md`; duration-bar screenshot on the same issue; npu-compute Communication artifact tests.

## DATA-69

- **Resolved:** 2026-12-24
- **Was:** [docs/context/questions/DATA.md](../questions/DATA.md) DATA-69
- **Question:** When `SourceLineMetrics` carries `VfCallRetired`, `VfCallFrontendBound`, `VfCallBackendVecBound`, and `VfCallBackendAsuBound`, does `NULL` mean the line stays blank?
- **Decision:** When those four columns are present, `NULL` means no per-line raw VF-call counts are available for that line. It is not a numerical zero and is not filled from `VfPMUSynthViewPerSubcore`. The producer writes a `VfPMUSourceLineMetrics` row only for a line with at least one positive raw count; every other line, including SIMD body lines and SIMT lines, is `NULL`. The shared `syn_c_*` values are normalized per-subcore fractions, so they are not mixed with the raw integer counts. The viewer shows only that line's own positive values and leaves `NULL` blank. The shared mix stays the source only for a pack that omits the four columns ([UI-73](./UI.md)).
- **Specs:** [source-correlation](../../../specs/core/source-correlation.spec.md) PR-SRC-026, [source](../../views/source.md), [SourceLineMetrics.csv](../../formats/emulate/SourceLineMetrics.csv.md)
- **Source:** Producer answers on [asc-vscode-draft#16](https://github.com/IdeFrontend/asc-vscode-draft/issues/16) (npu-simulator PR #167, `bd8d0e9`, 2026-12-24); user confirmation to store them as final decisions.

## DATA-70

- **Resolved:** 2026-12-24
- **Was:** [docs/context/questions/DATA.md](../questions/DATA.md) DATA-70
- **Question:** Are the integer `VfCall*` values Vector L1 slot counts, and may a consumer rescale them before display?
- **Decision:** `VfCallRetired`, `VfCallFrontendBound`, `VfCallBackendVecBound`, and `VfCallBackendAsuBound` are raw integer Vector L1 issue-slot counts (cycles × `IDU_WIDTH`, where `IDU_WIDTH = 6`). They are computed from raw per-VF PMU deltas, with no rounding step. They are additive raw slot counts, not percentages or normalized fractions. A consumer may rescale them for display, for example as percentages of the four-value sum on a line. This viewer shows the exported numbers as raw counts and does not rescale them. An integer prints as an integer. The hover title is `总指令数：` in zh-CN and `Total Instructions Count:` in `en` ([UI-73](./UI.md)).
- **Specs:** [source-correlation](../../../specs/core/source-correlation.spec.md) PR-SRC-026, [SourceView.spec.md](../../../src/ui/SourceView/SourceView.spec.md) PR-SOURCE-051, [SourceLineMetrics.csv](../../formats/emulate/SourceLineMetrics.csv.md)
- **Source:** Producer answers on [asc-vscode-draft#16](https://github.com/IdeFrontend/asc-vscode-draft/issues/16) (npu-simulator PR #167, `bd8d0e9`, 2026-12-24); user confirmation to store them as final decisions.

## DATA-71

- **Resolved:** 2026-12-24
- **Was:** [docs/context/questions/DATA.md](../questions/DATA.md) DATA-71
- **Question:** Should a SIMT-only source line with `NULL` `VfCall*` stay blank?
- **Decision:** Yes. Current PMU data maps only SIMD `VF`/`VFI` calls. `VF_SIMT` is not linked in `VfPMUExecInstructions` and has no per-line PMU values. The producer does not attribute PMU counts to body instructions, so a SIMT-only line stays `NULL` even when its executed instructions have a non-zero VF or SIMT class. When the four columns are present, the viewer leaves that line blank.
- **Specs:** [source-correlation](../../../specs/core/source-correlation.spec.md) PR-SRC-026, [source](../../views/source.md)
- **Source:** Producer answers on [asc-vscode-draft#16](https://github.com/IdeFrontend/asc-vscode-draft/issues/16) (npu-simulator PR #167, `bd8d0e9`, 2026-12-24); user confirmation to store them as final decisions.

## DATA-72

- **Resolved:** 2026-12-24
- **Was:** [docs/context/questions/DATA.md](../questions/DATA.md) DATA-72
- **Question:** Which VF-class instructions receive VFCALL counts?
- **Decision:** No VF-class body, setup, or epilogue instruction receives VFCALL counts. The producer attaches the four raw counts only to the source line of the executed `VF`/`VFI` call instruction, through `VfPMUExecInstructions.ExecInstrId` → `ExecutedInstructions.SourceInstrAddr` → `SourceInstructions.DebugInfoId` → `DebugInfo.(SourceFileId, DebugInfoLineNum)`. A call with no debug location contributes no row. The earlier `kernel.asc:46` `RV_SMOVI` attribution came from the previous tick-weight body split and is no longer produced. The viewer shows each exported positive `VfCall*` row on its line. It does not drop a row by instruction name and does not require the line to contain a VF-class body instruction. The call-site line is usually scalar code.
- **Specs:** [source-correlation](../../../specs/core/source-correlation.spec.md) PR-SRC-026, [SourceLineMetrics.csv](../../formats/emulate/SourceLineMetrics.csv.md)
- **Source:** Producer answers on [asc-vscode-draft#16](https://github.com/IdeFrontend/asc-vscode-draft/issues/16) (npu-simulator PR #167, `bd8d0e9`, 2026-12-24); sample `prof-ui-testing-sample_2026-12-24.npu-rep` places the only populated row on `kernel_operator_vec_binary_scalar_impl.h` line 51; user confirmation to store them as final decisions.

## DATA-73

- **Resolved:** 2026-12-24
- **Was:** [docs/context/questions/DATA.md](../questions/DATA.md) DATA-73
- **Question:** Must the per-line VFCALL integers reconstruct the call totals, and is an all-zero line omitted or stored as zeros?
- **Decision:** There is no tick-weight split and no per-line rounding. Each `VfCall*` value is the exact sum of integer raw per-VF counts for the mapped `VF`/`VFI` calls on that line. Summing the per-line values reconstructs the raw counts of every mapped call that has a debug location. A line is written only when at least one of the four values is positive. A line whose four values would all be zero is omitted and is therefore `NULL`, never stored as four zeros. The viewer displays the exported integers, does not re-round or redistribute them, and keeps a missing or zero total blank.
- **Specs:** [source-correlation](../../../specs/core/source-correlation.spec.md) PR-SRC-026, [SourceView.spec.md](../../../src/ui/SourceView/SourceView.spec.md) PR-SOURCE-051
- **Source:** Producer answers on [asc-vscode-draft#16](https://github.com/IdeFrontend/asc-vscode-draft/issues/16) (npu-simulator PR #167, `bd8d0e9`, 2026-12-24); user confirmation to store them as final decisions.

## DATA-74

- **Resolved:** 2026-12-24
- **Was:** [docs/context/questions/DATA.md](../questions/DATA.md) DATA-74
- **Question:** Are the four `SourceLineMetrics` `VfCall*` integers sums over cores and calls for that `(FileId, LineNum)`?
- **Decision:** Yes. Each `(FileId, LineNum)` value is the sum over all cores and subcores and over all mapped `VF`/`VFI` executions whose call instruction maps to that source line. The values are not averaged, normalized, or divided by core count. `SourceLineMetrics` has no per-core dimension. A per-core split has to come from separate per-execution or per-core tables. The viewer uses the exported per-line numbers as the line values and does not average or rescale them.
- **Specs:** [source-correlation](../../../specs/core/source-correlation.spec.md) PR-SRC-026, [SourceLineMetrics.csv](../../formats/emulate/SourceLineMetrics.csv.md)
- **Source:** Producer answers on [asc-vscode-draft#16](https://github.com/IdeFrontend/asc-vscode-draft/issues/16) (npu-simulator PR #167, `bd8d0e9`, 2026-12-24); user confirmation to store them as final decisions.
