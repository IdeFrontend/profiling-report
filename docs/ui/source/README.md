# Design sources

Full-frame high-res design dumps. A new design/product area gets a **new batch folder**. A revised export of the same batch (`1130-all […].zip`) updates that batch in place: `design:sanitize` imports only screens whose screenshot/DSL changed and leaves identical screens and shared assets untouched — a design change does not fork a new batch id. A resolution-only replacement of an existing id (same frame, higher resolution) may overwrite that file.

## Layout

```
source/
  manifest.yaml     machine index (stable ids, original names, component hints)
  930/              current 930 Octo/HDesign export — per-screen folders (arkUIDSL + screenshot + assets),
                    shared fonts/tailwind/assets in 930/_shared/, indexed in ../DESIGN_INDEX.md
  930-legacy/       four legacy 930 frames with no export equivalent (fullscreen topology overlay,
                    Source/SASS view, official chrome SVG, roofline review card); everything else
                    from the old dumps is superseded by 930/ and removed
  1130/             1130 Octo/HDesign export — same per-screen layout, indexed in ../DESIGN_INDEX.md
  1230/             1230 Octo/HDesign export — same per-screen layout, indexed in ../DESIGN_INDEX.md
```

The 930, 1130, and 1230 batches are **not** the append-only jpeg convention: each screen is a folder
with the Octo export (`arkUIDSL.json` — the single source of truth, `screenshot.png`,
`index.html`). Shared files live in `_shared/` (`tailwind-play.js`, `fonts/`, and `assets/`:
content-hash `assets/<sha1-12>.svg` names for 1230, filename-deduped original-name assets for
930 and 1130). The 1230 importer uses `octo-mcp-html-export` as the base layout and merges
`wrong-default-html-export` SVG assets, CSS gradients, and `TEXT` nodes. Its default archive is
`octo-1230-v215-all.zip`. Output is strictly SVG-only: there are no PNG exceptions. Every
referenced PNG, JPEG, GIF, WebP, or AVIF is synthesized or traced to SVG; an unvectorizable
raster or inline raster `data:image` URI fails the import. `screenshot.png` is a source artifact
only and is never referenced by HTML or JSON.
It drops unreferenced files and external references, sanitizes active HTML content, applies
zip entry quotas and explicit batch/temp root-base checks, and rebuilds with
`node scripts/design-import-1230.mjs <zip> docs/ui/source/1230 <temp>`; verify it with
`npm run design:verify-1230` (symlink-free required files, strict SVG-only refs and shared
assets, full-HTML5-entity decoded external URLs, active content, hashes, and Playwright smoke
limited to batch-local `file:` URLs).
Work with all batches via the design-tools skill
(`.agents/skills/design-tools/SKILL.md`): `npm run design:sanitize|render|diff|find`.

`manifest.yaml` does not cover the 1230 batch.

## Naming

| Item | Convention | Example |
|------|------------|---------|
| Batch folder | `{batchId}/` | `v930/` |
| Frame file | `{scene-kebab}.{ext}` | `entry.jpeg` |
| Stable id | `{batchId}/{scene}` | `v930/entry` |

Original Chinese filenames are recorded only in [`manifest.yaml`](./manifest.yaml) as `original_name`.

## Downstream

- **Component crops**: `src/ui/{Component}/visual/` with `provenance.yaml` pointing back here
- **Index**: [`../DESIGN_INDEX.md`](../DESIGN_INDEX.md)

## Annotations in mockups

Filled purple rectangles (#C068FA) with white text are annotations, not controls. Each one carries a leader line that ends in a dot. Read the element the dot points at. Do not copy the purple as a button color, a background, or a palette token.
