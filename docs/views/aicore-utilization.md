# AICore Utilization

| | |
|--|--|
| **Id** | `aicore-utilization` |
| **Panel / component** | `TimelineView` / `SwimlaneCanvas` (`CoreN` occupancy bars, kept while expanded) → `src/ui/TimelineView/` |
| **Capability** | _(none)_ — attached to hardware Core folders when data present; hide when absent ([DATA-30](../context/decisions/DATA.md)) |
| **Phase** | M |
| **Unification** | `adapt-mapper` |
| **Sept 30 (emulate)** | **in** ([DATA-60](../context/decisions/DATA.md) / [UI-66](../context/decisions/UI.md); [#180](https://github.com/IdeFrontend/profiling-report/issues/180)) |

## Sketches

Bar colors are the 1230 `ColorLegend_AIV0_AIV1_AIC` legend from design v215. Other occupancy chrome is the `CoreN` lane with up to three thin bars, including while the Core folder is expanded ([UI-66](../context/decisions/UI.md)).

## Purpose

Emulate **AICore utilization** overlay (MHTML §11.2.3.3 / guide §3): first-to-last instruction occupancy per `(CoreId, AIC|AIV0|AIV1)` on the timeline swimlane. Occupancy includes gaps inside each component span; it is **not** pipeline busy time. The chrome is the `CoreN` lane with at most three thin bars (start/end only), kept while the Core folder is expanded.

## View-model

| Field | Role | Required? |
|-------|------|-----------|
| `SwimThread.occupancyBars` on `CoreN` folders | Thin start/end bars + Core tooltip | **Required to show** — omit bars when no usable rows |

Bars are folder overlay chrome, not OverviewCharts series and not Trace `ph:C` memory CounterTracks ([DATA-57](../context/decisions/DATA.md)). There is no sibling **AICore utilization** Card.

## Hide rule

Omit occupancy bars when neither [`aicore_utilization.json`](../formats/emulate/aicore_utilization.json.md) nor [`AiCoreOccupancy.csv`](../formats/emulate/AiCoreOccupancy.csv.md) yields a usable `(core, component)` span ([DATA-30](../context/decisions/DATA.md)). Do **not** invent rows. When the report has no swimlane (`SwimlaneModel` null) and no occupancy/unit data, stay hidden. Util-only packs use a fallback Core tree.

## Compute fill

n/a — emulate-only surface.

## Emulate fill

| Adapted field | Embed | Columns / notes | Status |
|---------------|-------|-----------------|--------|
| `CoreN.occupancyBars` | Prefer [`aicore_utilization.json`](../formats/emulate/aicore_utilization.json.md); else [`AiCoreOccupancy.csv`](../formats/emulate/AiCoreOccupancy.csv.md) + [`CoreTypes.csv`](../formats/emulate/CoreTypes.csv.md) (+ [`KernelInfo.csv`](../formats/emulate/KernelInfo.csv.md) `frequency_ghz` for tick→µs) | See derivation | **in** |

<a id="emulate-vm-derivation"></a>

### Emulate VM field ← source (join / derivation)

| VM field | Source embed(s) | Join key(s) | Derivation |
|----------|-----------------|-------------|------------|
| Core identity | JSON `pid` / `process_name`; CSV `CoreId` | `CoreId` | JSON: `ph:"M"` `process_name` (`"Core 0"` → `Core0`), else numeric `pid` or `Core 0` / `Core0`, else missing pid → `Core0`. CSV: integer `CoreId` → `CoreN`. Blank / non-integer `CoreId` skipped |
| Bar identity | JSON `name` / `thread_name`, or CSV `CoreTypeId` → `CoreTypes.CoreTypeName` | `(CoreId, CoreTypeId)` | Labels **AIC**, **AIV0**, **AIV1** when present. Skip unresolved CoreTypeIds. Order: AIC, AIV0, AIV1. Duplicate JSON last-wins **per (core, component)**; duplicate CSV rows of the same pair → `min(TickStart)` / `max(TickEnd)`. Do **not** envelope across CoreIds |
| Interval start / end | JSON `ph:"X"` → `ts`, `ts+dur` (µs); CSV → `TickStart`, `TickEnd` | — | JSON times are **µs** on the timeline axis (ignore misleading `displayTimeUnit: "ns"`, same class as [DATA-46](../context/decisions/interim/DATA.md#data-46)). CSV ticks → µs via `KernelInfo.frequency_ghz`: `µs = ticks / (frequency_ghz × 1000)`. Missing / non-finite frequency → omit CSV path |
| Tooltip coverage | JSON `args.utilization`; CSV-derived coverage | per-core overall span | Optional tooltip value. JSON parse `%` / `0..1` / `0..100`. CSV: `(TickEnd − TickStart) / (max TickEnd − min TickStart)` over **that core’s** kept rows. Does **not** set bar height |
| Visual | — | — | `CoreN` paints up to three thin bars: width = `[start, end]`, including while the Core folder is expanded. Colors: v215 legend — dark AIV0 `#1A743E`, AIV1 `#586E0F`, AIC `#007185`; light AIV0 `#83D998`, AIV1 `#B7D16A`, AIC `#80D2E9` ([UI-66](../context/decisions/UI.md)). Hovering the Core lane lists present sub-cores under the Core name. The tip stays up when the pointer misses every bar if that tick has at least one occupancy bar, with no bar lifted and no tip row bold. Hovering a bar lifts that bar and bolds the matching tip row; leaving the bar clears the lift. The tip hides only when the tick has no occupancy bar, and it omits Sample Time |

**Metric note (normative):** `AiCoreOccupancy` is the first-to-last recorded instruction interval per core/component; gaps inside the span are included. `aicore_utilization.json` coverage is that span divided by the overall first-to-last span — time coverage, not pipeline execution fraction.

**Source shape:** **one** span per `(core, component)` (JSON: one `ph:"X"`; CSV: one occupancy envelope). Not a Trace `ph:C` multi-sample series ([DATA-60](../context/decisions/DATA.md)).

Code: `adaptEmulate` → `attachEmulateUtilizationLanes` (`src/adapters/emulateUtilLanes.ts`) after `nestEmulateHardwareTree`.

## Adapter

| Profile | Entry | Notes |
|---------|-------|-------|
| emulate | `adaptEmulate` | Attach after counters + hardware nest; survive catalog timeline switches |
| compute | — | omit |

## Related

- Product §: MHTML **11.2.3.3**; guide §3 AICore Utilization
- Index: [product-sections](product-sections.md), [timeline](timeline.md) (host swimlane)
- Format: [AiCoreOccupancy.csv](../formats/emulate/AiCoreOccupancy.csv.md), [aicore_utilization.json](../formats/emulate/aicore_utilization.json.md), [FORMAT Viewer packer](../formats/emulate/FORMAT.md#viewer-packer-sept-30)
- Decisions: [DATA-60](../context/decisions/DATA.md), [UI-66](../context/decisions/UI.md)
- Issue: [#180](https://github.com/IdeFrontend/profiling-report/issues/180)
