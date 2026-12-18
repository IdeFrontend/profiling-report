# Playground GELU Embedded Source

| spec-id-prefix |
|----------------|
| PR-PLAYGROUND-* |

The playground gelu fixture loads the real embedded Source/SASS in `data/gelu.npu-rep` through the `?fixture=gelu` query route.

## Unit contract

- The gelu fixture maps `?fixture=gelu` to `/data/gelu.npu-rep` and passes the fetched raw bytes as **source**.
- The adapter reads the pack's embedded **sourceCorrelation**, including `/demo/gelu_custom.cpp`, assembly text, and SASS metrics, without a demo-only manifest.
- Packed source stays authoritative; generic workspace-pick replacement applies only to missing embedded text.

## Behavior

**Playground wiring.** [`playground/App.vue`](../../playground/App.vue) maps `?fixture=gelu` to `/data/gelu.npu-rep` in its file fixture table. On mount the app fetches `/data/gelu.npu-rep` and passes the raw bytes to `ProfilingReport` as **source** with **allowHtmlExport** (`allow-html-export`) enabled, so `export-html` stays available.

**Embedded source.** The committed gelu pack embeds `/demo/gelu_custom.cpp` in `SourceFiles.csv` with instruction metrics for Cross-Instruction Bank Conflicts and SIMD stall sampling. `AsmMetrics.csv` carries no Assembly column; its `InstrName` rows render at the adapter path `Assembly[abi:emulate]`. The Source tab shows that real packed text instead of placeholder paths such as `data/scripts/unpack_rep.py` or `gelu.README.md`.

**Workspace pick.** The playground keeps the generic `pickSourceWorkspace` host hook; it fills only missing-embed placeholders and never replaces packed source text.

## Acceptance Criteria

1. **PR-PLAYGROUND-002** — App loads gelu embedded source and export.

## Changelog
- **2026-12-18** — Match real embedded gelu pack behavior; remove the dead demo source manifest.
- **2026-12-10** — Initial spec (playground gelu demo source paths).
