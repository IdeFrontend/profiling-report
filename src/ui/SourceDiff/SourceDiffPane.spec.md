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
- `currentViewRow` (1-based aligned index, or null) drives metrics `current-line` and a
  silent SideDiff caret (`$caretLine0`) on this side's document line (`sideLine(row)`),
  skipping fillers. On an unchanged row, the current line is marked by the Sudu caret
  band, not a range: theme 13/14 are `#2a2a2a` on a source row and the idle `#1a1a1a`
  otherwise, so no current-line range reaches `highlightRanges`. The pane adds no
  current-line layer over the editor host: the Sudu caret band and the metrics current
  row are the only line cues, and no pane-drawn mark covers the metrics strip. Boot seeds
  no caret while `currentViewRow` is null. A
  SideDiff scroll notification that arrives while the side-diff editor reports zero
  height is dropped: the pane snaps the canvas back to the table offset and emits
  nothing, so a pre-layout caret reveal cannot scroll either table. A filler on this side has
  no current caret and keeps the idle theme. Metrics clicks emit `select-view-row`
  without scrolling either plane;
  canvas `mousedown` (primary) maps the post-click
  document caret back to the view row and marks it, and both planes scroll only
  when that row sits outside the visible table area. A caret-static click on the
  already-marked row keeps the scroll unchanged; a click on a filler row never
  scrolls back to the marked row. A vertical caret key (`ArrowUp`, `ArrowDown`,
  `PageUp`, `PageDown`)
  in the canvas maps the moved document caret to its view row once the editor
  writes it, scrolls only when
  that row sits outside the visible table area, and emits `select-view-row` so the
  parent marks both panes. Ctrl+PageUp and Ctrl+PageDown keep the library behavior
  and jump to the first or last visible line. The pane listens in the capture phase
  because SideDiff stops keydown propagation on its own canvas.

## Acceptance Criteria

- **PR-DIFF-101** A `changed` row renders through the shared native diff model in both panes; Sudu paints its own change backgrounds.
- **PR-DIFF-102** An `onlyLeft` row stays with the left pane; both panes receive the shared model, and the right pane shows the native spacer without an overlay.
- **PR-DIFF-103** Aligned rows drive the metrics table, and the native editor owns gutter numbers and filler spacers. A source `lineCount` shorter than the view-row list does not drop the tail rows.
- **PR-DIFF-104** The pane header labels the gutter `#`, the source column `Source`, and every metric column with its model label.
- **PR-DIFF-105** No diff tint overlay renders in the pane; the native `SideDiff` view paints row backgrounds inside the code plane. The pane adds no element over the editor host; the only overlay is the missing-source workspace picker card.
- **PR-DIFF-106** Each pane is a `region` whose accessible name states its side.
- **PR-DIFF-107** A row this side lacks paints no overlay, and its metrics row stays blank: no capsule, no divider, no separator.
- **PR-DIFF-108** Every element inside the code plane has a computed `background-image` without `repeating-linear-gradient`; the metric hatch belongs only to rows that carry values.
- **PR-DIFF-110** A browser-zoom change (device pixel ratio) re-measures the row height and keeps the top visible source row; a second resize at the same ratio does not re-measure or re-scroll. A zoom whose first line-height read is 0 applies the new row height and scroll on a later frame. A second zoom while that read is still 0 keeps the later row. A zoom back to a ratio whose in-flight probe was replaced measures again, and the replaced probe does not apply.
- **PR-DIFF-111** The code plane sends theme index `15` (`#224332`, muted green) for rows only the left (current) file has, index `17` (`#432224`, red) for rows only the right (baseline) file has, and index `23` (`#463520`) for a changed row both files have. Index `24` (edited-token overlay) matches `23` so word bands cannot keep the default blue. Theme keys `46`, `47`, `48` and `49` mirror `15`, `17`, `23` and `24`, so the caret line keeps the same band colours. Each worker DiffInfo, including the token diff that replaces the line-only one, has per-token `$elementTypes` cleared before the code plane paints, so the code plane is line bands only. The library paints those hexes verbatim. The design has three band states: the metrics table repeats the band per row kind — **added** `#284728` (`onlyLeft`), **removed** `#472628` (`onlyRight`), **modified** `#4a3924` (`changed`) — and a row this side lacks carries no tint. Untinted rows do not highlight on hover. A 1 px `#2a2a2a` divider sits on the metrics plane's left edge. Untinted rows draw the 1130 chrome line `rgba(255, 255, 255, 0.05)` on metric bar cells only; their `#` / Address / Assembly text cells stay clear. Tinted rows draw a 1 px `rgba(255, 255, 255, 0.08)` bottom line across every cell with an inset box-shadow so the line does not add a pixel to the measured row height, blank rows draw none, and the current row draws its own `#353535` line and is the single current-line marker; the pane draws no full-row highlight and the toned metrics table adds no 2px accent of its own. The header keeps `#2a2a2a` with a 1 px `#353535` bottom edge.
- **PR-DIFF-118** Current-only lines (`onlyLeft`) tint metrics **added** green; baseline-only lines (`onlyRight`) tint metrics **removed** red.
- **PR-DIFF-112** Whenever `workspaceAvailable` is true, the pane has no load error, and the plane shows real source text, the pane bar carries one pick button as its last control, after Navigate By and pushed to the right edge by `margin-left: auto` (`source-diff-workspace-pick-${side}`). No canvas overlay renders. The button uses the `workspaceTitle` label, and a click emits `pick-workspace` with no payload.
- **PR-DIFF-226** The pick is a compact pane-bar control at the right edge, matching the Source select's 28px height and border colours. It shows for real source text and hides for a load error or without `workspaceAvailable`. The metrics table stays visible. A click emits `pick-workspace` with no payload. A missing-source placeholder instead shows the icon pick inside the code-plane card (PR-DIFF-231), so only one pick control renders at a time.
- **PR-DIFF-231** A pane whose text is the missing-source placeholder (`isMissingSourceEmbed`) and has no load error draws the `.pr-src-diff__empty` card inside the code plane, with the localized `sourceDiffNoContent` hint. With `workspaceAvailable` the card carries one `add-baseline` icon button that keeps `source-diff-workspace-pick-${side}` and emits `pick-workspace`. The pane-bar pick hides only while that card shows, so real text keeps the bar control. The metrics table stays visible and the card adds no canvas text.
- **PR-DIFF-227** A missing-source placeholder keeps its padded line count and pairs rows by index, not by LCS, so document line 6 stays view row 6: a canvas click marks that row, the current row writes the same caret line on both panes, and the metrics grid keeps every placeholder row. A blanked side carries no text, and each row's kind follows the canvas diff: blank against real text is **changed** and tints **modified**, blank against blank is **same**.
- **PR-DIFF-228** A pane whose text is the missing-source placeholder (`isMissingSourceEmbed`) boots and repaints with Sudu LineNumber theme keys 19/20/21 set to the editor background, so the blank canvas paints no gutter numbers; the same pane with real text keeps the `#575757` gutter. A workspace fill on one side swaps that side back to the numbered theme.
- **PR-DIFF-113** The metrics row height is the probe editor's device line height divided by the device pixel ratio, read after Sudu has applied the font. A zero first read does not stick the table at 18px. A line height that stays 0 falls back to 18px, and that fallback is not cached: the next open at the same ratio reads the probe again.
- **PR-DIFF-114** A device-pixel-ratio change during the cold probe, before the canvas exists, is measured again with an editor created at the new ratio. Scroll uses that ratio. The line height of the editor created before the change is not kept.
- **PR-DIFF-115** The pane hides the SideDiff code map through the public `setCodeMapVisible(false)` call after `newSideDiff`, after every `setModel` and after every `setTheme`, so the map never paints over the scrollbar. The pane keeps no private palette access.
- **PR-DIFF-116** After SideDiff boots, the pane calls `setVScrollVisible(false)` so the canvas vertical scrollbar stays hidden, the same as the standard Source editor (`SuduCodePane`).
- **PR-DIFF-117** An unequal **edition** hunk (Sudu DiffRange `$type` 3, or both sides non-empty) paints **modified** on every metrics row that has a source line on this side — including unpaired excess lines the other pane lacks. Every cell of a `$type` 3 range is **changed**, even when the paired text matches, because the canvas paints the whole range; reporting that line as **same** left its metrics row untinted under a yellow code line. Pure delete (baseline-only) still paints **removed**; pure insert (current-only) paints **added**. The empty side of an excess row stays blank/untinted.
- **PR-DIFF-119** The metrics chrome head exposes `source-col-resize` on every metric column except the last (same rule as Source metrics column resize). Dragging a handle trades width with the next column so only that divider moves; the body table follows via `v-model:column-widths`.
- **PR-DIFF-221** A search query paints this side's canvas matches through SideDiff `highlightRanges`. The generated placeholder's banner line is never a match: a query that hits only the banner, including its embedded path, paints nothing. A real file that quotes the marker keeps its first line searchable. A newer file text does not paint until the replacement diff model is set. An empty query clears the marks.
- **PR-DIFF-224** A vertical caret key in the canvas (`ArrowUp`, `ArrowDown`, `PageUp`, `PageDown`) maps the moved document caret through `sideLine` to its view row and emits `select-view-row`, so both panes mark that row. SideDiff commits the caret move after this capture-phase handler returns, in its own microtask, so the pane reads the caret on the next animation frame and marks only when it differs from the keydown value; it retries a few frames while the caret is still unchanged, a newer caret key replaces the pending read instead of marking twice, a lost view or disposal skips the mark. The pane scrolls its metrics table (and the sibling through `scrollListener`) only when the row sits outside the visible table area, scrolling an above row to the top and a below row to the bottom, clamped to the table range. Ctrl+PageUp and Ctrl+PageDown still move the caret to the first or last visible line and mark it. Alt, Meta, Ctrl with `ArrowUp`/`ArrowDown`, and horizontal keys change nothing. The pane listens on the canvas host in the capture phase, because SideDiff stops keydown propagation on its own canvas.
- **PR-DIFF-229** A hidden code map takes no mouse input, so the pane installs no right-edge click guard: a press at the editor host's right edge is not cancelled and reaches the visible scrollbar or text.
- **PR-DIFF-235** The pane mirrors its offset to the sibling in device pixels: `emitScrollDevice` converts the table's CSS offset with the measured ratio, and `setScrollDevice` converts back with `cssScrollFromDevice` before writing the table and forwarding `devicePos` to `view.setVScrollPos`. A notification with no measured ratio emits nothing. A mirror that arrives before the view or ratio exists is kept as device px and applied once at boot with the measured ratio; that seed does not echo back to the listener.
- **PR-DIFF-236** A SideDiff scroll notification that arrives while the side-diff editor reports zero height is dropped: the pane snaps the canvas back to the table offset and neither moves the table nor emits a scroll position. A notification at a normal editor height still moves the table and mirrors the offset.
