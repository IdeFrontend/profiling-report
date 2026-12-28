---
name: design-tools
description: >
  Work with Octo/HDesign design exports under docs/ui/source/930, docs/ui/source/1130, and docs/ui/source/1230 — ingest a fresh export
  zip (extract, repair, SVG-over-PNG asset dedupe, verify), render any screen from arkUIDSL.json to
  html, pixel-diff the render against the design screenshot, and instantly locate a UI
  element by name across all screens.
  Use when the user names a design element to fix or inspect (e.g. "the UB element in
  Memory Load analysis"), when a new design zip arrives, when comparing a component with
  its design, or when asked to sanitize/render/diff/find anything in a 930 / 1130 / 1230 screen.
---

# Design tools (930 / 1130 / 1230)

Prerequisite: this repo, Node >= 20, the `design:*` npm scripts. Design roots:
`docs/ui/source/1130` (the scripts' default), `docs/ui/source/930`, and
`docs/ui/source/1230` (first-class batches — pass one as the trailing root argument). Per screen: `arkUIDSL.json` (node tree: `meta.octoName`,
`meta.bbox`, `content`, `src`, `styles`), `screenshot.png` (the design's own render),
`index.html` (generated from the stock export). Shared: `_shared/fonts/`, `_shared/tailwind-play.js`,
`_shared/assets/` (1230 uses content-hash deduped assets; 930 and 1130 use filename-deduped original-name assets). The per-batch section of `docs/ui/DESIGN_INDEX.md` is the
machine index (both `design:sanitize` and the 1230 importer update their section counters automatically; manual
maintenance covers archive/version notes only). `dsl.json` / `index.ets` / zips are not kept in the batch.

## 1. Ingest a 1230 export

The 1230 batch has its own importer and verifier. The older `npm run design:sanitize` flow
is not used for 1230.

```sh
# Rebuild docs/ui/source/1230 from a fresh archive (arguments are optional).
node scripts/design-import-1230.mjs ~/Downloads/octo-1230-v215-all.zip docs/ui/source/1230 /tmp/opencode/1230-work
npm run design:verify-1230
```

What `scripts/design-import-1230.mjs` does:

1. Extracts the zip to the temp root and normalizes backslash entry paths. The zip is never
   deleted. Entry count, per-entry size, total uncompressed size, and compression ratio
   limits apply; limit or unsafe-entry failures abort and clean the temp root. `outRoot`
   must be a strict child of the batch base (`<repo>/docs/ui/source` by default), and
   `tempRoot` must be a strict child of the dedicated temp base (`<tmpdir>/opencode` by
   default). Both reject `/`, system roots and their descendants, ancestors of the
   repo/home/cwd/system temp, overlap, and symlinked path components; containment is
   rechecked before replacing output.
2. Builds into a staging folder, so a failed import leaves the previous output intact.
3. Uses `octo-mcp-html-export` as the canonical screen layout and keeps `index.html`,
   `arkUIDSL.json`, `screenshot.png` in output. `wrong-default-html-export` is a merge source
   only: its SVG assets, CSS gradients, and `TEXT` nodes fill gaps in the Octo export.
   Drops `dsl.json`, `index.ets`, `D2C.md`, screen `assets/` and `_rebuilt.html`.
   Screen folders starting with `_` or `.` are ignored.
4. Fixes and sanitizes `index.html`: local tailwind (`../_shared/tailwind-play.js`), local
   fonts under `_shared/fonts/`, removes missing `@font-face` blocks and `m-[24px]`, compacts
   whitespace between tags, applies an HTML tag allow-list, and removes active attributes.
   Inline scripts,
   event handler attributes, `javascript:`/other non-local schemes, and remote script or
   stylesheet tags are removed; only the generated local tailwind script remains. External
   `http`, `https`, `file`, `ftp`, `ws`, `wss`, other `scheme://` URLs, and protocol-relative
   URLs, including full HTML5 entity, CSS-, and JS-escaped spellings, are rewritten when a
   local asset exists; otherwise the reference is dropped and logged. Inline raster `data:image`
   URIs (`png`, `jpeg`, `gif`, `webp`, `avif`) are traced to hashed SVG assets; if tracing fails,
   the import fails. `data:image/svg+xml`, `data:application/xhtml+xml`, and `data:text/html`
   URLs are active and rejected. SVG assets keep only known XML namespace URIs and strip all
   other external references. Every raster file reference is converted to SVG or rejected.
   The import fails if any external URL remains in generated HTML, JSON, or shared assets.
5. Emits SVG-only shared assets: every referenced raster (`png`, `jpeg`, `gif`, `webp`, `avif`)
   is converted by wrong-default synthesis or PNG tracing, with cross-export and wrong-default
   SVG preferred by basename. There are no PNG exceptions. If any raster asset cannot be
   vectorized, the import fails with a clear error. `screenshot.png` remains a source artifact
   only and is never referenced by HTML or JSON.
6. Names shared assets by content: `_shared/assets/<sha1-12>.svg` using SHA-1 of the final
   bytes. Only assets still referenced by final output are written. Output is deterministic and
   idempotent.
7. Prints one summary line plus per-gap lines (for example a missing font) and exits non-zero
   on structural errors.

What `scripts/design-verify-1230.mjs` checks for every screen folder:

1. Required files exist, are not symlinks, resolve inside the batch, and parse; HTML tags
   balance; JSON parses. Active HTML content (inline script content, unexpected script
   sources, event handler attributes, active processing instructions, and
   `javascript:`/`vbscript:`/`data:text/html` URLs) is rejected.
2. Every local HTML and `arkUIDSL.json` reference resolves to an existing file inside the
   batch. Checked references include `src`, `href`, `poster`, `data`, `xlink:href`,
   `background`, `action`, `formaction`, `ping`, `srcset`/`imagesrcset` (data-URI commas
   preserved), CSS `url()`, `image-set()`, and `image()` in CSS value attributes (including
   `style`) and recognized Tailwind arbitrary CSS properties/values in `class`, `<style>`
   `url()`/`@import`, and JSON `src`/`ping`/`srcset`/`imagesrcset`
   lists and CSS `url()` values. References escaping the batch or traversing symlinks are
   rejected. Raster references (`png`, `jpeg`, `gif`, `webp`, `avif` and raster `data:image`
   URIs) in HTML or JSON are rejected. Raster files in `_shared/assets` are rejected except
   `screenshot.png`, which is a source artifact only.
3. No external `http`, `https`, `file`, `ftp`, `ws`, `wss`, other `scheme://` URLs, or
   protocol-relative URLs remain in HTML, parsed JSON values, or referenced text assets after
   decoding the full HTML5 entity table (including semicolonless numeric/legacy named
   references) and CSS/JS escapes. XML namespace declarations and `data:` URIs are ignored;
   `//comment` in inline JS/CSS is not a URL. Protocol-relative matches accept a dotted host,
   `localhost`, an IPv6 literal, a port, a bare single-label host followed by a URL, srcset
   descriptor token, or comma (for example `//intranet 1x` or `//intranet,`), or userinfo. JSON `ping` and `srcset` list values are scanned token by
   token, so the line-comment heuristic does not hide their URLs.
4. No `_rebuilt.html` remains; shared asset names match their SHA-1 content hash and no
   duplicate content exists.
5. Playwright opens each screen that passed static checks through `file://` with request
   interception: only `file:` URLs below the batch root continue; all other requests,
   including out-of-batch `file:` URLs, are aborted and recorded as errors before navigation.
   Checks console/page/request errors, rendered element count (at least 20; 11 for
   `DesignSpec_ReportHeaderBackground`), batch-local requests, and screenshot dimensions
   (within 16 px).
6. Prints `PASS`/`FAIL` per screen and a summary line; exits non-zero on failure. A missing
   Playwright browser prints the error and keeps static checks running.

Update `docs/ui/DESIGN_INDEX.md` (1230 section) and `docs/ui/source/README.md` when the batch
changes. `manifest.yaml` does not cover 1230.

## 2. Locate a UI element (the common flow)

```sh
npm run design:find -- "UB" --word          # exact word; without --word it is substring
npm run design:find -- "内存负载" --screen BaselineAddAndSelectGuide
npm run design:find -- "UB" --word docs/ui/source/930   # 930 batch (default root is 1130)
```

Output: per screen, matched nodes with type, name, bbox, text/src, and the **ancestor chain**
(e.g. `基线对比数据 > … > 内存负载分析 > 组合 91334743 > AIV1 > …`). Then map to code with the
table below, render the screen (`design:render <Screen>`, opens `_rebuilt.html`), and if
needed `design:diff <Screen>` to see how far the current render is from the design.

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

Design is ahead of code in places (1130 redesign) — treat the mapping as the closest
component, and check its `spec.md`/`visual/` pack before touching code.

## 3. Render + diff

```sh
npm run design:render -- <Screen>        # arkUIDSL.json -> <Screen>/_rebuilt.html
npm run design:diff -- <Screen>          # render + pixel diff vs screenshot.png
npm run design:diff -- --all             # every screen with a screenshot (table)
npm run design:diff -- --all docs/ui/source/930   # same for the 930 batch
```

`_rebuilt.html` is a working artifact for verification only — do not commit it; remove it
after render/diff checks (the generated `index.html` is the only html kept). Diff columns: `noticeable` = % pixels with RGB-sum delta > 90, `strong` = > 270.
Screens without a screenshot, or whose screenshot size ≠ the canvas, are skipped.
Baseline: most screens 3–4% noticeable / ~1% strong; source-code screens up to ~9% (code
text is one green block in the DSL while the screenshot has syntax colors — export loss).
The renderer (`scripts/design-render.mjs`) is the reference implementation of the DSL;
the residue is composite-asset color drift and font raster mismatch, not layout.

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
- Exports can arrive without `assets/` (the earlier 1130 revision had five such screens: ContextReference, ReferenceInvoked, CannWorkInvokedLoggedIn/Out, DocumentSearch). Name adoption + structural recovery fill most of them (see the flow); whatever is left is listed in the export-gaps table in `DESIGN_INDEX.md`. The current 1130 export has none missing.
- An Octo revision re-serializes `meta.octoId` on every node; the value is session-scoped and is not a design change. The update merge ignores it (and the `assets/` vs `../_shared/assets/` prefix) when deciding whether a screen changed — never compare raw `arkUIDSL.json` bytes across exports.
- Design `screenshot.png` is RGBA; diff buffers must use each image's own channel count.
- The export writes `"src": "assets/…"` with a space after the colon; the importer minifies `arkUIDSL.json` at the end, producing `"src":"assets/…"` — rewrite patterns must match both formattings.
- The screenshot's text raster is ~2–3% narrower than the provided `HarmonyOS_Sans_SC_Medium.woff2` (the design tool used a different font) — a known residual, not a layout bug.

## 5. After success

Report: the element's chain + mapped component, the render path, and the diff % if asked.
