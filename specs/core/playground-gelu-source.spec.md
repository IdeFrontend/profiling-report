# Playground GELU Source Manifest

| spec-id-prefix |
|----------------|
| PR-PLAYGROUND-* |

Demo-only `SourceCorrelationModel` for the playground gelu fixture, whose committed `data/gelu.npu-rep` carries no `SourceFiles` rows.

```ts
GELU_SOURCE_PATHS: readonly string[]
geluSourceCorrelation(): SourceCorrelationModel
```

## Unit contract

- `GELU_SOURCE_PATHS` holds the three demo paths in manifest order.
- Each file **id** is its path basename and its **language** is `text`.
- Text starts as the shared missing-embed placeholder (`missingSourceEmbedText(path, 1)`), one line, until the root pick fills it.
- `mock` stays `false`; **assembly** is the empty `gelu.asc` row; `asmToSource` and `navigateBy` are empty.

## Behavior

**Placeholder paths.** `geluSourceCorrelation()` returns one `SourceFileModel` per manifest path so the Source tab lists the demo files before any text load.

**Playground wiring.** [`playground/App.vue`](../../playground/App.vue) attaches the correlation plus the **`sourceTab`** capability only for the gelu fixture (`demoSources`), through a host-managed pack. The pack also carries the raw report bytes and passes them as `source` with `allowHtmlExport` so `export-html` stays available. Other fixtures, stress presets, dependency traces, and opened files clear that pack.

**Root pick.** Picking the repo root fills each listed path with its real file text; the no-content card yields to the pane-bar pick after the first fill.

## Acceptance Criteria

1. **PR-PLAYGROUND-001** — Demo paths list and fill from picked root.
1. **PR-PLAYGROUND-002** — App wires the gelu demo source manifest and keeps HTML export available.

## Changelog
- **2026-12-10** — Initial spec (playground gelu demo source paths).
