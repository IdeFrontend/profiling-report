# UI designer requests

Prioritized Octo/HDesign mockup requests from open GitHub issues, compared against the current design inventory ([`DESIGN_INDEX.md`](./DESIGN_INDEX.md), [`source/930/`](./source/930/), [`source/1130/`](./source/1130/), and [`source/930-legacy/`](./source/930-legacy/)).

**Audience:** UI designer (export frames → ingest with `npm run design:sanitize`).  
**Scope:** open product/UI work + shipped features without faithful Octo screens.  
**Excluded:** `needs-decision` product questions, process/docs hygiene, playground-only bugs (see [Excluded](#excluded)).

Inventory snapshot (this doc’s baseline):

| Batch | What it covers |
|-------|----------------|
| [`source/930/`](./source/930/) | Timeline chrome, stats aside, PIPE, memory details, heat zoom, tooltips/menus, CANNBot, … |
| [`source/1130/`](./source/1130/) | Baselines flows, source **compare**, 流水视图显示 (pipeline view display) radio, PerformanceOverview, RooflineThroughput, `CannWorkButtonIdle` / `CannWorkInvokedLoggedIn` / `CannWorkInvokedLoggedOut` |
| Legacy gaps | Source dual-pane jpeg only; roofline card PNG only; memory fullscreen overlay jpeg only; chrome SVG only (authoritative: [`930-legacy/v930-chrome/memory-topology.svg`](./source/930-legacy/v930-chrome/memory-topology.svg)) |

Already labeled `design needed` on GitHub: [#217](https://github.com/IdeFrontend/profiling-report/issues/217), [#193](https://github.com/IdeFrontend/profiling-report/issues/193), [#192](https://github.com/IdeFrontend/profiling-report/issues/192).

---

## P0 — New views (no Octo screens)

| # | Request | Issue(s) | Existing mockups | Deliverables |
|---|---------|----------|------------------|--------------|
| 1 | **Speed of Light view** | [#328](https://github.com/IdeFrontend/profiling-report/issues/328) | Reference screenshot in issue comment only — no Octo screen | Ascend-styled full panel: layout, metric bars/gauges, empty + loading, placement in report chrome (aside vs tab) |
| 2 | **VF Top-down** | [#340](https://github.com/IdeFrontend/profiling-report/issues/340), [#343](https://github.com/IdeFrontend/profiling-report/issues/343) | [`1230/VFCall_SourceCode`](./source/1230/VFCall_SourceCode) — **VFCALL** column on the source metrics table. Product: no separate view ([#343](https://github.com/IdeFrontend/profiling-report/issues/343#issuecomment-7585359674)). VF IPC / call stacks stay **out-of-scope** | Shipped as the source column ([UI-73](../context/decisions/UI.md)), not an aside |

---

## P1 — Explicit `design needed` + architecture diagram cluster

| # | Request | Issue(s) | Existing mockups | Deliverables |
|---|---------|----------|------------------|--------------|
| 3 | **AI Core utilization visualization** | [#217](https://github.com/IdeFrontend/profiling-report/issues/217), [#180](https://github.com/IdeFrontend/profiling-report/issues/180) | None for occupancy overlay / dedicated panel. Data: `aicore_utilization.json` / `AiCoreOccupancy` | Occupancy overlay or panel frames; coordinate with out-of-scope call for §11.2.3.3 |
| 4 | **Architecture diagram — remove non-simulatable blocks** | [#193](https://github.com/IdeFrontend/profiling-report/issues/193) | Current chrome: [`memory-topology.svg`](../../src/ui/StatsAside/MemoryTopologyPanel/memory-topology.svg) + 930 memory screens | Revised simulator-only topology chrome (blocks without sim stats removed) |
| 5 | **Pipe add/remove (checkbox filter)** | [#192](https://github.com/IdeFrontend/profiling-report/issues/192) | Partial: [`1130/PipelineDisplayFilter`](./source/1130/PipelineDisplayFilter/) — 流水视图显示 (pipeline view display) radio **and** per-pipe checkboxes (`SCALAR`, `MTE*`, `CUBE`, `FIXP`, `CACHEMISS`, `CoreN.*`) | Global pipe add/remove UX + empty / all-hidden states (checkbox strip is the closest existing reference) |
| 6 | **SIMT/SIMD/Vector redesign** | [#195](https://github.com/IdeFrontend/profiling-report/issues/195) | Current topology chrome (SIMT/SIMD unequal, not grouped) | Equal visual weight; SIMT+SIMD grouped inside Vector (e.g. dotted region); update topology frames |
| 7 | **Unit utilization % on diagram nodes** | [#203](https://github.com/IdeFrontend/profiling-report/issues/203) | **Shipped** in `MemoryTopologyPanel` (`PLATE_SLOTS` for Scalar / Vec / Cube / SIMT + baseline delta badges; sketch pins e.g. `57.90%`). No faithful Octo of those in-box % plates | Octo frames of the shipped topology % plates; any dedicated UnitUtilization chart beyond topology is owned by row **#10** / [#181](https://github.com/IdeFrontend/profiling-report/issues/181) |
| 8 | **SIMT label rename** | [#202](https://github.com/IdeFrontend/profiling-report/issues/202) | Current “SIMT” label on topology | Label treatment: “SIMT data cache” / “SIMT cache” |
| 9 | **Core ID in multicore timeline** | [#197](https://github.com/IdeFrontend/profiling-report/issues/197) | 930 entry/gutter show Core lanes; no dedicated Core-ID chrome brief | Where Core N appears (gutter, card header, event chrome) for multi-core reports |

---

## P1 — Emulate “data yes, UI no” surfaces

For each row: propose surface type (timeline overlay / table / aside) and ship at least one **populated** and one **empty** state.

| # | Request | Issue(s) | Existing mockups | Deliverables |
|---|---------|----------|------------------|--------------|
| 10 | **Sub-Core / UnitUtilization chart** (beyond PIPE) | [#181](https://github.com/IdeFrontend/profiling-report/issues/181) | PIPE only: [`930/ComputeLoadAnalysis`](./source/930/ComputeLoadAnalysis/) | Dedicated `UnitUtilization` chart / counter-lane surface |
| 11 | **SIMD Bank Conflicts (scatter/gather)** | [#182](https://github.com/IdeFrontend/profiling-report/issues/182) | Hints dock may mention conflicts; no conflict lattice / table | Conflict visualization (overlay, table, or aside) |
| 12 | **SIMD Stall Sampling** | [#183](https://github.com/IdeFrontend/profiling-report/issues/183), [#379](https://github.com/IdeFrontend/profiling-report/issues/379) | **Shipped** chrome: [`1230/VFCall_SIMDStallSampling`](./source/1230/VFCall_SIMDStallSampling/) ([UI-69](../context/decisions/UI.md)) | Assembly `stackBar` + tip (done); further surfaces only if Product reopens |
| 13 | **Cross-Instruction Bank Conflicts** | [#184](https://github.com/IdeFrontend/profiling-report/issues/184) | None | Distinct from #11; cross-instruction conflict surface |

---

## P2 — Interaction / polish states

| # | Request | Issue(s) | Existing mockups | Deliverables |
|---|---------|----------|------------------|--------------|
| 14 | **Fold/unfold pipe instructions** | [#191](https://github.com/IdeFrontend/profiling-report/issues/191) | Swimlane / PIPE screens show expanded pipes | Folded + unfolded gutter/lane states with controls |
| 15 | **Icache hit vs miss colors** | [#291](https://github.com/IdeFrontend/profiling-report/issues/291) | Lane colors for ICACHE_* exist; hit/miss share look | Distinct hit vs miss event colors (miss suggested red) + token note |
| 16 | **Roofline sticky / selectable point info** | [#254](https://github.com/IdeFrontend/profiling-report/issues/254) | Legacy roofline card + [`1130/RooflineThroughput`](./source/1130/RooflineThroughput/) | Selected-point persistent, copyable info line |
| 17 | **Assembly / Source syntax highlighting palette** | [#299](https://github.com/IdeFrontend/profiling-report/issues/299) | **Shipped** palette: [`1230/DesignSpec_CodeFontColorPalette`](./source/1230/DesignSpec_CodeFontColorPalette/) ([UI-70](../context/decisions/UI.md)) | Assembly `--pr-asm-*` mapped; Source stays Sudu |
| 18 | **Source metric ranked navigation / sort** | [#298](https://github.com/IdeFrontend/profiling-report/issues/298) | Partial: [`1130/SourceCodeCompare`](./source/1130/SourceCodeCompare/) (+ `SourceCodeCompareFromTab`) already shows `Navigate By` (e.g. Instructions Executed) | Asc/desc ranked sort affordance on the existing Navigate By control |
| 19 | **Folder / group pin** | [#325](https://github.com/IdeFrontend/profiling-report/issues/325) (UI-44, deferred) | Leaf pin crop: [`930/ReportStatisticsMoreHardwareInfo`](./source/930/ReportStatisticsMoreHardwareInfo/) | Folder/Card pin hover + pinned states |
| 20 | **流水视图显示 (pipeline view display) always visible (single-trace)** | [#335](https://github.com/IdeFrontend/profiling-report/issues/335) | [`1130/PipelineDisplayFilter`](./source/1130/PipelineDisplayFilter/) (multi-trace) | Toolbar state when only one trace: always visible (enabled or disabled) vs current hide-when-&lt;2 |

---

## Design debt — shipped / specified without faithful Octo frames

Request these even when there is no matching open feature issue. Behavior specs already exist; designers should catch up Octo to the shipped product.

| # | Request | Spec / notes | Existing mockups | Deliverables |
|---|---------|--------------|------------------|--------------|
| 21 | **Baselines as-shipped** | [`baselines.md`](../views/baselines.md) diverges from 1130 “Add baseline” flows (PR #273) | 1130: `NoBaseline`, `BaselineAddAndSelectGuide`, `BaselineAdded*`, `BaselineInProgressCancelCompare`, … | Checkbox picker + Compare/Cancel; aside comparison rows `+/−`; multi-baseline delta hover popup on cards / PIPE / topology |
| 22 | **Source \| Assembly main view** | [`source.md`](../views/source.md) | Legacy jpeg only: [`930-legacy/.../source-correlation.jpeg`](./source/930-legacy/v930-source/source-correlation.jpeg). 1130 covers **compare** (`SourceCodeCompare*`) | Full Octo Source \| Assembly dual-pane (idle, metrics, sparse/missing-embed) |
| 23 | **Roofline card refresh** | Copy [#292](https://github.com/IdeFrontend/profiling-report/issues/292) shipped (`t('roofline')`); still need Octo frames for the new title + sticky selection (#16) | Legacy PNG + [`1130/RooflineThroughput`](./source/1130/RooflineThroughput/) | Updated card with “Roofline performance model” + selection states |
| 24 | **Roofline AIC/AIV legend toggles** | [#293](https://github.com/IdeFrontend/profiling-report/issues/293) / [#380](https://github.com/IdeFrontend/profiling-report/issues/380) — per-series titles + group heads; control lives in `RooflinePanel.vue` | [`1230/RooflineDisplayOptimization`](./source/1230/RooflineDisplayOptimization/) (hide-all / hide-one / show-one + `#666666` off) | Shipped against that frame; keep if appearance drifts |
| 25 | **Memory topology fullscreen + heatmap panel** | [`memory-topology`](../views/memory-topology.md), UI-60 | Legacy: [`930-legacy/.../memory-topology-fullscreen.jpeg`](./source/930-legacy/v930-sim/memory-topology-fullscreen.jpeg). Zoom in-aside: 930 `MemoryLoadAnalysisZoomFullscreen*` | Octo export of fullscreen overlay + heat panel (tabs, legend, grid) |
| 26 | **Gap measure + Alt event measure** | [`INTERACTIONS.md`](./INTERACTIONS.md) (implemented) | No dedicated frames | Default-mode gap Δt overlay; Alt+click anchor + Alt+hover measure |
| 27 | **Keyboard shortcut help popover** | [`FEATURE_MATRIX.md`](./FEATURE_MATRIX.md) M3 | None | `keyboard` glyph + 快捷键说明 (keyboard shortcut help) popover (mouse / keyboard / combined) |
| 28 | **HTML export toolbar control** | FEATURE_MATRIX optional (`allowHtmlExport`) | None | Opt-in download-HTML control in toolbar |

---

## Excluded

Not designer requests (keep out of Octo backlog until Product reopens them as UI work):

- The open `needs-decision` issues (#305, #306, #307, #309, #311–#314, #321–#324) and PKG / DATA / PROC / UI product questions (closed #308, #310, #315–#320 are already decided)
- [#334](https://github.com/IdeFrontend/profiling-report/issues/334) playground project-root button
- [#304](https://github.com/IdeFrontend/profiling-report/issues/304) open-questions hygiene
- Pure copy rename [#292](https://github.com/IdeFrontend/profiling-report/issues/292) — shipped in product copy; Octo catch-up stays in row **#23**

---

## How to deliver designs back into the repo

1. Export Octo/HDesign screens (zip).
2. Ingest with the design-tools skill: `npm run design:sanitize -- <path-to.zip>` (see [`.agents/skills/design-tools/SKILL.md`](../../.agents/skills/design-tools/SKILL.md)).
3. Confirm the new/changed screens appear in [`DESIGN_INDEX.md`](./DESIGN_INDEX.md), then strike or move the matching rows above.
