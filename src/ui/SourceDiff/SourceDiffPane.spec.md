# SourceDiffPane

One side of the 源码对比 view: a read-only native Sudu Spektre `SideDiff` view driven by a
shared diff model, a header row naming the gutter/source/metric columns, and the
source-line metrics table for that side.

## Behaviour

- Rows arrive already aligned (`DiffRow[]`). The native `SideDiff` view owns the gutter,
  the removed and inserted line backgrounds, and the non-selectable spacers for a `null`
  line on this side.
- Metrics values are looked up by the row's **source** line and re-indexed onto the view
  row, so the table stays vertically aligned with the canvas after a hunk shifts lines.
- The header mirrors the normal Source pane (`#`, `Source`, then one label per metric
  column) and shares the row height, so line 1 starts level with metric row 1.
- The row height is the probe editor's device line height divided by the device
  pixel ratio, with no rounding. The probe is a temporary plain Sudu editor in an
  attached off-screen 64 by 64 CSS px box that is inert and hidden from assistive tech. Sudu applies
  the font on a resize observer after `newEditor` returns, so a zero first
  `getLineHeight()` waits a few frames. A zero read does not stick the table at 18px.
  A line height that stays 0 falls back to 18px, and that fallback is not cached. A
  positive read is kept per theme (one ratio) and re-measured when
  `window.devicePixelRatio` changes (browser zoom). A zoom that lands while the cold
  probe is still waiting is measured again before the canvas is created. The editor
  reports the live window ratio, so the retry keys off the ratio captured when that
  probe started, and the line height of the editor created before the zoom is not
  kept. If the ratio is still moving when that retry gives up, scroll keeps the
  live ratio and the measurement is not finished: the next resize measures
  again, including a resize back at the ratio the last probe started at.
  Scroll uses the ratio from after the change. A zoom whose first line-height
  read is 0 applies the new row on a later frame. `getFontSize()` is device pixels and is
  stored as CSS px. A zoom restores the visible row after the new row height commits.
  A ratio change with no resize event keeps the pending device seed and converts it at
  its producing ratio, so boot keeps the seed's row. A window resize after a ratio
  change drops the pending device seed, because the zoom rebuilt the layout the seed
  was measured against; a resize that keeps the ratio keeps the seed.
- The metrics file handed to the table omits `lineCount`, so the table extent is the
  view-row list. A source `lineCount` shorter than that list does not drop the tail.
- The metrics table is the scroll authority in CSS pixels; the pane converts to device
  pixels for `setVScrollPos` and converts editor scroll back through the device pixel
  ratio. The SideDiff vertical scrollbar is hidden (`setVScrollVisible(false)`), matching
  the standard Source editor — wheel, keyboard, and programmatic scroll still work.
- The pane surface draws a focus ring only while its `focused` prop is set; the parent
  passes it for the pane the operator last pressed.
- A search query paints case-insensitive substring matches on the source text currently
  on the canvas through SideDiff `highlightRanges`. Ranges use that document. A newer
  file text does not move the marks; the query keeps painting the document on the canvas
  until the replacement diff model is set. The metrics table is not marked. An empty
  query clears the marks, and the replacement model paints the current query.

## Acceptance Criteria

- **PR-DIFF-101** A `changed` row renders through the shared native diff model in both panes; Sudu paints its own change backgrounds.
- **PR-DIFF-102** An `onlyLeft` row stays with the left pane; both panes receive the shared model, and the right pane shows the native spacer without an overlay.
- **PR-DIFF-103** Aligned rows drive the metrics table, and the native editor owns gutter numbers and filler spacers. A source `lineCount` shorter than the view-row list does not drop the tail rows.
- **PR-DIFF-104** The pane header labels the gutter `#`, the source column `Source`, and every metric column with its model label.
- **PR-DIFF-223** A `stackBar` metric (SIMD Stall Sampling) is a value metric: its compare header gets `pr-src-diff-pane__metric-th--pad` and the first/last rail, the same set as `bar` / `countBar` / `percent` / `number`.
- **PR-DIFF-105** No tint overlay renders in the pane; the native `SideDiff` view paints row backgrounds inside the code plane.
- **PR-DIFF-106** Each pane is a `region` whose accessible name states its side.
- **PR-DIFF-107** A row this side lacks paints no overlay, and its metrics row stays blank: no capsule, no divider, no separator.
- **PR-DIFF-108** Every element inside the code plane has a computed `background-image` without `repeating-linear-gradient`; the metric hatch belongs only to rows that carry values.
- **PR-DIFF-110** A browser-zoom change (device pixel ratio) re-measures the row height and keeps the top visible source row; a second resize at the same ratio does not re-measure or re-scroll. A zoom whose first line-height read is 0 applies the new row height and scroll on a later frame. A second zoom while that read is still 0 keeps the later row. A zoom back to a ratio whose in-flight probe was replaced measures again, and the replaced probe does not apply.
- **PR-DIFF-111** The code plane sends theme index `15` (`#224332`, muted green) for rows only the left (current) file has, index `17` (`#432224`, red) for rows only the right (baseline) file has, and index `23` (`#463520`) for a changed row both files have. Index `24` (edited-token overlay) matches `23` so word bands cannot keep the default blue. Each worker DiffInfo, including the token diff that replaces the line-only one, has per-token `$elementTypes` cleared before the code plane paints, so the code plane is line bands only. The library paints those hexes verbatim. The design has three band states: the metrics table repeats the band per row kind — **added** `#284728` (`onlyLeft`), **removed** `#472628` (`onlyRight`), **modified** `#4a3924` (`changed`) — and a row this side lacks carries no tint. Untinted rows do not highlight on hover. A 1 px `#2a2a2a` divider sits on the metrics plane's left edge, and every untinted, non-blank metric bar cell draws a 1 px `rgba(255, 255, 255, 0.05)` bottom line with an inset box-shadow so the line does not add a pixel to the measured row height (`#` / Address / Assembly stay clear); tinted and blank rows draw none. The header keeps `#2a2a2a` with a 1 px `#353535` bottom edge.
- **PR-DIFF-118** Current-only lines (`onlyLeft`) tint metrics **added** green; baseline-only lines (`onlyRight`) tint metrics **removed** red.
- **PR-DIFF-112** The pane bar shows the workspace pick button (`source-diff-workspace-${side}`) only when `workspaceAvailable` is true. The button uses the pane-bar icon style and the `workspaceTitle` label, and a click emits `pick-workspace` with no payload.
- **PR-DIFF-113** The metrics row height is the probe editor's device line height divided by the device pixel ratio, read after Sudu has applied the font. A zero first read does not stick the table at 18px. A line height that stays 0 falls back to 18px, and that fallback is not cached: the next open at the same ratio reads the probe again.
- **PR-DIFF-114** A device-pixel-ratio change during the cold probe, before the canvas exists, is measured again with an editor created at the new ratio. Scroll uses that ratio. The line height of the editor created before the change is not kept.
- **PR-DIFF-115** The SideDiff code map over the vertical scrollbar is not visible.
- **PR-DIFF-116** After SideDiff boots, the pane calls `setVScrollVisible(false)` so the canvas vertical scrollbar stays hidden, the same as the standard Source editor (`SuduCodePane`).
- **PR-DIFF-117** An unequal **edition** hunk (Sudu DiffRange `$type` 3, or both sides non-empty) paints **modified** on every metrics row that has a source line on this side — including unpaired excess lines the other pane lacks. Pure delete (baseline-only) still paints **removed**; pure insert (current-only) paints **added**. The empty side of an excess row stays blank/untinted.
- **PR-DIFF-119** The metrics chrome head exposes `source-col-resize` on every metric column except the last (same rule as Source metrics column resize). Dragging a handle trades width with the next column so only that divider moves; the body table follows via `v-model:column-widths`.
- **PR-DIFF-221** A search query paints this side's canvas matches through SideDiff `highlightRanges`. A newer file text does not paint until the replacement diff model is set. An empty query clears the marks.
- **PR-DIFF-235** The pane mirrors its offset to the sibling in device pixels: `emitScrollDevice` converts the table's CSS offset with the live `window.devicePixelRatio`, and the device-px entry point `setScrollDevice` converts the incoming offset with `cssScrollFromDevice` before writing the table. The forwarded offset is `deviceScrollFromCss(applied, dpr)` of the table-clamped offset `applied`, so it equals the incoming `devicePos` only when the table did not clamp. The pane surface exposes `setScrollDevice` and `scrollToRow` for device pixels, and exposes no CSS-px setter; the CSS-px setter stays internal. A mirror that arrives before the view or ratio exists is kept as device px together with the ratio it was produced at, and applied once at boot with that producing ratio; that seed does not echo back to the listener. A window resize after a ratio change drops the pending device seed, because the zoom rebuilt the layout the seed was measured against; a resize that keeps the ratio keeps the seed. A consumed seed is cleared at boot. A navigation jump before the ratio is measured returns no device offset, so the compare view does not seed a pane that mounts later with CSS pixels. Once the ratio is measured, the same jump returns device px.
- **PR-DIFF-236** A SideDiff scroll notification that arrives while the side-diff editor reports zero height is dropped: the pane snaps the canvas back to the table's current offset, including when that offset is not zero, and neither moves the table nor emits a scroll position. A notification at a normal editor height still moves the table and mirrors the offset.
