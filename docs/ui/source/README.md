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
with the Octo export (`arkUIDSL.json` — the single source of truth, `screenshot.png`, sanitized
`index.html`, `assets/`). Work with it via the design-tools skill
(`.agents/skills/design-tools/SKILL.md`): `npm run design:sanitize|render|diff|find`.

## Git LFS

Design-export bytes (screenshots, SVG assets, `arkUIDSL.json`, stock `index.html`, fonts)
are **Git LFS**, not git blobs. `.gitattributes` tracks `docs/ui/source/**` for those
extensions. Install once (`git lfs install`) before ingesting or committing a batch;
`npm run check:design` fails if a matching file is a regular git object. The zip itself
is deleted on a successful `design:sanitize` and is not committed.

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
