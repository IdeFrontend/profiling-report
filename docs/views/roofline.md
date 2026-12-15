# Roofline

| | |
|--|--|
| **Id** | `roofline` |
| **Panel / component** | `RooflinePanel` → `src/ui/StatsAside/RooflinePanel/` |
| **Capability** | `roofline` |
| **Phase** | M2 |
| **Unification** | `adapt-mapper` (emulate — same panel, Roofline* CSV mapper) |
| **Sept 30 (emulate)** | **in** when Roofline points exist; gate on AnalysisState only when that CSV is packed (failed `roofline` row → omit; absent AnalysisState still adapts; `roofline.json` fallback) ([DATA-57a](../context/decisions/interim/DATA.md#data-57a)) |

## Sketches

![Product Roofline card](../ui/source/930-legacy/v930/roofline-card-2026-10-15.png)

**1130 export (Roofline / Throughput tab states; the panel ships both tabs per DATA-65 — 内存单元 / 通路 / 搬运 remain omitted, DATA-37f):** ![Roofline and Throughput](../ui/source/1130/RooflineThroughput/screenshot.png)

**Component crop:** ![Roofline](../../src/ui/StatsAside/RooflinePanel/visual/roofline.png)

## Purpose

Log-log intensity vs achieved performance chart with **multi-series** AIV/AIC theoretical roofs, colored measured points, and optional op-mix labels. Tabs: **Roofline | Throughput** (**Roofline | 吞吐量** in zh-CN; the new labels are localized per DATA-65); the Throughput tab shows the **Speed Of Light (SOL)** card. 内存单元 / 通路 / 搬运 remain **omitted** (DATA-37f).

## View-model

| Field | Role | Required? |
|-------|------|-----------|
| `reportModel.roofline.points[]` | Measured points (`color` matches series) | **Required to show** |
| `roofline.series[]` | AIV/AIC dtype roofs (`p_peak`, `b_peak`) | Required when shown |
| `roofline.mixLabels` | Op-mix annotation | Optional |
| `reportModel.speedOfLight.bars[]` | Throughput-tab **Speed Of Light** rows (Cube / Vector / Memory; zh-CN 内存), raw unclamped ratio | Optional; the Throughput tab is hidden when empty |
| capability `roofline` | Feature gate | **Derived** when points exist; host `capabilities` overrides wholesale |

## Hide rule

No usable points → hide panel ([DATA-30](../context/decisions/DATA.md)). Adapter advertises `roofline` when points exist. The **Roofline | Throughput** tabs are chrome on that same panel and appear only when `speedOfLight` has at least one usable bar; without one the panel keeps the single-chart chrome (no tab strip) and the chart still mounts. The section mount stays roofline points + capability (PR-STATS-015).

## Axes and roof (npu-compute §11.8)

| Element | Formula / source |
| --- | --- |
| X intensity `I` | `I = w / q` (Ops/Byte) |
| Y performance `P` | `P = w / t` (ops/s → TOps/s via `/ 1e12` when raw) |
| Bandwidth ceiling | `b_peak` GB/s (default **1600** = 1.6 T/s); slope `b_peak × I / 1000` TOps/s |
| Theoretical roof | `min(p_peak, b_peak × I / 1000)` per dtype series |
| L2 series | **Omit** |

**`p_peak` formulas** (frequency in MHz → TOps/s). Divide by `1e6`. A `/ 1000` reading is ~1000× this axis and does not match example ceilings or `p_peak / 1e12`.

| Executor | Dtype | Formula |
| --- | --- | --- |
| cube | fp16/bf16 | `cube_num × 4096 × 2 × frequency / 1e6` |
| cube | tf32/hf32 | `cube_num × 2048 × 2 × frequency / 1e6` |
| cube | int8/fp8 | `cube_num × 8192 × 2 × frequency / 1e6` |
| vector | fp16/bf16 | `vector_num × 128 × 2 × frequency / 1e6` |
| vector | fp32 / int32 | `vector_num × 64 × 2 × frequency / 1e6` |

## Throughput / Speed Of Light (DATA-65)

The **Throughput** tab (zh-CN **吞吐量**) renders the **Speed Of Light (SOL) [%]** card (zh-CN title **光速（SOL）[%]**) from [`1130/RooflineThroughput`](../ui/source/1130/RooflineThroughput/screenshot.png): **Cube**, **Vector**, and **Memory** (zh-CN **内存**) bars on a 0–100% track, with the remainder after each bar hatched. Cube / Vector keep their English unit names; the tooltip basis strings are Chinese-first with the English term in parentheses in zh-CN. The model stores the **raw unclamped ratio**; the view clamps the painted bar and the percent label to 0–100%. A row with no data is omitted (the compute peak defaults to 1600 when missing or non-positive; an emulate level without a positive peak is skipped); **no usable bar leaves `reportModel.speedOfLight` absent and the Throughput tab omitted** (the panel keeps its single-chart chrome, no tab strip) — the section still mounts when `roofline.points` exist and the `roofline` capability is passed (PR-STATS-015).

| Row | Compute | Emulate |
| --- | --- | --- |
| **Cube** | `summary.jsonl` → `category: PipeUtilization` → `aic_cube_ratio` (**All**), or the picked block's `PipeUtilization.csv` row | **Cube** pipe of `PipeUtilizationHist` (falling back to `PipesUtilization` when hist is absent) |
| **Vector** | `aiv_vec_ratio` from the same `PipeUtilization` source | **max of the AIV0 / AIV1 Vector pipes** of `PipeUtilizationHist` — never the average ([UI-54](../context/decisions/UI.md)); `PipesUtilization` is the fallback source |
| **Memory** | max non-`NA` `*_bw_usage_rate(%)` path of the `Memory` category (**All**) / `Memory.csv` row (block), ÷ 100 (the columns are already peak-relative percent; when several rows carry one path key, that key is the mean of its non-`NA` cells — a negative cell is invalid telemetry and excluded from the mean — then the max over keys); else GM **(read + write)** ÷ `aicore_gm_bw_theoretical(GB/s)` (default **1600**) — GB/s | `RooflinePoints.ThroughputGBs` ÷ `RooflineBandwidthPeaks.PeakGBs`, joined by `Unit` + `MemoryLevel`, duration-weighted per level by `DurationTicks`, then max over levels — GiB/s for both fields |

The aggregate `aicore_gm_bw_usage_rate(%)` is the producer's mean of the per-path rates, not a memory level, so it never wins the compute Memory row. Emulate Memory per level: achieved = `Σ(ThroughputGBs × DurationTicks) / Σ(DurationTicks)`, peak = that level's maximum positive `PeakGBs`, ratio = achieved ÷ peak; only rows with finite positive `DurationTicks` contribute, and a level whose total positive duration is zero is **skipped** (there is no unweighted-mean fallback). A level with no usable positive peak is skipped too — the divisor is never zero, and another level's peak is never substituted. The row takes the maximum ratio across levels. The Memory bar alone follows the packed-`AnalysisState` roofline gate ([DATA-57a](../context/decisions/interim/DATA.md#data-57a)); Cube and Vector stay independent of it.

**Cube / Vector are pipe-active ratios** (the Nsight Compute analogue); **Memory is achieved ÷ peak bandwidth** with the max over memory levels (the Nsight Memory analogue). The stored ratio is raw and may exceed 1; only the painted width and percent label clamp to 0–100%. Bar and axis labels are **integer percents** (`50%`, `0%`, `100%`) per the 1130 design — an explicit [PR-STATS-060](../../src/ui/StatsAside/StatsAside.spec.md) exception — while tooltip raw values keep the aside's two-decimal format. Compute rows share the one block selector — **All** = the `summary.jsonl` category, a picked id = that block's CSV row ([DATA-19](../context/decisions/DATA.md) / [DATA-28](../context/decisions/DATA.md) / [DATA-29](../context/decisions/DATA.md)); emulate has **All only**. The model sits beside `roofline` and never alters the chart's points, series, or capability; no `speedOfLight` capability is added, so the section mount stays roofline points + capability.

## Compute fill

| Adapted field | Embed | Columns / notes | Schema SSOT |
|---------------|-------|-----------------|-------------|
| points + series | Prefer [`HardwareInfo.jsonl`](../formats/compute/HardwareInfo.jsonl.md) category `Roofline`, else the same object in [`summary.jsonl`](../formats/compute/summary.jsonl.md). Overlay only a positive `p_peak` and a positive `b_peak` (non-positive `b_peak` keeps 1600 GB/s); missing / ≤0 `p_peak` keeps the formula or example roof. Measured points from `w`/`t`/`q` still emit. Hover label is the legend name, plus the producer key when several points share a series. Units follow npu-compute `roofline性能采集.md`: `t` is whole-kernel seconds, `p_peak` is full ops, `I = w / q`, `P = w / t` (ops/s → TOps/s via `/ 1e12`) | Else GM from [`ArithmeticUtilization.csv`](../formats/compute/ArithmeticUtilization.csv.md) + [`Memory.csv`](../formats/compute/Memory.csv.md) | [METRICS](../formats/compute/METRICS_AND_TRACE.md), [view-models](../../specs/core/view-models.spec.md) |
| roofs when JSON absent | §11.8.1 from AI Core counts + that side's frequency in `HardwareInfo.jsonl` only (a shared core clock fills a side with no own clock), else product example ceilings. A `summary.jsonl` line does not replace those counts | — | |
| mix labels | [`ArithmeticUtilization.csv`](../formats/compute/ArithmeticUtilization.csv.md) dtype ratios | Normalize non-zero to % | |
| block scope | **All** = [`summary.jsonl`](../formats/compute/summary.jsonl.md) categories; block = CSV rows for GM + mix only. Chip-level `series` roofs and non-`gm` measured points stay from the All model when the block has ArithmeticUtilization or Memory rows that cannot build a GM point. A block with neither of those rows hides the chart | [DATA-19](../context/decisions/DATA.md) / [DATA-29](../context/decisions/DATA.md) | |

Code: `rooflineFromRows` / `buildRooflineViewModel` in `src/adapters/roofline.ts`.

### Legend (UI)

At the top of the raised card (**no** duplicate in-card **Roofline** title — the aside `h4` is enough), left-aligned with **TOps/s**. One CSS grid for both rows so the nth AIV / AIC swatches share a vertical edge (e.g. AIV bf16 with AIC int32 fp32). Group heads `#c4c4c4`, series labels `#8a8a8a`. **AIV:** / **AIC:** heads are independent toggles: click hides or shows that group's roofs (knees + wash) and measured points mapped via `seriesId`; off state is muted + struck through with `aria-pressed`. Op-mix (`Vec_FP32 (…%)`, …) shares the **TOps/s** alphabetic baseline above the plot — not inside the plot well. Roofs use the same series colors (`2px`; **AIV** roofs dashed, **AIC** roofs solid — both slope + plateau). Marker shapes follow the product stats sketch: **circles** for measured points off the roofs (`r=4`; `r=5` while that point's tip is open or the point is selected); **filled rounded-square** knees on each ridge (`8×8`, `rx=2`, series color, same as legend; `10×10` while that knee's tip is open or the knee is selected). Clicking a circle or a ridge square pins its tooltip so leave does not dismiss it, and hovering a different marker opens a second tip without closing the pinned one. A selected square keeps the other roofs dimmed, the same as hovering that square. The pinned tip's upper-right copy button writes the label and value lines (PR-ROOF-016). Legend hover thickens that roof and dims the others when the group is visible.

| Group | Series (colors) |
| --- | --- |
| AIV | fp16 `#8C78F0`, bp16 `#E63C82`, fp32 `#32BE8C` |
| AIC | int16 fp16 `#E53935`, int32 fp32 `#4C8DFF`, fp32 `#B4E04A`, int8 fp8 `#F0A020` |

## Emulate fill

Producer (`BIPROF_OPTS='--roofline'`) persists analyzer tables and packs them into `.npu-rep`. The viewer **does not** re-derive I/P from ExecutedInstructions / VectorUtilizations ([DATA-45](../context/decisions/interim/DATA.md#data-45)). Contract: npu-simulator `roofline_data_format.md` (architecture `v100`).

| Adapted field | Embed | Columns / notes | Status |
|---------------|-------|-----------------|--------|
| gate | [`AnalysisState.csv`](../formats/emulate/AnalysisState.csv.md) | Latest `AnalysisName = roofline` with `AnalysisPassed = 1` | Required when AnalysisState packed |
| points | [`RooflinePoints.csv`](../formats/emulate/RooflinePoints.csv.md) | `ArithmeticIntensity` → `intensity`; `PerformanceGFlops / 1000` → `performance` (TOps/s); label `{FunctionName} - {SIMD\|SIMT\|SIMT-OUT\|L0\|CUBE-OUT}` (full symbol in the tip); color by mode heuristic (SIMD→`aiv-fp16`, SIMT→`aiv-bp16`, CUBE→`aic-int16-fp16`) | **Required to show** |
| series | [`RooflineComputePeaks.csv`](../formats/emulate/RooflineComputePeaks.csv.md) × [`RooflineBandwidthPeaks.csv`](../formats/emulate/RooflineBandwidthPeaks.csv.md) | Per-`Unit` cross-product (HTML all-on roofs). `PeakGFlops / 1000` → `peakComputeTops`; `PeakGBs` → `peakBandwidthGBs`. `SIMD-UB` solid; other memory levels dashed. AIC `tf32_hf32` → `aic-tf32-hf32`; AIC `fp32` → `aic-fp32` (not `aic-int32-fp32`) | Required when shown |
| fallback | [`roofline.json`](../formats/emulate/roofline.json.md) | Debug export only when the Roofline CSVs are absent | Optional |
| mix labels | — | Empty (no ArithmeticUtilization dtype ratios) | Optional omitted |

Code: `rooflineFromEmulatePayloads` in `src/adapters/rooflineEmulate.ts` ([DATA-57a](../context/decisions/interim/DATA.md#data-57a)).

Memory-level map (CSV → debug / HTML bw key): `SIMD-UB`→SIMD/`peakBandwidthSIMD`; `SIMT-UB`→SIMT; `SIMT-OUT`→SIMT-OUT; `CUBE-L0`→L0; `CUBE-OUT`→CUBE-OUT.

## Related

- Spec: [RooflinePanel.spec.md](../../src/ui/StatsAside/RooflinePanel/RooflinePanel.spec.md)
- Decision: [DATA-65](../context/decisions/DATA.md) — Roofline | Throughput tabs + Speed Of Light (SOL) card; [DATA-37f](../context/decisions/interim/DATA.md#data-37f) — 内存单元 / 通路 / 搬运 tabs stay omitted
- Product: npu-compute §11.8 / docx §11.2.4; emulate [DATA-57a](../context/decisions/interim/DATA.md#data-57a)
