# Color Tokens (Normative from Sketches)

Sketch colors are **normative** for PIPE bars, overview series, and swimlane event categories ([UI-39](../context/decisions/UI.md)). Extracted from the 930 design entry frame — current export: [`source/930/EntryPoint/screenshot.png`](./source/930/EntryPoint/screenshot.png). Roundings are ±4–8 in RGB from sampled pixels.

Implement as CSS variables (and matching `colorKey` on `PipeOccupancyItem`). MSTT theme may tint chrome; **category hues below stay fixed** unless Product revises this file.

## Surfaces / chrome

| Token | Hex | Notes |
|-------|-----|-------|
| `--pr-bg-deep` | `#1F1F1F` | Main report / timeline / gutter lanes / toolbar strip / canvas |
| `--pr-bg-aside` | `#1A1A1A` | Right-aside shell / gutter between islands (`v930/detail-strip-raised` sample `rgb(26,26,26)`) |
| `--pr-bg-panel` | `#262626` | Elevated chrome: PIPE / Roofline / topology aside sections, detail dock (Card strips use `LANE_GROUP_HEADER_FILL` / `LANE_GROUP_HEADER_HOVER` → `#2a2a2a` / `#323232`) |
| `--pr-surface-raised` | `#363636` | Raised chrome floating above a panel: tooltip, OP menu, display popover (see rule 5) |
| `--pr-surface-hover` | `#424242` | Hover / active-item fill on `--pr-surface-raised` chrome (e.g. `ContextMenu`) — kept distinct from `--pr-divider` so a hover state is not also a separator color |
| `--pr-axis-tick` | `#343434` | Viewport/overview axis major bars + minor ticks (v930 sample ≈ `rgb(52,52,52)`) |
| `--pr-axis-tick-muted` | `#272727` | Axis ticks outside the selected overview window (v930 sample ≈ `rgb(39,39,39)`) |
| `--pr-playhead` | `#3078F0` | Vertical scrubber / accent blue |
| `--pr-color-duration-bar` | `#5EC8D8` | Legacy duration fill (unused when breakdown bar is shown) |
| `--pr-color-duration-overhead` | `#0CB8A4` | 整体耗时 bar — 头开销 (`duration-card.png`) |
| `--pr-color-duration-compute` | `#1476FF` | 整体耗时 bar — 计算 |
| `--pr-color-duration-comm` | `#8E81F4` | 整体耗时 bar — 通信 |
| `--pr-color-card-bar-primary` | `#5EC8D8` | Left dual-column bars (Cube / 读 / 并行使用率) |
| `--pr-color-card-bar-secondary` | `#5ED8A8` | Right dual-column bars (Vector / 写 / 负载均衡度) |
| `--pr-color-overview-cube` | `#3078F0` | Overview Cube series stroke (dedicated blue accent) |
| `--pr-color-bandwidth-bar` | `#5EC8D8` | Alias for card primary bar (legacy name; DATA-8 读\|写 bars) |

### Toolbar controls (hardcoded; not CSS vars)

| Surface | Hex | Notes |
|---------|-----|-------|
| Search pill fill | `#2A2A2A` | [`ReportToolbar`](../../src/ui/ReportToolbar/ReportToolbar.spec.md) |
| Zoom pill fill | `#363636` | Compound zoom control |
| Zoom track filled | `#FFFFFF` | Left of thumb |
| Zoom track unfilled | `#1A1A1A` | Right of thumb |
| Source metrics bar fill | `#3F64AE`, hover `#93CCFF` | [`SourceMetricsTable`](../../src/ui/SourceView/SourceView.spec.md) countBar / bar cells ([`1130/SourceCodeCompareFromTab`](./source/1130/SourceCodeCompareFromTab/screenshot.png)). Hover uses the light blue from 1230 `VFCall_SourceCode`. The count label takes a `rgba(30, 30, 30, 0.85)` backing on hover so `#E6E6E6` stays readable on that lift and on the VFCALL hover hues. |
| SIMD Stall Sampling segments | **Execution** `#7D6300` / **Memory** `#A44B32` / **Sync** `#6D58AB` (+ fallbacks `#C4A035` / …) | `stackBar` reason colors ([UI-69](../context/decisions/UI.md) / 1230 `VFCall_SIMDStallSampling`); triad is semantic, other reasons use sorted fallbacks. Hover lifts `#EEC060` / `#FFB5A0` / `#CEBDFF`. Tip % bars stay `#3F64AE`; reason hue is the tip swatch only. |

Lane event-sequence fill matches `--pr-bg-deep` (`#1F1F1F`).

<a id="assembly-syntax"></a>

## Assembly syntax (#299)

The sketches have no disassembly palette, so these are the dark editor inks used by the SASS **Assembly** column ([`SourceMetricsTable`](../../src/ui/SourceView/SourceView.spec.md) `PR-SOURCE-036`). They are **syntax roles**, not category colours — do not reuse them for PIPE bars, swimlanes, or event fills. Every ink is ≥ 4.6:1 on every row plane it can land on — `#1E1E1E` (base), `#242424` (hover), `#2A2A2A` (current), `#252830` (correlated), `#2E323A` (correlated + current) and `#323232` (current hover). The lowest is the type ink at 4.61:1 on `#323232`; punctuation is 4.90:1 there.

| Token | Hex | Role |
|-------|-----|------|
| `--pr-asm-mnemonic` | `#4EC9B0` | Instruction name (`LDG`, `ADD`, `MOV`) |
| `--pr-asm-type` | `#C586C0` | Instruction type / dotted modifiers (`.E.64`, `.GE.U32.AND`, `.s64`) and a guard, leading or trailing (`@!P0`) |
| `--pr-asm-register` | `#9CDCFE` | Register operand (`R40`, `S10`, `X29`, `PT`, `SR_CTAID.X`, `B0`, `R4.H0`, `R4.reuse`) |
| `--pr-asm-number` | `#B5CEA8` | Immediate / literal (`#0`, `#-24`, `0x4`, offset `0x8`) |
| `--pr-asm-operand` | `#D4D4D4` | Any other operand — symbol, label, memory base |
| `--pr-asm-punct` | `#A0A0A0` | Brackets, commas, backtick, angle brackets, offset `+`, guard/sign prefix (`!`, `-`, `\|`) |

The UI-43 search chip reuses a shared ink, `--pr-field-match-ink` (`#688AEC`; 5.11:1 on the metrics plane, 4.53:1 on its `#1D283C` chip fill). It is declared once in `tokens.css` and read as `var(--pr-field-match-ink)` everywhere — no copied fallback. The Assembly column paints the chip over a syntax run, so a hit keeps the chip ink above the token colour.

Source-pane text is **not** covered: it stays the Sudu editor's own rendering.

## PIPE occupancy + category keys

Sampled primarily from PIPE bars in [`v930/compute-load`](./source/930/ComputeLoadAnalysis/screenshot.png) (and `entry.jpeg` swimlane), ordered as in sketches: Cube → Vector → MTE2 → MTE1 → FixP → MTE3 → Scalar.

| `colorKey` | Hex | Role |
|------------|-----|------|
| `cube` | `#007084` | PIPE Cube (overview stroke is the separate blue accent below) |
| `vector` | `#007464` | PIPE Vector (overview stroke is OKLCH `L+0.2` → `#56B19F`) |
| `mte2` | `#985000` | PIPE MTE2 |
| `mte1` | `#885C00` | PIPE MTE1; yellow/gold event blocks (e.g. `DC_PRELOAD_*`) |
| `fixp` | `#586C0C` | PIPE FixP (olive in sketches) |
| `mte3` | `#A44830` | PIPE MTE3 (rust / red-brown) |
| `scalar` | `#1A743E` | PIPE Scalar bar in `compute-load.jpeg`. Swimlane greens in `entry.jpeg` sample closer to `#38702C`; one token per rule 1. |

**Overview chart strokes (bright sparkline):** fill uses the same colour at `fill-opacity ≈ 0.45`. Non-Cube strokes are **not** CSS tokens — `overviewSeriesStroke` / `overviewStrokeHex` in `laneColors.ts` compute OKLCH `L+0.2` from the pipe base at runtime (same perceptual recipe as `eventFill`, smaller step) and bind inline on the SVG paths. **Cube exception:** dedicated blue `#3078F0` (`--pr-color-overview-cube` / `OVERVIEW_CUBE_STROKE`) — lifting pipe `cube` stays cyan, not the sketch blue. **通信** uses `mov` purple as-is (already L ≥ 0.62).

## Speed Of Light bars (standalone SOL section, DATA-65)

Sampled from the 1130 export's Speed Of Light card ([`1130/RooflineThroughput`](./source/1130/RooflineThroughput/screenshot.png)). The panel scopes them as per-row `--sol-*` custom properties inside `SpeedOfLightPanel` — component-local inks like the heatmap tokens below, not global `--pr-*` variables — so a host theme tint must not re-map them.

| Row | Fill (`--sol-fill`) | Hatch dark | Hatch light |
|-----|---------------------|------------|-------------|
| Cube | `#3F64AE` | `#4066B314` | `#8CA5CE1F` |
| Vector | `#007566` | `#00736614` | `#63ADA51F` |
| Memory | `#7456A7` | `#7359A614` | `#AD9CC51F` |

The fill paints the achieved portion; the remainder of the 0–100% track is a `-45deg` repeating hatch — `dark 0 2px, light 2px 4px` (4px period, 2px dark / 2px light) — with a `1px` inset ring in the fill colour. Percent labels are white `12px`; axis and row labels are `#999999`.

## Swimlane event accents (non-pipe)

| `colorKey` | Hex | Typical use in sketches |
|------------|-----|-------------------------|
| `mov` / `transfer` | `#B868F8` | Purple blocks (e.g. `MOV_OUT_TO_L1_*`) |
| `mov-muted` | `#6058A8` | Darker purple variant |
| `cube-lane` | `#3860A8` | Blue cube/instruction bands on timeline |
| `icache-read` | `#3D64AD` | Chrome Trace `ICACHE_READ` lane (instruction-cache read ticks; same slate as heatmap “used”) |
| `icache-slot` | `#6B5B9A` | Chrome Trace `ICACHE_SLOT` lane (indigo-mauve sibling; distinct from mov purple) |
| `aten` / `mixed` | striped blue/green | Aten-style labels — prefer `cube-lane` + `scalar` stripe in renderer |

## Swim CounterTracks (Trace `ph:C`)

Stroke/fill from CTEF **`process_name`** via `colorForCounterProcess` ([UI-61](../context/decisions/UI.md) / [DATA-57](../context/decisions/DATA.md)). Series 0 uses that hex; later series in a multi-series folder are L-lifted (`counterSeriesColor`). Paint alpha **0.45** (`counterLanePaint` `FILL_ALPHA`). A collapsed multi-series folder, including memory util `%` and KB, paints every series on one shared max; each expanded child uses its own `yMax`.

AICore utilization coverage plateaus use fixed `AICORE_UTIL_COUNTER_COLOR` `#3B82F6` in `src/domain/laneColors.ts` ([UI-66](../context/decisions/UI.md) / [#180](https://github.com/IdeFrontend/profiling-report/issues/180)).

| Source | Hex | Rule |
|--------|-----|------|
| Memory util (`*_UB/L0A/L0B/L0C/L1_UTILIZATION`) | `#3D64AD` | Same as heatmap `HEAT_BLOCK_WITH_DATA` (`MEMORY_UTIL_COUNTER_COLOR`) |
| PUSHQ queues (`*_PUSHQ_*`) | `#007464` | vector (SIMD kinship) |
| Unit util (`*_UNIT_UTILIZATION`) | `#1A743E` | scalar |
| Pipe-tied queues (`*_MTE1/2/3_*`, `*_CUBE_*`, `*_FIXP_*`, …) | matching `LANE_COLOR_HEX` | `colorForThread(process_name)` |
| Unknown | `#606060` | default |

No Trace `cname` mapping. Arg-key leaf names are not used for color.

<a id="heatmap"></a>

## Heatmap (memory utilization)

Board/frame from [`v930-sim/memory-topology-fullscreen`](./source/930-legacy/v930-sim/memory-topology-fullscreen.jpeg); cell fill/legend lerp the binary Free→Used blues (#200). Diagram unit hit-box blues stay for topology selection ([memory-topology § Memory Utilization Heatmap](../views/memory-topology.md)).

| Token | Value | Role |
|-------|-------|------|
| Heat cell / legend fill | RGB lerp `#AFC6FE` → `#3D64AD` | Continuous intensity: Free (0) → Used (1); `intensity = (Read+Write)/viewMax` |
| `HEAT_BLOCK_WITH_DATA` | `#3D64AD` | Used / high end of heat fill; diagram hover (35%) / selected (45%) unit tint |
| `HEAT_BLOCK_WITHOUT_DATA` | `#AFC6FE` | Free / low end of heat fill; selected unit box hairline stroke on the diagram |
| `HEAT_GRID_BOARD` | `#303F5E` | the board the grid's gaps cut into (the lattice between cells) |
| `HEAT_GRID_FRAME` | `#6E798D` | the grid's `2px` outer border |
| `HEAT_TAB_INDICATOR` | `#FFFFFF` | the active tab's short bar under its label |

Applied in [`MemoryHeatmapPanel`](../../src/ui/StatsAside/MemoryHeatmapPanel/MemoryHeatmapPanel.spec.md) / [`MemoryTopologyPanel`](../../src/ui/StatsAside/MemoryTopologyPanel/MemoryTopologyPanel.spec.md) styles (hardcoded, like the toolbar controls above) — not theme-derived, so a host theme tint must not re-map them.

## CSS variable map (library)

```css
:root {
  --pr-color-cube: #007084;
  --pr-color-vector: #007464;
  --pr-color-mte1: #885c00;
  --pr-color-mte2: #985000;
  --pr-color-mte3: #a44830;
  --pr-color-fixp: #586c0c;
  --pr-color-scalar: #1a743e;
  --pr-color-icache-read: #3d64ad;
  --pr-color-icache-slot: #6b5b9a;
  --pr-color-mov: #b868f8;
  --pr-color-overview-cube: #3078f0;
  --pr-color-duration-bar: #5ec8d8;
  --pr-color-duration-overhead: #0cb8a4;
  --pr-color-duration-compute: #1476ff;
  --pr-color-duration-comm: #8e81f4;
  --pr-color-card-bar-primary: #5ec8d8;
  --pr-color-card-bar-secondary: #5ed8a8;
  --pr-color-bandwidth-bar: #5ec8d8; /* alias of card-bar-primary */
  --pr-color-playhead: #3078f0;
  --pr-bg-deep: #1f1f1f;
  --pr-bg-aside: #1a1a1a;
  --pr-bg-panel: #262626;
  --pr-surface-raised: #363636;
  --pr-surface-hover: #424242;
  --pr-divider: #3a3a3a;
  --pr-tab-inactive: #b3b3b3;
  --pr-axis-tick: #313131;
  --pr-axis-tick-muted: #313131;
  --pr-axis-band-muted: #1b1b1b;
  --pr-asm-mnemonic: #4ec9b0;
  --pr-asm-type: #c586c0;
  --pr-asm-register: #9cdcfe;
  --pr-asm-number: #b5cea8;
  --pr-asm-operand: #d4d4d4;
  --pr-asm-punct: #a0a0a0;
  --pr-field-match-ink: #688aec;
}
```

## Rules

1. Same `colorKey` must match across PIPE aside bars, overview series, and swimlane **event** fills when category is known.
2. **Gutter utilization bars** use threshold fills only: util &lt; 0.5 → `rgba(231,67,74,0.4)`, util ≥ 0.5 → `rgba(255,255,255,0.08)` — not `colorKey` / pipe category hues. Both are translucent so the track hatch reads through; over the hatch they resolve to roughly `#763437` and `#3d3d3d`. Track radius `4px`. Midline dash at 50% track width: `1px dashed rgba(255,255,255,0.1)`.
3. Unknown swimlane category → neutral gray (`#606060`), not a random hue.
4. **Axis muting is a band, not a tick color.** Ticks are `--pr-axis-tick` everywhere; the region outside the overview brush window is painted `--pr-axis-band-muted` behind them. `--pr-axis-tick-muted` therefore resolves to the same value as `--pr-axis-tick` by default and exists only as a host override hook.
5. **`--pr-surface-raised`** is the fill for chrome floating above a panel: event tooltip, OP selector menu, display-control popover. Use the token rather than repeating `#363636`. Hover/active-item fill on that chrome uses **`--pr-surface-hover`** (`#424242`), never `--pr-divider` (a separator token).
6. **Event states are derived, never palette entries.** One base colour per lane; `eventFill()` offsets it in OKLCH — `hover` and `selected` both `L+0.33`, with `selected` also `C×1.05` — and selection keeps the 2px white ring over the result. Hardcoding a second hue per lane is what produced the AC-08 defect, where hover and selection read as one state. Label colour follows from the fill (`L > 0.6` → dark), so it never needs picking either; both lifts cross that threshold, so labels invert under the pointer. A hovered block is exempt from the selection dim so that dark text on a light fill is not washed to mud.
7. Changing tokens requires updating this file and visual fixtures in the same PR.

## Related

- [UI_OVERVIEW.md](UI_OVERVIEW.md)
- [VIEW_DATA_REQUIREMENTS.md](../formats/VIEW_DATA_REQUIREMENTS.md)
- [COMPONENTS.md](../architecture/COMPONENTS.md) — `PipeOccupancyItem.colorKey`
