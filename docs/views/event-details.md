# Event / Relevant details

| | |
|--|--|
| **Id** | `event-details` |
| **Panel / component** | **DetailPanel** (`src/ui/DetailPanel/`) + **EventTooltip** (`src/ui/EventTooltip/`); Relevant graph P2 |
| **Capability** | _(none)_ — selection-driven; deps optional |
| **Phase** | M (summary strip); Relevant graph **P2** |
| **Unification** | `same-path` for producer `args` (incl. emulate bank-conflict keys); compute mockup parameter fields still **gap** in sample CTEF |
| **Sept 30 (emulate)** | **thin** strip + **same-path** Parameters when `PipeTrace` / tracing JSON events carry producer `args` ([DATA-62](../context/decisions/DATA.md) / [UI-67](../context/decisions/UI.md)) |

## Sketches

![Event details](../ui/source/930/ClickFloatingBottomBar/screenshot.png)

## Purpose

Raised bottom **详情** dock (**DetailPanel**) and hover **EventTooltip** for the selected / hovered timeline block: task identity, timing, optional parameters, and a **Relevant** local dependency graph.

## View-model

| Field | Role | Required? |
|-------|------|-----------|
| Selected / hovered `SwimEvent` | Name + timing for dock / tooltip | **Required** to show dock content |
| Parameter fields (`Code`, `Detail`, `Pc_addr`, `Process_bytes`, …) | Parameter region (`DetailParameter`) | Optional — every non-hidden `args` key; compute sample CTEF still **gap** for mockup keys |
| Emulate bank-conflict args (`conflict_count`, `conflict_instructions`) | Parameter rows (verbatim keys) | Optional — when the producer attaches them to the selected event ([DATA-62](../context/decisions/DATA.md)) |
| Relevant graph (Incoming → Current → Outgoing) | Dependency mini-graph | Optional — P2 |

## Hide rule

Dock routing ([ProfilingReport.spec.md](../../src/ui/ProfilingReport/ProfilingReport.spec.md)):

| State | Dock content |
|-------|----------------|
| Single selection (`selectedEventId`) | Mounts **DetailPanel** |
| Multi-select (`multiSelectedIds` ≥ 2) | Same dock shell; mounts **MultiSelectSummary** |
| Live empty marquee (already-open dock, mid-drag empty coverage) | Keeps dock shell + `dock-empty` / nothing-selected (**PR-ROOT-016**) |
| No selection, no live marquee | Footer unmounts (`v-if`) |

**PR-DPANEL-002** — DetailPanel close emits `close` only; parent clears selection → unmounts **DetailPanel** ([DetailPanel.spec.md](../../src/ui/DetailPanel/DetailPanel.spec.md)). Missing optional parameter / Relevant fields → omit those regions; do not invent ([DATA-30](../context/decisions/DATA.md); Relevant column gated per **PR-DPANEL-003**).

## Compute fill

Docx §11.2.8.1 field table is **empty**. Layout from mockup:

<a id="mockup-layout"></a>

### Mockup regions (docx §11.2.8.1)

| Region | Content |
| --- | --- |
| Summary | Task name, subtype/tag, Start (ns) → Duration (ns) |
| Parameters | `Code` (source paths), `Detail` (register/memory string), `Pc_addr`, `Process_bytes` |
| Relevant | Local dependency graph: Incoming → Current → Outgoing; connection level control; optional edge badge (counts/latency) |

<a id="vm-derivation"></a>

### VM field ← source (join / derivation)

| VM field | Source embed(s) | Join key(s) | Derivation |
|----------|-----------------|-------------|------------|
| Summary name / timing | CTEF `ph:X` selected event | selection id ↔ event `id` | `name`, `startTime` / `duration` (ns) from swimlane model |
| subtype / tag | event `cat` / `args` | — | when present on CTEF args |
| Parameters (`Code`, `Detail`, `Pc_addr`, `Process_bytes`) | _(undefined)_ | — | **Gap:** not in sample [`trace.json`](../formats/compute/trace.json.md); need richer event payload or side table |
| Relevant graph | event `args.dependencies` (+ async `ph:s`/`f`) | successor event ids | P2 mini-graph; optional edge badges TBD |

**Interaction:** activated by clicking a timeline block (mockup callout: 点击之后出现底部【详情】页面).

**Gap:** parameter fields are not in sample CTEF; require a richer event payload or side table not defined in the docx. Schema SSOT when defined: [compute/FORMAT](../formats/compute/FORMAT.md), [METRICS](../formats/compute/METRICS_AND_TRACE.md).

## Emulate fill

| VM field | Source embed(s) | Join key(s) | Derivation / status |
|----------|-----------------|-------------|------------|
| Summary | Same CTEF path (`PipeTrace` / tracing JSON) | selection id | `same-path` as compute timeline |
| Parameters (generic) | Selected event `args` on `PipeTrace` / `core_*_tracing_report_*.json` | selection id ↔ event `id` | `same-path` — `chromeTraceToSwimlane` copies CTEF `args` onto `SwimEvent.args`; **DetailParameter** renders every non-hidden key verbatim ([DetailParameter.spec.md](../../src/ui/DetailPanel/DetailParameter/DetailParameter.spec.md)) |
| SIMD Bank Conflicts (Scatter/Gather) — `conflict_count`, `conflict_instructions` | Same event `args` (producer-attached) | — | **Product UI** for guide §10 / [#182](https://github.com/IdeFrontend/profiling-report/issues/182): ordinary parameter rows when present; omit when absent ([DATA-30](../context/decisions/DATA.md)). **Not** a dedicated lattice / table / overlay. Viewer does **not** join [`UBBankConflicts.csv`](../formats/emulate/UBBankConflicts.csv.md) ([DATA-62](../context/decisions/DATA.md) / [UI-67](../context/decisions/UI.md)). Analyzer CSVs remain catalog / producer inputs. |
| Relevant | event `args.dependencies` when present | successor event ids | P2 mini-graph (`same-path` when packed) |

Performance-hint copy that mentions bank conflicts stays on the [performance-hints](performance-hints.md) dock — that is not this surface.

## Adapter

| Profile | Entry | Notes |
|---------|-------|-------|
| compute | `chromeTraceToSwimlane` + selection state | DetailPanel reads selected `SwimEvent`; no dedicated event-details mapper |
| emulate | same CTEF path via `adaptEmulate` | Bank-conflict keys ride producer `args`; no `UBBankConflicts` → args mapper in the viewer |

## Related

- Shell: [timeline](timeline.md)
- Specs: [DetailPanel.spec.md](../../src/ui/DetailPanel/DetailPanel.spec.md) (**PR-DPANEL-002** close emit; **PR-DPANEL-003** Relevant omit); [DetailParameter.spec.md](../../src/ui/DetailPanel/DetailParameter/DetailParameter.spec.md) (**PR-DPARAM-001** / **PR-DPARAM-006**); [ProfilingReport.spec.md](../../src/ui/ProfilingReport/ProfilingReport.spec.md) (dock routing / **PR-ROOT-016**); [MultiSelectSummary.spec.md](../../src/ui/MultiSelectSummary/MultiSelectSummary.spec.md); [EventTooltip.spec.md](../../src/ui/EventTooltip/EventTooltip.spec.md); [SwimlaneCanvas](../../src/ui/TimelineView/SwimlaneView/SwimlaneCanvas/SwimlaneCanvas.spec.md)
- Decisions: [DATA-62](../context/decisions/DATA.md), [UI-67](../context/decisions/UI.md)
- Product docx §: 11.2.8.1; emulate guide §10 (SIMD Bank Conflicts Scatter/Gather)
- Catalog: [README](README.md)
