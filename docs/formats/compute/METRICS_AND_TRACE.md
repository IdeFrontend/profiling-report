# Metrics CSVs and Trace Semantics

How embedded files inside a `.npu-rep` (or classic sample `.rep`) map to UI panels, and what the sample timeline embeds contain (`sample.lite.rep` op1 ships the §11.14 catalog; classic packs may still use `trace.json`).

## Common CSV conventions

Most metric CSVs are keyed by:

| Column | Meaning |
|--------|---------|
| `block_id` | AI Core / block index (0…N−1) |
| `sub_block_id` | Sub-unit label (sample: `vector0`) |

Dual-prefix fields:

- `aic_*` — AI Cube / AIC-side counters (often `NA` for vector-only kernels)
- `aiv_*` — AI Vector / AIV-side counters

Missing values appear as the token `NA` (not empty). Aggregations for UI should ignore `NA` or treat as null.

Time units in CSVs are typically **microseconds** (`*(us)`). Bandwidth columns use **GB/s**. Ratios are unitless fractions (0–1) unless labeled `%`.

---

## File → UI mapping

| Embedded file | Feeds (MVP) | Feeds (Phase 2+) |
|---------------|-------------|------------------|
| [`OpBasicInfo.csv`](OpBasicInfo.csv.md) | Report summary: op name, type, task duration, block dim, device, frequencies | Hardware/op header, OP算子 tab |
| [`PipeUtilization.csv`](PipeUtilization.csv.md) | PIPE occupancy bars; lane utilization % on gutter (pipe-ratio legacy default); **时钟周期** gutter mode | Searchable pipe field list (`source/930/ComputeLoadAnalysis/screenshot.png`, `source/930/ComputeLoadAnalysisDetails/screenshot.png`) |
| [`ArithmeticUtilization.csv`](ArithmeticUtilization.csv.md) | Compute / TFLOPS-style summary inputs; Cube vs Vector split | Roofline point inputs (Vec_FP32, Vec_MISC, …) |
| [`Memory.csv`](Memory.csv.md) | Optional summary I/O bandwidth tiles (DATA-8) | Memory topology diagram + field drill-down |
| [`MemoryL0.csv`](MemoryL0.csv.md) | — | L0 path details on memory diagram |
| [`MemoryUB.csv`](MemoryUB.csv.md) | — | UB path details |
| [`L2Cache.csv`](L2Cache.csv.md) | — | Cache tab / L2 hit-rate panels |
| [`ResourceConflictRatio.csv`](ResourceConflictRatio.csv.md) | — | Stall/conflict insights in details |
| [`trace.json`](trace.json.md) | Swimlane lanes and event intervals (legacy when no §11.14 catalog file) | Dependency overlays if args provide them; markers |
| [`PipeTrace.json`](PipeTrace.json.md) | Swimlane (µs); 流水视图显示 option **pipe trace** | Multi-trace switch with Communication / AicoreOccupancy / SimtWarp ([DATA-56](../../context/decisions/DATA.md)) |
| [`CommunicationTrace.json`](CommunicationTrace.json.md) / legacy [`Communication.json`](Communication.json.md) | Swimlane (µs); option **communication 通信** | Same catalog; Communication Section (application) |
| [`AicoreOccupancy.json`](AicoreOccupancy.json.md) / legacy [`Occupancy.json`](Occupancy.json.md) | Swimlane (µs); option **occupancy** (AICore / task / block) | Same catalog; any kernel Section — not PIPE 占用率 |
| [`SimtWarpOccupancy.json`](SimtWarpOccupancy.json.md) / legacy [`SimtWarpOccpy.json`](SimtWarpOccpy.json.md) / `simt_warp_occupancy.json` | Swimlane (µs); option **warp occupy** | Same catalog; Occupancy Section |
| [`app_communication_summary.jsonl`](app_communication_summary.jsonl.md) | Duration bar 通信 / 通算重叠 overlay; 计算 stays remainder ([DATA-67](../../context/decisions/DATA.md) / PR-VM-026b) | Application Communication per-device times |
| [`summary.db`](summary.db.md) | Source PC sampling + SourceCounter named metrics ([DATA-68](../../context/decisions/DATA.md) / PR-SRC-022); unit map [DATA-66](../../context/decisions/DATA.md) | See [COLLECTION_SECTIONS](COLLECTION_SECTIONS.md) |

Sketches: [`docs/ui/`](../../ui/), [`1130/pipeline-display-filter`](../../ui/source/1130/PipelineDisplayFilter/screenshot.png).

---

## OpBasicInfo.csv

Sample row (abridged):

| Field | Sample | UI use |
|-------|--------|--------|
| Op Name | `add_custom` | Title / breadcrumb |
| Op Type | `vector` | Badge / filter |
| Task Duration(us) | `1.800036` | Total time |
| Block Dim | `8` | Aside **Blocks**; duration secondary + bar util (DATA-33e / DATA-1–32) |
| Mix Block Dim | `NA` | Mix mode (later) |
| Device Id | `0` | Device label |
| Pid | process id | Aside **进程** |
| Current Freq / Rated Freq | e.g. `1650` | Freq in summary / hardware panel; **CPU clocks** display mode ([UI-40](../../context/decisions/UI.md) / [UI-45](../../context/decisions/UI.md)) uses `currentFreq` when valid, else `ratedFreq` (MHz) as derived `cycles = ns × freqMHz / 1000`. When `PipeUtilization` has both `*_time(us)` and `*_total_cycles`, their ratio matches Current Freq on `out.rep` (1650). |

---

## PipeUtilization.csv

Primary source for **PIPE 占用率** and per-core utilization bars.

Important AIV columns (sample is vector-heavy):

| Column | Role |
|--------|------|
| `aiv_time(us)`, `aiv_total_cycles` | Block duration / block-level cycles. Gutter **时钟周期** uses **per-pipe** mapped `*_total_cycles` (e.g. `aiv_vec_total_cycles`), not block-only `aiv_total_cycles` / `aic_total_cycles`, and **not** `*_time(us)` — see [gutter-metrics.spec.md](../../../specs/core/gutter-metrics.spec.md) |
| `aiv_vec_time(us)`, `aiv_vec_ratio` | Vector pipe |
| `aiv_mte2_*`, `aiv_mte3_*` | MTE pipes + active BW |
| `aiv_scalar_*` | Scalar time, stalls, waits |
| `aiv_icache_miss_rate` | I-cache |

AIC counterparts (`aic_cube_*`, `aic_mte*_*`, `aic_fixpipe_*`, …) populate Cube / FixPipe bars when present.

**Aggregation ([DATA-28](../../context/decisions/DATA.md)):** for each pipe family (Cube, Vector, MTE1–3, FixP, Scalar), `All` (default) takes the **mean of non-`NA` ratios** across `block_id` rows from `summary.jsonl`; a picked `block_id` takes that block's `PipeUtilization.csv` row ([DATA-19](../../context/decisions/DATA.md) / [DATA-29](../../context/decisions/DATA.md)). Display as horizontal bars matching [COLOR_TOKENS](../../ui/COLOR_TOKENS.md).

**Overview charts:** Fill `OverviewSeries` from product `Sampling.json` `ph:"C"` counters — **one track per distinct counter `name` present** ([DATA-39](../../context/decisions/DATA.md)). **Hide** when empty ([DATA-32](../../context/decisions/DATA.md)). Do **not** derive from PipeUtilization ratios.

**Lane hierarchy:** Nested **Onboard → Card → Core → Unit → Pipe** comes from producer `nestCardTree` (`CoreN.Unit/PIPE` thread names) or product pid `group{N}.veccore{M}` / `group{N}.aicore{M}` ([UI-71](../../context/decisions/UI.md)). Those pids fold under **one Card0** (`groupN` is not a Card). Do not invent Card/`CoreN.*` from flat AIV pipe strings ([DATA-35](../../context/decisions/DATA.md)). Other CTEF stays as producer `thread_name` / process names.

**Card gutter 时钟周期 ([DATA-38](../../context/decisions/DATA.md) / [UI-46](../../context/decisions/UI.md)):** **labels** are **absolute clock cycles** from mapped pipe `*_total_cycles`; bare integers; **barWidth** shared with utilization (event coverage). Folders **sum distinct** pipe keys for cycle **labels** (same-key multi-core siblings count once). Dropdown = **利用率** + **时钟周期** only. Normative domain ACs: [gutter-metrics.spec.md](../../../specs/core/gutter-metrics.spec.md).

### Gutter metric modes (Card-header selector)

Per-Card dropdown on swimlane Card strips — **exactly two** selectable items when both available. Normative formula: [gutter-metrics.spec.md](../../../specs/core/gutter-metrics.spec.md) § **clockCycle formula**.

| Mode | Quantity (label) | Primary embed | Notes |
|------|----------|---------------|-------|
| 利用率 (`utilization`) | Event coverage % over model time span | [`trace.json`](trace.json.md) | label `NN%`; bar = coverage |
| 时钟周期 (`clockCycle`) | Absolute pipe **clock cycles** | `PipeUtilization.csv` mapped `*_total_cycles` | Bare cycle labels; **same barWidth as utilization**; folder labels **sum distinct keys**; hide mode when no mappable cycle data |

Default: **利用率** when available, else **时钟周期**. Aside PIPE **ratio** bars stay [DATA-28](../../context/decisions/DATA.md); aside in-bar absolute times stay [DATA-33f](../../context/decisions/interim/DATA.md) (`*_time(us)` — **not** the gutter clockCycle label). Decisions: [DATA-38](../../context/decisions/DATA.md), [UI-46](../../context/decisions/UI.md).

**Fill / midline:** both metrics — red when barWidth &lt; 50%, dash at 50% (shared event-coverage bars).

---

## ArithmeticUtilization.csv

| Column group | Role |
|--------------|------|
| `aic_cube_*_ratio`, `aic_cube_fops` | Cube arithmetic intensity / FOPS |
| `aiv_vec_*_ratio`, `aiv_vec_fops` | Vector FP32/FP16/int/misc split |

Used for summary “computing power” tiles and later **roofline** category points (`Vec_FP32`, `Vec_MISC`, …).

---

## Memory*.csv and L2Cache.csv

| File | Highlights |
|------|------------|
| [`Memory.csv`](Memory.csv.md) | L1/GM/UB BW, MTE instruction counts, path datas (KB) and BW usage % |
| [`MemoryL0.csv`](MemoryL0.csv.md) | L0A/L0B/L0C BW |
| [`MemoryUB.csv`](MemoryUB.csv.md) | UB vector/scalar R/W BW |
| [`L2Cache.csv`](L2Cache.csv.md) | Write/read hits, miss-allocate, hit rates (%) |

Phase 2 memory diagram (`source/930/MemoryLoadAnalysisDetails/screenshot.png`, `source/930/MemoryLoadAnalysisDetails/screenshot.png`): **static SVG** topology with **data-driven edge labels** from these fields ([UI-38](../../context/decisions/UI.md)). Edge geometry/thickness stays in the SVG asset. Detail lists can mirror CSV headers 1:1.

---

## ResourceConflictRatio.csv

Wait and conflict ratios (`aic_*_wait_ratio`, `aiv_vec_*_cflt_ratio`, …). Phase 2 diagnostics; not required for MVP swimlane.

---

## trace.json (Chrome Trace)

### Shape (sample)

```json
{
  "displayTimeUnit": "ns",
  "traceEvents": [ /* metadata + complete events */ ]
}
```

### Sample content characteristics

| Property | Sample `data/out.rep` |
|----------|------------------------|
| Event count | ~61 (7 metadata + 54 complete) |
| Metadata | `ph: "M"`, `name: "thread_name"` |
| Threads | `AIV0/PIPE_{S,V,M,MTE1,MTE2,MTE3,FIX}/status` |
| Complete events | `ph: "X"` with `ts`, `dur` |
| Categories | `PIPE_STATE` (state markers), `pipe_state_busy` (busy intervals) |
| Case id (args) | e.g. `MYPROF_20260711_102038`, `channel: "aiv0"` |

Busy events such as `PIPE_V_busy` / `PIPE_S_busy` are the natural rectangles for swimlane lanes. Marker events carry bitfield-like `state_PIPE_*` args useful for debugging, not necessarily as separate painted intervals.

### Mapping to swimlane model

Recommended library mapping:

```text
pid / process     → Card / process group (flat CTEF: e.g. Process 2 / AIV0)
tid / thread_name → leaf lane (PIPE_V, PIPE_S, …) — no nesting from CTEF alone
ph=X event        → Event { name, startTime=ts, duration=dur, args }
```

Time unit: prefer nanoseconds internally; convert UI axis to ms as in sketches (`0.0ms` …).

### Gap vs UI sketches

Design sketches show a **Card → 通信/计算/储存HBM → CoreN.Cube/Vec → pipe** Gantt with named ops (`MOV_OUT_TO_L1_MULTI_ND2NZ`, `DC_PRELOAD_XN_IMM`, `ProfilerStep#N`, Aten ops) and dependency links. Only Card is a group header; nested folders are lane-style rows.

The sample `out.rep` trace is a **single-channel AIV pipe-state busy timeline**, not that Card tree. Playground stress presets synthesize the Card hierarchy via `SwimThread.children`.

| Expectation | Sample reality | Spec stance |
|-------------|----------------|-------------|
| Card → category → Core → pipes | One AIV0 pipe set | **Product target** = Card tree ([DATA-31](../../context/questions/DATA.md)); stress emits it; flat CTEF uses **producer names** as-is ([DATA-35](../../context/decisions/DATA.md)) |
| Instruction names on bars | Marker / busy names | Show event `name`; richer labels when future traces include them |
| ProfilerStep bands | Not in sample | Phase 2 / when args or counter tracks exist |
| Dependencies | Not in sample | Phase 2; parse when predecessor/successor args appear |
| Overview Cube/Vector series | `Sampling.json` `ph:C` when present ([DATA-39](../../context/decisions/DATA.md)); else hide ([DATA-32](../../context/decisions/DATA.md)) | One track per counter name; hide if empty |

Writers of `.rep` files should eventually emit nested models matching the Card hierarchy. Until then, the viewer remains useful on pipe-state traces like the fixture.

---

## Fixture reference

- Container: [`data/out.rep`](../../../data/out.rep)
- Unpack: `python3 data/unpack_rep.py data/out.rep /tmp/out-rep`
