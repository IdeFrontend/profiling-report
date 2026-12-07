# AICore Utilization

| | |
|--|--|
| **Id** | `aicore-utilization` |
| **Panel / component** | `TimelineView` / `SwimlaneCanvas` (swim Card overlay) → `src/ui/TimelineView/` |
| **Capability** | _(none)_ — merged into `SwimlaneModel` when data present; hide when absent ([DATA-30](../context/decisions/DATA.md)) |
| **Phase** | M |
| **Unification** | `adapt-mapper` |
| **Sept 30 (emulate)** | **in** ([DATA-60](../context/decisions/DATA.md) / [UI-66](../context/decisions/UI.md); [#180](https://github.com/IdeFrontend/profiling-report/issues/180)) |

## Sketches

_Sketch gap:_ no dedicated mockup in `docs/ui/source/`. Chrome restored from Product issue comments on [#180](https://github.com/IdeFrontend/profiling-report/issues/180) (normal swimlane ranges + util-height bars). Guide status was “UI not available yet” — this packet is the viewer SSOT.

## Purpose

Emulate **AICore utilization** overlay (MHTML §11.2.3.3 / guide §3): first-to-last instruction **coverage** per core component (AIC / AIV0 / AIV1) on the timeline swimlane. Coverage includes gaps inside each component span; it is **not** pipeline busy time.

## View-model

| Field | Role | Required? |
|-------|------|-----------|
| `SwimlaneModel` process (AICore utilization Card) with 3 leaves | Lanes + coverage bars | **Required to show** — omit Card when no usable rows |

Leaves are ordinary swim threads (interval events and/or util-height bars), not OverviewCharts series and not Trace `ph:C` memory CounterTracks ([DATA-57](../context/decisions/DATA.md)).

## Hide rule

Omit the Card when neither [`aicore_utilization.json`](../formats/emulate/aicore_utilization.json.md) nor [`AiCoreOccupancy.csv`](../formats/emulate/AiCoreOccupancy.csv.md) yields a usable component span ([DATA-30](../context/decisions/DATA.md)). Do **not** invent rows. When the report has no swimlane (`SwimlaneModel` null), there is nowhere to merge — stay hidden.

## Compute fill

n/a — emulate-only surface.

## Emulate fill

| Adapted field | Embed | Columns / notes | Status |
|---------------|-------|-----------------|--------|
| AICore utilization Card → 3 leaves | Prefer [`aicore_utilization.json`](../formats/emulate/aicore_utilization.json.md); else [`AiCoreOccupancy.csv`](../formats/emulate/AiCoreOccupancy.csv.md) + [`CoreTypes.csv`](../formats/emulate/CoreTypes.csv.md) (+ [`KernelInfo.csv`](../formats/emulate/KernelInfo.csv.md) `frequency_ghz` for tick→µs) | See derivation | **in** |

<a id="emulate-vm-derivation"></a>

### Emulate VM field ← source (join / derivation)

| VM field | Source embed(s) | Join key(s) | Derivation |
|----------|-----------------|-------------|------------|
| Card `name` | — | — | **AICore utilization** (EN); localize later if i18n gains a key |
| Leaf identity | JSON `name` / `thread_name`, or CSV `CoreTypeId` → `CoreTypes.CoreTypeName` | `CoreTypeId` | Exactly the labels **AIC**, **AIV0**, **AIV1** when present. Skip unresolved CoreTypeIds. Order: AIC, AIV0, AIV1 (then any extra resolved labels by `localeCompare`). Duplicate JSON labels → last `ph:"X"`; duplicate CSV rows for one CoreType → `min(TickStart)` / `max(TickEnd)` envelope before coverage is derived |
| Interval start / end | JSON `ph:"X"` → `ts`, `ts+dur` (µs); CSV → `TickStart`, `TickEnd` | — | JSON times are **µs** on the timeline axis (ignore misleading `displayTimeUnit: "ns"`, same class as [DATA-46](../context/decisions/interim/DATA.md#data-46)). CSV ticks → µs via `KernelInfo.frequency_ghz`: `µs = ticks / (frequency_ghz × 1000)` (equivalently `ns = ticks / frequency_ghz`). Missing / non-finite frequency → omit CSV path (do not invent) |
| Coverage height | JSON `args.utilization` (e.g. `"68.81%"`) → percent; CSV → derive | overall span | **Coverage** = component span ÷ overall first-to-last span across recorded components ([guide §3](https://gitcode.com/churkinaleksandr/asc-vscode-draft/blob/main/profiling_report_guide.md#3-aicore-utilization-)). Not pipe-active cycles. Parse JSON strings with optional `%`; accept `0..1` fractions as ×100. CSV: `overall = max(TickEnd) − min(TickStart)` over kept rows; leaf height `% = (TickEnd − TickStart) / overall × 100` when `overall > 0` |
| Visual | — | — | **Normal swimlane** Card with one leaf per component. Each leaf paints **one bar**: horizontal range = `[start, end]`; **bar height** = coverage % of the lane ([UI-66](../context/decisions/UI.md)). Prefer JSON when both embeds exist (already carries `%` + µs). |

**Metric note (normative):** `AiCoreOccupancy` is the first-to-last recorded instruction interval per core/component; gaps inside the span are included. `aicore_utilization.json` coverage is that span divided by the overall first-to-last span — time coverage, not pipeline execution fraction.

**Source shape:** **one** span + **one** coverage % per leaf (JSON: one `ph:"X"`; CSV: one occupancy row). Not a Trace `ph:C` multi-sample series ([DATA-60](../context/decisions/DATA.md)).

Code: `adaptEmulate` → `mergeAiCoreUtilizationCard` (`src/adapters/aicoreUtilizationEmulate.ts`). Leaves reuse CounterTrack paint via a **synthetic two-point plateau** (`start → coverage%`, `end → 0`, `yMax` 100) so bar height = coverage % of the lane ([UI-66](../context/decisions/UI.md)). Gutter **利用率** from [DATA-59](../context/decisions/DATA.md) does not mirror memory-util lanes for these leaves (name is not a ratio key; mean of the plateau would dilute). Timeline bar height is the coverage SSOT.

## Adapter

| Profile | Entry | Notes |
|---------|-------|-------|
| emulate | `adaptEmulate` | Merge Card into existing `SwimlaneModel` after timeline + mem util CounterTracks when present |
| compute | — | omit |

## Related

- Product §: MHTML **11.2.3.3**; guide §3 AICore Utilization
- Index: [product-sections](product-sections.md), [timeline](timeline.md) (host swimlane)
- Format: [AiCoreOccupancy.csv](../formats/emulate/AiCoreOccupancy.csv.md), [aicore_utilization.json](../formats/emulate/aicore_utilization.json.md), [FORMAT Viewer packer](../formats/emulate/FORMAT.md#viewer-packer-sept-30)
- Decisions: [DATA-60](../context/decisions/DATA.md), [UI-66](../context/decisions/UI.md)
- Issue: [#180](https://github.com/IdeFrontend/profiling-report/issues/180)
