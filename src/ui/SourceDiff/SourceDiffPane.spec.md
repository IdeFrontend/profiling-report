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
- The row height is the pane's own SideDiff device line height divided by the
  device pixel ratio, with no rounding. Sudu applies the font on a resize observer
  after the view is created, so a zero first `getLineHeight()` waits a few frames.
  A zero read does not stick the table at 18px. A line height that stays 0 falls
  back to 18px, and that fallback is not cached. A read settles only when the line
  height is positive and `window.devicePixelRatio` matches the ratio read on the
  previous frame, so a zoom cannot keep the height of the ratio it replaced. A
  settled read is kept and re-measured when the ratio changes (browser zoom). A zoom that
  lands while the cold geometry is still pending is measured again on that same
  view before the seed scroll applies. If the reads stay at zero through the frame
  cap, scroll keeps the live ratio and the measurement is not finished: the next
  resize measures again.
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
- `currentViewRow` (1-based aligned index, or null) drives metrics `current-line` and a
  silent SideDiff caret (`setCaretPos`, 1-based) on this side's document line (`sideLine(row)`),
  skipping fillers. A row change whose origin is `caret` skips that silent caret write and only
  paints the current-row mark. The metrics-row `table` origin writes the caret unless this pane's
  caret already sits on that row, where it skips the caret write. It skips the theme once the
  pane has already applied a row, this pane's caret already sits on that row, and the caret theme
  already sits on that row. A `caret` origin writes no theme while the pointer button is held; with
  the button up it writes the caret theme only when this pane's caret sits on that row, and the idle
  theme otherwise, so a sibling mark cannot band a stale line. `setCaretPos`
  also collapses the selection and clamps the canvas
  horizontal offset, so the pane sends the current column back; a selection does not
  survive that call. No horizontal scroll getter or setter exists, so a clamped
  horizontal offset cannot be restored. On an unchanged row, the current line is marked by the Sudu caret
  band, not a range: theme 13/14 are `#2a2a2a` on a source row and the idle `#1a1a1a`
  otherwise, so no current-line range reaches `highlightRanges`. The pane adds no
  current-line layer over the editor host: the Sudu caret band and the metrics current
  row are the only line cues, and no pane-drawn mark covers the metrics strip. Boot seeds
  no caret while `currentViewRow` is null. A
  SideDiff scroll notification that arrives while the side-diff editor reports zero
  height is dropped: the pane snaps the canvas back to the table offset and emits
  nothing, so a pre-layout caret reveal cannot scroll either table. A filler on this side has
  no current caret and keeps the idle theme. A canvas click writes the caret theme only on a row this pane paints, so a filler row keeps the idle theme. Metrics clicks emit `select-view-row` only on a row that has a source line on this side,
  without scrolling either plane;
  canvas `mousedown` (primary) maps the post-click
  document caret back to the view row and marks it, and both planes scroll only
  when that row sits outside the visible table area. A caret-static click on the
  already-marked row keeps the scroll unchanged; a click on a filler row never
  scrolls back to the marked row. SideDiff reports every caret line change through
  `setCaretListener`: a vertical or horizontal key, Home/End, Ctrl+PageDown, a
  click, a drag or goto definition all map the moved document caret to its view
  row. A column-only move raises no line change and marks nothing. The pane scrolls
  only when that row sits outside the visible table area and emits
  `select-view-row` so the parent broadcasts the same view row to both panes; it drops the report while its
  own caret write runs, so a parent `currentViewRow` change cannot echo a second
  mark. Ctrl+PageUp and Ctrl+PageDown keep the library behavior and jump to the
  first or last visible line. The pointer fallback on canvas `mousedown` still
  covers a gutter, filler or already-marked row, which raises no caret line change.

## Acceptance Criteria

- **PR-DIFF-101** A `changed` row renders through the shared native diff model in both panes; Sudu paints its own change backgrounds.
- **PR-DIFF-102** An `onlyLeft` row stays with the left pane; both panes receive the shared model, and the right pane shows the native spacer without an overlay.
- **PR-DIFF-103** Aligned rows drive the metrics table, and the native editor owns gutter numbers and filler spacers. A source `lineCount` shorter than the view-row list does not drop the tail rows.
- **PR-DIFF-104** The pane header labels the gutter `#`, the source column `Source`, and every metric column with its model label.
- **PR-DIFF-232** A `stackBar` metric (SIMD Stall Sampling) is a value metric: its compare header gets `pr-src-diff-pane__metric-th--pad` and the first/last rail, the same set as `bar` / `countBar` / `percent` / `number`.
- **PR-DIFF-105** No diff tint overlay renders in the pane; the native `SideDiff` view paints row backgrounds inside the code plane. The pane adds no element over the editor host; the only overlay is the missing-source workspace picker card.
- **PR-DIFF-106** Each pane is a `region` whose accessible name states its side.
- **PR-DIFF-107** A row this side lacks paints no overlay, and its metrics row stays blank: no capsule, no divider, no separator.
- **PR-DIFF-108** Every element inside the code plane has a computed `background-image` without `repeating-linear-gradient`; the metric hatch belongs only to rows that carry values.
- **PR-DIFF-110** A browser-zoom change (device pixel ratio) re-measures the row height and keeps the top visible source row; a second resize at the same ratio does not re-measure or re-scroll. A zoom whose first line-height read is 0 applies the new row height and scroll on a later frame. A second zoom while that read is still 0 keeps the later row. A zoom back to a ratio whose pending read was replaced measures again, and only the later read applies.
- **PR-DIFF-111** The code plane sends theme index `15` (`#224332`, muted green) for rows only the left (current) file has, index `17` (`#432224`, red) for rows only the right (baseline) file has, and index `23` (`#463520`) for a changed row both files have. Index `24` (edited-token overlay) matches `23` so word bands cannot keep the default blue. Theme keys `46`, `47`, `48` and `49` are `#365746`, `#573638`, `#5a4934` and `#5a4934` in the caret theme; each adds `0x14` to every channel of `15`, `17`, `23` and `24` because a marked diff row must read lighter than its band. The idle theme repeats the band values in `46`–`49`, so no caret band shows before a mark. Each worker DiffInfo, including the token diff that replaces the line-only one, has per-token `$elementTypes` cleared before the code plane paints, so the code plane is line bands only. The library paints those hexes verbatim. The design has three band states: the metrics table repeats the band per row kind — **added** `#284728` (`onlyLeft`), **removed** `#472628` (`onlyRight`), **modified** `#4a3924` (`changed`) — and a row this side lacks carries no tint. Untinted rows do not highlight on hover. A 1 px `#2a2a2a` divider sits on the metrics plane's left edge. Untinted rows draw the 1130 chrome line `rgba(255, 255, 255, 0.05)` on metric bar cells only; their `#` / Address / Assembly text cells stay clear. Tinted rows draw a 1 px `rgba(255, 255, 255, 0.08)` bottom line across every cell with an inset box-shadow so the line does not add a pixel to the measured row height, blank rows draw none, and the toned current row keeps that 0.08 bottom line, draws no accent bar, and is the single current-line marker; the pane draws no full-row highlight and the toned metrics table adds no 2px accent of its own. The header keeps `#2a2a2a` with a 1 px `#353535` bottom edge.
- **PR-DIFF-118** Current-only lines (`onlyLeft`) tint metrics **added** green; baseline-only lines (`onlyRight`) tint metrics **removed** red.
- **PR-DIFF-112** Whenever `workspaceAvailable` is true, `workspaceTitle` is non-empty, the pane has no load error, and the plane shows real source text, the pane bar carries one pick button as its last control, after Navigate By and pushed to the right edge by `margin-left: auto` (`source-diff-workspace-pick-${side}`). No canvas overlay renders. The button uses the `workspaceTitle` label, and a click emits `pick-workspace` with no payload.
- **PR-DIFF-226** The pick is a compact pane-bar control at the right edge, matching the Source select's 28px height and border colours. It shows for real source text and hides for a load error, without `workspaceAvailable`, or with an empty `workspaceTitle`. The metrics table stays visible. A click emits `pick-workspace` with no payload. A missing-source placeholder instead shows the icon pick inside the code-plane card (PR-DIFF-231), so only one pick control renders at a time.
- **PR-DIFF-231** A pane whose text is the missing-source placeholder (`isMissingSourceEmbed`) and has no load error draws the `.pr-src-diff__empty` card inside the code plane, with the localized `sourceDiffNoContent` hint. With `workspaceAvailable` and a non-empty `workspaceTitle` the card carries one `add-baseline` icon button that keeps `source-diff-workspace-pick-${side}` and emits `pick-workspace`. The pane-bar pick hides while that card shows and on a load error (PR-DIFF-226), so booted real text keeps the bar control. The metrics table stays visible and the card adds no canvas text.
- **PR-DIFF-227** A missing-source placeholder keeps every padded line, and its grid takes kind and row mapping from the same library ranges the canvas paints, not from index pairing: the rows the ranges add stay in the metrics grid, an inserted real line carries no left line, and a blank line the ranges match with a real empty line is **same**. A canvas click marks the row the canvas paints, a table row writes the caret in each pane that owns a source line there when neither side is blanked, and the metrics grid keeps every placeholder row. A blanked side writes no caret. A blanked side carries no text, and each row's kind follows the canvas diff: blank against real text in an edition range is **changed** and tints **modified**, blank against blank is **same**. A pane with no source line at that row marks no metrics row current.
- **PR-DIFF-239** A blanked grid reads the library ranges built over the blanked texts: an insert range gives `onlyRight` rows with a null left line, a matched blank/empty cell stays `same` with the range's own line pair, and an edition range gives `changed` on every cell, including excess left lines the other side lacks. The grid keeps one row per range cell, so its row count can exceed the placeholder's padded line count without losing a placeholder line.
- **PR-DIFF-240** Enter search reads only the text the canvas paints. On a blanked placeholder side the raw banner stays in the baseline-empty grid for metrics, but search treats every row as empty, so a banner or path query reveals no row and scrolls neither plane.
- **PR-DIFF-228** A pane whose text is the missing-source placeholder (`isMissingSourceEmbed`) boots and repaints with Sudu LineNumber theme keys 19 and 21 (key 20 is inert in the pinned build) set to the editor background, so the blank canvas paints no gutter numbers; the same pane with real text keeps the `#575757` gutter. A workspace fill on one side swaps that side back to the numbered theme.
- **PR-DIFF-113** The metrics row height is the pane SideDiff's device line height divided by the device pixel ratio, read after Sudu has applied the font. A zero first read does not stick the table at 18px. A line height that stays 0 falls back to 18px, and that fallback is not cached: the next open at the same ratio reads the view again.
- **PR-DIFF-114** A device-pixel-ratio change during the cold geometry read, before the seed scroll applies, is measured again on the live view. Scroll uses that ratio. A line height read on the frame the ratio changes describes the old ratio, so it is not applied: the read settles only when the ratio repeats the previous frame's.
- **PR-DIFF-115** The pane calls the public `setCodeMapVisible(false)` after `newSideDiff`, after every `setModel` and after every `setTheme`, so the map never paints over the scrollbar; the call returns early once the flag is false, and a theme write may rebuild the map data without painting it while the map stays hidden. The pane keeps no private palette access.
- **PR-DIFF-116** After SideDiff boots, the pane calls `setVScrollVisible(false)` so the canvas vertical scrollbar stays hidden, the same as the standard Source editor (`SuduCodePane`).
- **PR-DIFF-117** An unequal **edition** hunk (Sudu DiffRange `$type` 3, or both sides non-empty) paints **modified** on every metrics row that has a source line on this side — including unpaired excess lines the other pane lacks. Every cell of a `$type` 3 range is **changed**, even when the paired text matches, because the canvas paints the whole range; reporting that line as **same** left its metrics row untinted under a yellow code line. Pure delete (baseline-only) still paints **removed**; pure insert (current-only) paints **added**. The empty side of an excess row stays blank/untinted.
- **PR-DIFF-119** The metrics chrome head exposes `source-col-resize` on every metric column except the last (same rule as Source metrics column resize). Dragging a handle trades width with the next column so only that divider moves; the body table follows via `v-model:column-widths`.
- **PR-DIFF-221** A search query paints this side's canvas matches through SideDiff `highlightRanges`. The generated placeholder's banner line is never a match: a query that hits only the banner, including its embedded path, paints nothing. Enter search walks that same canvas text, so a banner-only query reveals no row. A real file that quotes the marker keeps its first line searchable. A newer file text does not paint until the replacement diff model is set. An empty query clears the marks.
- **PR-DIFF-224** SideDiff reports every caret line change through `setCaretListener`, so a vertical key, a horizontal key that wraps the caret to another row, Home/End, Ctrl+PageDown, a mouse click or drag, and goto definition all map the document caret through `sideLine` to its view row and emit `select-view-row`, so each pane marks that row where its own editor paints a line. A column-only move raises no line change and emits nothing. A replaced diff model likewise marks nothing: `setModel` resets the notified caret line and reports it, so the pane applies it inside the same `applyingCaret` window. The pane skips a report while its own `writeCaret` runs (`applyingCaret`), so a parent `currentViewRow` change cannot echo a second emit. The pointer fallback on canvas `mousedown` still covers a gutter, filler or already-marked row, which raises no caret line change; the mark is idempotent, so a caret-changing click may mark twice without a visible difference. While the button is held after the pointer moved, the pane keeps its current metrics row and applies the dragged row only on pointerup, so the two panes may show different current rows during the drag. The pane scrolls its metrics table (and the sibling through `scrollListener`) only when the row sits outside the visible table area, scrolling an above row to the top and a below row to the bottom, clamped to the table range. Ctrl+PageUp and Ctrl+PageDown still move the caret to the first or last visible line and mark it.
- **PR-DIFF-229** A hidden code map takes no mouse input, so the pane installs no right-edge click guard: a press at the editor host's right edge is not cancelled and reaches the canvas text.
- **PR-DIFF-235** The pane mirrors its offset to the sibling in device pixels: `emitScrollDevice` converts the table's CSS offset with the live `window.devicePixelRatio`, and the device-px entry point `setScrollDevice` converts the incoming offset with `cssScrollFromDevice` before writing the table. The forwarded offset is `deviceScrollFromCss(applied, dpr)` of the table-clamped offset `applied`, so it equals the incoming `devicePos` only when the table did not clamp. The pane surface exposes `setScrollDevice` and `scrollToRow` for device pixels, and exposes no CSS-px setter; the CSS-px setter stays internal. A mirror that arrives before the view or ratio exists is kept as device px together with the ratio it was produced at, and applied once at boot with that producing ratio; that seed does not echo back to the listener. A window resize after a ratio change drops the pending device seed, because the zoom rebuilt the layout the seed was measured against; a resize that keeps the ratio keeps the seed. A consumed seed is cleared at boot. A navigation jump before the ratio is measured returns no device offset, so the compare view does not seed a pane that mounts later with CSS pixels. Once the ratio is measured, the same jump returns device px. `scrollToRow` returns the device offset the table adopted, and null when the pane has no view or ratio so the write deferred; the pane still applies its own pending CSS offset at boot and the caller keeps its previous shared value.
- **PR-DIFF-236** A SideDiff scroll notification that arrives while the side-diff editor reports zero height is dropped: the pane snaps the canvas back to the table's current offset, including when that offset is not zero, and neither moves the table nor emits a scroll position. A notification at a normal editor height still moves the table and mirrors the offset.
- **PR-DIFF-237** A mouse drag on the SideDiff canvas keeps the selection Sudu paints: while the button is held a `caret` origin writes no theme, and with the pointer also moved it writes no caret either until `pointerup`, so `setCaretPos` cannot collapse the range after the pointer moved. The pane never rewrites the caret for a changed row Sudu itself caused: the caret path emits the row with a `caret` origin, so the pane paints only the current-row mark and skips the write, even when the pressed row differs from the one the pane last painted. Both panes read that origin, so a drag in one pane cannot collapse the range the other pane paints on a changed row. A changed caret-origin row bands only a pane whose own caret sits on that row, so the pane that did not move its caret keeps the idle theme on its own caret line and paints nothing on the window release. An unchanged caret-origin row writes this pane's caret silently and applies the caret theme, so both editors band the row. A plain click writes no pane caret and no setCaretPos: Sudu moves its own caret, the pane marks the row and applies its caret theme. A release applies the caret theme only for a row this pane's caret sits on. A table or Navigate By row whose line already holds this pane's caret writes no caret once the pane has applied a row, so a dragged range survives; it writes the caret theme unless that theme already sits on the row, so an idle write from a sibling caret mark cannot leave the row unbanded. The first apply after boot, a model swap or a placeholder swap still writes the theme, because it records no row. A model or placeholder swap re-applies with the `table` origin, so it also writes the silent caret on `sideLine(currentViewRow)` unless this pane's caret already sits on that line. Any other row writes the caret in each pane that owns a source line there. A drag that ends leaves this pane's caret theme on the row the mark moved to. A row that arrives while the button is held and the pointer has not moved paints only the mark, whatever its origin; a moved press paints nothing until `pointerup`.
- **PR-DIFF-238** A right-button press snapshots the Sudu selection text in the pointerdown capture handler before the context menu opens; the library keeps the selection because its mousedown handler skips every non-left button. The `contextmenu` on the canvas opens one Copy item that writes that snapshot, and Ctrl+C copies the same dragged text through `selectedTextFromSudu` while the menu is open and the live range after it closes; `selectedTextFromSudu` takes the editor that owns `$model` under `$w4.$rootView0` instead of pinning a `$editorN` index, because `$editorN` is a field name of a different TeaVM class in the pinned library, so a library field rename breaks a pinned index. Closing the menu (Escape, an outside pointerdown or a scroll) drops the snapshot, so a later Ctrl+C copies the current range instead of the previous selection. A left click, a drag or a right-click with no selection writes nothing to the clipboard.
