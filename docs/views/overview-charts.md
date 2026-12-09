# Overview charts

| | |
|--|--|
| **Id** | `overview-charts` |
| **Panel / component** | `OverviewCharts` → `src/ui/TimelineView/OverviewCharts/` |
| **Capability** | _(none)_ |
| **Phase** | M |
| **Unification** | `gap` (emulate) |
| **Sept 30 (emulate)** | **hide** |

## Sketches

**Component crops:** ![Overview charts](../../src/ui/TimelineView/OverviewCharts/visual/overview-charts.png)

_Product v930 full-frame crop for overview tracks alone is thin; use component visual as normative until a dedicated mockup lands._

## Purpose

Cube/Vector (or counter-named) overview series above the swimlane — sampling counters over time.

## View-model

| Field | Role | Required? |
|-------|------|-----------|
| `reportModel.overviewSeries[]` | Tracks `{ id, label, points[{t,v}] }` | **Required to show** |

## Hide rule

No `OverviewSeries` → **hide** the chart region entirely ([DATA-32](../context/decisions/DATA.md)). Do **not** invent series from PipeUtilization ratios.

When 流水视图显示 is active ([DATA-56](../context/decisions/DATA.md)): show 统计分析 only for **pipeTrace** (or when the catalog is absent / legacy classic swimlane). Hide while **communication**, **occupancy**, or **warpOccupy** is selected, even if `overviewSeries` is non-empty.

## Compute fill

| Adapted field | Embed | Columns / notes | Schema SSOT |
|---------------|-------|-----------------|-------------|
| `overviewSeries` | [`Sampling.json`](../formats/compute/Sampling.json.md) `ph:"C"` | One series per counter `name`; µs→ns ([DATA-39](../context/decisions/DATA.md)) | [METRICS](../formats/compute/METRICS_AND_TRACE.md) |

<a id="vm-derivation"></a>

### VM field ← source (join / derivation)

| VM field | Source embed(s) | Join key(s) | Derivation |
|----------|-----------------|-------------|------------|
| `overviewSeries[]` | [`Sampling.json`](../formats/compute/Sampling.json.md) / [`sampling.json`](../formats/compute/Sampling.json.md) | group by counter `name` (no FK) | CTEF `ph:"C"` only; `args.value` must be finite number |
| `overviewSeries[].id` / `label` | same | `name` | Both = counter `name` |
| `overviewSeries[].points[{t,v}]` | same | — | `t = ts × 1000` (µs→ns); `v = args.value`; sort by `t` |

Empty → `[]` → hide ([DATA-32](../context/decisions/DATA.md)). Code: `overviewSeriesFromSampling` in `adaptRep.ts`.

<a id="visualization-logic"></a>

### Visualization logic (docx §11.2.7)

Docx placeholder samples (`{"category":"Cube",1:1,2:2}` / Vector) are illustrative only (invalid JSON / stub series).

- Collapsible **统计分析** section **above** the Kernel swimlane (under the time axis), with synchronized area charts over time (one track per `OverviewSeries`).
- Shared time axis with the swimlane viewport; gutter column width matches lane gutter.
- **Geometry (v930):** track height **16px**; **8px** margin between tracks; bright stroke + darker fill (see [`OverviewCharts/visual/`](../../src/ui/TimelineView/OverviewCharts/visual/)).
- **Producer ([DATA-39](../context/decisions/DATA.md)):** product [`Sampling.json`](../formats/compute/Sampling.json.md) `ph:"C"` counters → `OverviewSeries` (**one track per counter `name` present**; hide if empty — [DATA-32](../context/decisions/DATA.md)).

## Emulate fill

| Adapted field | Embed | Columns / notes | Status |
|---------------|-------|-----------------|--------|
| `overviewSeries` | — | Trace util pipes are **not** overview series — they are swim CounterTracks ([DATA-57](../context/decisions/DATA.md) / [UI-61](../context/decisions/UI.md)) | `gap` → hide |

## Adapter

| Profile | Entry | Notes |
|---------|-------|-------|
| compute | `overviewSeriesFromSampling` in `adaptPayloads` | |
| emulate | `adaptEmulate` | Omits overview; Trace util → swim CounterTracks ([DATA-57](../context/decisions/DATA.md)) |

## Related

- Spec: [OverviewCharts](../../src/ui/TimelineView/OverviewCharts/) (co-located)
- Decisions: [DATA-32](../context/decisions/DATA.md), [DATA-39](../context/decisions/DATA.md), [DATA-56](../context/decisions/DATA.md) (pipeTrace-only with 流水视图显示), [DATA-57](../context/decisions/DATA.md), [UI-61](../context/decisions/UI.md)
- Product docx §: 11.2.7
