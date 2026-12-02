# TimelineView

| spec-id-prefix |
|----------------|
| PR-TIMELINE-*  |

Left-column stack: overview bar, time axis, and SwimlaneView body. Gutter width CSS var is owned here; the resize handle lives on the SwimlaneView body (see `SwimlaneView.spec.md`). Overview/axis top chrome is **not** resizable.

## Behavior

**Top chrome gutter.** Overview and viewport-axis gutter spacers form one continuous block: **no** horizontal border between those two spacer cells. (Timeline-column borders between overview track and viewport axis may remain.)

**Collapse All / Unfold All.** The control sits on that gutter block (left of the overview track and the viewport ruler) when there are two or more Cards. A visible 统计分析 graphics block counts as one Card. It is a `div` with `role="button"` — the same element as a Card strip — with the Card-strip label: chevron plus 14px / 700 name. Its hit target is the arrow and the label only; the rest of the gutter cell is not part of the control. Hover does not change its background. It does not cover the track or the ruler. The label is **Unfold All** (全部展开) only when every Card id in **groups** is in **collapsedIds** and the graphics block, when shown, is collapsed, with a right arrow before the text. Any Card still open keeps **Collapse All** (全部折叠), with a down arrow before the text. Nested folder ids in **collapsedIds** do not change the label. Click, Enter, and Space emit `set-card-collapse` with `true` to collapse every lane Card (or `false` to unfold them) and fold or unfold the graphics block with them. `aria-expanded` is false only while the label is Unfold All. One Card, or a graphics block alone: the button is absent.

**Measure mode (M2).** The overview bar stays visible for window navigation (no measure span is drawn on it). The viewport time axis draws blue vertical bars at **true** measured-range edges that fall inside the current view, plus a double-sided Δt arrow across the visible measure span, and accepts the same drag-to-measure gesture as the swimlane. Geometry for the shaft/label **clamps to the current view window**; a bar and arrowhead are **not** drawn for an edge that is only clamped onto the view boundary (that would falsely read as the selection ending at the screen edge). When the range is **fully outside** the view, the axis keeps a one-sided **offscreen cue** at the near edge (pointing chevron + Δt just inside; **no** vertical edge bar). Δt label always uses the full measured duration. During swimlane appear/clear tweens (range↔visible window), the Δt arrow and label are hidden while bars/fades still animate; they stay visible when tweening between two non-empty ranges. Swimlane fade/gray borders live in `SwimlaneCanvas`.

**Multi-select Δt.** The axis chrome is not measure-only: when `measureMode` is off, a marquee multi-selection drives the **same** bars + double-sided arrow + duration label through **multiSelectSpan**. It follows the live marquee extent during the drag; the canvas emits `multi-select-span: null` on commit so the Δt chrome clears when the rect commits. Measure mode wins the axis while it is on. Marquee bars are **not** resize handles — the span belongs to the selection, not to a range the user edits — but the Δt pill still focuses the viewport on it.

**Δt arrow geometry (v930).** Each arrowhead is an **open stroke chevron** (single path, `fill="none"`, sharp **miter** tip — not bevelled/flat). The visible tip sits **1px** inward from the adjacent vertical measure bar. The shaft overlaps deep into each chevron until it meets the arms (no gap between shaft and arrow lines). The Δt duration label sits centered on the arrow with a **4px gap** on each side between the label chrome and the horizontal shaft (shaft breaks around the label; they do not touch). Shaft and chevron strokes are **1.5px** wide in solid `rgba(49, 122, 247, 1)`.

**Narrow selection.** When the measured span’s pixel width is smaller than pads + heads + shaft–label gaps + label width, park the duration pill **outside** the bars (prefer **4px to the right** of the right bar; if that would clip, **4px to the left** of the left bar) while still drawing the two-sided arrow between the bars. When the span is so narrow that the arrowheads would overlap (`<` pads + both heads ≈ **20px**), hide heads **and** the horizontal shaft; only the outside duration label remains between/near the vertical bars.

**Cursor vs measure chrome.** Hovering the **viewport time axis** keeps the cursor timestamp visible and lifts it **above** the axis (`labelAbove`) so the pill does not cover tick labels (same placement as measure-overlap lift), and keeps the **full-height swimlane playhead** in sync via the shared `cursor` prop. When a measure overlay is visible and the pill overlaps the selected range (playhead inside, or playhead just outside with the pill crossing a border) or covers an outside / offscreen Δt label, the pill also lifts above. Otherwise (pointer over the swimlane, clear of measure chrome) it stays in-track. Hovering a measure edge bar **sticks** the cursor to that border (does not hide the timestamp); leaving the bar onto empty axis keeps the lifted axis cursor. Overview/axis rows stay `overflow: visible` with stacking above the aside so edge handles and the cursor pill are not clipped at the main/aside seam.

**Narrow panels (MSTT).** No viewport breakpoint stacks overview/axis/body rows — layout stays side-by-side. Swim rows use `minmax(0, var(--pr-gutter-width)) minmax(80px, 1fr)` so the gutter caps at the token while the track keeps a non-zero floor (no horizontal scroll). ProfilingReport also runs a continuous panel-width budget (`fitPanelWidths`, 320px track floor) so the **gutter** shrinks when the host is narrow — aside stays fixed at **480px**.

**Edge resize.** Axis blue bars are 9px hit pads with a 1px stem (`col-resize`); hover/active thickens the stem to 2px. Dragging left/right moves that edge only (**other edge fixed**, including when it lies outside the current view); the dragged edge is clamped to the view window with a ~1px min span. Resize listens on `window` for move/up so releasing over Card strips (above the bars) still ends the drag. Empty-axis drag still creates a new measure range; create/resize use the swimlane event-edge magnet when the pointer is over the canvas (axis-started drags included).

**Focus measure.** Clicking the Δt duration pill emits `focus-measure` with the span it describes (measure range or marquee hull). The parent animates the viewport so that span is centered and spans half the visible width (~400ms ease-out; instant when `prefers-reduced-motion`).

## Acceptance Criteria

1. **PR-TIMELINE-001** — Renders overview, time axis, and swimlane body regions.
2. **PR-TIMELINE-002** — When `view.measureMode` and `view.measureRange` are set, the time axis shows blue bars and a Δt arrow; the overview bar remains rendered.
3. **PR-TIMELINE-003** — In measure mode, drag on the time axis emits `update:measure-range`.
4. **PR-TIMELINE-004** — Measure arrow: sharp miter stroke chevrons, **1px** tip–bar gap, shaft overlaps into heads, **4px** shaft–label gaps; 1.5px stroke; `rgba(49, 122, 247, 1)`.
5. **PR-TIMELINE-005** — When the selection is too narrow for an in-between label but wide enough for both heads, the label sits outside the range and the two-sided arrow still spans the bars.
6. **PR-TIMELINE-006** — When a measure edge lies outside the view, that bar and arrowhead are omitted (shaft/label still span the visible intersection); both edges outside → no bars/heads.
7. **PR-TIMELINE-007** — When the range is fully outside the view, the axis shows a near-edge offscreen cue (one pointing head + Δt; no vertical edge bar), not an empty axis.
8. **PR-TIMELINE-008** — When the selection is so narrow that arrowheads would overlap, hide heads and the horizontal shaft; keep only the outside duration label.
9. **PR-TIMELINE-009** — With a visible measure range, cursor pill overlapping the selection (inside, or outside with label crossing a border) uses above-axis placement; cursor clear of the range stays in-track.
10. **PR-TIMELINE-010** — Dragging an axis measure bar resizes that edge (other edge fixed); bars use a 9px hit pad, `col-resize`, and a 2px stem.
11. **PR-TIMELINE-011** — Hovering an axis measure bar emits `cursor` stuck to that edge (timestamp stays visible / lifts above).
12. **PR-TIMELINE-012** — Clicking the Δt label emits `focus-measure`.
13. **PR-TIMELINE-013** — Hovering the viewport time axis emits `cursor`, lifts the timestamp above the ticks, and shows the swimlane vertical playhead at the same x (default and measure mode).
14. **PR-TIMELINE-014** — Axis-started measure drag magnetizes the moving edge when the pointer moves over the swimlane (same as canvas-started drag); emitted `cursor` uses the magnetized `time` and matching `xRatio` (not raw pointer x).
15. **PR-TIMELINE-015** — Cursor label uses `formatDisplayTime` relative to `bounds.minTime` when `minTime ≠ 0`, with `nsPerPx` from the visible span ÷ track width (zoom-aware digits per format-time).
16. **PR-TIMELINE-016** — Cursor playhead line uses time-proportional `xRatio` placement.
17. **PR-TIMELINE-017** — No viewport breakpoint stacks swim rows; swim-row columns use `minmax(0, var(--pr-gutter-width)) minmax(80px, 1fr)` so the track cannot collapse (stable MSTT embedding).
18. **PR-TIMELINE-018** — Viewport time axis shows `axis-ruler-base` deep in trace; near-origin viewport omits it; overview has no base.
19. **PR-TIMELINE-019** — With measure mode off, `multiSelectSpan` draws the same axis bars + Δt arrow; those bars do not resize.
20. **PR-TIMELINE-020** — Collapse All (down arrow) until every Card is collapsed, including a visible 统计分析 graphics block, then Unfold All (right arrow); absent when fewer than two Cards; hover does not fill the control.
21. **PR-TIMELINE-021** — Collapse-all click, Enter, and Space emit `set-card-collapse` true; Unfold all emits false.

## Changelog
- **2026-12-02** — Collapse all / Unfold all on the gutter chrome (`PR-TIMELINE-020`, `PR-TIMELINE-021`).
- **2026-09-10** — Cursor / measure Δt labels use zoom-aware `nsPerPx` digits (`PR-TIMELINE-015`).
- **2026-08-27** — Viewport axis coarse base + remainder ticks via `useViewportBase`; PR-TIMELINE-018.
- **2026-08-26** — Axis Δt chrome also serves marquee multi-select via `multiSelectSpan` (bars static); `focus-measure` carries its span; PR-TIMELINE-019.
- **2026-08-25** — Cursor labels relative to minTime; PR-TIMELINE-015.
- **2026-08-25** — Note continuous `fitPanelWidths` track budget (owned by ProfilingReport).
- **2026-08-25** — Track column `minmax(80px, 1fr)` so chart cannot collapse under a wide gutter token; PR-TIMELINE-017.
- **2026-08-25** — Swim-row `minmax(0, …)` columns so gutter + track shrink; PR-TIMELINE-017.
- **2026-08-24** — Drop horizontal scroll; shrink-to-fit in narrow MSTT panels; PR-TIMELINE-017.
- **2026-08-24** — Restore seam overlap via `.pr-main` overflow visible (no swim scrollport).
- **2026-08-24** — Cursor playhead uses xRatio percentage; PR-TIMELINE-016.


- **2026-08-23** — Axis magnet path emits cursor `xRatio` from swimlane magnet, not raw pointer x; PR-TIMELINE-014.
- **2026-08-23** — Axis measure range borders use a 2px stem (not 1px / hover-only); PR-TIMELINE-010.
- **2026-08-23** — Axis measure create/resize uses swimlane magnet when pointer is over canvas; PR-TIMELINE-014.
- **2026-08-20** — Hide Δt arrow/label during swimlane appear/clear tweens.
- **2026-08-20** — Viewport-axis hover keeps lifted timestamp + swim playhead; PR-TIMELINE-013.
- **2026-08-20** — Click Δt label emits focus-measure; PR-TIMELINE-012.
- **2026-08-20** — Offscreen cue is chevron + Δt only (no edge bar); PR-TIMELINE-007.
- **2026-08-20** — Offscreen near-edge cue; omit clamped fake bars/heads; PR-TIMELINE-006/007.
- **2026-08-20** — Hover measure bar sticks cursor; PR-TIMELINE-011.
- **2026-08-20** — Draggable axis measure bars; PR-TIMELINE-010.
- **2026-08-20** — Cursor timestamp lifts above axis on measure chrome overlap; PR-TIMELINE-009.
- **2026-08-20** — Outside-label keeps arrow; shaft-only when heads overlap; PR-TIMELINE-005/008.
- **2026-08-20** — Clamp measure overlay to view window; PR-TIMELINE-006/007.
- **2026-08-20** — Compact outside Δt label when selection too narrow; PR-TIMELINE-005.
- **2026-08-13** — Continuous overview/axis gutter (no mid-spacer horizontal rule); top chrome not resizable.
- **2026-08-13** — 4px gaps between Δt label and horizontal shaft segments.
- **2026-08-13** — Tip gap back to 1px.
- **2026-08-13** — Tip gap 3px; sharp miter tips; shaft overlaps to arm convergence.
- **2026-08-13** — Shaft overlaps chevrons; tip gap preserved without miter overshoot.
- **2026-08-13** — Δt arrow stroke 1.5px, color `rgba(49, 122, 247, 1)`.
- **2026-08-12** — Spec open stroke chevrons + 1px bar gap for Δt arrow; PR-TIMELINE-004.
- **2026-08-12** — Measure drag on time axis; PR-TIMELINE-003.
- **2026-08-12** — Measure markers on time axis (blue bars + arrow); overview stays for navigation; PR-TIMELINE-002.
- **2026-08-10** — Extracted from ProfilingReport main slot.
