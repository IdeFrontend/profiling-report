# UI decisions

Product-final answers to **UI** questions (presentation / UX) that have left the open list. Each entry keeps the **same bare id** as its question in [questions/](../questions/), plus a `Was` reference to the pre-merge id.

Normative truth lives in the owning **specs** (linked per entry); this log is the traceability record, not the source of truth.

Format and statuses: [README.md](README.md).

---

## UI-30 (was: HQ 30)

- **Resolved:** 2026-08-31
- **Question:** Must every report include `HardwareInfo.jsonl`?
- **Decision:** **Yes** — every report is expected to include `HardwareInfo.jsonl`. If absent, **更多** still opens and shows **缺少 hardware info**.
- **Specs:** [hardware-details](../../views/hardware-details.md#section-fields), [report-summary](../../views/report-summary.md)
- **Source:** Product answer doc (2026-08-31); implemented in `StatsAside.vue`.

---

## UI-31 (was: HQ 31)

- **Resolved:** 2026-08-31
- **Question:** If `HardwareInfo.jsonl` is missing, what happens to **更多** / 硬件信息详情?
- **Decision:** Do **not** hide **更多**. Open overlay and show **缺少 hardware info**.
- **Specs:** [hardware-details](../../views/hardware-details.md#section-fields), [report-summary](../../views/report-summary.md)
- **Source:** Product answer doc (2026-08-31); implemented in `StatsAside.vue`.

---

## UI-32 (was: HQ 32)

- **Resolved:** 2026-09-04 (updated 2026-10-26; first answered 2026-09-01)
- **Question:** The duration bar — decoration or a real percent? Of what?
- **Decision:** **Bar:** when `summary.durationBreakdown` is present, show a **3-segment composition** (头开销 / 计算 / 通信) sized by those times’ share of their sum, with legend + hover list (**计算时间 / 通信时间 / 通算重叠时间 / 头开销时间** only — no 迭代/核). Value row shows the duration alone (no Blocks secondary) while the bar is shown. When breakdown is absent: **no bar**; value-row secondary = `{blockDim} Blocks / {coreCount} 核` (DATA-1), else `{blockDim} Blocks`, else `opName`. Sources: [DATA-33](DATA.md) — `OpInfoSummary.communication_time` / `compute_overhead_time` / `compute_communication_overlap_time`; 计算时间 is the remainder of `Task Duration(us)`.
- **Specs:** [report-summary](../../views/report-summary.md), [StatsAside](../../../src/ui/StatsAside/StatsAside.spec.md), [view-models](../../../specs/core/view-models.spec.md)
- **Source:** NPU-Compute.md (2026-09-04) for Blocks secondary fallback; 2026-10-21 Product mock for the bar; npu-compute PDF `OpInfoSummary` (2026-10-23) for the field names.

---

## UI-33 (was: HQ 33)

- **Resolved:** 2026-08-31
- **Question:** Compute card — one number, or two columns (aic | aiv)?
- **Decision:** **Separate columns** (cube \| vector), same dual-column pattern as bandwidth. Sketch labels **Cube \| Vector** (adapter sides `aic`/`aiv`).
- **Specs:** [report-summary](../../views/report-summary.md#data-33h), [decisions/interim/](interim/) `DATA-33h`
- **Source:** Product answer doc (2026-08-31); implemented in `StatsAside.vue`.

---

## UI-34 (was: HQ 34)

- **Resolved:** 2026-08-31
- **Question:** If measured I/O is small (e.g. `15.8 GB/s`), show **GB/s** or **TB/s**?
- **Decision:** Always **GB/s** (not TB/s).
- **Specs:** [report-summary](../../views/report-summary.md#data-8-bandwidth), [decisions/DATA.md](DATA.md) `DATA-8`
- **Source:** Product answer doc (2026-08-31); implemented via `formatGBs()` in `StatsAside.vue`.

---

## UI-35 (was: HQ 35)

- **Resolved:** 2026-08-31
- **Question:** Right-click on the memory diagram — extra details? Which fields?
- **Decision:** **Yes.** Show full CSV tables: **Memory**, **L2Cache**, **MemoryUB**, **MemoryL0** (block-scoped).
- **Specs:** [memory-topology](../../views/memory-topology.md#memory-load-details), [MemoryTopologyPanel](../../../src/ui/StatsAside/MemoryTopologyPanel/MemoryTopologyPanel.spec.md) (PR-MEMTOP-008), [StatsAside](../../../src/ui/StatsAside/StatsAside.spec.md) (PR-STATS-017b)
- **Source:** Product answer doc (2026-08-31).

---

## UI-36 (was: HQ 36)

- **Resolved:** 2026-09-04
- **Question:** Some labels are **KB**, some **GB/s**. Keep both, or convert to one unit?
- **Decision:** Keep **GB/s** on bandwidth arrows; L0C datas (`L0C_to_L1_datas(KB)` etc.) keep KB.
- **Specs:** [npu-rep](../../../specs/core/npu-rep.spec.md)
- **Source:** NPU-Compute.md (2026-09-04).

---

## UI-38 (was: Q12)

- **Resolved:** 2026-07-31 (updated 2026-09-10; CSV-path caveat 2026-09-14)
- **Question:** Memory topology rendering?
- **Decision:** Static SVG + data-driven edge labels. The chrome's `MTE1`/`MTE2`/`MTE3` blocks get **no** diagram value plate — the export gives them none — so the adapter models them as nodes and their utilizations stay reachable through `PipeUtilization.csv` in the memory 详情 **CSV field list** (CSV-only reports without memory summary categories — [PR-STATS-035](../../../src/ui/StatsAside/StatsAside.spec.md)). Product `.npu-rep` reports with memory `summaryCategories` list those categories instead; their MTE ratios stay under **计算 详情** → `PipeUtilization`. Values too wide for their slot are scaled down rather than overlapping the chrome.
- **Specs:** [VIEW_DATA_REQUIREMENTS](../../formats/VIEW_DATA_REQUIREMENTS.md), [MemoryTopologyPanel](../../../src/ui/StatsAside/MemoryTopologyPanel/MemoryTopologyPanel.spec.md), [StatsAside](../../../src/ui/StatsAside/StatsAside.spec.md), [view-models](../../../specs/core/view-models.spec.md)
- **Source:** Design sketch `v930/report-stats-scrolled` (no MTE value plates); Product answer 2026-09-10 — keep the diagram exactly as designed and surface the ratios in 内存 详情, scoped to the CSV field-list path already codified in PR-STATS-035 (summary-category reports keep MTE under 计算 详情).

---

## UI-39 (was: Q13)

- **Resolved:** 2026-07-31
- **Question:** Color / category legend?
- **Decision:** Sketch colors are normative — [COLOR_TOKENS](../../ui/COLOR_TOKENS.md).
- **Specs:** [COLOR_TOKENS](../../ui/COLOR_TOKENS.md)

---

## UI-41 (was: Q19)

- **Resolved:** 2026-09-03
- **Question:** Gesture parity?
- **Decision:** W/S/A/D zoom/pan (cursor-anchored zoom, 30 px pan) + Ctrl+left-drag pan + trackpad pinch zoom / two-finger horizontal pan (native `wheel`: `ctrlKey` zoom; `|deltaX| > |deltaY|` pan) + 快捷键说明 shortcut-help popover with PyPTO glyphs including trackpad stand-ins. Search Enter/prev-next jump deferred to a separate branch.
- **Specs:** [INTERACTIONS](../../ui/INTERACTIONS.md), [view-state.spec.md](../../../specs/core/view-state.spec.md), [ReportToolbar.spec.md](../../../src/ui/ReportToolbar/ReportToolbar.spec.md)
- **Source:** Product acceptance of packaging suggestion; PR [#75](https://github.com/IdeFrontend/profiling-report/pull/75).

---

## UI-42 (was: Q22)

- **Resolved:** 2026-08-25
- **Question:** Measure mode — recompute the right panel / other views?
- **Decision:** Measure mode does **not** recompute the right panel / other views (local overlay only).
- **Specs:** [INTERACTIONS](../../ui/INTERACTIONS.md), [UX_SPEC](../../ui/UX_SPEC.md), [VIEW_DATA_REQUIREMENTS](../../formats/VIEW_DATA_REQUIREMENTS.md)

---

## UI-43 (was: HQ 37)

- **Resolved:** 2026-09-23
- **Was:** filter only (2026-09-11, PR [#106](https://github.com/IdeFrontend/profiling-report/pull/106)) — superseded. Prior: filter + highlight (2026-08-28, PR [#52](https://github.com/IdeFrontend/profiling-report/pull/52)).
- **Question:** CSV 详情 search — filter only, or filter + highlight?
- **Decision:** **Filter + highlight**: search hides rows whose headers/keys do not contain the query and paints the matching substring as a navy chip (fill `#1d283c`, text `#688aec`, weight `600`, pad `0`). Same rule on the compute and memory overlays (CSV block path and All-scope `summary.jsonl` category list).
- **Specs:** [CsvFieldListPanel.spec.md](../../../src/ui/StatsAside/CsvFieldListPanel/CsvFieldListPanel.spec.md) (`PR-CSV-003`), [SummaryCategoryList.spec.md](../../../src/ui/StatsAside/SummaryCategoryList/SummaryCategoryList.spec.md) (`PR-SUMM-002`), [UX_SPEC](../../ui/UX_SPEC.md), [FEATURE_MATRIX](../../ui/FEATURE_MATRIX.md), [UI_OVERVIEW](../../ui/UI_OVERVIEW.md)
- **Source:** Product request to restore match chips (2026-09-23), reversing the 2026-09-11 filter-only answer to Q37.

---

## UI-37 (was: Q10)

- **Resolved:** 2026-09-10; **Amended:** 2026-10-16, 2026-10-21, 2026-11-13
- **Was:** Secondary tabs **源码 / 详情 / 缓存** stay in chrome but are **disabled**; only **时间线** is active (2026-09-10).
- **Question:** Source / Details / Cache tabs?
- **Decision:** **源码** is shown only when the loaded report has a real Source correlation model (`mock !== true`). Packs without those embeds omit `sourceCorrelation` and `'sourceTab'`, and the 源码 control is absent. **概览** (Overview) is shown beside **时间线** / **源码** only when the pack carries operator rows (`OpBasicInfo.csv` or the `OpInfoSummary` fallback); Chrome Trace and empty packs have no 概览 tab. Selecting 概览 needs nothing from the host. Loading a new source while 概览 is active falls back to **时间线** when the new pack has no operator rows. 执行优化 (execute optimization) emits `optimize` with `{ opName: string }` from the highlighted row's `OpName`. **详情** (Details) and **缓存** (Cache) are **not** in the chrome. OP算子 remains brand / multi-op selector, not a mode tab. A host may still pass `'sourceTab'` plus a non-mock `reportModel.sourceCorrelation`. Pure Chrome Trace loads omit both.
- **Specs:** [FEATURE_MATRIX](../../ui/FEATURE_MATRIX.md), [UX_SPEC](../../ui/UX_SPEC.md), [UI_OVERVIEW](../../ui/UI_OVERVIEW.md), [VIEW_DATA_REQUIREMENTS](../../formats/VIEW_DATA_REQUIREMENTS.md), [source-correlation](../../../specs/core/source-correlation.spec.md), [public-api](../../../specs/architecture/public-api.spec.md), [ReportToolbar.spec.md](../../../src/ui/ReportToolbar/ReportToolbar.spec.md), [OperatorOverview.spec.md](../../../src/ui/OperatorOverview/OperatorOverview.spec.md), [SourceView.spec.md](../../../src/ui/SourceView/SourceView.spec.md)
- **Source:** Product answer in chat (2026-09-10); Source tab implementation plan (2026-10-07); hide mock Source and the tab when embeds are absent (2026-10-16); remove Details and Cache tabs (2026-10-21); 概览 gated on operator rows with `optimize` host event (2026-11-13).

---

## UI-40 (was: Q14)

- **Resolved:** 2026-09-10
- **Question:** Time units UX?
- **Decision:** Display mode is **时间（自动）** vs **CPU 时钟周期** (gated on valid OpBasicInfo freq). Wall time is **two-tier auto**: viewport/overview chrome (axis, cursor) from visible span / axis density; tooltip, detail Start·End·Duration, and measure/gap Δt use per-value magnitude units. **No** manual s/ms/µs/ns dropdown. Cycle conversion details owned by [UI-45](UI.md).
- **Specs:** [format-time.spec.md](../../../specs/core/format-time.spec.md), [FEATURE_MATRIX](../../ui/FEATURE_MATRIX.md), [INTERACTIONS](../../ui/INTERACTIONS.md), [COMPONENTS](../../architecture/COMPONENTS.md), [VIEW_DATA_REQUIREMENTS](../../formats/VIEW_DATA_REQUIREMENTS.md), [ReportToolbar.spec.md](../../../src/ui/ReportToolbar/ReportToolbar.spec.md), [ProfilingReport.spec.md](../../../src/ui/ProfilingReport/ProfilingReport.spec.md)
- **Source:** Product confirmation of shipping UX formerly interim UI-40a (2026-09-10).

---

## UI-45 (was: Q23 / HQ 38)

- **Resolved:** 2026-09-10
- **Question:** Timeline CPU clocks — true vs derived? Scope for axis / cursor / measure?
- **Decision:** Use **derived** cycles: `cycles = ns × freqMHz / 1000` with `freqMHz` = OpBasicInfo `Current Freq` when valid, else `Rated Freq` (MHz; not HardwareInfo `ai_core_frequency_MHZ`). Integer, space-grouped, no suffix, no leading zeroes; cycle domain is trace-relative (`ns − model.minTime`). Scope = **event tooltip + event detail strip only**; axis ticks, cursor, and measure Δt stay in wall time. Not per-event `*_total_cycles`; display conversion only. Hide clocks option when freq missing/invalid; fall back to time if freq disappears while in cycles.
- **Specs:** [format-time.spec.md](../../../specs/core/format-time.spec.md), [METRICS_AND_TRACE](../../formats/compute/METRICS_AND_TRACE.md), [INPUT_FORMATS](../../formats/README.md), [VIEW_DATA_REQUIREMENTS](../../formats/VIEW_DATA_REQUIREMENTS.md), [FEATURE_MATRIX](../../ui/FEATURE_MATRIX.md), [INTERACTIONS](../../ui/INTERACTIONS.md)
- **Source:** Product confirmation of interim choice A (2026-09-10).

---

## UI-46 (was: HQ 40)

- **Resolved:** 2026-09-14
- **Question:** Should gutter **时钟周期** labels show a time unit (e.g. **`µs`**), bare numbers, or cycle counts?
- **Decision:** **Clock Cycles** gutter labels are **bare absolute cycle counts** — integer, space-grouped when ≥1000, **no** `µs` / ms / unit-word suffix. **Utilization** labels stay `` `${barWidth}%` ``. Quantity/formula owned by [DATA-38](./DATA.md).
- **Specs:** [gutter-metrics.spec.md](../../../specs/core/gutter-metrics.spec.md) (`PR-GMET-008`), [METRICS_AND_TRACE](../../formats/compute/METRICS_AND_TRACE.md), [FEATURE_MATRIX](../../ui/FEATURE_MATRIX.md), [LaneGutter.spec.md](../../../src/ui/TimelineView/SwimlaneView/LaneGutter/LaneGutter.spec.md)
- **Source:** Product confirmation with [DATA-38](./DATA.md) (2026-09-14): bare absolute cycle counts, no `µs` / unit suffix. Supersedes interim [`UI-46a`](interim/UI.md).

---

## UI-49

- **Resolved:** 2026-09-15; **Amended:** 2026-11-24
- **Question:** [DATA-20](DATA.md) settled the **L2** plate (hit rate, not a peak-relative percent). The sketch also draws nine in-box `%` badges — AIV0/AIV1 `Scalar`, AIV0/AIV1 `Vec`, AIC `Scalar`, `Cube`, AIV0/AIV1 `SIMT VF`, AIV0/AIV1 `SIMD VF`, `FixP` — while the export gives a plate to none of them. Should any other unit show a **Peak(%)** badge, and if so what is its 100% reference?
- **Decision:** The nine badges are **unit utilizations, not peak-relative percents** — no unit gains a peak badge, and the L2 plate keeps its DATA-20 hit-rate meaning. Paint the **three units that have a producer field**, each `{ratio × 100}%` at the sketch's two decimals (the ratio is a fraction of the unit's **own** busy time, DATA-28; the 计算负载分析 pipe rows print the same ratio rounded): AIV0 **and** AIV1 `Scalar` ← `aiv_scalar_ratio`, AIV0 **and** AIV1 `Vec` ← `aiv_vec_ratio`, AIC `Cube` ← `aic_cube_ratio` (all `Summary.jsonl` → `PipeUtilization`). The badges go **in the unit's own box** at the sketch's positions — the export needs no new plate rects. The producer's six `NA` badge rows (AIC `Scalar`, AIV0/AIV1 `SIMT VF`, AIV0/AIV1 `SIMD VF`, `FixP`) cover only **four** positions and stay **blank** — the `SIMD VF` rows name the same in-box position as the painted `Vec` rows (`6'`/`7'`).
  **Amendment (2026-11-19, baseline slice):** the baseline diff originally added AIV `SIMT`, AIC `Scalar` and the AIV row's own `Scalar` unit box as extra plate positions to widen the compared set.
  **Amendment (2026-11-23):** reverted — Memory Load Analysis keeps the **master chrome and label layout**, and baseline comparison adds **only an arrow badge** horizontally centred under each percentage value; its hover popup carries the baseline values.
  **Amendment (2026-11-24):** the six in-box positions are painted again — the three above plus AIV `SIMT` ← `aiv_simt_ratio` (demo-only field; real reports stay blank), AIC `Scalar` ← `aic_scalar_ratio`, and the AIV row's own `Scalar` unit box ← `aiv_scalar_ratio` — so both Scalar boxes, SIMT and SIMD carry values and comparison badges; the master SVG and existing label positions are unchanged.
- **Specs:** [MemoryTopologyPanel](../../../src/ui/StatsAside/MemoryTopologyPanel/MemoryTopologyPanel.spec.md) (PR-MEMTOP-016), [view-models](../../../specs/core/view-models.spec.md) (PR-VM-023), [memory-topology](../../views/memory-topology.md#edge-field-source), [StatsAside](../../../src/ui/StatsAside/StatsAside.spec.md), [FEATURE_MATRIX](../../ui/FEATURE_MATRIX.md)
- **Source:** Producer `npu-tools` → `npu-compute/Questions/DATA questions/DATA questions.md` DATA-39 "Memory" table (2026-09-15), which maps the three badges and marks the other six **rows** `NA` (four in-box positions, since its `SIMD VF` rows name the painted `Vec` position); Product approval in chat (2026-09-15) to paint the units with a field and leave the four field-less positions blank. Rendered evidence: [`memory-topology-in-box-badges.png`](../visual/memory-topology-in-box-badges.png) — the three badges as the shipped panel paints them in the official chrome.

---

## UI-54

- **Resolved:** 2026-09-23 (amended 2026-11-16 for [#196](https://github.com/IdeFrontend/profiling-report/issues/196))
- **Question:** Emulate `PipeUtilizationHist` supplies three values per pipe (AIC / AIV0 / AIV1). Does the PIPE Cube|Vector toggle mean AIC|AIV, and should the UI show three cores? Follow-up: when only one vector (or only AIC) is present, how does the user see which core the bars belong to?
- **Decision:** Cube|Vector stays the **compute** MIX control (`aic_*` vs `aiv_*`). For **emulate**, map hist/`CoreTypes` `CoreName` → `pipeOccupancy.side` (`aic` / `aiv0` / `aiv1`); **never** average AIV0 with AIV1 into a single Vector series. Unresolved cores (integer FK without `CoreTypes`, bare `AIV`/`vector`, unknown labels) are **dropped** — no cube/vector default. Control chrome from present sides:
  - **Both** `aiv0` and `aiv1` → **Cube | Vector 0 | Vector 1** (omit missing AIC).
  - **AIC + exactly one AIV** → compute-style **Cube | Vector** (Vector button keeps that `aiv*` side id).
  - **Single** emulate side → no chooser; **plain text label** **Cube** / **Vector 0** / **Vector 1** (not toggle/chip chrome).
- **Specs:** [StatsAside.spec.md](../../../src/ui/StatsAside/StatsAside.spec.md) (`PR-STATS-003`, `PR-STATS-038`, `PR-STATS-038b`), [pipe-occupancy](../../views/pipe-occupancy.md), [VIEW_DATA_REQUIREMENTS](../../formats/VIEW_DATA_REQUIREMENTS.md)
- **Source:** Product choice in chat (2026-09-23): 3-way toggle, not grouped bars; labels amended same day to Cube | Vector 0 | Vector 1. Amended 2026-11-16 (Product in chat / #196): Cube\|Vector fallback when AIC + one AIV; plain side label when only one emulate core (not a filled chip).

---

## UI-55

- **Resolved:** 2026-09-23 (amended same day)
- **Question:** When emulate packs `PipeUtilizationHist.csv`, how should compute-load **详情** present pipe util — and should `PipeUtilization.csv` still appear?
- **Decision:** Prefer **`PipeUtilizationHist`**. Project each hist row onto a sparse compute-like **`*_ratio`** key: prefix from `CoreName` (`AIC`→`aic_`, `AIV0`→`aiv0_`, `AIV1`→`aiv1_` — **never** average AIV cores into `aiv_*`); stem from `PipeName` (`CUBE`→`cube_ratio`, `SCALAR`→`scalar_ratio`, `FIXP`→`fixpipe_ratio`, `MTE1`/`MTE2`/`MTE3`→`mte*_ratio`, `SIMD`→`vec_ratio`, `SIMT`→`simt_ratio` — **no** `icache` stem; ICache may still appear on PIPE bars). Value = Utilization as a **0..1** fraction. One synthetic wide row in `computeTables` (headers in first-seen key order; duplicate keys **last-wins** for values). Do **not** invent times/cycles/stalls/BW. When hist is present, **omit** `PipeUtilization.csv` from compute 详情. ArithmeticUtilization / ResourceConflictRatio unchanged when present. PIPE bars stay [UI-54](./UI.md).
- **Specs:** [pipe-occupancy](../../views/pipe-occupancy.md), [VIEW_DATA_REQUIREMENTS](../../formats/VIEW_DATA_REQUIREMENTS.md), [CsvFieldListPanel.spec.md](../../../src/ui/StatsAside/CsvFieldListPanel/CsvFieldListPanel.spec.md) (`PR-CSV-009`), [StatsAside.spec.md](../../../src/ui/StatsAside/StatsAside.spec.md)
- **Source:** Product request in chat (2026-09-23): compute-style keys with separate `aiv0_` / `aiv1_` prefixes (not `PipeName_CoreName`; not mean into `aiv_*`).

---

## UI-58

- **Resolved:** 2026-11-24
- **Question:** What are the real row schemas and interactions for **Inline Functions**, **Source Markers**, and **Statistics** dock tabs under the compare view?
- **Decision:** The compare view ships **without** the bottom dock. The two Source panes fill the view height, and Inline Functions / Source Markers / Statistics are not rendered. Re-introduce them only with Product-locked row schemas.
- **Specs:** [SourceDiffView.spec.md](../../../src/ui/SourceDiff/SourceDiffView.spec.md) (`PR-DIFF-203`), [SourceView.spec.md](../../../src/ui/SourceView/SourceView.spec.md)
- **Source:** Engineering decision in review (2026-11-24): the dock and its mock tables were deleted; the schemas stayed unanswered.

---

## UI-60

- **Resolved:** 2026-11-02
- **Question:** The heat strip and topology selectable units included an **L2Cache** tab that [DATA-50](./DATA.md) leaves permanently blank (no producer `MemoryType`). Keep the blank tab, or drop L2 from the heat surface?
- **Decision:** **Drop L2Cache from the heat surface.** The heat tab strip and topology heat hit targets are **five** units only: `L1 | UB | L0A | L0B | L0C`. L2 Cache remains on the topology chrome (GM↔L2 edges, hit-rate plate, `node-l2`) but is **not** a heat tab and **not** a `selectableUnits` hit target. Adapter omits any Layout row whose `MemoryName` would have mapped to L2.
- **Specs:** [MemoryHeatmapPanel.spec.md](../../../src/ui/StatsAside/MemoryHeatmapPanel/MemoryHeatmapPanel.spec.md) (`PR-HEAT-001`), [MemoryTopologyPanel.spec.md](../../../src/ui/StatsAside/MemoryTopologyPanel/MemoryTopologyPanel.spec.md) (`PR-MEMTOP-021`), [memory-topology § heatmap](../../views/memory-topology.md#heatmap), [INTERACTIONS](../../ui/INTERACTIONS.md), [UX_SPEC](../../ui/UX_SPEC.md), [DATA-50](./DATA.md)
- **Source:** Product request in chat (2026-11-02): remove the always-empty L2 heat tab.

---

## UI-62

- **Resolved:** 2026-11-25
- **Was:** Product chat follow-up on CounterTrack gutter chrome (no prior open-question row)
- **Question:** When a CounterTrack Card/lane has no utilization metric (and no other Card metric), should the metric selector and util bar hide?
- **Decision:** **Yes.** Per lane: omit `bar` when the active metric has no value (absolute counters never get a util bar — [DATA-59](./DATA.md)). Per Card: hide the header metric selector when `availableGutterMetrics` is empty (absolute-only counter Cards today). Do not show a fake `0%` track. Single-mode Cards that **do** have utilization may still show a one-item selector.
- **Specs:** [gutter-metrics](../../../specs/core/gutter-metrics.spec.md), [SwimlaneView.spec.md](../../../src/ui/TimelineView/SwimlaneView/SwimlaneView.spec.md), [LaneGutter.spec.md](../../../src/ui/TimelineView/SwimlaneView/LaneGutter/LaneGutter.spec.md), [DATA-59](./DATA.md)
- **Source:** Product chat 2026-11-25.

---

## UI-66

- **Resolved:** 2026-12-03 (updated 2026-12-23, first-core expand; 2026-12-28 v215 AIV legend)
- **Was:** Product chat lock for [#180](https://github.com/IdeFrontend/profiling-report/issues/180) (no prior open-question row; guide §3 “UI not available yet”)
- **Question:** What chrome does emulate AICore Utilization use when there is no dedicated mockup?
- **Decision:**
  1. **Surface:** the existing emulate hardware tree (**Simulator → Card0 → CoreN**). No sibling **AICore utilization** Card. Not the aside / OverviewCharts.
  2. **CoreN lane:** one lane, up to three thin colored horizontal bars — one per present sub-core **AIC** / **AIV0** / **AIV1**. Each bar marks that core’s occupancy `TickStart`→`TickEnd` (or JSON `ts`/`dur`). Bar height is **not** coverage %. Skip a bar when that `(CoreId, CoreType)` has no usable rows. The bars stay on the Core row while the folder is expanded.
  3. **Expanded CoreN:** children remain the unit folders / pipes below the Core row. Occupancy bars stay on the Core row.
  4. **Tooltip:** hovering a `CoreN` lane lists the sub-cores present at the cursor time, each with a swatch matching its bar color. The tip title is the Core name (`CoreN`). The tip stays visible when the pointer misses every bar, as long as that tick has at least one occupancy bar; then no bar lifts and no tip row is bold. Hovering a painted bar lifts that bar and bolds the matching tip row (CounterTrack multi-series parity). Leaving the bar clears that lift. The tip hides only when the tick has no occupancy bar. Leaving the Core lane, including onto a CounterTrack lane, also clears the lift. The tip has **no** Sample Time row. JSON `args.utilization` (or CSV-derived coverage) may appear on those rows. Bars are not selected or magnetized.
  5. **Colors:** 1230 `ColorLegend_AIV0_AIV1_AIC` (v215). Dark: AIV0 `#1A743E`, AIV1 `#586E0F`, AIC `#007185`. Light: AIV0 `#83D998`, AIV1 `#B7D16A`, AIC `#80D2E9`. Tooltip swatches match the bars.
  6. **Default collapse:** expand the first core and all of its descendants. Collapse every later core on that card. A collapsed later core still shows that core’s occupancy bars.
  7. **Hide** occupancy chrome when data is absent ([DATA-30](./DATA.md)). If the hardware nest is a no-op, a fallback Core → unit tree still carries the bars. Bar colors follow the v215 AIV legend. Other occupancy chrome stays this decision + [aicore-utilization](../../views/aicore-utilization.md) until a full mockup lands.
- **Specs:** [aicore-utilization](../../views/aicore-utilization.md), [timeline](../../views/timeline.md), [DATA-60](./DATA.md), [FEATURE_MATRIX](../../ui/FEATURE_MATRIX.md), [utilization](../../../specs/core/utilization.spec.md)
- **Source:** Product 2026-12-03 — restore UI from [#180](https://github.com/IdeFrontend/profiling-report/issues/180) comments (kirillp).

---

## UI-67

- **Resolved:** 2026-12-08
- **Was:** Product UI Spec comment on [#182](https://github.com/IdeFrontend/profiling-report/issues/182) (no prior open-question row; guide §10 asked for visualization)
- **Question:** What UI surfaces emulate SIMD Bank Conflicts (Scatter/Gather) — timeline overlay, table, aside, or something else?
- **Decision:**
  1. **No dedicated surface** (no conflict lattice, table panel, overlay, or new capability).
  2. **Chrome:** bottom **详情** dock **Parameters** column (**DetailParameter**). When the selected event’s `args` include `conflict_count` and/or `conflict_instructions`, render them as ordinary rows with producer keys **verbatim** (same path as `Pc_addr` / `Process_bytes`).
  3. Empty / missing conflict keys → those rows omit; empty Parameters note only when no usable args remain ([PR-DPARAM-002](../../../src/ui/DetailPanel/DetailParameter/DetailParameter.spec.md)).
  4. Performance-hint messages about bank conflicts remain on the hints dock — not a substitute for, and not a replacement of, these args rows.
- **Specs:** [event-details](../../views/event-details.md), [DetailParameter.spec.md](../../../src/ui/DetailPanel/DetailParameter/DetailParameter.spec.md), [FEATURE_MATRIX](../../ui/FEATURE_MATRIX.md), [product-sections](../../views/product-sections.md), [DATA-62](./DATA.md)
- **Source:** Product comment on [#182](https://github.com/IdeFrontend/profiling-report/issues/182#issuecomment-6686995061) (kirillp, 2026-11-06).

---

## UI-68

- **Resolved:** 2026-12-08 (revised 2026-12-09 — CounterTrack surface; 2026-12-23 first-core expand; 2026-12-28 v215 AIV legend)
- **Was:** Product direction on [#181](https://github.com/IdeFrontend/profiling-report/issues/181) Sub-Core Utilization (no prior open-question row)
- **Question:** How should Sub-Core Utilization look relative to PIPE occupancy and CounterTracks?
- **Decision:**
  1. **Surface:** **AIC / AIV0 / AIV1** unit folders on the emulate hardware tree. No sibling **Sub-Core utilization** Card. Step-after CounterTrack paint, same path as Trace util CounterTracks ([UI-61](./UI.md)) — not variable-height interval bars, not the PIPE occupancy aside.
  2. **Lanes:** one CounterTrack per `(CoreId, AIC|AIV0|AIV1)` when [`UnitUtilization.csv`](../../formats/emulate/UnitUtilization.csv.md) adapts ([DATA-63](./DATA.md)). The chart stays on the unit folder row while that folder is expanded; pipe/slot children remain visible below. Unit folders under the first core start expanded. Unit folders under a later core stay default-collapsed, so those charts are visible when that core is expanded.
  3. **Y scale:** Fixed **`yMax` 100**; sample `v` is util %. Color matches the occupancy bars: distinct AIV0, AIV1, and AIC hues from the v215 legend ([UI-66](./UI.md)).
  4. **Tips / markers:** Shared CounterHoverTip + dual markers (UI-61). Tip title is the unit name (`AIC` / `AIV0` / `AIV1`). The util row label is `Utilization`; the value keeps `%`. Sample Time stays on this tip.
  5. **Not** Trace X → `SwimEvent.utilization` / variable-height instruction bars (that #359 path is withdrawn).
  6. **Not** `mergeCounterTracksFromTrace` / overview: UnitUtilization is adapter-built CounterTrack chrome, not a Trace `ph:C` merge. If the hardware nest is a no-op, a fallback Core → unit-chart tree still renders.
- **Specs:** [timeline](../../views/timeline.md), [adapt-emulate](../../../specs/core/adapt-emulate.spec.md), [swimlane-model](../../../specs/core/swimlane-model.spec.md), [DATA-63](./DATA.md)
- **Source:** Product comment on #181 (2026-11-06); revised 2026-12-09 to reuse CounterTrack paint.

---

---

## UI-69

- **Resolved:** 2026-12-08 (revised 2026-12-17 — yangqi 1230 chrome)
- **Was:** Product UI Spec comment on [#183](https://github.com/IdeFrontend/profiling-report/issues/183) (no prior open-question row; guide §11 🟡); design follow-up [#379](https://github.com/IdeFrontend/profiling-report/issues/379)
- **Question:** How should SIMD Stall Sampling render in the Assembly / Source metrics table?
- **Decision:**
  1. **Column:** **SIMD Stall Sampling** (`stackBar`) beside other Source | SASS metrics ([DATA-64](./DATA.md)).
  2. **Chrome:** max-relative horizontal **stacked** bar — one segment color per stall reason; absolute total label on the right (same 1130 label chrome as `countBar`). Hovering the cell lifts segment hues to the 1230 emphasis palette.
  3. **Colors (1230 `VFCall_SIMDStallSampling`):** fixed yangqi triad — **Execution** `#7D6300`, **Memory** `#A44B32`, **Sync** `#6D58AB` (`SIMD_STALL_SEMANTIC_COLORS`). Any other reason name takes the next `SIMD_STALL_FALLBACK_COLORS` slot by sorted order among non-semantic reasons. Hover lifts: `#EEC060` / `#FFB5A0` / `#CEBDFF` for the triad.
  4. **Hover tip (SIMD):** `stall-tooltip` with modifier `pr-src-metrics__tip--simd`; title `Total Sample Count: {sum}`; columns **Metric** (colored 10×10 swatch + reason name) / **Count** / **Percentage**; tip percentage bars stay the shared Source metrics blue (`#3F64AE`) — reason hue is the swatch only, not the tip fill.
  5. **Empty:** zero / missing totals stay blank (no stub track); column hides when every row is empty ([#297](https://github.com/IdeFrontend/profiling-report/issues/297)).
  6. Compute **Sampling Stall** stays a single blue `countBar`; its tip keeps the pre-#379 card chrome and **Value** column header (no reason swatches, no 1230 tip modifier).
- **Specs:** [SourceView.spec.md](../../../src/ui/SourceView/SourceView.spec.md), [source](../../views/source.md), [COLOR_TOKENS](../../ui/COLOR_TOKENS.md), [DATA-64](./DATA.md), [FEATURE_MATRIX](../../ui/FEATURE_MATRIX.md)
- **Source:** Product comment on [#183](https://github.com/IdeFrontend/profiling-report/issues/183#issuecomment-6687242557) (kirillp, 2026-11-06) + attached stack-bar crop; superseded chrome by 1230 Octo [`VFCall_SIMDStallSampling`](../../ui/source/1230/VFCall_SIMDStallSampling/) ([#379](https://github.com/IdeFrontend/profiling-report/issues/379) / design ingest #396).

---

## UI-61

- **Resolved:** 2026-11-17 (revised 2026-11-23 — Chrome hierarchy, multi-series folders, white dual markers; 2026-12-28 ColorLegend chart hues)
- **Was:** Product chat lock for Trace util CounterTracks ([#208](https://github.com/IdeFrontend/profiling-report/issues/208) / [#209](https://github.com/IdeFrontend/profiling-report/issues/209) / [#206](https://github.com/IdeFrontend/profiling-report/issues/206))
- **Question:** How should swim CounterTrack lanes look and behave relative to Chrome CounterTrack / OverviewCharts / #181?
- **Decision:**
  1. **Placement:** Chrome-like **inline CounterTrack lanes** in the swim hierarchy (one Card per counter pid / `process_name`), not the 统计分析 OverviewCharts block.
  2. **Shape:** step-after area + stroke; hold the last sample across gaps until the next point.
  3. **Y scale:** **per-track auto** from that track’s samples (`yMax`); not the shared overview 0–100 domain. A collapsed multi-series folder uses one shared max across its series (point 5, [DATA-57](./DATA.md)); each expanded child uses its own `yMax`.
  4. **Labels:** Card = CTEF `process_name`; lane = `ph:C` / `thread_name`; series = numeric **arg keys** (children when N>1).
  5. **Multi-series:** Collapsed folder paints all series overlaid (shared Y); expand → chevron-only folder + one child chart per arg (overlay gone). Multi folders **default-collapsed**.
  6. **LOD:** draw the **full** step path first; Chrome `skipDistance` only if zoom-out janks later.
  7. **Distinct from #181:** Trace `ph:C` CounterTracks here; Sub-Core UnitUtilization is a separate adapter-built CounterTrack Card ([UI-68](./UI.md)).
  8. **Color:** `colorForCounterProcess(process_name)` base. 1230 `ColorLegend` hues, theme-invariant: Unit_Utilization `#7B54A4`; PUSHQ Issue_Queue `#935800`; PUSHQ exec_queue `#586E0F`; memory Utilization (%) `#0A6AA7`; memory Using Bytes `#00755F`. Other multi-series siblings still get L-lifted variants (`counterSeriesColor`). MTE/CUBE/FIXP queues → durable-pipe hues; else `colorForThread`. Nested emulate memory charts keep that series `colorHex` (the Simulator root is not a counter process). No Trace `cname`. Speed of Light memory fill stays `#7456a7`.
  9. **Hover tip / markers:** Shared tip (Time + arg rows). A `Utilization (%)` arg displays as `Utilization`; the value keeps `%`. A hoisted memory pipe chart tip is titled `{pipe} Memory`. Markers: **white empty outline** at step-after sample (**8px** / **10px** active, ring **1.5** / **2**) + **opaque series-colored** hold disc that fits the outline’s inner hole (white 1px outer ring, no black halo) at pointer x / same `v` + **white** hold link between outer edges. **Collapsed** multi-series: markers on every series, tip row for the nearest/hovered series bold + color swatch (OverviewCharts parity). **Expanded**: markers + tip only for the hovered child leaf (no sibling multi-hover). Recompute on zoom/view change. OverviewCharts uses the same dual-marker chrome. Clear when leaving the lane or when an interval `EventTooltip` wins.
  10. **Lane height:** CounterTrack leaves and **collapsed** counter folders use **`COUNTER_LANE_HEIGHT` = 26px**; expanded counter folders and interval lanes stay **`LANE_HEIGHT` = 22px**.
- **Specs:** [timeline](../../views/timeline.md), [swimlane-model](../../../specs/core/swimlane-model.spec.md), [adapt-emulate](../../../specs/core/adapt-emulate.spec.md), [DATA-57](./DATA.md), [OverviewCharts.spec.md](../../../src/ui/TimelineView/OverviewCharts/OverviewCharts.spec.md) (Sampling-only)
- **Source:** Product answers 2026-11-17; revised 2026-11-20 (generic tips/colors/26px); revised 2026-11-23 (Chrome hierarchy, memory multi-series, white dual markers, Overview parity).

---

## UI-63

**Status:** resolved (2026-11-16, review of PR #234).

**Question:** Should the aside's Baseline / Operator dropdown row render always (Not selected when nothing is checked), or hide?

**Answer:** Hide while no baseline is checked — no row, no dropdowns, with an empty checked set. With a non-empty set the row renders as before. The reviewer also settled three adjacent behaviors in the same review: the first added baseline autoselects (empty → non-empty transition; a restored session state never autoselects); the Operator default is the baseline's operator matching the open report's opName (else the first); pressing the bar closes the baselines popover. Display titles derive from the entry — filename + timestamp instead of a generated boilerplate id — and the popup title is Select baselines.

**Specs:** [StatsAside.spec.md](../../../src/ui/StatsAside/StatsAside.spec.md) (PR-STATS-052/054 restated, PR-STATS-057/058), [ProfilingReport.spec.md](../../../src/ui/ProfilingReport/ProfilingReport.spec.md) (PR-ROOT-052/053), [BaselinePicker.spec.md](../../../src/ui/ReportToolbar/BaselinePicker/BaselinePicker.spec.md) (PR-BASELINE-028..030), [baselines](../../views/baselines.md).

---

## UI-56

- **Resolved:** 2026-11-26
- **Question:** Beyond **Source | SASS**, which Left View / Right View modes does Product want (metrics-only, source-only, dual SASS, …), and which combinations are valid?
- **Decision:** Replace the two **Left View** / **Right View** pickers with **one View picker**: `Source`, `SASS`, `Source and SASS`; default **Source and SASS**. Each option renders only its panes. Remove the per-pane **Link views** toggles — caret, correlation, and Navigate By sync stay always on.
- **Specs:** [SourceView.spec.md](../../../src/ui/SourceView/SourceView.spec.md) (`PR-SOURCE-007`/`009`/`019`/`025`/`030`), [source](../../views/source.md), [FEATURE_MATRIX](../../ui/FEATURE_MATRIX.md)
- **Source:** Product answer 2026-11-26 (three options, default Source and SASS, no link toggles).

---

## UI-64

- **Resolved:** 2026-11-26
- **Was:** Product answers on source workspace fill (no prior open-question row; updates the packing clause in [DATA-52](../questions/DATA.md) and the cross-reference in [UI-57](../questions/UI.md))
- **Question:** How does the viewer fill source text that a pack omits, which packs still embed source, and what do the workspace controls and HTML export do?

**Product answers (2026-11-26):**

1. "Only the source-diff demo pack stops packing source; other packs keep packed source."
2. "One host hook: browser opens a directory picker; VS Code reads a folder."
3. "Workspace fills only placeholder source files; packed text stays authoritative."
4. "HTML export must include matched source file content."
5. "Baseline workspace button hides when the baseline pack already has source files."

- **Decision:**
   1. **Packing.** Only `data/source-diff/demo.npu-rep` omits embedded `.asc` source; standalone `left.npu-rep`, `mid.npu-rep`, and `right.npu-rep` keep packed source. Leaf source text is optional, never a replacement for packed text. Each demo operator carries two source files: a renamed kernel variant (250-350 lines) and one shared helper name, so the resolver demo covers the suffix tier.
  2. **One host hook.** `pickSourceWorkspace` receives the deduped `{ fileName, basename }` of every source file with a path, packed text included, and returns `{ files: { path, text }[] } | null`. The browser host opens a directory picker (`window.showDirectoryPicker()`); VS Code / MSTT opens a folder and reads through `workspace.fs`. The library never opens a disk path.
  3. **Fill only placeholders.** `workspaceSourceResolver` matches exact path, then the longest shared suffix, then basename; an ambiguous tier is a miss, with a case-insensitive second pass. Packed text is never replaced. `null`, a throw, or no match leaves the placeholder and, for path-bearing models, the button.
  4. **Two sides.** Workspace controls render only when the host passes the hook and the shown model has at least one path-bearing source file (`sourceResolveRequests(model).length > 0`); empty and all-pathless models keep panes and View options without inert picks. The Source tab shows one **Pick source workspace** button in the pane bar while that gate holds and Sudu reports no load error, including path-bearing real-text and placeholder files. A missing-source placeholder also draws the `pr-sudu-pane__no-content` card with its own pick while that gate holds, and a load error hides the bar pick. 源码对比 shows one button per pane: open report left, baseline right, each gated on the hook and at least one path-bearing file on that side. The baseline button appears whenever the hook exists and the selected baseline pack has a path-bearing source file, whether or not that row's pack still has placeholders; an all-pathless or empty baseline hides it. Its fill stays in a local overlay keyed `${baselineId}:${operatorId}` and never mutates the cached pack.
  5. **Compare gate.** Superseded by [UI-65](#ui-65) on 2026-11-26: any checked baseline enables 源码对比, and the default pair is the first checked baseline with a resolvable correlation, else the first checked baseline. Row 0 keeps its numeric aside role; the source gate is independent.
  6. **Export.** Only open-report fills record matched text in `resolvedSourceTexts`, keyed by file path and limited to files that changed placeholder→real. `export-html` passes the map to `stitchHtmlReport`, which injects `window.__NPU_SOURCE_TEXTS__`; `sourceWorkspaceFromTexts` rebuilds a pick in the exported shell. A baseline fill never enters the export.
- **Specs:** [source-correlation](../../../specs/core/source-correlation.spec.md), [ProfilingReport.spec.md](../../../src/ui/ProfilingReport/ProfilingReport.spec.md) (PR-ROOT-055..072), [SourceView.spec.md](../../../src/ui/SourceView/SourceView.spec.md), [SourceDiffView.spec.md](../../../src/ui/SourceDiff/SourceDiffView.spec.md), [MSTT_INTEGRATION](../../architecture/MSTT_INTEGRATION.md), [source](../../views/source.md), [symbolizer.json](../../formats/compute/symbolizer.json.md#source-text).
- **Source:** Product answers 2026-11-26.

---

## UI-65

- **Resolved:** 2026-11-26
- **Was:** Source-compare enablement, default pair, and header selectors (follow-up to [UI-64](#ui-64); no open-question row)
- **Question:** What enables 源码对比 when a baseline has no source model, which report and operator pair does it open on, and how does the header switch them?

**Product answers (2026-11-26):**

1. Any checked baseline enables compare, with no baseline source model required. The header has two selectors, report and operator, and the workspace control belongs to the right pane.
2. "Пустая панель + подсказка" — a baseline without source opens an empty right pane with a hint.
3. "Только отмеченные" — the report selector lists only checked baselines.

- **Decision:**
  1. **Gate.** 源码对比 is enabled while the open report has a non-mock source correlation and at least one baseline is checked. The baseline does not need a source model or packed source. Without either condition the entry stays visible but disabled.
  2. **Default pair.** Compare opens on the first checked baseline whose adapted pack resolves a source correlation, else the first checked baseline. A baseline with no source model or no files still opens; its right pane is empty with a hint.
  3. **Two selectors.** The compare header holds a report selector (checked baselines only, labelled by the baseline display title) and an operator selector (the selected baseline's declared operators, else its pack's operator keys, else the report's `opName`). Changing to a different report resets the operator to that baseline's default; re-picking the same report keeps the current operator. The operator selector swaps only the right pane.
  4. **Empty baseline.** With no source model, an empty file list, or no path-bearing file, the left pane renders and the right pane shows only `sourceDiffBaselineEmpty` when the file list is empty, with no workspace button.
  5. **Workspace button.** The right workspace button shows whenever the host provides the hook and the selected baseline has at least one path-bearing source file, whether the pack holds placeholders or packed source, because the picker receives every file with a path. Only a missing hook, an empty or all-pathless baseline, a load error, the placeholder card's bar suppression, a Source tab with no file selected, or an empty title on the 源码对比 right button hides the bar button; this supersedes product answer 5 above (2026-12-01; refined 2026-12-15 for pathless models).
  6. **Removal and reset.** Removing the selected checked baseline moves the pair to the baseline now at the removed position, else the last checked one, and resets the operator. Removing the last checked baseline exits compare. A manual exit or a new open report resets the pair, so the next open seeds the default again.
  7. **Late packs.** A pair seeded automatically upgrades when a matching baseline pack arrives later. It stops upgrading after the user picks a different report or an operator.
- **Specs:** [ProfilingReport.spec.md](../../../src/ui/ProfilingReport/ProfilingReport.spec.md) (PR-ROOT-071..071h, PR-DIFF-204), [ReportToolbar.spec.md](../../../src/ui/ReportToolbar/ReportToolbar.spec.md) (PR-TOOLBAR-040, PR-TOOLBAR-042), [SourceDiffView.spec.md](../../../src/ui/SourceDiff/SourceDiffView.spec.md) (PR-DIFF-216, PR-DIFF-217), [MSTT_INTEGRATION](../../architecture/MSTT_INTEGRATION.md), [source](../../views/source.md).
- **Source:** Product answers 2026-11-26.

---

## UI-70

- **Resolved:** 2026-12-02 (revised 2026-12-25 — 1230 code font palette)
- **Was:** Issue report (no prior open-question row). Filed on this branch as UI-66, then UI-69; master uses UI-66 for AICore utilization (#180) and UI-69 for SIMD Stall Sampling (#183), so this entry is UI-70.
- **Question:** How should the Assembly view make instruction names, instruction types, and operands easier to scan ([#299](https://github.com/IdeFrontend/profiling-report/issues/299))?
- **Decision:** SASS Assembly cells paint the instruction name, the dotted type/modifier suffix, and operands with separate inks; operands split further into register, immediate, and other, and a guard/sign prefix (`!`, `-`, `|`) or an offset `+` paints as punctuation. A register keeps a half or reuse suffix (`R4.H0`, `R4.reuse`). A search hit paints the UI-43 chip over its run as one continuous pill, even across a token boundary (shared `--pr-field-match-ink`). Source-pane text keeps the Sudu editor's own rendering - no asm tokenizer runs on C/C++ source. Palette is the 1230 [`DesignSpec_CodeFontColorPalette`](../../ui/source/1230/DesignSpec_CodeFontColorPalette/) mapping registered as `--pr-asm-*` in [COLOR_TOKENS](../../ui/COLOR_TOKENS.md#assembly-syntax): mnemonic `color_text_code_4` (`#7ECEB2` / light `#127180`), type `color_text_code_5`, register `color_text_code_1`, number `color_text_code_3`, operand `color_text_code_primary`, punct `color_text_code_gray`. Those 1230 hexes are normative on every Assembly row plane.
- **Specs:** [SourceView.spec.md](../../../src/ui/SourceView/SourceView.spec.md) (`PR-SOURCE-036`), [COLOR_TOKENS](../../ui/COLOR_TOKENS.md), [source](../../views/source.md)
- **Source:** Issue #299 (filed 2026-11-30, assigned 2026-12-02). Palette revision: Product 2026-12-25 mapping of 1230 `DesignSpec_CodeFontColorPalette` (dark `color_text_code_4` `#7ECEB2`; 1230 hexes win over the previous 4.6:1 floor).

---

## UI-71

- **Resolved:** 2026-12-15
- **Was:** Sketch Card → 通信/计算/储存HBM → Core → pipes; PR #355 kept those categories while adding Unit/Slot
- **Question:** How should compute and emulate swimlanes share one hierarchy ([#354](https://github.com/IdeFrontend/profiling-report/issues/354))?
- **Decision:**
  1. **One root header:** compute **Onboard**, emulate **Simulator** — the only `SwimProcess` group-header chrome for the nested tree.
  2. **Folders under the root:** **Card → Core → Unit → Pipe → Slot** (Slot only when the producer emits `*_SLOTnn`). Card and Core folders are always shown, including single-card / single-core reports. Emulate SIMT warp processes (`AIV{n}_SIMT_INSTR_WARP{nn}`) nest as **AIV{n} → SIMT → WARP{nn} → slot**. Emulate bubble processes (`AIC_BUBBLES` / `AIV{n}_BUBBLES`) nest as **Unit → BUBBLES**, one lane per core and unit.
  3. **No Comm / Compute / HBM Storage** category spacers.
  4. **Memory util** and other parsed Trace util kinds hang under Unit → Pipe in that tree. A UB / L1 / L0A / L0B / L0C pipe whose only child is `memory_utilization` paints that chart on the pipe row. Multi-series keeps **Utilization (%)** and **Using Bytes (KB)** as the pipe's children. The chart tip title is `{pipe} Memory` (`UB Memory`, `L1 Memory`, …). Other util kinds stay nested under the pipe (CounterTrack paint unchanged; [DATA-57](./DATA.md) / [UI-61](./UI.md)).
  5. **Non-pipe Cards** that the producer still emits as unmatched process folders stay sibling Card folders under the same Simulator/Onboard root. AICore occupancy and Sub-Core utilization no longer use that surface ([UI-66](./UI.md) / [UI-68](./UI.md)).
  6. Compute nesting: producer `nestCardTree` (`CoreN.Unit/PIPE`) **and** product pid `group{N}.veccore{M}` / `group{N}.aicore{M}` (no `process_name`) fold in the adapter under **one Card0** (`groupN` is a producer process group, not a Card). Emulate nests after counters merge when names parse. Do not invent from `AIV0/PIPE_*` ([DATA-35](./DATA.md)).
- **Specs:** [UI_OVERVIEW](../../ui/UI_OVERVIEW.md), [FEATURE_MATRIX](../../ui/FEATURE_MATRIX.md), [timeline](../../views/timeline.md), [swimlane-model](../../../specs/core/swimlane-model.spec.md), [adapt-emulate](../../../specs/core/adapt-emulate.spec.md), [stress-swimlane](../../../specs/core/stress-swimlane.spec.md)
- **Source:** Product comment on [#354](https://github.com/IdeFrontend/profiling-report/issues/354#issuecomment-7582508729) (nikitinas, 2026-12-10).
- **Amendment (2026-12-16):** product compute `PipeTrace.json` uses pid `group{N}.veccore{M}` / `group{N}.aicore{M}` and no `process_name`; those pids fold in the adapter (item 6) so each core is not its own process-group header.
- **Amendment (2026-12-16, card count):** `groupN` is not a physical Card. One-device packs (`npu count: 1`) nest all such pids under **Card0**; cores are `Core{N}_{M}`.
- **Amendment (2026-12-22):** emulate memory pipes contain only the `memory_utilization` track, so that extra folder is omitted and the chart paints on the pipe row.
- **Amendment (2026-12-23):** unsuffixed NPUSim SIMT warp and bubble process names nest under the core stamped from the native tracing-report filename ([#467](https://github.com/IdeFrontend/profiling-report/issues/467) / [#468](https://github.com/IdeFrontend/profiling-report/issues/468)).
- **Amendment (2026-12-29):** the report hides **BUBBLES**, **SIMT**, **SIMD**, **FC**, **PUSHQ_DISPATCH**, and **PUSHQ_SLOT** swimlane rows and their descendants unless the host sets **experimentalLanes**. **PUSHQ** and its issue/exec queue charts stay visible. The adapted model still nests the hidden lanes. The playground is the host that exposes the flag, and it starts off. PIPE occupancy bars for SIMD and SIMT stay visible.

---

## UI-73

- **Resolved:** 2026-12-16
- **Was:** [#340](https://github.com/IdeFrontend/profiling-report/issues/340) / [#343](https://github.com/IdeFrontend/profiling-report/issues/343) (no prior open-question row). The 2026-12-03 aside slice is superseded.
- **Question:** Where does emulate VF Top-down (`VfPMUSynthViewPerSubcore`) appear?
- **Decision:**
  1. **No separate view.** No StatsAside section, tree, overlay, or waterfall.
  2. **Column:** source metrics table only, id `vfCall`, label **VFCALL**, kind `stackBar`. Not on the Assembly pane. Sketch: [`1230/VFCall_SourceCode`](../../ui/source/1230/VFCall_SourceCode).
  3. **Segments:** Vector L1 synth nodes. Producer `SynthName` may be `syn_c_retired`, `syn_c_frontend_bound`, `syn_c_backend_vec_bound`, and `syn_c_backend_asu_bound`, or the short gelu labels `retired`, `frontend_bound`, `backend_vec_bound`, and `backend_asu_bound`. The column shows the short labels. Last-wins per label, descending `SynthValue`. Child nodes and level-0 `*_pct` rows are not segments. Raw exported `REAL` values — no percent rescale; a value may be fractional. Multi-`CoreId` rows that share `SynthId` are averaged into one Vector mix (both Vector sides). Prefer the view CSV; an empty or non-Vector view falls through to `VfPMUSynthTypes` + `VfPMUSynthValuesPerSubcore`. Do not derive synth from raw `VfPMUValues`.
  4. **Which lines:** When `SourceLineMetrics` carries `VfCallRetired`, `VfCallFrontendBound`, `VfCallBackendVecBound`, and `VfCallBackendAsuBound`, a line shows only that row's own positive values and `NULL` stays blank ([DATA-69](./DATA.md), [DATA-71](./DATA.md)). The exported row is the `VF`/`VFI` call line ([DATA-72](./DATA.md)). Packs that omit those columns show the shared mix only when the existing PC → line map hits an `ExecutedInstructions` row whose `ExecInstrVfClass` or `ExecInstrVfSimtClass` is not 0. Other lines stay empty. No usable values omits the column. `vfCallBreakdown` is separate from `stallBreakdown`.
  5. **Chrome:** max-relative stack, right-hand total. The total, the hover title count, and the tip Count column show the raw value: an integer prints as an integer, two decimal places when that still leaves a positive number, and enough further decimals that a smaller positive value does not display as `0` ([DATA-70](./DATA.md)). Current producer values are raw integer issue-slot counts and are shown as stored ([DATA-73](./DATA.md), [DATA-74](./DATA.md)). Descending segments use `#7D6300`, `#A44B32`, `#6D58AB`, `#006CA4`; further segments use the SIMD stall palette. Hovering the bar lifts those four hues to `#EEC060`, `#FFB5A0`, `#CEBDFF`, `#93CCFF`. The total keeps no hover background. Hover title is `总指令数：{total}` in zh-CN and `Total Instructions Count: {total}` in `en` (the sketch spelling "Instrunctions" is not copied; the label is `#B3B3B3` and the count is `#E6E6E6`). Tip columns are `类别` / `数量` / `百分比` in zh-CN and Category / Count / Percentage in `en`, with a resting-hue swatch and a shared blue percentage bar. Segments carry no native title, so a category name such as `frontend_bound` does not open a second tooltip. Zero or missing totals stay blank.
  6. **Fixture:** [`gelu.npu-rep`](../../../data/gelu.npu-rep) packs demo `VfPMUSynthViewPerSubcore.csv`. AIV0 and AIV1 L1 values average to retired 60, frontend_bound 40, backend_vec_bound 20, backend_asu_bound 8 (total 128). That shared mix is not what the source column shows: each source line with exported `VfCall*` counts carries its own four counts, including scalar call-site lines ([DATA-72](./DATA.md)), and no two lines share a segment shape (line 20 is retired 45, frontend_bound 11, backend_vec_bound 7, backend_asu_bound 3). Line 22 stays empty. A level-2 child and an AIC row are not segments. [`gelu_workspace.npu-rep`](../../../data/gelu_workspace.npu-rep) does not pack the view.
- **Specs:** [source](../../views/source.md), [source-correlation](../../../specs/core/source-correlation.spec.md), [SourceView.spec.md](../../../src/ui/SourceView/SourceView.spec.md), [adapt-emulate](../../../specs/core/adapt-emulate.spec.md)
- **Source:** [#343](https://github.com/IdeFrontend/profiling-report/issues/343#issuecomment-7585359674) and [#340](https://github.com/IdeFrontend/profiling-report/issues/340#issuecomment-7585360214) (yeswolf, 2026-12-10); 1230 `VFCall_SourceCode`.
- **Amendment (2026-12-29):** 1230 v215 `VFCall_SourceCode` (#508) localizes the VFCALL hover title and tip headers in zh-CN; `en` keeps the English copy.
