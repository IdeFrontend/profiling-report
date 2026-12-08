# SwimlaneView

| spec-id-prefix |
|----------------|
| PR-SWIMVIEW-*  |

Body row: LaneGutter | SwimlaneCanvas with shared Y scroll sync, body-local gutter resize handle, full-width Card header strips, and per-Card gutter metric selector.

Crops: [`visual/metric-dropdown-closed.png`](./visual/metric-dropdown-closed.png), [`visual/metric-dropdown-detail.png`](./visual/metric-dropdown-detail.png) — provenance in [`visual/provenance.yaml`](./visual/provenance.yaml).

## Inputs

**groups**, **collapsedIds**, **model**, and **view** drive gutter + canvas layout as today. Body and pin `SwimlaneCanvas` instances receive only `{ startTime, endTime, scrollY }` (pin `scrollY` is 0), not the rest of viewState. **gutterMetricByCard** (optional `Record<string, GutterMetric>`) holds the selected metric per Card id; parent owns defaults and persistence. **gutterMetricOptionsByCard** (optional `Record<string, GutterMetric[]>`) lists available modes per Card (see [gutter-metrics.spec.md](../../../specs/core/gutter-metrics.spec.md)); omit entries to hide the selector on that Card.

## Outputs

**toggle-group** — unchanged. **update:gutter-metric** emits `{ cardId, metric }` when the user picks a different gutter metric on a Card strip. Parent recomputes gutter lane bars for that Card's subtree and passes updated **groups**.

## Behavior

**Card strips.** Each Card header is a full-width opaque strip spanning gutter + swimlane, painted above the gutter resize handle so the seam does not cut through Card rows. Fill/hover bind to `LANE_GROUP_HEADER_FILL` / `LANE_GROUP_HEADER_HOVER` (`#2a2a2a` / `#323232`) via `--pr-card-header-fill` / `--pr-card-header-hover`. Header **Y** comes from `layoutHeaders(model)` shifted by `collapseTransformFromModel` (rest + in-flight folds; same visual Y as the canvas). Only strips that intersect the body viewport plus a 240px overscan are mounted, plus the strip that holds keyboard focus (`PR-SWIMVIEW-050`). A 0-height body (viewport not yet known) keeps every strip. A later body resize re-windows strips without another scroll. The mounted strip is interactive (`pointer-events: auto`): click toggles expand/collapse (`toggle-group`); `pointerenter` clears the swim cursor (and axis timestamp via `cursor` emit). A close control (`card-strip-hide`, `CloseButton`) sits at the right end of the chart column, clear of the 12px overlay scrollbar; its click emits `hide-card` with the card id and does not toggle the strip. During a lane-scroll ease the gutter **host** stays hittable so follow-up wheel events still reach `handleWheel`; a covering `::after` (and `pointer-events: none` on Card strips) swallows row hover so lanes sliding under the pointer do not emit `lane-hover`. Settle removes the cover and resolves the gutter row under the pointer (`PR-SWIMVIEW-049`). Wheel events are forwarded to `SwimlaneCanvas` so scroll/zoom still work over header chrome. Chevron + name sit in the left (gutter) column via shared `Chevron.vue`; the name ellipsizes when the gutter column is tight (alongside the metric select) and exposes the full string via native `title` **only while truncated** (`scrollWidth > clientWidth`) — a fully visible label stays quiet. Truncation is re-checked on pointer enter/move and when the name box itself resizes (gutter drag / metric-select mount) so a parked pointer still picks up the tip. The LaneGutter Card row is a non-interactive height spacer only. Scroll repositions every mounted strip by baking the scroll offset into its `top` (the container never transforms).

**Card metric selector.** When a Card is **expanded** and **gutterMetricOptionsByCard** lists at least one mode for that Card, show a compact select on the **right side of the gutter column** within the Card strip (`data-testid="card-metric-select"`). Labels (i18n): **时钟周期** (Clock Cycle), **利用率** (Utilization). Changing the value emits **update:gutter-metric** and must **not** toggle collapse (`stopPropagation` on the control). When collapsed or no modes available, hide the select. A stored metric that is no longer offered shows `defaultGutterMetric` (utilization when it is offered, otherwise clock cycle). Each Card keeps independent selection state. The trigger ellipsizes a long value; hovering or focusing it shows the **full selected label** in the app's tip chrome (raised surface, 6px radius, 11px text, teleported so a clipping panel cannot crop it). A **pick or Escape hides the tip**: closing the menu refocuses the trigger, and the focus handler would otherwise repaint the tip while the pointer is still over the teleported menu (no `pointerleave` arrives). The same control powers the aside's baseline report / operator dropdowns.

**Body scroll.** `.pr-swim-row--body` uses `overflow: hidden` so lane scroll stays contained while ReportLayout `.pr-main` stays `overflow: visible` for overview/axis chrome at the aside seam. Wheel over the lane gutter is forwarded to the body canvas `handleWheel` (same scroll / trackpad pan / Ctrl+zoom as Card strips and overview); the gutter does not native-overflow-scroll. Vertical wheel eases shared `scrollY` so labels and event rows stay aligned for the whole motion. The gutter window uses that scroll minus the scrolling overview pad, so its content Y matches the canvas (`PR-SWIMVIEW-051`).

**Auto-hide scrollbar.** When content is taller than the body viewport, a 12px-wide overlay thumb paints on the right edge of the chart column (not the gutter). It is **invisible at rest** (`pointer-events: none`). Any canvas `scroll-y` (wheel ease, marquee edge autoscroll, gutter settle) reveals it immediately; after the ease **settles**, it stays ~2s then **fades out** (~500ms opacity). While the pointer is over the visible strip, auto-hide is paused and only resumes after `pointerleave`. Reveal / hide also sample the last window pointer against the strip rect so a parked cursor (no enter/leave) still blocks hide; further moves clear that hover and re-arm the hide timer. While visible it accepts pointer hits: drag the thumb (or click the track) to drive synthetic `scrollY` via the body canvas; wheel over the strip is forwarded to the body canvas like Card strips / gutter. When overflow ends (collapse / resize), clear the visible flag so a later remount cannot flash a visible bar without a new scroll, and if a thumb drag was in flight settle `driveScrollY` so the canvas drops `overlayScrollActive`. Hidden entirely when content fits.

**Layer order (bottom → top).** Swimlane measure fades/borders (canvas overlays) sit **below** Card strips. Card strips sit at `z-index: 8`. The marquee multi-select rect sits above the measure chrome **and above** Card strip expanders (`z-index: 9`, same band as the swim cursor / Alt-measure chrome) so the blue rect paints over header chrome while dragging. The mouse-following cursor bar lives inside `SwimlaneCanvas` (`z-index: 9` over strips; event canvas / edge marks sit lower) so magnet snap markers still read clearly. Its x position comes from canvas pointer emits and from the parent `cursorXRatio` prop (so viewport-axis hover keeps the full-height playhead). Overlay scrollbar sits at `z-index: 9` on the chart-column right edge (above Card strips, below measure edge marks at `10–11`) so snap/exact stems stay readable on that strip. Gutter resize handle stays under strips (`z-index: 5`).

**Gutter resize.** The `ew-resize` handle (`data-testid="gutter-resize-handle"`) lives on the swim body seam (`z-index: 5`), under Card strips (`z-index: 8`), so it is inactive across Card bands. Overview/axis rows do not host the handle. The handle is pinned to the **used** gutter grid column (`grid-column: 1 / 2`), not `left: var(--pr-gutter-width)`, so it stays aligned when the gutter column shrinks below the token. The end line must be explicit: for abspos children, a lone `grid-column: 1` resolves end to `auto` (container padding edge) and parks the handle on the far track edge. Card-strip labels use the same column formula as the swim row.

**Narrow track.** Body/overview/axis rows use `minmax(0, var(--pr-gutter-width)) minmax(80px, 1fr)` so the chart column cannot collapse to 0 when main is narrower than the gutter token.

### Pinned lanes (sticky strip)

When **pinnedLaneIds** is non-empty, a **fixed strip** of pinned leaf rows renders **below** sticky overview pins (when present) and **above** the scrolling lane body, in pin order. Original rows stay in the main scroll model at their tree positions.

When **pinnedOverviewIds** is non-empty, a sticky **OverviewCharts** strip (`variant=strip`) renders **above** the lane pin strip and **above** the scrolling body, in overview pin order (PyPTO counter-thread pin parity). Unpinned 统计分析 tracks live at the top of the scroll body under a Card-like collapsible header and move with `scrollY`. Wheel over overview (scroll or sticky) is forwarded to the body canvas `handleWheel` (same scroll / trackpad pan / Ctrl+zoom as Card strips); chart-column drag emits `pan`. Collapse of the scrolling 统计分析 section tweens over **200ms** (`animateProgress`, same as PR-SWIMVIEW-026 / PR-OV-013): body `contentTopPad` / `overviewContentPad` interpolates with `collapseVisible` so the canvas does not jump; strip variant does not section-collapse.

| Concern | Behavior |
|---------|----------|
| Gutter | Pinned strip shows duplicate lane labels + util for each pinned leaf (same chrome as originals; pushpin shown **filled** `#4a90e2`) |
| Canvas | Pinned strip paints duplicate event rows at the same Y stack as the gutter duplicates; shares `timeWindow`, zoom, and horizontal scroll with the main canvas |
| Measure | Pinned-strip canvas uses the same `measureMode` / `measureRange` as the body (create, resize, overlay) — not pan while measure is active. Magnet follows the canvas under the pointer across pin strip ↔ body (`PR-SWIMVIEW-018`). **Alt event measure** shares one session across strip + body so users can measure between a sticky-lane event and a scroll-body event; a dashed vertical bridge connects event↔event pairs (`PR-SWIMVIEW-020`/`021`); free-cursor targets paint the cursor line on every surface (`PR-SWIMVIEW-022`) |
| Card headers | Full-width Card strips remain in the scrolling body only — pinned strip is **lane-height rows** (`22px`) without Card spacers |
| Scroll | Main body `scrollY` does not move the pinned strip; pinned strip height reduces the scroll viewport (`bodyViewportH − pinnedHeight`) |
| Unpin | Click filled pushpin on duplicate or original → parent removes id from **pinnedLaneIds**; strip row removed |
| Collapse | Pinned strip **keeps** duplicates when an ancestor Card/folder is collapsed; originals hide in the scroll body. Requires unfiltered `pinSourceModel` (not `displaySwim`). |
| Dependencies | Pinned-strip canvas omits Bezier curves (`showDependencies=false`) but still runs selection gray-muting for non-selected/non-neighbor events (same `#2C2C2C` / `#969696` as the body). Neighbor ids come from the **strip layout** (pinned leaves only — strip-local mute; a multi-hop neighbor reached only via an unpinned lane can false-mute on the strip). Curve geometry is not painted in strip Y space. Main scroll canvas unchanged. |
| Cross-card | Any leaf id may be pinned regardless of Card/process; strip lists duplicates in **pin order** (may interleave Cards). |

Stacking: pinned strip sits above the scrolling lane body and below Card strips in the scroll region (`z-index` between measure chrome and Card strips — lane rows only, no overlap with Card band interaction).

**Strip animation.** The pinned **lane** strip appears/disappears over **200ms**: its height tweens through a `--pr-pinned-h` custom property (0 ↔ N·`LANE_HEIGHT`), so pinning/unpinning the first/last lane grows/shrinks the strip smoothly and the body below reflows at the same rate instead of jumping. Incremental pins while the strip is visible animate the same way (N·22 ↔ (N±1)·22). The pinned **overview** strip uses the same pattern via `--pr-pinned-overview-h` (0 ↔ N·`OVERVIEW_LANE_H`). `prefers-reduced-motion: reduce` drops both transitions.

## Acceptance Criteria

1. **PR-SWIMVIEW-001** — Renders gutter and canvas side by side.
2. **PR-SWIMVIEW-002** — Full-width Card strip at header Y; click emits `toggle-group`. `aria-expanded` is on the strip's `role="button"`, not the strip itself.
3. **PR-SWIMVIEW-003** — Body hosts `gutter-resize-handle` under Card strips; body row uses `overflow: hidden` for scroll containment.
4. **PR-SWIMVIEW-004** — Stacking: measure borders below Card strips (`z-index: 8`); swim cursor, Alt-measure chrome, and overlay scrollbar (`z-index: 9`) above Card strips; blue edge marks (`z-index: 10–11`) above the cursor / scrollbar band; pin↔body Alt-measure bridge also at `z-index: 9`.
5. **PR-SWIMVIEW-005** — `pointerenter` on a Card strip clears the swim cursor and emits `cursor` `null` immediately.
6. **PR-SWIMVIEW-006** — Card strip fill/hover use `LANE_GROUP_HEADER_FILL` / `LANE_GROUP_HEADER_HOVER` CSS vars (no hardcoded `rgb(42…)` / `rgb(50…)`).
7. **PR-SWIMVIEW-007** — Parent `cursorXRatio` prop drives the swim cursor bar and the stack-level chart-column playhead (`stack-cursor`) so the line stays continuous through overview chrome.
8. **PR-SWIMVIEW-008** — Gutter resize handle pins to used grid column (`grid-column: 1 / 2`); track column uses `minmax(80px, 1fr)`.
9. **PR-SWIMVIEW-009** — When the cursor is magnetized (`cursorSnapped`), the swim vertical bar renders gray (`.pr-swim-cursor--snapped`).
10. **PR-SWIMVIEW-010** — Expanded Card with available modes shows metric select in gutter column; collapsed hides it.
11. **PR-SWIMVIEW-011** — Metric select change emits `update:gutter-metric`; does not emit `toggle-group`.
12. **PR-SWIMVIEW-012** — Per-Card metric selection is independent.
13. **PR-SWIMVIEW-013** — Non-empty **pinnedLaneIds** renders sticky pinned strip above scroll body.
14. **PR-SWIMVIEW-014** — Pinned strip duplicates preserve lane ids and pin order.
15. **PR-SWIMVIEW-015** — Original leaf rows remain in tree order below; unpin removes duplicate only.
16. **PR-SWIMVIEW-016** — Pinned-strip canvas omits dependency link rendering (selection muting still applies; mute neighbors are strip-layout-local).
17. **PR-SWIMVIEW-017** — `pinnedLaneIds` may span multiple Cards/groups; strip order follows pin order.
18. **PR-SWIMVIEW-018** — Measure magnet follows the canvas under the pointer across pin strip and body (create/resize may start on one and snap on the other).
19. **PR-SWIMVIEW-019** — Pinned strip stays populated when an ancestor of a pinned leaf is collapsed (`pinSourceModel` / full swim); scroll-body originals hide.
20. **PR-SWIMVIEW-020** — Alt event measure shares session across pin strip and body; each endpoint records the surface it was captured on so a body click on a pinned lane draws on the body instance (not the sticky duplicate). Cross-surface pairs use split sticks + Δt. Endpoint ids resolve via `findEventInModel`, which scans both leaf `events` and collapsed-folder `summaryEvents` so Alt+click on a gray summary bar can draw Δt.
21. **PR-SWIMVIEW-021** — When Alt-measure endpoints span pin strip and body, a dashed vertical bridge connects the two lane centers at the later edge (still drawn when either edge is outside the current time window; re-projects on gutter/body resize).
22. **PR-SWIMVIEW-022** — Free-cursor Alt target (`eventId === null`) paints the full-height cursor line on both pin strip and body; stick + Δt remain only on the anchor-owning surface.
23. **PR-SWIMVIEW-023** — Changing `collapsedIds` or `pinnedLaneIds` clears any active Alt-measure session (ephemeral or pinned).
24. **PR-SWIMVIEW-024** — Ephemeral Alt-measure target is not cleared on `pointerleave` of the pin-strip or body canvas (crossing strip↔body must not blank Δt). With no sticky strip, the scroll canvas uses `solo` so leave clears live preview.
25. **PR-SWIMVIEW-025** — Pinned strip appears/disappears over 200ms via `--pr-pinned-h` height transition; enter/leave collapse to `height: 0`; `prefers-reduced-motion: reduce` drops the transition.
26. **PR-SWIMVIEW-026** — Collapsing/expanding a Card or folder slides the content: the canvas rows/events below the group shift up/down and the collapsing subtree fades (`collapseAnim` → `SwimlaneCanvas.setCollapseAnim`), Card strips below the collapsed Card shift with the same offset, and the gutter collapse wrapper animates height + opacity. Folder tweens also crossfade ghost `summaryEvents` (α = 1 − visible) with child events (α = visible). Dependency strokes to/from the animating subtree stay hidden for the tween; other connectors keep drawing. Driven by a 200ms `animateProgress` tween owned by `ProfilingReport`; a mid-tween re-click reverses from the current progress; instant under `prefers-reduced-motion: reduce`.
27. **PR-SWIMVIEW-027** — Body content height, Card-strip Y, and the pinned-strip height all account for multi-row leaf `rowCount` (pinned strip sums `rowCount × LANE_HEIGHT` per pinned leaf, not a flat `LANE_HEIGHT`).
28. **PR-SWIMVIEW-028** — Non-empty **pinnedOverviewIds** with matching `overviewSeries` renders sticky overview strip (`data-testid=pinned-overview-charts`) **above** the lane pin strip and above the scroll body, in pin order. `showOverviewCharts` false omits that strip with the scrolling block; the pin ids stay so turning the block back on restores it, and the scrolling block keeps the current scroll offset.
29. **PR-SWIMVIEW-029** — Pinned overview strip appears/disappears over 200ms via `--pr-pinned-overview-h` height transition; enter/leave collapse to `height: 0`; incremental pin count changes animate the same way; `prefers-reduced-motion: reduce` drops the transition.
30. **PR-SWIMVIEW-030** — A parent-driven change to `multiSelectedIds` (marquee commit) reaches the canvas: the local mirror stays in sync, so the dim survives the release.
31. **PR-SWIMVIEW-031** — Wheel over the lane gutter is forwarded to the body canvas `handleWheel` (native gutter overflow does not scroll independently).
32. **PR-SWIMVIEW-032** — Gutter `scrollTop` follows each canvas `scroll-y` emit in the same turn (eased wheel frames included). Parent `view.scrollY` updates after the ease settles so in-flight frames do not clone report view-state.
33. **PR-SWIMVIEW-033** — A collapse tween that shrinks content while scrolled to the bottom clamps live `scrollY` / gutter `scrollTop` to the visual content height so Card strips and gutter stay aligned with the canvas. Replacing the model with a shorter one, such as hiding a card, clamps the same way and emits that clamped `scrollY`, so a later remount does not restore the offset from before the hide. A native gutter `scrollTop` clamp emits a settled `update:scrollY` so the parent window is not left stale.
34. **PR-SWIMVIEW-034** — Unchanged live marquee coverage does not replace `livePreviewIds` (no extra canvas `multiSelectedIds` sync).
35. **PR-SWIMVIEW-035** — Body canvas `view` is `{ startTime, endTime, scrollY }` only.
36. **PR-SWIMVIEW-036** — A canvas `scroll-y` emit updates gutter `scrollTop` synchronously and repositions card strips by baking the scroll offset into their `top` (a reactive binding) — both land before parent `view.scrollY` catches up, within the same frame, so gutter / cards / canvas do not chase each other.
37. **PR-SWIMVIEW-037** — Overlay scrollbar stays hidden until a body `scroll-y` starts.
38. **PR-SWIMVIEW-038** — After scroll settles, scrollbar fades out (~2s delay + opacity transition).
39. **PR-SWIMVIEW-039** — Overlay scrollbar is 12px wide and paints above Card strips (`z-index: 9`), below edge marks.
40. **PR-SWIMVIEW-040** — Visible scrollbar thumb drag drives body `scrollY`.
41. **PR-SWIMVIEW-041** — No-op settled `scroll-y` (same Y) does not reveal the scrollbar.
42. **PR-SWIMVIEW-042** — Clearing overflow resets scrollbar visibility before remount.
43. **PR-SWIMVIEW-043** — Visible scrollbar strip forwards wheel to the body canvas.
44. **PR-SWIMVIEW-044** — Overflow end mid-drag settles canvas scroll (clears overlayScrollActive).
45. **PR-SWIMVIEW-045** — Hovering the visible scrollbar cancels auto-hide until pointer leave.
46. **PR-SWIMVIEW-046** — Scrollbar appearing under a parked pointer cancels auto-hide; moving away without leave resumes hide.
47. **PR-SWIMVIEW-047** — Card strip name `title` only while truncated.
48. **PR-SWIMVIEW-048** — Hovering a CounterTrack lane hosts `CounterHoverTip` (Teleport → body) with the lane name as tip header and OverviewCharts tip layout (label left / value right): a Time row with the sample timestamp, then one row per numeric `ph:C` arg; the hovered series’ tip row is **bold with a color swatch** (`activeRowLabel` / OverviewCharts `is-active` parity); markers are a white empty outline at the step-after sample, an opaque series-colored hold disc fitting the outline hole (white 1px outer ring) at pointer x / same `v`, and a white hold link between outer edges when apart (8px / 10px active outline); tip chrome uses unscoped/inline fixed positioning so teleported nodes stay visible; tip flips/clamps inside the viewport so bottom/side edges are not cropped.
49. **PR-SWIMVIEW-049** — An in-flight lane scroll (`scroll-y` with `settled === false`) covers gutter row hits (gutter `::after`) and sets `pointer-events: none` on Card strips so sliding rows do not emit `lane-hover`. The gutter host still forwards wheel to `handleWheel`. Settle removes the cover and emits `hover-lane` for the gutter row under the pointer.
50. **PR-SWIMVIEW-050** — Card strips mount only when their band intersects the body viewport plus 240px overscan, or the strip holds keyboard focus. A 0-height body keeps every strip. A body resize re-windows without another scroll. Visible strips still bake scroll into `top`.
51. **PR-SWIMVIEW-051** — Gutter window scroll is content Y under the overview pad.
52. **PR-SWIMVIEW-052** — Each Card strip has `card-strip-hide` at the right of the chart column. Clicking it emits `hide-card` with that card id and does not emit `toggle-group`. The close control sits outside the strip's `role="button"`. The toggle hit ignores pointer events so the card name still receives hover.


## Visual

### Card metric selector (`visual/metric-dropdown-closed.png`, `visual/metric-dropdown-detail.png`)

| Token | Value |
|-------|--------|
| Placement | Right side of gutter column on Card strip; vertically centered in 28px header |
| Control width | ~118px max; shrinks with narrow gutter |
| Label alignment | Right-aligned inside control |
| Background | Transparent on strip (inherits `#2a2a2a` / hover `#323232`) |
| Border | `1px solid transparent`; hover / open → `#3078f0` (PyPTO parity) |
| Font | 12px / weight 400 / `#e8e8e8` (matches Card name weight tier) |
| Chevron | 8×8 open-angle caret on trailing edge |
| Menu | Teleported panel; same width + left edge as trigger; fill `#2a2a2a`, border `#3a3a3a`, selected row `#3078f0` / `#fff` |
| Interaction | `pointer-events: auto` on control only; strip click elsewhere still toggles |

## Design sketches

- [metric-dropdown-closed](./visual/metric-dropdown-closed.png) — from `v930/entry`
- [metric-dropdown-detail](./visual/metric-dropdown-detail.png) — from `v930/entry`

Design hierarchy: [`docs/ui/DESIGN_INDEX.md`](../../../../docs/ui/DESIGN_INDEX.md).

## Changelog
- **2026-12-08** — A shorter model emits the clamped scroll offset (`PR-SWIMVIEW-033`).
- **2026-12-08** — Showing the overview block again keeps the current scroll offset (`PR-SWIMVIEW-028`).
- **2026-12-04** — A shorter model clamps live scroll the same way a collapse does (`PR-SWIMVIEW-033`).
- **2026-12-03** — A stored gutter metric that is no longer offered falls back to `defaultGutterMetric`, preferring utilization (`PR-SWIMVIEW-010`).
- **2026-12-02** — Card strip close control emits `hide-card` without toggling the strip (`PR-SWIMVIEW-052`).
- **2026-11-25** — Review fix: picking a metric (or Escape) hides the select tip; refocusing the trigger after the menu closes no longer strands it on screen.
- **2026-11-25** — Card-strip window follows a body resize without another scroll (`PR-SWIMVIEW-050`). Gutter window uses content Y under the overview pad (`PR-SWIMVIEW-051`).
- **2026-11-24** — Lane-scroll ease covers gutter row hits without disabling the gutter host, so follow-up wheels still reach `handleWheel` (`PR-SWIMVIEW-049`). Card strips window to the viewport plus overscan, keeping a focused header (`PR-SWIMVIEW-050`).
- **2026-11-23** — CounterTrack hover dual markers (sample + cursor hold + link) and tip Time row (`PR-SWIMVIEW-048`).
- **2026-11-20** — CounterTrack value-dot CSS restored (unscoped fixed circle; was missing so Teleport→body painted nothing visible).
- **2026-11-18** — CounterTrack hover tip host (`PR-SWIMVIEW-048`): Teleport + unscoped fixed chrome; label/value rows + value-dot; util % / Using KB; viewport flip/clamp.
- **2026-11-18** — Card strip name exposes full `title` only while truncated (`PR-SWIMVIEW-047`).
- **2026-10-22** — Parked-pointer hover sync clears on leave-move; hide-timeout re-check (`PR-SWIMVIEW-046`); wider overlay (12px), ~2s hide delay, pause on hover (`PR-SWIMVIEW-038`/`039`/`045`).
- **2026-10-21** — Clear scrollbar visibility when overflow ends; forward wheel; settle mid-drag on overflow end (`PR-SWIMVIEW-042`…`044`).
- **2026-10-20** — Auto-hide overlay scrollbar; above cards; thumb drag; ignore no-op settle (`PR-SWIMVIEW-037`…`041`).
- **2026-09-22** — Body canvas `view` is the time window only (`PR-SWIMVIEW-035`).
- **2026-09-18** — Unchanged live marquee coverage keeps `livePreviewIds` identity (`PR-SWIMVIEW-034`).
- **2026-09-17** — PR-SWIMVIEW-033: collapse at max scroll clamps live `scrollY`; gutter clamp emits settled `update:scrollY`.
- **2026-09-16** — PR-SWIMVIEW-032: gutter `scrollTop` tracks eased canvas `scroll-y` in the same turn.
- **2026-09-16** — PR-SWIMVIEW-031: gutter wheel uses canvas `handleWheel` so labels stay row-aligned with event rects.
- **2026-09-13** — PR-SWIMVIEW-036: canvas `scroll-y` updates gutter + card-strip transform in the same turn (renumbered from PR tip 031 / interim 034 after merge with master 031–035).

- **2026-09-10** — PR-SWIMVIEW-028: sticky overview pins stack **above** the lane pin strip (was below).
- **2026-09-10** — PR-SWIMVIEW-029: pinned overview strip height tweens like the lane pin strip (`--pr-pinned-overview-h`, 200ms).
- **2026-09-10** — 统计分析 section collapse/expand tweens pad + track height/opacity over 200ms (`PR-OV-013`); mid-tween reverse + reduced-motion instant.
- **2026-09-08** — Pinned-strip height and body content height account for multi-row leaf `rowCount` (`PR-SWIMVIEW-027`).
- **2026-09-07** — Pinned strip applies selection gray-muting like the body; only dependency Beziers stay body-only (`PR-SWIMVIEW-016`).
- **2026-09-07** — PR-SWIMVIEW-026: mid-tween re-click reverses from the current progress.
- **2026-09-03** — PR-SWIMVIEW-026: lane collapse/expand animates — canvas slide+fade (`collapseAnim` → `setCollapseAnim`), Card strips below the collapsed Card shift, gutter wrapper animates height + opacity; `ProfilingReport` owns a 200ms tween.
- **2026-09-03** — Pinned strip appears/disappears over 200ms via `--pr-pinned-h` height transition; reduced-motion drops it.
- **2026-09-03** — Card metric selector offers only **时钟周期** / **利用率** (cacheHit and task removed).
- **2026-09-02** — Alt-measure chrome and pin↔body bridge join the swim cursor at `z-index: 9` above Card strips (`PR-SWIMVIEW-004`).
- **2026-09-01** — Pin↔body bridge re-projects on gutter/body resize (`PR-SWIMVIEW-021`).
- **2026-09-01** — No-pin scroll canvas uses `solo` Alt role so leave clears ephemeral preview (`PR-SWIMVIEW-024`).
- **2026-09-01** — Strip/body `pointerleave` keeps ephemeral Alt target; bridge survives time-clipped edges (`PR-SWIMVIEW-021`/`024`).
- **2026-09-01** — Collapse / pin-set changes clear Alt-measure (`PR-SWIMVIEW-023`).
- **2026-09-01** — Free-cursor Alt target paints on every shared surface (`PR-SWIMVIEW-022`).
- **2026-09-01** — Alt-measure endpoints track strip vs body instance (no forced defer to sticky duplicate).
- **2026-09-01** — Pin↔body Alt-measure draws a dashed vertical cross bridge (`PR-SWIMVIEW-021`).
- **2026-08-31** — Pinned strip survives ancestor collapse via `pinSourceModel` (`PR-SWIMVIEW-019`).
- **2026-08-31** — Cross-canvas measure magnet: pin strip ↔ body (`PR-SWIMVIEW-018`).
- **2026-08-31** — Renumber pin ACs to `PR-SWIMVIEW-013`…`017` (avoid collision with #45 `010`…`012`).
- **2026-09-01** — `localMultiSelectedIds` now mirrors `props.multiSelectedIds`, so the marquee commit dim reaches the canvas (was lost to a stale `[]`); PR-SWIMVIEW-029.
- **2026-08-28** — Custom dark metric dropdown: hover/open blue border; menu aligned to trigger (PyPTO parity).
- **2026-08-28** — Abspos gutter handle uses explicit `grid-column: 1 / 2` so `right: 0` is the gutter seam, not the track’s far edge.
- **2026-08-28** — Pinned-strip canvas shares measure mode/range with the body canvas.
- **2026-08-27** — After rebase onto master (`PR-SWIMVIEW-009` = cursor magnet): pin ACs are `013`…`017` (leave `010`…`012` for #45 Card metric selector). Gutter pin ACs `010`…`013` reserve `009` for #45 metrics.
- **2026-08-27** — Pinned strip: no dependency links; cross-card pin order (`PR-SWIMVIEW-016`…`017`). Tests deferred until implementation.
- **2026-08-27** — Sticky pinned-lane strip spec (`PR-SWIMVIEW-013`…`015`). Tests deferred until implementation.
- **2026-08-27** — Card gutter metric selector; visual pack; PR-SWIMVIEW-010–012.
- **2026-08-26** — Swim cursor moved into `SwimlaneCanvas` below blue edge marks; PR-SWIMVIEW-004.
- **2026-08-26** — `cursorSnapped` grays the swim vertical bar when the cursor is magnetized to an event edge; PR-SWIMVIEW-009.
- **2026-08-25** — Pin overlays to used grid columns; track `minmax(80px, 1fr)`; PR-SWIMVIEW-008.
- **2026-08-20** — Swim cursor follows parent `cursorXRatio`; PR-SWIMVIEW-007.
- **2026-08-20** — Body `overflow: hidden` while main column stays visible for aside-seam chrome.
- **2026-08-20** — Card strip colors from layout tokens; PR-SWIMVIEW-006.
- **2026-08-20** — Full-width strip click + clearCursor; cursor under strips; wheel forwarded; PR-SWIMVIEW-005.
- **2026-08-19** — Card header Y from `rebuildLayout`; PR-SWIMVIEW-002.
- **2026-08-13** — Measure borders below Card strips; PR-SWIMVIEW-004.
- **2026-08-13** — Full-width Card strips + body-local gutter resizer; PR-SWIMVIEW-002/003.
- **2026-08-10** — Extracted scroll sync from ProfilingReport.
