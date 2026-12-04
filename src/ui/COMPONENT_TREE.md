# UI component tree

Folder layout under `src/ui/` mirrors on-screen regions. Leaf folders with `visual/` hold crops + `provenance.yaml` next to the Vue stub/impl.

**Legend:** `✓` = has visual pack · `(no pack)` = shell/orchestrator · overlays are root siblings of `ReportLayout`.

## Diagram

```mermaid
flowchart TB
  root[ProfilingReport]
  root --> layout[ReportLayout]
  root --> topoFs[topology fullscreen overlay]
  root --> detail[DetailPanel]
  root --> tip[EventTooltip]
  root --> menu[ContextMenu]
  root --> multi[MultiSelectSummary]
  topoFs --> memFs[MemoryTopologyPanel]
  topoFs --> heatFs[MemoryHeatmapPanel]
  layout --> mainCol[main column]
  layout --> aside[StatsAside]
  mainCol --> toolbar[ReportToolbar]
  mainCol --> operatorOverview[OperatorOverview]
  toolbar --> baselinePicker[BaselinePicker]
  mainCol --> timeline[TimelineView]
  mainCol --> sourceView[SourceView]
  timeline --> overviewBar[TimeOverviewBar]
  timeline --> timeAxis[TimeAxis]
  timeAxis --> ruler[AxisRuler]
  timeAxis --> cursor[CursorTimestamp]
  timeline --> overviewCharts[OverviewCharts]
  timeline --> swim[SwimlaneView]
  swim --> gutter[LaneGutter]
  swim --> canvas[SwimlaneCanvas]
  aside --> summary[StatsSummaryPanel]
  aside --> pipe[PipeOccupancyPanel]
  aside --> vftd[VfTopDownPanel]
  aside --> csv[CsvFieldListPanel]
  aside --> summ[SummaryCategoryList]
  aside --> roof[RooflinePanel]
  aside --> mem[MemoryTopologyPanel]
  aside --> hw[HardwareDetailsPanel]
  detail --> dsum[DetailSummary]
  detail --> dparam[DetailParameter]
  detail --> drel[DetailRelevant]
```

## Path tree

```text
src/ui/
  ProfilingReport/                 (no pack)
  ReportToolbar/                   ✓  v930/entry
  OperatorOverview/                (no pack)
    BaselinePicker/                (no pack)
  SourceView/                      ✓  v930-source/source-correlation
  ReportLayout/                    (no pack)
  EventTooltip/                    ✓  v930/task-hover
  ContextMenu/                     ✓  v930/task-context-menu
  MultiSelectSummary/              ✓  v930/task-marquee
  TimelineView/                    (no pack)
    TimeOverviewBar/               ✓  v930/entry
    TimeAxis/                      (no pack)
      AxisRuler/                   ✓  v930/entry
      CursorTimestamp/             ✓  v930/search-highlight
    OverviewCharts/                ✓  v930/entry
    SwimlaneView/                  (no pack)
      LaneGutter/                  ✓  v930/entry
      SwimlaneCanvas/              ✓  v930/entry (+ search/measure/multi-height/marquee/selection-dim)
      DependencyLinksLayer/        ✓  spec + visual; curves in renderer  v930/task-click-detail
  StatsAside/                      ✓  shell: v930/report-stats-scrolled
    StatsSummaryPanel/             ✓  v930/report-stats-open
    PipeOccupancyPanel/            ✓  v930/compute-load
    VfTopDownPanel/                ✓  P2 VF Top-down (Synth; sketch gap)
    CsvFieldListPanel/             ✓  v930/compute-load-detail, memory-load-detail
    SummaryCategoryList/           ✓  All-scope summary.jsonl detail (search + chips)
    RooflinePanel/                 ✓  v930/report-stats-open
    MemoryTopologyPanel/           ✓  v930/report-stats-scrolled (+ zoom/全屏 bar: v930-sim)
    MemoryHeatmapPanel/            ✓  v930-sim/memory-topology-fullscreen (§11.2.3.2 right panel)
    HardwareDetailsPanel/          ✓  v930/hardware-more-detail
  DetailPanel/                     ✓  v930/detail-strip-raised
    DetailSummary/                 ✓
    DetailParameter/               ✓
    DetailRelevant/                ✓
```

## Notes

- Library chrome owns 概览 / OP算子 / 时间线 / 源码; **概览** mounts `OperatorOverview/` first in the strip (default stays **时间线**), and **源码** mounts `SourceView/` when enabled. **详情** / **缓存** are not rendered ([UI-37](../../docs/context/decisions/UI.md)).
- `ReportToolbar` lives in the ReportLayout **main** column (above TimelineView), not as a full-width sibling above the aside.
- Topology **全屏** is a root sibling of `ReportLayout` (opaque overlay on `.pr-root`); it remounts `MemoryTopologyPanel` and does not unmount the layout. The control itself lives in the panel's zoom bar (only when the host passes `showFullscreen`), so the remounted overlay panel **keeps the zoom bar** but shows no 全屏, and its zoom starts at 100% independently of the stacked aside. When the `memoryHeatmap` capability is set, the overlay also hosts `MemoryHeatmapPanel` as a right column and the two share one `selectedMemoryUnit` (diagram unit click ↔ panel tab).
- `CanvasSwimlaneRenderer` stays under `src/swimlane/` (imperative backend).
- `DependencyLinksLayer/` is spec + visual pack only (no Vue file); curves are drawn by the swimlane renderer.
- Design index: [`docs/ui/DESIGN_INDEX.md`](../../docs/ui/DESIGN_INDEX.md).
