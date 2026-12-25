# Feature Matrix

All sketch-visible features remain **in product scope**. MVP is the first shippable slice; Phase 2+ items are deferred but specified.

Legend: **M** = MVP must-have · **P2** = Phase 2+ · **H** = host (MSTT) responsibility

## Shell and navigation

| Feature | Phase | Notes / sketches |
|---------|------:|------------------|
| Open `.npu-rep` in panel | H / M | Host opens; library renders ([PROC-2](../context/decisions/PROC.md)). Hardware or emulate profile ([PROC-6](../context/decisions/PROC.md), [PROC-7](../context/decisions/PROC.md)) |
| Open Chrome Trace `.json` in panel | H / M | Same library; aside hidden without CSVs ([PROC-3](../context/decisions/PROC.md)) |
| Detect emulate leaf (`manifest.json`) | M | Library-internal ([PROC-8](../context/decisions/PROC.md)); no second host extension |
| Emulate Sept 30 (M4): Timeline + PIPE + Memory load analysis + Memory utilization heatmap + Roofline + CANNBot (compute/memory); **性能提示** **in**; summary cards/meta **out** | M | [milestone-4](../process/roadmap/milestone-4.md); [performance-hints](../views/performance-hints.md); [DATA-47](../context/decisions/DATA.md); ArchDiagramMetrics → `archDiagram` + Layout/Cells → `memoryHeatmap` ([memory-topology](../views/memory-topology.md), [DATA-50](../context/decisions/DATA.md)); Roofline from `Roofline*.csv` ([DATA-57a](../context/decisions/interim/DATA.md#data-57a)); overview **out** — [emulate/FORMAT](../formats/emulate/FORMAT.md) |
| Emulate AICore utilization occupancy bars (AIC / AIV0 / AIV1 on CoreN, including expanded) | M | §11.2.3.3; [aicore-utilization](../views/aicore-utilization.md); [DATA-60](../context/decisions/DATA.md) / [UI-66](../context/decisions/UI.md); [#180](https://github.com/IdeFrontend/profiling-report/issues/180); hide if embeds absent |
| Simulator Phase 2: dedicated arch chrome / VF IPC / call stacks / … | P2 | MHTML §11.2.3; [DATA-48](../context/questions/DATA.md); capabilities `vfIpc`, `callStacks`, … |
| Timeline secondary tab | M | Primary view |
| OP算子 / 概览 / 源码 tabs | M | **时间线** always; **概览** (Overview) only when the pack carries operator rows (`OpBasicInfo.csv` or the `OpInfoSummary` fallback) — operator table + 低利用率 (underutilization) dock; **源码** only when the pack has a real Source model ([UI-37](../context/decisions/UI.md)). Emulate lights when ELF Source* / AsmMetrics gate passes ([DATA-53](../context/decisions/DATA.md)); gelu ships demo AsmMetrics + Cross-Instruction Bank Conflicts ([DATA-61](../context/decisions/DATA.md) / #184) + SIMD Stall Sampling stack bars ([DATA-64](../context/decisions/DATA.md) / [UI-69](../context/decisions/UI.md) / #183). VF Top-down is a source **VFCALL** column ([UI-73](../context/decisions/UI.md) / #343), not a separate view. Per-line packs light it from exported `SourceLineMetrics` `VfCall*` counts on the `VF`/`VFI` call line, including scalar code ([DATA-72](../context/decisions/DATA.md)); packs that omit those columns keep the shared mix on VF-class lines. **详情** / **缓存** are not in the chrome. OP算子 = brand / multi-op selector. Compute packing / heat tint still open ([DATA-52](../context/questions/DATA.md), [UI-57](../context/questions/UI.md)–[UI-59](../context/questions/UI.md)). |
| Host explorer / performance tree | H | `source/930/EntryPoint/screenshot.png` left rail |
| Keep Insight for `.bin` | H | See formats comparison |

## Toolbar

| Feature | Phase | Notes / sketches |
|---------|------:|------------------|
| Search events | M | Fuzzy optional later |
| Zoom slider / zoom to fit | M | |
| Keyboard shortcut help | M3 | `keyboard` glyph button (first action); 快捷键说明 popover listing mouse / keyboard / combined bindings |
| User guide | M | Rightmost `help` glyph; opens `userGuideUrl` in a new tab. Default follows locale: Chinese `https://gitcode.com/cann/asc-vscode/blob/master/profiling-report.md`, English `https://gitcode.com/cann/asc-vscode/blob/master/profiling-report.en.md` |
| Download HTML report | optional | Self-contained file:// HTML for share-out / CI — **not** MSTT packaging. Toolbar control is opt-in (`allowHtmlExport`); CLI is `npu-rep-html` / `generate:html-report`. |
| Toggle stats / report panel | M | |
| Time-range measure / 度量模式 | M2 | Toolbar caliper; drag `[t0,t1]`; shaded band + Δt; **local overlay only** — does not recompute the aside. Sketch: [`v930/task-measure-mode`](./source/930/TaskTimeMeasurementMode/screenshot.png) |
| Timeline markers | P2 | `source/930/EntryPoint/screenshot.png` annotations |
| Show/hide dependency links | P2 | |
| Task display unit (auto s/ms/µs/ns or CPU clocks) | M | Two-tier auto ([UI-40](../context/decisions/UI.md)): axis/cursor from viewport / overview density; tooltip/detail/Δt per-value. No manual dropdown. Optional **CPU clocks** when OpBasicInfo freq present — **derived** `ns × freq` ([UI-45](../context/decisions/UI.md)); tooltip + detail only. |
| Baselines (对比基线) picker | M | add-baseline glyph after the aside toggle; the popover lists the host's report list (`recentBaselines`) as checkboxes — every toggle and 添加报告文件 / **Add report file** applies immediately; 基线对比 / **Compare baselines** starts the comparison and closes the picker, and while comparing the same slot is 取消对比 / **Cancel comparison** (clears the rows, keeps the checked set). Compare is disabled with nothing checked. The aside's comparison bar renders only while comparison rows exist — one row per `baselineRows` entry, report + operator dropdowns, `+`/`−` (the first row is not removable; one row per operator of every checked baseline, the `+` disables at the sum of their operator counts, so a report repeats with different operators); row 0 is the primary and paints the inline deltas, the other rows are compared separately (never an average) and surface only in the per-value hover popups. Storage is host-owned — the library renders and forwards only; host-adapted `baselineReports` packs (keyed by baseline id) paint the comparison. Playground **and the exported HTML shell** bundle the host contract, so the offline artifact keeps the control ([baselines](../views/baselines.md), [BaselinePicker](../../src/ui/ReportToolbar/BaselinePicker/BaselinePicker.spec.md)) |
| Layer / display control (extra options, clock cycles) | P2 | Same popover surface; more options later |
| 流水视图显示 (multi-timeline radio selector) | M | Switch among present §11.14 CTEF embeds (`CommunicationTrace` / `Communication` / `AicoreOccupancy` / `Occupancy` / `SimtWarpOccupancy` / SimtWarp legacy / `PipeTrace`) plus the emulate native trace (one pipe-trace row); stays visible while the selector list is non-empty (one §11.14 catalog file or the emulate native trace), hide it when the list is empty — a classic `trace.json` leaf renders a timeline but no menu row; omit unmatched `stat` ([DATA-56](../context/decisions/DATA.md)). Sketch: [`1130/pipeline-display-filter`](./source/1130/PipelineDisplayFilter/screenshot.png) |
| Settings | P2 | |

## Swimlane

| Feature | Phase | Notes / sketches |
|---------|------:|------------------|
| Time axis + playhead | M | Times in **ns**; display unit **auto-scales** ([UI-40](../context/decisions/UI.md)) |
| Cube / Vector overview charts | M | From `Sampling.json` `ph:C` — all counters present ([DATA-39](../context/decisions/DATA.md)); **hide** if empty ([DATA-32](../context/decisions/DATA.md)); with 流水视图显示, only while **pipeTrace** (or catalog absent) — hide for communication / occupancy / warpOccupy ([DATA-56](../context/decisions/DATA.md)); per-track pin → sticky strip above pinned lanes (PyPTO) |
| Hierarchical lane gutter + util bars | M | Onboard/Simulator → Card → Core → Unit → Pipe → Slot ([UI-71](../context/decisions/UI.md)); **only** the root is group header; nested folders = lane-style expanders + util. Producer/stress **fixed** names ([DATA-35](../context/decisions/DATA.md)); flat CTEF still valid. Mid-row 统计 control **deferred** ([UI-47](../context/questions/deferred.md)) — do not ship. |
| Card-header gutter metric selector | M | Per-Card dropdown (**利用率** + **时钟周期**); shared event-coverage bars; clockCycle labels = absolute `*_total_cycles` — [`gutter-metrics.spec.md`](../../specs/core/gutter-metrics.spec.md), [`DATA-38`](../context/decisions/DATA.md), [`UI-46`](../context/decisions/UI.md), [`SwimlaneView.spec.md`](../../src/ui/TimelineView/SwimlaneView/SwimlaneView.spec.md); sketch [`v930/entry`](./source/930/EntryPoint/screenshot.png) |
| Uniform event-sequence lane background + horizontal row dividers | M | No zebra striping; fill `--pr-lane-fill` (`#1F1F1F` dark / `#F3F3F3` light); each lane paints `--pr-lane-divider` on top and bottom (dark `#3a3a3a`, light `rgba(0,0,0,0.04)`), so adjacent rows stack to a 2px seam. Timeline ↔ aside seam is `--pr-aside-seam` (dark `#3A3A3A`, light `rgba(0,0,0,0.12)`) ([UI_OVERVIEW](UI_OVERVIEW.md)) |
| Colored event rectangles | M | Normative colors [COLOR_TOKENS](COLOR_TOKENS.md) |
| Sub-Core utilization (CounterTrack on unit folders) | M | Emulate [`UnitUtilization.csv`](../formats/emulate/UnitUtilization.csv.md) → AIC / AIV0 / AIV1 CounterTrack per `(CoreId, CoreType)` (step-after; chart stays while the unit folder is expanded) ([#181](https://github.com/IdeFrontend/profiling-report/issues/181) / [DATA-63](../context/decisions/DATA.md) / [UI-68](../context/decisions/UI.md)) |
| AICore utilization occupancy bars (emulate) | M | `CoreN` lane, including while expanded; up to three thin AIC / AIV0 / AIV1 start/end bars; hover the Core lane for the presence tooltip titled with the Core name; a bar miss keeps the tip and highlights no unit ([UI-66](../context/decisions/UI.md) / [DATA-60](../context/decisions/DATA.md)); [aicore-utilization](../views/aicore-utilization.md) |
| Multi-height lanes (overlapping events) | M | A leaf lane whose events overlap in time splits into non-overlapping sub-rows under one title (`source/930/MultipleTasksHeightIncreased/screenshot.png`); row height grows by `rowCount × 22px` |
| Event labels when wide enough | M | Vertically centered in block; horizontally centered in visible (clipped) event rect |
| Adjacent-event gap measure (hover) | M | Default-mode hover in the free gap between adjacent events shows a transient, non-interactive Δt overlay (border sticks + arrow); does not change selection or window |
| Alt event measure (Alt+click + hover) | M | Default-mode Alt+click anchor + Alt+hover Δt to an event edge or free cursor (same-lane reuse, cross-lane dashed connector, or full-height cursor line); ephemeral, does not change selection or window |
| Zoom / pan (wheel, Shift+wheel, slider) | M | See [INTERACTIONS](INTERACTIONS.md); W/S/A/D → P2 ([PACKAGING_SUGGESTIONS](../context/PACKAGING_SUGGESTIONS.md)) |

| ProfilerStep background bands | P2 | Needs data |
| Dependency bezier links | P2 | `source/930/EntryPoint/screenshot.png` |
| Pin lane (gutter pushpin) | P2 | Leaf only this iteration (`#51`). **Folder pin deferred** — [UI-44](../context/questions/deferred.md); parked on `feat/pin-grouping-nodes` (PR #69). Sketch: `source/930/ReportStatisticsMoreHardwareInfo/screenshot.png` |
| Pin lane / context menu | P2 | `source/930/TaskContextMenu/screenshot.png` (Pin row + global Shift+P; separate from gutter icon) |
| Multi-select time slice summary | P2 | Marquee drag; `source/930/TaskSelectionBox/screenshot.png` |

## Interactions (see also INTERACTIONS.md)

| Feature | Phase | Notes / sketches |
|---------|------:|------------------|
| Hover tooltip (name, start, dur, end) | M | `source/930/TaskHover/screenshot.png` |
| Single select → detail | M | |
| Multi-select | P2 | Unmodified drag marquee + Slices dock + axis Δt — [INTERACTIONS](INTERACTIONS.md) |
| Context menu | P2 | |
| Timeline time-range measure (度量模式) | M2 | Replaces prior “Measure / cross-lane rulers” row. See Toolbar + [INTERACTIONS](INTERACTIONS.md). Aside is not recomputed for the measured range. |

## Right panel

Delivery: **M** = timeline MVP; **M1** = [roadmap M1](../process/roadmap/milestone-1.md) demo-data aside; **M2** = [roadmap M2](../process/roadmap/milestone-2.md).

| Feature | Phase | Notes / sketches |
|---------|------:|------------------|
| Report summary (time, compute, BW, util) | M | **2×2:** duration [DATA-33a](../context/decisions/interim/DATA.md)/[DATA-33e](../context/decisions/interim/DATA.md); compute Cube\|Vector [DATA-33h](../context/decisions/interim/DATA.md); bandwidth 读\|写 [DATA-8](../context/decisions/DATA.md) / [DATA-5](../context/decisions/DATA.md)–[DATA-7](../context/decisions/DATA.md); AICore 并行\|负载 [DATA-9](../context/decisions/DATA.md)/[DATA-10](../context/decisions/DATA.md) — [VIEW_DATA_REQUIREMENTS](../formats/VIEW_DATA_REQUIREMENTS.md) |
| Aside shell (title, close, meta, 更多) | M | Close on **report** shell only (hides aside); overlay headers omit × and use back (PR-STATS-006b); meta hide-if-missing; **更多** always opens (UI-30, UI-31) — [StatsAside](../../src/ui/StatsAside/StatsAside.spec.md), [INTERACTIONS](INTERACTIONS.md) |
| PIPE occupancy bars | M | `All` = `summary.jsonl` `PipeUtilization` mean non-`NA`, a picked id = that block's `PipeUtilization.csv` row ([DATA-28](../context/decisions/DATA.md) / [DATA-19](../context/decisions/DATA.md) / [DATA-29](../context/decisions/DATA.md)); All \| block switcher when >1 block (PR-STATS-014b); scale ticks stay readable when the aside is narrowed (PR-STATS-012b); **hide** if missing |
| Cube \| Vector PIPE toggle (MIX only) | M1 | [`v930/compute-load`](./source/930/ComputeLoadAnalysis/screenshot.png); non-MIX shows relevant side only |
| Cube \| Vector 0 \| Vector 1 PIPE toggle (emulate) | M | [UI-54](../context/decisions/UI.md) / #196; sides `aic`/`aiv0`/`aiv1`; both vectors → 3-way; AIC+one AIV → Cube\|Vector; single side → plain label (not chip); never average AIV0/AIV1 |
| Compute-load detail tabs | M1 | `PipeUtilization` \| `Pipe Utilization` ([UI-55](../context/decisions/UI.md): hist embed → sparse `aic_`/`aiv0_`/`aiv1_` `*_ratio`) \| `ArithmeticUtilization` \| `ResourceConflictRatio` (#3); searchable field lists (filter + highlight, [UI-43](../context/decisions/UI.md)); hist preferred + omit PipeUtilization when hist present |
| Memory detail tabs + block + 查看全部 | M1 | Memory L1 / L2Cache / Memory L0 / Memory UB; block switcher [DATA-19](../context/decisions/DATA.md) / [DATA-29](../context/decisions/DATA.md); 查看全部 [DATA-33d](../context/decisions/interim/DATA.md) (#4); searchable field lists (filter + highlight, [UI-43](../context/decisions/UI.md)); with a baseline selected the **All** summary-category list paints the same per-field delta badges as compute 详情 (memory-category ids only, values paired by category id + field key; picked-block CSV tabs stay plain values) — [baselines](../views/baselines.md) |
| Roofline bottleneck chart | M | Compute: multi-series roofs per npu-compute §11.8. A vector / AIV Op Type shows AIV roofs and points only; a cube / AIC Op Type shows AIC only; MIX, blank, or unrecognized (including `AiCore`) keep both groups ([DATA-37](../context/decisions/DATA.md)). Emulate: `Roofline*.csv` dtype×bandwidth roofs ([DATA-57a](../context/decisions/interim/DATA.md#data-57a)); adapter derives `roofline` when points exist. Legend titles toggle each series; AIV/AIC heads toggle the group and stay on while any child is on (PR-ROOF-010 / #293 / #380). Dense legends scroll horizontally with AIV/AIC heads pinned (#482). 内存单元 / 通路 / 搬运 + L2 omitted (DATA-37c/f). `source/930-legacy/v930/roofline-card-2026-10-15.png` / [`1130/roofline-throughput`](./source/1130/RooflineThroughput/screenshot.png) / [milestone-3](../process/roadmap/milestone-3.md) |
| Speed Of Light card | M2 | **Speed Of Light (SOL) [%]**: Cube / Vector / Memory bars read directly from the producer's `SpeedOfLightData.csv` (independent analyzer metrics; never derived from Roofline / PIPE / bandwidth rows), each on a 0–100% track with a hatched remainder and integer percents. Its own stacked section after Roofline, not a Roofline tab ([DATA-65](../context/decisions/DATA.md), issue [#384](https://github.com/IdeFrontend/profiling-report/issues/384)); emulate-only (npu-compute never carries it, so the section stays hidden); no bars → section omitted; no capability gate. [`1130/RooflineThroughput`](./source/1130/RooflineThroughput/screenshot.png) |
| Hardware info details | M1 | **Source confirmed:** `HardwareInfo.jsonl`; OpBasicInfo fallback ([DATA-34a](../context/decisions/interim/DATA.md)). **更多** always opens; show details when present, else **缺少 hardware info** (UI-30, UI-31) |
| Memory topology diagram | M2 | Static SVG + **data-driven edge labels** ([UI-38](../context/decisions/UI.md), changelog #5); `All` = `summary.jsonl` category means, a picked id = that block's CSV row ([DATA-19](../context/decisions/DATA.md) / [DATA-29](../context/decisions/DATA.md)); diagram mounts only when the block is *drawable* (a plated edge value or the L2 plate, PR-VM-018); L2 Peak(%) ([DATA-20](../context/decisions/DATA.md); AIC-row link values open with [DATA-41](../context/questions/DATA.md), and its corridor plate reads the producer's `GM -> UB` field per [DATA-43](../context/decisions/DATA.md)); in-box unit badges at the six chrome plate positions — **AIC Scalar / AIV Scalar / Vec / Cube / SIMT / the AIV Scalar unit box** — from `PipeUtilization` ([UI-49](../context/decisions/UI.md), PR-MEMTOP-016; SIMT is demo-only); **comparison mode** adds only an arrow badge, horizontally centred below every node percentage — the six unit badges and the L2 peak, red up / green down — never on the arrows' GB/s values, with the values in the badge's hover popup; no baseline selected means no badge nodes ([baselines](../views/baselines.md)); **详情** and stacked-diagram right-click open memory CSV overlay ([UI-35](../context/decisions/UI.md), PR-MEMTOP-008 / PR-STATS-017b); diagram **zoom bar** (缩小 / `%` / 放大 / 适应窗口, PR-MEMTOP-015) whose every step **keeps the middle of the box on the same part of the drawing** (PR-MEMTOP-018), with the zoomed diagram **drag-pannable** beside its scrollbars (PR-MEMTOP-017) and **全屏** covers `.pr-root` (PR-MEMTOP-014 / PR-STATS-033, PR-ROOT-009); overlay right-click does not open CSV (PR-ROOT-010 / PR-MEMTOP-008b) |

## Selection details

| Feature | Phase | Notes / sketches |
|---------|------:|------------------|
| Name + start/duration/end | M | |
| Producer `args` parameter rows (DetailParameter) | M | Verbatim keys; hides transport `event_id` / `dependencies` / `cat`. Emulate SIMD Bank Conflicts (guide §10 / [#182](https://github.com/IdeFrontend/profiling-report/issues/182)): `conflict_count` + `conflict_instructions` when present on the selected event — [UI-67](../context/decisions/UI.md) / [DATA-62](../context/decisions/DATA.md); [event-details](../views/event-details.md). No dedicated conflict lattice/table. |
| Source paths / PC address | P2 | |
| Dependency mini-graph + depth filters | P2 | `source/930/EntryPoint/screenshot.png` |

## Non-functional

| Feature | Phase | Notes |
|---------|------:|-------|
| Vue 3 library packaging | M | See architecture |
| Dark and light theme + CSS variables | M | Host `theme="light"` flips `--pr-*` ([COLOR_TOKENS](COLOR_TOKENS.md), #395) |
| i18n hooks (EN/ZH) | M | Host `locale` prop; catalog in `src/i18n` — [LOCALIZATION.md](LOCALIZATION.md) |
| Dense-trace WebGL path | M | Hybrid implemented (`WebGlSwimlaneRenderer` + Canvas overlay); Canvas fallback when WebGL2 unavailable — [SWIMLANE_IMPLEMENTATIONS](../archive/research/SWIMLANE_IMPLEMENTATIONS.md) |
| Canvas 2D renderer | M | Fallback / forced via `preferRenderer: 'canvas'` |
| Visual regression fixtures | P2 | First functional fixture: `data/out.rep` ([DATA-31a](../context/decisions/interim/DATA.md)); sketch-faithful golden later |

## Explicitly out of MVP (still may be later)

- PyPTO AICPU E2E mode, Mix/wrap, three-column compute-graph jumps
- MindStudio system/cluster/serving modes
- Replacing Insight for `.bin`
