# Sculta memory heatmap prototype

Deterministic prototype of the Memory Utilization Heatmap (`gelu.npu-rep`, six views, 32x64 cells each) built as an exploded Sculta 3D stack.

## Data mapping

`generate.mjs` reads `data/gelu.npu-rep` directly. The Node parser unpacks the `npu-rep` header and entries (`MemoryHeatmapLayout.csv`, `MemoryHeatmapCells.csv`, `CoreTypes.csv`) and reproduces the extraction in `src/adapters/emulateMemoryHeatmap.ts`:

- Join key: `MemoryType|CoreTypeId|CoreId`.
- Cell traffic: `ReadAddresses + WriteAddresses`, summed when a cell repeats.
- `intensity = accessCount / viewMax`, where `viewMax` is the maximum in-grid cell traffic for that view.
- Layout `Width=32` maps to `columns` along X; `Height=64` maps to `rows` along Y.
- Row/column coordinates are centered on each board. Cells with `accessCount = 0` are omitted (no column instance).
- Column height: `accessCount / viewMax * 6.0` mm. Full 32x64 grid resolution is used; no aggregation.

| Layer (bottom to top) | View | Nonzero cells / 2048 | viewMax | Activity bins (low/mid/high/peak) | Board color |
|---|---|---:|---:|---|---|
| 1 | L0A | 2048 | 16 | 0 / 0 / 0 / 2048 | slate blue `(0.24, 0.32, 0.44)` |
| 2 | L0B | 2048 | 16 | 0 / 0 / 0 / 2048 | slate green `(0.24, 0.40, 0.36)` |
| 3 | L0C | 1024 | 64 | 0 / 0 / 0 / 1024 | brown `(0.42, 0.32, 0.24)` |
| 4 | L1 | 512 | 192 | 0 / 0 / 128 / 384 | purple `(0.36, 0.28, 0.46)` |
| 5 | UB AIV0 | 901 | 129 | 2 / 386 / 385 / 128 | teal `(0.22, 0.38, 0.48)` |
| 6 | UB AIV1 | 901 | 129 | 2 / 386 / 385 / 128 | plum `(0.46, 0.28, 0.38)` |

Activity bin colors (used for column prototypes):

| Bin | Intensity range | Color |
|---|---|---|
| low | `0 < i <= 0.25` | blue `(0.20, 0.45, 0.90)` |
| mid | `0.25 < i <= 0.5` | green `(0.16, 0.72, 0.55)` |
| high | `0.5 < i <= 0.75` | yellow `(0.95, 0.80, 0.20)` |
| peak | `0.75 < i <= 1.0` | red `(0.90, 0.20, 0.16)` |

Each layer has a board plate (34 x 66 x 0.6 mm, 9 mm vertical spacing) and a 3D text label (`L0A`, `L0B`, `L0C`, `L1`, `UB AIV0`, `UB AIV1`).

## Regenerate and export

Requires Sculta `0.4.6` (validation below). Put the `sculta` binary on `PATH`, or set `SCULTA_BIN` to its path.

Run from the `profiling-report` repository root:

```bash
SCULTA="${SCULTA_BIN:-sculta}"
node prototypes/sculta-heatmap/generate.mjs
"$SCULTA" eval --strict --scene \
  --out prototypes/sculta-heatmap/heatmap.glb \
  --render prototypes/sculta-heatmap/heatmap.png --view iso --size 1024 \
  --draw prototypes/sculta-heatmap/heatmap.svg --json \
  prototypes/sculta-heatmap/heatmap.sculta
```

## Validation

Sculta `0.4.6` strict eval exits `0`: `OK parts=12 insts=7434 unit=mm`, no warnings. All 12 named parts (6 boards and 6 labels) report `WT=ok NM=0`, `watertight=true`, `non_manifold_edges=0`, `non_manifold_verts=0`, `boundary_edges=0`. Columns are shared `box` prototypes instanced per view/bin.

Files: `generate.mjs`, `heatmap.sculta`, `heatmap.glb`, `heatmap.png` (iso view, 1024x1024), `heatmap.svg` (full-scene blueprint).
