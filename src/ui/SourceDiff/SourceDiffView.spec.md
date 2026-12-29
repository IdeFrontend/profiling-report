# SourceDiffView

Side-by-side 源码对比 surface: current operator source on the left, baseline operator
source on the right, aligned by `alignSourceLines`. Both panes render through native
Sudu `SideDiff` views fed by one shared diff model.

## Behaviour

- Rows are recomputed whenever either side's file or the operator pair changes; the two
  panes always receive the same row list, so line N of a pane sits on view row N. A
  line-only diff lands first, then the post-lex token diff replaces `$diffModel0`; the
  view subscribes to that replacement and rebuilds the rows from the new DiffInfo, so
  the metrics kinds follow the token pass the canvas paints.
- One worker pool and one diff model are shared by both panes. The model rebuilds when
  either text or language changes, and the previous model is disposed after the panes
  adopt the replacement. Unmount disposes the current model; the pool stays cached.
- Removed and inserted lines come from the native editor; the view paints no diff tint layer.
- Scroll sync is always on: one pane's wheel is mirrored into the other through `setScrollDevice` in device pixels, carrying the pixel ratio the offset was produced at. A window resize that changes the pixel ratio (browser zoom) clears the shared seed, so a pane that mounts afterwards opens at its own offset. A ratio change with no resize event keeps the seed and converts it at its producing ratio. A navigation jump before a pane has measured its ratio does not seed a pane that mounts later.
- Navigation mirrors the Source tab and follows the focused pane: find next/previous
  walks that pane's rows with `Navigate By` data, highest/lowest jump to its extreme
  values, sort asc/desc step that value order, and Enter walks text matches in that
  pane. Both panes paint that query on their own source text as it changes; an empty
  query clears the marks. Search does not move the Navigate By cursor. Navigate By jumps
  reveal the target row in both panes: a pane scrolls only when the target row is not
  fully visible (including partially clipped) in its viewport, revealing one row before
  and after it when the file bounds allow; a short viewport keeps the requested row
  visible (PR-DIFF-248). Vertical caret keys use the edge reveal from
  PR-DIFF-224. A Navigate By jump and a metrics-row click
  write the silent SideDiff caret when that side has a line, while a vertical caret
  key or canvas click leaves the caret where the editor put it. Each of those paths
  marks the same 1-based view row on both panes where each editor paints a line
  (`pr-src-metrics__row--current` marks the row current only on a pane whose own
  editor paints a line there);
  search does not. A metrics-row click never scrolls either pane and keeps the focused
  pane; a canvas click marks and keeps the scroll, unless the clicked row sits outside
  the visible table area, where it scrolls to the nearest edge (PR-DIFF-223).
- A file pick on either pane keeps the other pane on the same path. A new correlation
  object with the same file ids and paths keeps the current selection.
- Escape exits compare mode even when focus never reached the view (the view takes
  focus on mount, and a window Escape also exits). The parent drops the compare chrome
  and returns to the single-file Source pane.
- The focus ring follows the last pressed or focused pane: a pointerdown or a focus
  (Tab into a canvas or a pane control) on either pane host makes that pane the focused
  one, except a metrics row click, which keeps the current focus.
  The left pane starts focused. A navigation jump focuses the active pane's canvas, so a
  toolbar jump moves focus from the button to that canvas.
- No bottom dock: the two panes fill the view height.

## Acceptance Criteria

- **PR-DIFF-201** Escape on the view, or on the window before the view is focused, emits `exit`. The view takes focus on mount.
- **PR-DIFF-203** The view renders no bottom dock: no `tablist`, no dock tab test ids.
- **PR-DIFF-204** Compare mode pairs the open report with the selected checked baseline's source correlation; the toolbar's operator select seeds that baseline's default operator. Leaving the Source tab or loading a new report resets compare mode.
- **PR-DIFF-211** An explicit exit (the toolbar 退出对比 or Escape) lands on the Source tab while `sourceTabEnabled`; programmatic resets (new report, baseline collision) keep the current tab.
- **PR-DIFF-205** `data/source-diff/demo.npu-rep` loads as three correlated `left` / `mid` / `right` operators whose two source files each carry 3 metric columns and start on the missing-source placeholder (`// missing source embed:`) with no embedded text.
- **PR-DIFF-206** Every `data/source-diff/demo.npu-rep` leaf carries four entries, including a donor `PipeTrace.json` entry (type 2), and adapts a swimlane for the left, mid, and right sides.
- **PR-DIFF-207** `Navigate By` defaults to the first metric column and keeps the same column selected in both panes; scroll sync is always on and the pane bar renders no link toggle.
- **PR-DIFF-109** A pointerdown on a pane host or metric-column divider moves the focus ring to that pane; exactly one pane carries the focused class, and the left pane is focused by default when it renders. A pointerdown on a metrics row leaves the focus ring on its current pane. When `currentEmpty` is true the left pane is absent, so focus starts on the right pane and returns to the left pane when current files fill.
- **PR-DIFF-210** Both panes receive one shared diff model built from the two file texts; a text change rebuilds it, disposes the old model, and both panes adopt the replacement.
- **PR-DIFF-212** Two correlations with disjoint file paths still render a left/right pane pair through the first-file fallback, and the view does not throw.
- **PR-DIFF-213** Each pane's workspace chip follows its own side prop: the left chip tracks `currentWorkspaceAvailable`, the right tracks `baselineWorkspaceAvailable`; the root sets each prop from the hook and a path-bearing source file on that side, so an empty or all-pathless side hides its pick. They emit `pick-current-workspace` / `pick-baseline-workspace` and carry the open-report / baseline labels.
- **PR-DIFF-214** A workspace pick of the four loose `.asc` files refills every `data/source-diff/demo.npu-rep` leaf: each operator keeps its renamed primary plus the shared `sharpen_common.asc`, real `HwdefectFind` text loads, three distinct signatures remain, no placeholder survives, every operator pair has at least eight hunks including an insert, a delete and a one-for-one replace, the left-vs-right delta is 1 line, and the right side resolves `sharpen_right.asc`.
- **PR-DIFF-216** An absent baseline correlation does not throw: the view still renders the open-report left pane and an explicit empty right pane with the localized `sourceDiffBaselineEmpty` hint. No right workspace chip renders without a hook. The mirror case renders an explicit empty left pane with the localized `sourceDiffCurrentEmpty` hint instead of an empty grid; with `currentWorkspaceAvailable` true (parent has the hook and path-bearing files) its `source-diff-workspace-left` pick stays enabled and emits `pick-current-workspace`.
- **PR-DIFF-217** A baseline correlation with an empty `files` list renders the same explicit empty right pane and no workspace button; the root also passes `baselineWorkspaceAvailable` false for an all-pathless baseline, so its pane renders without the right pick.
- **PR-DIFF-220** In `data/source-diff/demo.npu-rep`, `sharpen_common.asc` carries the same sampled line numbers on every operator but different `Instructions_Executed`, `Sampling Stall` and `Warp Occupancy` values, so every operator pair reports a non-zero metric diff for that file.
- **PR-DIFF-218** Picking a file on either pane selects that path on the other pane when it exists. Replacing a correlation object without changing file ids or paths keeps the selection.
- **PR-DIFF-219** Search and Navigate By read the focused pane. A string that exists only on the unfocused pane is not a match. A search hit does not move the Navigate By cursor. A pane switch keeps the marked row, so Next and Prev resume from it. A row rebuild also keeps Next and Prev resuming from the mark. A pane's own Navigate By pick keeps the mark, so Next and Prev resume from it, while any other Navigate By change clears the mark.
- **PR-DIFF-222** Both panes paint the search query on their own source text. An empty query clears those marks.
- **PR-DIFF-223** After Navigate By next/highest, or a canvas click, an unchanged row reaches both panes and each marks it where its own editor paints a line; a changed row stays on the pane that owns the mark, and the sibling draws no current row. Metrics `pr-src-metrics__row--current` stays visible on toned and untinted rows. On an unchanged row, a Navigate By jump and a metrics-row click write the silent SideDiff caret in each pane that owns a source line there only when the pane's caret is not already on that row, mapping the view index through `sideLine` to the 1-based document line; on a changed row only the owning pane writes it. A canvas click carries the `caret` origin, so the clicked pane writes no caret and leaves the caret where Sudu put it, like the canvas drag path; its release applies this pane's caret theme only when this pane's caret sits on the row it paints, so a caret-static click or a filler row keeps the idle theme. On an unchanged row the other pane writes its own caret silently and applies the caret theme, so both editors band the row. On a changed row the other pane keeps its caret and its selection, keeps the idle theme when its caret sits on another row, and receives no current row, so its metrics table draws no current row inside a changed hunk. On an unchanged row the current line is marked by the Sudu caret band (theme keys 13/14 set to a neutral `#2a2a2a`), not by a `highlightRanges` range. The pane adds no current-line layer over the canvas: the Sudu caret band and the metrics current row are the only line cues; the toned table keeps its fill but draws no 2px accent, and search matches still paint through `highlightRanges`. A filler on this side keeps the caret and writes no caret theme. A canvas click whose caret stays put — code map, gutter, filler or scrollbar — emits the pointer's view row; that click scrolls both panes only when the row owns a source line on this side and sits outside the visible table area, and a click there scrolls it to the nearest edge. A filler row click where the clicked side has no source line marks no row and keeps the current view row and side. A click below the last row, where no view row exists, emits nothing and marks no row. A metrics click marks without scrolling (PR-DIFF-225). A caret-static click on the already-marked row keeps the scroll unchanged. Boot pins theme 13/14 to editor background; the first selection switches to the neutral caret band. Search does not set the current mark. A boot error keeps the error text and paints no caret. A pane with no source line at that row marks no metrics row current.
- **PR-DIFF-245** Each navigation jump reveals its target row in both panes: a fully visible row leaves each pane's offset unchanged, an off-screen row scrolls each pane to show it with one neighbor row on each side where the file bounds allow, first and last rows clamp to the table range, and a file with no navigation rows keeps both offsets.
- **PR-DIFF-248** A short 27px pane viewport keeps the requested target row visible in both panes: Navigate By clamps row 6 at its top (90 CSS px), not 99, and four ArrowDown vertical caret keys follow the edge reveal rule to 153 in both panes.
- **PR-DIFF-225** A metrics row click sets the current view row; an unchanged row reaches both panes, so each marks it in its metrics table where its own editor paints a line and sets the silent SideDiff caret only where its own editor paints a line. A changed row reaches only the pane that owns the mark, so the sibling draws no current row. It scrolls neither metrics body nor either code plane and leaves the focused pane unchanged, including a click in the unfocused pane's metrics table.
- **PR-DIFF-234** A metrics click on a filler row — a view row where this pane has no source line — emits no `select-view-row`, so a metrics click never makes that row current. While a pane draws the missing-source placeholder card, its code plane draws no current-line overlay over the card. `rowsFromModel` stays true for a placeholder grid because the model built it; the pane skips its own caret off its blank side, so it marks no metrics row current.
- **PR-DIFF-233** A caret move delivered through the focused canvas keydown listener marks the same current view row in both panes when the row is unchanged: each pane marks that row in its metrics table, and the other pane writes its caret to that row. SideDiff reports the settled line after the keydown, so the pane marks the row from that caret listener. A metrics click after the keyboard move still marks that row where each pane paints a line.
- **PR-DIFF-227b** In a view with a baseline, a canvas or metrics row click before the library ranges land marks nothing, because the LCS fallback can pair a blank side by index. Once `rowsFromModel` is true the same click marks the clicked row. Without a baseline the left pane is the whole view, so its fallback rows are always valid and a click marks before the ranges land.
- **PR-DIFF-230** Every source-diff navigation jump (find next/previous, highest/lowest, sort asc/desc) focuses the active pane's SideDiff canvas before it writes the caret for the jumped row, so Sudu paints the caret glyph only there; the inactive pane is never focused. A booted pane always focuses its canvas. When a jump lands before boot, boot focuses the canvas only when focus stayed on the recorded element, moved to the body, or is already inside the pane. A keyboard-focused pane is the active one: after Tab into the right canvas, a jump keeps focus in the right pane. A jump moves focus to the active canvas and does not return it to a button that had focus. A metrics row click never focuses either canvas.
