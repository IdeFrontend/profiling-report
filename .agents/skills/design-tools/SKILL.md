---
name: design-tools
description: >
  Work with Octo/HDesign design exports under docs/ui/source/930, docs/ui/source/1130, and docs/ui/source/1230 — ingest a fresh export
  zip (extract, sanitize, asset dedupe, verify), render any screen from arkUIDSL.json to
  html, pixel-diff the render against the design screenshot, and instantly locate a UI
  element by name across all screens.
  Use when the user names a design element to fix or inspect (e.g. "the UB element in
  Memory Load analysis"), when a new design zip arrives, when comparing a component with
  its design, or when asked to sanitize/render/diff/find anything in a 930 / 1130 / 1230 screen.
---

# Design tools (930 / 1130 / 1230)

Trigger: use when the user names a design element to fix or inspect (`"the UB element in Memory Load analysis"`), when a new design zip arrives, when comparing a component with its design, or when asked to sanitize/render/diff/find anything in a 930 / 1130 / 1230 screen.

Prerequisite: this repo, Node >= 20 on PATH, the `design:*` npm scripts. Design roots: `docs/ui/source/1130` (the scripts' default), `docs/ui/source/930`, and `docs/ui/source/1230` (first-class batches — pass one as the trailing root argument). Per screen: `arkUIDSL.json` (node tree: `meta.octoName`, `meta.bbox`, `content`, `src`, `styles`), `screenshot.png` (the design's own render), `index.html` (sanitized stock export). Shared: `_shared/fonts/`, `_shared/tailwind-play.js`, `_shared/assets/` (deduped assets). `docs/ui/DESIGN_INDEX.md` holds the per-batch machine index. `dsl.json` / `index.ets` / zips are dropped.

## Canonical commands

```sh
npm run design:sanitize -- <path-to.zip>                 # ingest new or revised export
npm run design:sanitize -- <path-to.zip> --batch <name>  # force target batch
npm run design:sanitize -- docs/ui/source/1130           # check-only report
npm run design:sanitize -- docs/ui/source/1130 --fix     # fixes + dedupe + verify (idempotent)
npm run design:sanitize -- --self-check CannWorkButtonIdle
npm run design:find -- "UB" --word                       # exact word; without --word it is substring
npm run design:find -- "内存负载" --screen BaselineAddAndSelectGuide
npm run design:find -- "UB" --word docs/ui/source/930    # 930 batch (default root is 1130)
npm run design:render -- <Screen>                        # arkUIDSL.json -> <Screen>/_rebuilt.html
npm run design:diff -- <Screen>                          # render + pixel diff vs screenshot.png
npm run design:diff -- --all                             # every screen with a screenshot (table)
npm run design:diff -- --all docs/ui/source/930          # same for the 930 batch
```

Options: `--skip-verify` skips the diff passes, `--keep-zip` keeps the zip on success, `--tailwind-src <file>` overrides the tailwind source. Revision logs print `N imported (X new, Y changed) | M unchanged skipped`.

## 1. Ingest an export

One command does the whole flow and verifies itself:

1. Extract into `docs/ui/source/<batch>/`. A new batch takes the zip's basename (e.g. `1130`); a **revision** of an existing batch is recognized by a zip name carrying the batch id (`1130-all […].zip` → `1130`, longest existing-batch prefix) or by an explicit `--batch <name>`. The revision is staged outside the batch and merged: a screen is imported only when its `screenshot.png` pixels or its `arkUIDSL.json` content differ (the session-scoped `meta.octoId` and the `assets/` vs `../_shared/assets/` ref prefix are ignored); identical screens are dropped with the staging tree, so their sanitized files and shared assets are never rewritten. Changed screens replace their folders; screens absent from the revision are kept. `--batch` also names a brand-new batch. A single top-level folder inside the archive is unwrapped automatically.
2. Fix every screen's `index.html`: tailwind ref → local `../_shared/tailwind-play.js` (copied from an existing batch's `_shared/` or `--tailwind-src <file>`), `@font-face` urls → `../_shared/fonts/` (fonts hoisted per-screen into `_shared/fonts/`), remove the 24px canvas margin (`m-[24px]` — otherwise the whole stock render sits shifted +24/+24), and compact the inter-tag newline/indent whitespace (~25% of the file; single-space separators between inline elements are preserved).
3. Drop `dsl.json` / `index.ets` (unused).
4. **Lossless size optimization** (no quality loss, verified per file):
   - PNG (assets **and** design screenshots — the exporter stores them with a weak deflate): re-deflate IDAT at level 9 (several strategies, smallest wins); the filtered scanlines are preserved byte-for-byte and the new stream is inflated back and compared before writing. Colour-relevant chunks are kept; text/time chunks drop. Measured on the 1130 batch: screenshots saved 12.63 MB; asset PNG/SVG recompression saved another 7.99 MB.
   - SVG: comments/metadata out, inter-tag whitespace collapsed, numbers normalized without changing their value (`28.000000`→`28`), unused `xmlns:xlink` and the non-standard `customFrame` attribute dropped. Each candidate is rasterized before/after with sharp and pixel-compared; failures keep the original.
   - Unused icon font: when no design text uses HMSymbol private-use glyphs (U+F0000–F126D), `_shared/fonts/HMSymbolVF.ttf` and its `@font-face` blocks are removed (~4 MB).
   - `arkUIDSL.json` is minified at the end (whitespace is ~80% of the file: 24.9 MB saved across the batch) — parse it with a tool, not by eye.
   Whole-batch result: 226 MB of raw export → **43 MB** on disk by `du -sh docs/ui/source/1130` (6562 files; `git ls-tree -r -l HEAD docs/ui/source/1130` totals 21,786,998 bytes).
5. **Dedupe assets**: identical files across screens (same name + size + md5) move to `_shared/assets/` and every reference in `arkUIDSL.json` + `index.html` is rewritten to `../_shared/assets/<name>` (exact-pattern replaces, idempotent). Same-name-different-content files stay in their screen's `assets/` (collision — the screens come from different design revisions). Re-runs never overwrite already-shared content. On a revision the pool is seeded from the existing `_shared/assets/` (after the same lossless optimization), so unchanged assets re-shipped by a changed screen are deleted and their refs repointed — never duplicated.
6. **Adopt shared assets by name**: screens exported without their own `assets/` get every ref whose file name exists in `_shared/assets/` rewired to `../_shared/assets/<name>` (same Octo node id within one design revision ⇒ same graphic).
7. **Recover assets by structure**: refs that exist nowhere under their own name are matched against every other screen's asset-bearing nodes. Candidates = same `octoName` + rounded size + file extension, absolute position within **±4 px** (revisions routinely shift elements by 1–2 px); ranked per content md5 by (a) the smallest position shift, (b) matching nearest-ancestor name, (c) closest pageId (neighbouring design states are the best donors — e.g. ReferenceInvoked ← ReferenceNotInvoked, CannWorkInvokedLoggedIn ← CannWorkButtonIdle), (d) frequency. The ref points at the **donor's own name** in `_shared/assets/` — no per-screen alias copies (an alias under the screen's name is only created for a name collision with different content, and only when the alias name is free or already holds the donor's bytes). Validated leave-one-screen-out over the 25-screen revision that first shipped the matcher: zero screens regressed, +16 correct picks vs an exact-position matcher. Whatever still cannot be matched stays in the export-gaps table. Worked example (the earlier revision, where five screens arrived without assets): CannWorkInvokedLoggedIn 173→10 missing, CannWorkInvokedLoggedOut 164→9, DocumentSearch 215→19, ReferenceInvoked 241→19, ContextReference 243→21 (nearly all of its popup chrome matched at a 1 px shift).
8. **Invalid screenshots**: a `screenshot.png` whose size differs from the page canvas is an export defect (a popup crop, not the full screen) — it is removed and named in the export-gaps table (the earlier 1130 revision shipped 262×439 crops for ContextReference and ReferenceInvoked; the current export is full-canvas). Recovery for such screens proceeds from the structure only, not from the screenshot.
9. **Verify**: render + pixel-diff every screen before and after the dedupe (`npm run design:diff -- --all --json` twice) and fail if any screen got worse than +0.05pp.
10. Regenerate the batch's section of `docs/ui/DESIGN_INDEX.md` (screens table + export gaps, pageIds preserved; the table width follows the columns actually emitted).

Speed notes: the zip is extracted with Windows' `tar.exe` when it understands zips (falls back to `Expand-Archive`); SVG optimization verification runs on a pool of 8; screen rendering in `design:diff` runs on 6 concurrent browser pages (`--concurrency N`; a full 26-screen pass takes ~20 s).

Self-check the structural matcher at any time (uses the screen's own assets as ground truth; temporarily remove it from the donor pool): `--self-check CannWorkButtonIdle` prints the current numbers (assets 255, structurally covered 254, truth among candidates 248 — the ceiling, since some assets changed between revisions, picked correctly 218 = 85.8%).

## 2. Locate a UI element

Output: per screen, matched nodes with type, name, bbox, text/src, and the **ancestor chain** (e.g. `基线对比数据 > … > 内存负载分析 > 组合 91334743 > AIV1 > …`). Then map to code with the table below, render the screen (`npm run design:render -- <Screen>`, writes `_rebuilt.html`; the script does not open it), and if needed `npm run design:diff -- <Screen>` to see how far the current render is from the design.

| Design name (octoName) | Code |
|---|---|
| `报告统计` (right panel) | `src/ui/StatsAside/StatsAside.vue` |
| `内存负载分析…` (UB/L0A/L0B/L0C units) | `src/ui/StatsAside/MemoryTopologyPanel/` (+ fullscreen overlay, `MemoryHeatmapPanel`) |
| `时钟周期` rows (Vector/MTE2/MTE3/Scalar/SIMT/SIMD) | `src/ui/StatsAside/` summary category list |
| Roofline / 曲线 charts | `src/ui/StatsAside/RooflinePanel/` |
| PIPE occupancy | `src/ui/StatsAside/PipeOccupancyPanel/` |
| CSV field lists | `src/ui/StatsAside/CsvFieldListPanel/` |
| hardware details | `src/ui/StatsAside/HardwareDetailsPanel/` |
| `统计分析` toolbar row (Cube/Vector toggle) | `src/ui/ReportToolbar/` |
| `泳道`/`g`/`线`/`刻度` (swimlane charts) | `src/ui/TimelineView/` + `src/swimlane/` |
| `OP算子` / 源码 code panes | `src/ui/SourceView/` |
| `提示悬浮` (hover tooltip) | `src/ui/EventTooltip/` |
| `顶部菜单栏`/`底部栏`/`菜单` (chrome) | host (`report-shell`), not this library |

Design is ahead of code in places (1130 redesign) — treat the mapping as the closest component, and check its `spec.md`/`visual/` pack before touching code.

## 3. Render + diff

`_rebuilt.html` is a working artifact for verification only — do not commit it. Diff columns: `noticeable` = % pixels with RGB-sum delta > 90, `strong` = > 270. Screens without a screenshot, or whose screenshot size ≠ the canvas, are skipped. Baseline: most screens 3–4% noticeable / ~1% strong; source-code screens up to ~9% (code text is one green block in the DSL while the screenshot has syntax colors — export loss). The renderer (`scripts/design-render.mjs`) is the reference implementation of the DSL; the residue is composite-asset color drift and font raster mismatch, not layout.

## 4. Pitfalls (do not re-learn)

- Colors are `#AARRGGBB` (alpha first) — convert to `rgba()`; browsers read 8-digit hex alpha-last.
- `styles.marginTop/marginLeft` are auto-layout offsets already baked into `meta.bbox` — never apply both.
- Text boxes are sometimes narrower than the text — texts must not wrap (`white-space:pre`), except when the box is taller than one line (`height > lineHeight + 1` → `pre-wrap` + `word-break:break-word`, matching the stock export).
- The flat DOM loses ancestor clipping and group opacity: rounded ancestors must clip descendants (`clip-path`), group `opacity` must multiply down the tree.
- Small raster tiles in large boxes render at natural size, centered, no-repeat (the stock html does); stretched composites use `object-fit:fill`.
- Every value interpolated into a `style` attribute or a `src` is passed through `escAttr` (`&`, `<`, `>`, `"`); `background-image` uses `JSON.stringify(src)`. Never interpolate a raw DSL string into HTML without it.
- The full-page annotation dim (`#66262626`) is a design-tool layer; the stock render drops it — skip it.
- Full-page mask `Image` nodes (弹窗遮罩) dim the app behind a modal: render the image but ignore its export `backgroundColor` (it double-darkens: measured 8 vs the design's 22). Raise modal containers (octoName ending in `弹窗` / `对话框`) into the floating layer so the mask never covers them — the mask name (`弹窗遮罩/Dark`) must NOT match that rule.
- `蒙版` nodes are only sometimes invisible: a shape-only mask group (no image anywhere in its subtree) is dropped like the stock html; a `蒙版` with images inside is a clipping viewport whose subtree IS the visible content — render it.
- An Octo revision re-serializes `meta.octoId` on every node; the value is session-scoped and is not a design change. The update merge ignores it (and the `assets/` vs `../_shared/assets/` prefix) when deciding whether a screen changed — never compare raw `arkUIDSL.json` bytes across exports.
- Design `screenshot.png` is RGBA; diff buffers must use each image's own channel count.
- The export writes `"src": "assets/…"` with a space after the colon; the sanitizer minifies `arkUIDSL.json` at the end, producing `"src":"assets/…"` — rewrite patterns must match both formattings.
- The screenshot's text raster is ~2–3% narrower than the provided `HarmonyOS_Sans_SC_Medium.woff2` (the design tool used a different font) — a known residual, not a layout bug.

### Recent lessons / pitfalls

- Node and npm may not be on PATH. Preflight that the skill prerequisite (Node >= 20) is on PATH before running any design command (for example, add your nvm Node bin dir and `$HOME/.local/bin` to `PATH`).
- Linux has no `unzip`. `design:sanitize` calls `unzip`; provide an `UNZIP` shim supporting `-Z1` and `-q <zip> -d <dir>`, or install `unzip`.
- Archive preflight: count top-level screen folders and compare that count to the batch's `docs/ui/DESIGN_INDEX.md` screens table (1230 currently has 25; it had 22 at v200). Check each screen has `arkUIDSL.json`, `index.html`, `screenshot.png`. Reject stale full archives (one old full zip had 16 screens and lacked `PipelineHierarchy_OnBoard_MultiCard`).
- Windows backslash entry paths: normalize names to forward slashes in a temp zip with Python `zipfile`, and verify zero backslash entries before `design:sanitize`.
- Partial patch zips: `design-sanitize` rejects patches that omit an existing screen's `arkUIDSL.json` or `index.html` (`scripts/design-sanitize.mjs:158-161`). Changed screens replace their folders (`scripts/design-sanitize.mjs:184-185`).
- Fonts are blocking: require local `_shared/fonts/` (batches ship only `HarmonyOS_Sans_SC_Medium.woff2`; no `HMSymbolVF.ttf` exists). `hoistFonts` keeps a remote URL when the file is missing. Do not commit or open a PR while font problems exist; sanitize must show `problems: 0`.
- Exports can arrive without `assets/` (the earlier 1130 revision had five such screens: ContextReference, ReferenceInvoked, CannWorkInvokedLoggedIn/Out, DocumentSearch). Name adoption + structural recovery fill most of them; whatever is left is listed in the export-gaps table in `DESIGN_INDEX.md`. The current 1130 export has none missing.
- Cleanup: standalone `design:diff` leaves `_rebuilt.html` per screen; failed sanitize leaves `docs/ui/source/_ingest-*`; the sanitizer removes `_rebuilt.html` at the end of every `--fix` run. Remove them, keep the sanitized stock `index.html` as the only html in the repo, and verify before commit.
- Screenshot vs DSL check: after revision import, compare changed screenshots against `arkUIDSL.json` text, bboxes and asset refs. v200 screenshots showed `Memory_Utilization` while DSL still had `memory...` nodes and old chevron bboxes, producing follow-up issues.
- Design-change issues use one old-left/new-right comparison image per changed screen: left labelled `v<old> (old)`, right `v<new> (new)`, red `#ff0000` boxes on changed regions. Do not use only changed-pixels masks.
- When generating annotated old-left/new-right comparison images, never composite an opaque full-canvas rectangle over the screenshots; verify the output contains varied UI pixels and not a uniform `#202020` background.
- Git LFS images: `raw.githubusercontent.com/.../screenshot.png` returns an LFS pointer text. Use `media.githubusercontent.com` URLs or upload local files with `gh --attach`.
- `gh` project scope: check `gh auth status` for `project` / `read:project`; if missing, post one handoff comment with the exact item-add/item-edit commands and ask for `gh auth refresh -s project`. `--parent` needs `gh >= 2.94.0`; name-based item-edit needs `gh >= 2.97.0`.
- `gh issue create --attach` can append duplicate images from Markdown local refs. Finalize the body with the returned attachment URLs.

## 5. After success

Report: the element's chain + mapped component, the render path, and the diff % if asked.

## 6. Design issues and PRs

The titles and quoted numbers below are the v200 import worked example (#418 / #419). Adapt the version, screen count, and `Fixes #N` for each later import. Board ops SSOT: `docs/process/BOARD.md`. Board: IdeFrontend project #1; status flow Backlog → Ready → In progress → In review → Done. Add the issue and PR to project #1, keep Status in sync, and link the PR with `Fixes #N`. Do not create board issues for every chat.

### Tracking issue

Title: `Update 1230 design sources to v200`. Body sections: `## Summary` (batch from vX to vY, target zip, export time), source archive name, `## Screens` table `| Change | Screen | pageId |` with Added/Updated rows, `## Partial patch handling`, `## Verification` checklist with `npm run design:diff -- --all docs/ui/source/1230` and `git diff`. No labels or assignees by default.

### PR

Title: `chore(design): update 1230 design sources to v200`. Body: Summary, Screens table, Verification quoting command output (`verify: OK (nothing got worse)` and the sanitize summary line from that import — v200 printed `screens: 22 | fixes applied: 0 | problems: 0 | warnings: 0`; current 1230 is `screens: 25 | …` — plus per-screen diff percentages), and `Fixes #N` for that import's tracking issue (v200 used `Fixes #418`).

### Review issue

Title: `Design changes review: 1230 v196-v200`. Sections: `## Summary`, `## Screen changes`, one `## New screen: <Screen>` per new screen with screenshot, `## PipelineHierarchy updates`, `## Shared SVGs`, `## Design consistency notes / follow-ups`. Do not use `Fixes #N` (the tracking issue receives it); this review follow-up may reference the PR without a closing keyword. Images via `gh issue create --attach`; add to project #1 with Status Backlog.

### Sub-issue

`gh issue create --parent <parent>` with sections Context (parent issue, branch, commit, PR, archive, export time), Affected screens, What changed, Current mismatch, Task steps, Acceptance checklist, Screenshot reference. Add to project #1 with Status Backlog; assign owner via `gh issue edit N --add-assignee <user>` when needed.

### Handoff comment when token lacks project scope

Name both the issue URL and the PR URL, the error text, the token scopes, the exact `gh project item-add 1 --owner IdeFrontend --url ...` command for both URLs, the `gh project item-edit ... --field Status --value "In review"` command for both items (target Status normally `In review`), and verify with `gh project item-list 1 --owner IdeFrontend --format json --limit 200 --jq ...`.
