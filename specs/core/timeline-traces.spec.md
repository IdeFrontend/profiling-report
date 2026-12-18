---
spec-id-prefix: PR-TLTRACE
---

# Timeline traces (多流水显示)

Discover and adapt §11.14 catalog CTEF embeds so the toolbar can switch among present timelines.

## Behavior

**Catalog.** Present leaf embeds (case-insensitive aliases) map to kinds:

| Kind | Aliases (preferred first) |
|------|---------|
| `communication` | `CommunicationTrace.json`, `Communication.json`, `communication.json` |
| `occupancy` | `AicoreOccupancy.json`, `Occupancy.json`, `occupancy.json` |
| `warpOccupy` | `SimtWarpOccupancy.json`, `SimtWarpOccpy.json`, `SimtWarpOccupy.json`, `simt_warp_occupancy.json` |
| `pipeTrace` | `PipeTrace.json`, `pipetrace.json` |

Unmatched kinds (including design **stat**) are omitted until a matched embed exists ([DATA-56](../../docs/context/decisions/DATA.md)).

**Adapt.** Each present catalog file builds a `SwimlaneModel` via `chromeTraceToSwimlane` with `sourceTimeUnit: 'us'`. **AdaptedReport** carries **timelineTraces**, **selectedTimelineTraceId**, and **timelineTraceModels**. Default selection prefers **pipeTrace** when present, else the first catalog hit.

**Fallback.** When the catalog is empty, compute uses classic `trace.json` (ns); emulate uses PipeTrace-or-native-merge as before. The emulate native `*_tracing_report_*.json` fallback (single or merged cores) is exposed as one **pipeTrace** entry in **timelineTraces** with **selectedTimelineTraceId** / **timelineTraceModels**, so 流水视图显示 stays visible without a catalog ([DATA-56](../../docs/context/decisions/DATA.md), [adapt-emulate](./adapt-emulate.spec.md)). Classic `trace.json` is never a menu row.

**统计分析.** `overviewSeries` from Sampling.json shows only while the active catalog id is **pipeTrace**, or when the catalog is absent. Communication / occupancy / warpOccupy hide the charts ([DATA-56](../../docs/context/decisions/DATA.md)).

## Acceptance Criteria

1. **PR-TLTRACE-001** — Discovers catalog aliases.
2. **PR-TLTRACE-002** — Omits unmatched kinds.
3. **PR-TLTRACE-003** — Default prefers pipeTrace.
4. **PR-TLTRACE-004** — Builds one swimlane per file.
5. **PR-TLTRACE-005** — adaptPayloads exposes multi-trace fields.
6. **PR-TLTRACE-006** — Prefers new Communication / SimtWarp / AicoreOccupancy basenames.

## Related

[view-models](./view-models.spec.md), [adapt-emulate](./adapt-emulate.spec.md), [timeline](../../docs/views/timeline.md), [COLLECTION_SECTIONS](../../docs/formats/compute/COLLECTION_SECTIONS.md), [ReportToolbar](../../src/ui/ReportToolbar/ReportToolbar.spec.md).
