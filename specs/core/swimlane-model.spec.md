# Swimlane Model

| spec-id-prefix |
|----------------|
| PR-SWIM-*      |

Canonical types and Chrome Trace conversion logic for timeline data driving the swimlane renderer.

```ts
interface SwimlaneModel {
  processes: SwimProcess[];
  minTime: number;
  maxTime: number;
  /** Viewer-only: omit Card header bands (sticky pinned strip). Adapters must not set. */
  skipCardHeaders?: boolean;
}
interface SwimProcess  { id: string; name: string; utilization?: number; threads: SwimThread[]; }
interface SwimThread   {
  id: string;
  name: string;
  events: SwimEvent[];
  utilization?: number;
  children?: SwimThread[]; // folder when non-empty; leaf when absent/empty
  summaryEvents?: SwimEvent[]; // collapsed folder only: gray summary bars (viewer-built)
  /** CounterTrack leaf: step-after samples; mutually exclusive with non-empty events. */
  counter?: { points: { t: number; v: number; values?: Record<string, number> }[]; yMax: number; colorHex?: string };
}
interface EventRef     { tid: string; index: number } // SwimThread.id + post-sort index into thread.events
interface EventDependencies { predecessors: EventRef[]; successors: EventRef[] }
interface SwimEvent    {
  id: string; name: string; startTime: number; duration: number; args?: {};
  dependencies?: EventDependencies; // omit when both lists would be empty
}
```

**Folder vs leaf:** non-empty `children` ⇒ folder (lane-style gutter row; `events` ignored / `[]`). Otherwise leaf (may paint events; spacer leaves may use `events: []`). A leaf with `counter` is a **CounterTrack** lane: `events` stay `[]`; layout marks `FlatLane.counter`, sets band height to `COUNTER_LANE_HEIGHT` (26px; interval lanes stay `LANE_HEIGHT` 22px), and the Canvas overlay paints a step-after area ([UI-61](../../docs/context/decisions/UI.md) / [DATA-57](../../docs/context/decisions/DATA.md)). A folder with `counterSeries` is a multi-series CounterTrack: when collapsed (`children: []`), it also uses `COUNTER_LANE_HEIGHT` and paints every series overlaid; when expanded, the folder row is chevron-only (`LANE_HEIGHT`) and each child leaf paints one series. Emulate AIC / AIV0 / AIV1 unit folders may carry a one-series `counterSeries` for Sub-Core utilization and keep that chart on the folder row while expanded ([UI-68](../../docs/context/decisions/UI.md)). A `CoreN` folder may carry `occupancyBars` (up to three thin start/end spans); Core lanes paint those bars instead of gray `summaryEvents`, including while the Core folder is expanded. Hover hit-tests a bar; bars are not selected ([UI-66](../../docs/context/decisions/UI.md)). Points are `{ t, v, values? }` (`values` = full numeric `ph:C` args for the tip); optional `colorHex` overrides lane paint color. Only `SwimProcess` (Onboard / Simulator root after [UI-71](../../docs/context/decisions/UI.md) nest; otherwise a flat Card) uses group-header chrome.

**`skipCardHeaders`:** when `true`, `rebuildLayout` / `contentHeightFromModel` skip Card header rows. Used only for the viewer-built pinned sticky-strip model — never on adapter/producer models.

**Collapsed-group summary events:** `filterCollapsedTree` prunes descendants of collapsed ids and attaches `summaryEvents` — the disjoint union (merged overlapping *and touching* intervals) of every descendant leaf event, sorted by `startTime`. Each summary event carries `taskCount` = the number of leaf tasks merged into its interval. A **single-event** union also keeps that leaf's `name`, source `laneName`, and `sourceEvent` (for select-on-expand). A **multi-event** union keeps `sourceEvents` (the merged leaves, for multi-select-on-expand). Expanded folders omit `summaryEvents`. These gray bars are painted on the collapsed folder's own lane by the renderer, labeled "N tasks" in a dimmed foreground, hover-highlighted, and click-to-expand; the viewer may keep the expanded tree and paint those bars via `setCollapsedIds` without calling `filterCollapsedTree` on the hot path (see [`swimlane-renderer.spec.md`](swimlane-renderer.spec.md)). Producers/adapters do not emit `summaryEvents` — it is viewer-built in the collapse pass.

**Card nesting:** `adaptRep` / catalog adapt always call `nestCardTreeFromFlatCorePipes`. **Onboard → Card0 → Core → Unit → Pipe** is built when CTEF `pid` is `group{N}.veccore{M}` / `group{N}.aicore{M}` (product compute, no `process_name`; `groupN` is not a Card; [UI-71](../../docs/context/decisions/UI.md)). `CoreN.Unit/PIPE` thread names nest only when the producer sets `nestCardTree: true` (`sample.rep`); leftover such processes then get sequential unused `CardN` names. Real traces with neither the flag nor those pids stay flat (DATA-35: do not invent from `AIV0/PIPE_*`). Emulate uses `nestEmulateHardwareTree` after counters merge (**Simulator → Card → Core → Unit → Pipe → Slot**). A memory pipe whose only child is `memory_utilization` paints that chart on the pipe row. Unsuffixed `AIV{n}_SIMT_INSTR_WARP{nn}` processes nest as **AIV → SIMT → WARPnn → slot**; `AIC_BUBBLES` / `AIV{n}_BUBBLES` nest as **Unit → BUBBLES** on the core stamped from the native tracing-report filename ([UI-71](../../docs/context/decisions/UI.md)).

## Unit contract

**All time values — `minTime`, `maxTime`, `startTime`, `duration`, `SwimlaneViewWindow`, and `SwimlaneViewState` time fields — are in nanoseconds.** Conversion to display units (ms/µs/ns) happens only at the formatting layer (`formatTime`, `formatAxisTime`, `formatCursorTime`). If a new time-carrying field is introduced, it must use nanoseconds unless explicitly documented otherwise. This contract prevents the most common class of time-related bugs: mixing units across layers.

`chromeTraceToSwimlane` handles input conversion: source timestamps in microseconds (`sourceTimeUnit: 'us'`, the CTEF default) are converted to nanoseconds by multiplying by 1000. When the `.rep`-embedded trace provides nanosecond timestamps (`sourceTimeUnit: 'ns'`), no conversion is applied.

## Behavior

**Chrome Trace conversion.** `chromeTraceToSwimlane` groups complete interval events by process ID and thread ID: classic `ph: 'X'` with a finite `ts` and **non-negative** finite `dur`, emulate `ph: 'i'` with a **positive** finite `dur` (#207 — RVECLP/RVECSU), and instant `ph: 'i'` with a finite `ts` and missing or zero `dur` as **duration 0** (#205 - ICACHE_HIT; the pair encodes as degenerate and the WebGL swimlane paints a fixed-width bar with density-compensated alpha - PR-RENDER-064 / PR-RENDER-065. ICACHE_MISS is red on a separate mesh drawn over the hit mesh (#291, PR-RENDER-070)). Instant and interval events may share a pipe and a thread: `chromeTraceToSwimlane` admits `ph:i` (instant or positive-`dur`) and `ph:X` into the same pid/tid group and does not reject the mix (standalone Chrome traces routinely carry ICACHE instants and call-stack slices on one thread). The renderer chooses its blend mode per row, so a mixed pipe renders correctly. A non-finite `ts`/`dur`, or negative `X` `dur`, is not paintable. Each event becomes a `SwimEvent` with `id`, `name`, `startTime`, `duration`. Optional `cat` and `args` are preserved for tooltip enrichment. Events without `tid`/`pid` are assigned to default process/thread 0. Output is **flat** (no `children`) — DATA-35: do not invent Card/Core nesting from AIV pipe names.

**Async dependencies.** `ph: 's'` / `ph: 'f'` events are not intervals. They pair by **global** trace `id` (#204 — emulate pipe deps cross `pid`): each id's starts and finishes are ordered by timestamp and zipped (`start.ts <= finish.ts`); leftover unpaired endpoints are dropped. File order does not matter — a finish that appears before its start still pairs. Recycled ids after a flow closes keep every edge (FIFO). Producers must use unique ids for unrelated concurrent flows. Unpaired starts, extra finishes, or `start.ts > finish.ts` are dropped. After events are sorted per thread, each pair finds the **innermost positive-duration** event (`ph:X`, or `ph:i` with positive finite `dur`) on the start thread whose `[startTime, startTime+duration]` contains `start.ts` (enclosing-parent chain from the last start ≤ ts), and the innermost positive-duration event on the finish thread that contains `finish.ts`. A duration-0 event (instant `ph:i`, or `ph:X` with `dur: 0`) is the target only when no positive-duration event contains that timestamp, including an interval whose inclusive end equals the tick. Those two events are linked: parent `successors` ← child `{ tid: SwimThread.id, index }`, child `predecessors` ← parent. The two intervals may overlap (`pred.end > succ.start`) — that is valid; dependency curves still run pred-right → succ-left. Same-event pairs (both endpoints resolve to one slice) are dropped — no self-loop. Duplicate refs are not stored. Events with no edges omit `dependencies`. s/f timestamps use the same ns conversion as interval events.

**Ordering.** Processes and threads ordered by first event start time. Within each thread, events are sorted by `startTime` ascending, with equal-`startTime` ties broken by longest `duration` first (enclosing parent before nested child). `chromeTraceToSwimlane` and multi-row layout (`assignEventRows` / `PR-RENDER-042`) use that same comparator — so viewer sub-rows reproduce the nesting the converter already derived for `nestParents` / `PR-SWIM-009`. `rebuildLayout` does **not** re-sort leaf events: it trusts this order for `eventsByLane` / WebGL gap math and throws if a leaf's events are out of order (adapters always sort; host-built `swimlaneModel` props must too). Processes/threads with no events are excluded.

**Intra-lane exclusivity (producer contract).** Within one leaf lane, event horizontal spans are mutually exclusive: no event nests inside or intersects another, and touching endpoints (`end === next.start`) are siblings. This is the producer guarantee for real `.rep` / CTEF input and a precondition of the WebGL additive interval fill ([`swimlane-renderer.spec.md`](swimlane-renderer.spec.md)). **Demo exception:** `data/sample.lite.rep` (built by `data/build_sample_rep.py`, the default `?fixture=sample`) deliberately nests call-stack windows on op1 SCALAR / MTE2 / MTE3 so multiline lanes are demosable — not a regression fixture for exclusivity. Standalone Chrome-trace JSON (`chromeTraceToSwimlane`) also does **not** enforce exclusivity — call-stack X events nest on one thread. The viewer restores exclusivity at layout time by splitting overlapping leaf events into non-overlapping sub-rows (multi-height lanes; see the renderer spec "Multi-row lanes"), so the additive fill and hit-testing stay correct by construction rather than degrading.

**`minTime` as display origin.** `minTime` is the earliest painted event timestamp and the shared UI display origin (PyPTO / Perfetto Timecode default): viewport/zoom-to-fit span `[minTime, maxTime]`, and axis / cursor / tooltip / detail start·end labels subtract `minTime` so the left edge and earliest event read as `0`. Model timestamps stay absolute producer ns; only the formatting layer subtracts. `minTime` also drives thread utilization spans and WebGL `timeBase` (float32 precision).

**Error on empty.** If the trace contains no paintable events (no complete X, no positive-`dur` `ph:i` per PR-SWIM-017, and no qualifying instant `ph:i` per PR-SWIM-018), `chromeTraceToSwimlane` throws. This prevents the swimlane from rendering with zero events — an empty model would produce a confusing blank canvas.

**Nested helpers.** Layout / selection walk `children` recursively (`filterCollapsedTree`, `collectLeafEvents`, visible folder/leaf rows).

## Acceptance Criteria

1. **PR-SWIM-001**: Correct process/thread/event structure from a Chrome Trace.
1. **PR-SWIM-002**: Default CTEF µs timestamps convert to ns for internal representation.
1. **PR-SWIM-003**: displayTimeUnit metadata preserved (display-only, timestamps unchanged).
1. **PR-SWIM-004**: CTEF array format and process_name metadata handled correctly.
1. **PR-SWIM-005**: Rejects traces with no paintable events — no complete X, no positive-`dur` `ph:i`, and no qualifying instant `ph:i` (throws).
1. **PR-SWIM-006**: s/f pairs link EventRefs across threads.
1. **PR-SWIM-007**: Unmatched, inverted, or miss timestamps yield no edge.
1. **PR-SWIM-008**: Index is post-sort; duplicate edges unique; omit empty deps.
1. **PR-SWIM-009**: Nested overlapping X intervals bind the innermost containing event, including equal-`startTime` pairs (converter sorts longest-duration / enclosing-parent first; Chrome may write the shorter child first in the file).
1. **PR-SWIM-010**: Same-event s/f pairs yield no self-loop edge.
1. **PR-SWIM-011**: Recycled flow ids keep every pair (FIFO); cross-pid flows share a global `id` (#204), including when finishes appear first in the file.
1. **PR-SWIM-012**: A flow in a gap under an enclosing slice binds the enclosing event.
1. **PR-SWIM-013**: Touching X intervals (`end === next.start`) are siblings, not nested.
1. **PR-SWIM-014**: A collapsed folder in the collapse-filtered tree exposes `summaryEvents` (disjoint union of descendant leaf intervals, each carrying `taskCount` = merged task count; a single-event union also keeps the leaf `name`, source `laneName`, and `sourceEvent`; a multi-event union keeps `sourceEvents` = the merged leaves); an expanded folder omits `summaryEvents`.
1. **PR-SWIM-015**: Producer `nestCardTree: true` is recorded in `metadata`; absent → no nest flag. Adapter nest still runs for `groupN.veccoreM` pids (Onboard → Card0); `CoreN.Unit/PIPE` thread names nest only when the flag is set (DATA-35).
1. **PR-SWIM-016**: `findEventInModel` indexes leaf `events` and collapsed-folder `summaryEvents` once per model identity, then looks up by id in O(1).
1. **PR-SWIM-017**: Emulate `ph:i` with positive finite `dur` becomes an interval bar and counts toward derived utilization (#207); missing/zero `dur` is PR-SWIM-018 instead.
1. **PR-SWIM-018**: Instant `ph:i` (finite `ts`, no/zero `dur`) becomes a duration-0 event (#205); s/f stays on the enclosing interval.
1. **PR-SWIM-019**: `withoutExperimentalLanes` drops **BUBBLES**, **SIMT**, **SIMD**, **FC**, **PUSHQ_DISPATCH**, and **PUSHQ_SLOT** rows and their descendants and leaves the source model unchanged. **PUSHQ** and its queue charts stay. The report applies this filter unless the host sets **experimentalLanes** ([UI-71](../../docs/context/decisions/UI.md)).

## Edge Cases

- Only B/E events (no X / no positive-`dur` `ph:i` / no instant `ph:i`) → throws. Instant-only `ph:i` and positive-`dur`-only `ph:i` are each paintable. Single event → one process/thread/event, minTime = maxTime (handled upstream by bounds clamp).
- s/f with no matching interval, missing id/ts, or finish before start → ignored. Nested overlapping X (call stack): innermost containing interval, not the enclosing parent — including equal-`startTime` parent/child (Chrome may write the shorter child first; the converter reorders longest-duration first before nesting). Touching slices that only share an endpoint are siblings (not nested). Flow in idle time between nested slices binds the enclosing slice. Both endpoints in the same interval → no edge. Distinct overlapping X slices (long parent, shorter worker) stay linked; `pred.end` may exceed `succ.start`. Recycled `id` after a flow closes → one edge per s/f pair, not last-wins. Finish written before its start in the file still pairs when `s.ts <= f.ts`.

## Dependencies

[view-models](./view-models.spec.md).

## Open

DATA-35 — Lane hierarchy; use producer thread_name as-is; nesting only via explicit `children`.

## Changelog
- **2026-12-29** — PR-SWIM-019: display filter hides BUBBLES, SIMT, SIMD, FC, PUSHQ_DISPATCH, and PUSHQ_SLOT swimlane rows unless experimental lanes are on. PUSHQ and its queue charts stay visible.
- **2026-12-23** — Emulate nest folds unsuffixed SIMT warp and BUBBLES process names under the stamped core (#467 / #468).
- **2026-12-16** — PR-SWIM-015: `CoreN.Unit/PIPE` nest stays producer `nestCardTree` opt-in; `groupN.veccoreM` pid fold is unconditional. Collapse keeps the first sorted Core folder open (`Core0_0`).
- **2026-11-25** - #205: duration-0 events encode a degenerate pair; the WebGL swimlane derives tick-ness from it and paints a fixed-width bar (no ULP width, no count metric).
- **2026-11-20** — #205: swimlane-model paint wording aligned with PR-RENDER-064 (additive + count-hit; not source-over).
- **2026-11-18** — #205: duration-0 encode is next-float32 not ≥1 ns (PR-RENDER-065); model still emits duration 0. (Earlier same-day note said source-over `tickChunks`; superseded by unified additive mesh.)
- **2026-11-18** — PR-SWIM-018: non-finite `ts`/`dur` dropped; s/f at a duration-0 timestamp stays on the positive-duration interval that contains it, including that interval's inclusive end.
- **2026-11-16** — #207 / PR-SWIM-017: `ph:i` + positive finite `dur` kept as interval bars (RVECLP/RVECSU); contributes to derived util. s/f binds the innermost such interval. Non-finite `dur` is not a bar.
- **2026-11-16** — #205 / PR-SWIM-018: instant `ph:i` (ICACHE hit/miss) kept as duration-0 events for min-tick paint.
- **2026-09-22** — `findEventInModel` is a one-walk-per-model index (`PR-SWIM-016`).
- **2026-09-13** — Multi-event summary bars carry `sourceEvents` for multi-select-on-expand (`PR-SWIM-014`).
- **2026-09-08** — Ordering: converter and multi-row layout share `startTime` asc / longest-`duration` first; `rebuildLayout` trusts that order (no defensive re-sort) and throws if a leaf is out of order. Document `sample.lite.rep` as a demo-only exclusivity exception.
- **2026-09-03** — Ordering drops the "longest `duration` first on ties" tie-break: intra-lane exclusivity makes equal `startTime` within a lane impossible, so it is dead. `rebuildLayout` sorts by `startTime` only; `hitTestLayout` (not rebuildLayout) prefers the shorter nested event in the Chrome-trace overlap path. — superseded 2026-09-08 (multi-row layout + converter share longest-first; layout no longer re-sorts).
- **2026-09-03** — Drop producer `bands`/`SwimlaneBand`; collapsed folders expose viewer-built `summaryEvents` (disjoint union). PR-SWIM-014.
- **2026-08-28** — Document viewer-only `skipCardHeaders` for pinned sticky strip (no process-id sentinel).
- **2026-08-25** — PR-SWIM-015: `nestCardTree` producer opt-in; adaptRep no longer nests every `.rep`.
- **2026-08-25** — PR-SWIM-014: pass through producer `bands` (sample.rep ProfilerStep labels).
- **2026-08-19** — s/f may overlap (`pred.end > succ.start`); curves still pred-right → succ-left.
- **2026-08-19** — Touching X intervals are siblings (`end <= next.start` pops the stack); PR-SWIM-013.
- **2026-11-16** — #204: pair s/f by global flow `id` so emulate cross-pid pipe deps link (PR-SWIM-011).
- **2026-08-18** — Pair s/f by timestamp per process+id so a finish written before its start still links; PR-SWIM-011.
- **2026-08-18** — Equal-`startTime` sort is longest-first so `nestParents` matches Chrome child-first X order.
- **2026-08-18** — Enclosing-parent chain for s/f lookup (gaps do not scan the prefix); PR-SWIM-012.
- **2026-08-18** — FIFO s/f pairing so recycled flow ids keep every edge; PR-SWIM-011.
- **2026-08-18** — Drop same-event s/f self-loops; PR-SWIM-010.
- **2026-08-17** — s/f attach to the innermost containing X event (nested call stacks); PR-SWIM-009.
- **2026-08-13** — Optional `EventDependencies` via `{tid, index}` refs from Chrome Trace s/f pairs.
- **2026-08-11** — Optional `SwimlaneBand[]` on model; adapters omit; stress may supply.
- **2026-08-11** — Optional `SwimThread.children`; folder vs leaf rules; CTEF stays flat.
- **2026-08-05** — Initial spec. Core behaviors established.
