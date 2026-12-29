# Color Tokens (Normative from Sketches)

Sketch colors are **normative** for PIPE bars, overview series, and swimlane event categories ([UI-39](../context/decisions/UI.md)). Dark chrome is extracted from the 930 design entry frame — current export: [`source/930/EntryPoint/screenshot.png`](./source/930/EntryPoint/screenshot.png). Light chrome is from the 1230 `LightTheme_*` screens ([`source/1230/`](./source/1230/)). Roundings are ±4–8 in RGB from sampled pixels.

Implement as CSS variables on `.pr-root` (and matching `colorKey` on `PipeOccupancyItem`). Host `theme="light"` flips chrome **and** category / PIPE hues via `.pr-root[data-theme='light']` ([#395](https://github.com/IdeFrontend/profiling-report/issues/395)). Canvas/WebGL reads chrome via [`src/ui/chromeTheme.ts`](../../src/ui/chromeTheme.ts) and category hexes via [`LANE_COLOR_HEX` / `LANE_COLOR_HEX_LIGHT`](../../src/domain/laneColors.ts) (`setLaneColorTheme`).

## Surfaces / chrome

| Token | Dark | Light (1230) | Notes |
|-------|------|--------------|-------|
| `--pr-bg-deep` | `#1F1F1F` | `#F3F3F3` | Main report shell / gutter / toolbar strip / canvas (1230 OP算子) |
| `--pr-axis-track` | `#1F1F1F` | `#FFFFFF` | Both timestamp rows: overview brush (`.pr-overview__track`) + viewport (`.pr-time-axis` / AxisRuler base); gutters stay `--pr-bg-deep` |
| `--pr-src-bg-deep` / `--pr-src-bg-header` | `#1F1F1F` / `#2A2A2A` | `#F3F3F3` | Source tab shell + column headers (1230 LightTheme_SourceCode) |
| `--pr-src-bg-body` / `--pr-src-bg-metrics` / `--pr-src-editor-bg` | `#1A1A1A` / `#1E1E1E` / `#1E1F22` | `#FFFFFF` | Source editor + metrics planes |
| `--pr-src-row-removed` / `--added` / `--modified` | `#472628` / `#284728` / `#4A3924` | `#FCE8E8` / `#E8F5E8` / `#F5EEDC` | Diff metrics + SideDiff band fills |
| `--pr-src-row-*-current` / `--pr-src-row-current-toned` | `#794144`… / `#3A3A3A` | `#F5D0D0`… / `#E8F0FE` | Diff metrics current-over-band |
| `--pr-ovw-th-fill` / `--pr-ovw-table-fill` | `#2A2A2A` / transparent | `#E7E7E7` / `#FFFFFF` | 概览 table header + body (1230 LightTheme_Overview) |
| `--pr-ovw-th-ink` / `--pr-ovw-row-ink` / `--pr-ovw-banner-ink` | `#B4B4B4` / `#E7E7E7` / `#B4B4B4` | `#191919` / `#191919` / `#191919` | 概览 table header, body, dock + banner copy (1230 LightTheme_Overview) |
| `--pr-ovw-row-selected` / `--pr-ovw-selected-ink` | `#404040` / `#FFFFFF` | `#E8F0FE` / `#191919` | 概览 selected row |
| `--pr-bg-aside` | `#1A1A1A` | `#F3F3F3` | Right-aside shell / gutter between islands (1230 报告统计) |
| `--pr-aside-wash` | `linear-gradient(181.55deg, rgba(244, 132, 12, 0.1) -20.986%, rgba(199, 98, 7, 0) 81.41%)` | `linear-gradient(180.41deg, rgba(244, 132, 12, 0.09) -38.435%, rgba(199, 98, 7, 0) 85.572%)` | 96px orange fade at the top of the stats aside. Dark keeps the existing recipe; light uses the `180.41deg` / `0.09` recipe. Light drill-in overlay repeats the light band |
| `--pr-bg-panel` | `#262626` | `#FFFFFF` | Elevated chrome: PIPE / Roofline / topology aside sections |
| `--pr-topo-bar` / `--pr-topo-bar-shadow` / `--pr-topo-bar-ink` / `--pr-topo-zoom-ink` | `#313131` / `0 4px 4px rgba(0,0,0,0.25)` / `#B3B3B3` / `#FFFFFF` | `#FFFFFF` / `0 2px 4px rgba(0,0,0,0.25)` / `#777777` / `#191919` | Topology `缩放控件` + `放大全屏` (930/1230 screenshot pixels; arkUIDSL `#0DFFFFFF` over the panel) |
| `--pr-topo-bar-sep` / `--pr-topo-bar-hover` / `--pr-topo-tile-hover` | `rgba(255,255,255,0.2)` / `0.08` / `0.1` | `rgba(0,0,0,0.12)` / `0.06` / `0.08` | Zoom-strip hairline and control hover washes |
| `--pr-topo-fs-bg` / `--pr-topo-fs-bar` | `#1A1A1A` / `#262626` | `#F3F3F3` / `#FFFFFF` | Topology fullscreen overlay ground and zoom pill |
| `--pr-card-fill` / `--pr-card-stroke` / `--pr-card-shadow` | dark inset gradient / transparent / inset highlight | `#FFFFFF` / `#E0E0E0` / `0 1px 3px rgba(0,0,0,0.06)` | StatsAside summary tiles (1230 报告统计 cards) |
| `--pr-card-hatch-a` / `--pr-card-hatch-b` | `#2A2A2A` / `#1F1F1F` | `#F0F0F0` / `#E8E8E8` | Summary-card util bar hatch |
| `--pr-pipe-well` / `--pr-pipe-toggle-track` / `--pr-pipe-toggle-active` | `#202020` / `#111111` / `#343434` | `#F8F8F8` / `rgba(0,0,0,0.06)` / `#FFFFFF` | PIPE chart well + Cube\|Vector segmented control |
| `--pr-pipe-label` / `--pr-pipe-value-ink` | `#999999` / `#FFFFFF` | `#777777` / `#191919` | PIPE row/scale/toggle mute + in-bar % / absolute (1230 pastel bars need dark ink) |
| `--pr-bg-dock` | `#262626` | `#F3F3F3` | Bottom 详情 dock shell (1230 FloatingBottomBar) |
| `--pr-detail-card-fill` | `rgba(255,255,255,0.05)` | `#FFFFFF` | DetailSummary identity card |
| `--pr-detail-card-inset` | `rgba(255,255,255,0.05)` | `rgba(0,0,0,0.04)` | Nested metrics strip inside the card |
| `--pr-detail-chip-fill` | `#3C3C3C` | `rgba(0,0,0,0.1)` | Relevent neighbour chips / count badges |
| `--pr-detail-mode-track` / `--pr-detail-mode-active` | `#313131` / `#464646` | `rgba(0,0,0,0.06)` / `#FFFFFF` | Relevent direction mode pill |
| `--pr-msel-bar-track` / `--pr-msel-bar-fill` | `#2B2B2B` / `#565656` | `#E8E8E8` / `#BDBDBD` | Multi-select metric bars |
| `--pr-surface-raised` | `#363636` | `#FFFFFF` | Raised chrome floating above a panel: tooltip, OP menu, display popover (see rule 5) |
| `--pr-tip-border` | `rgba(255,255,255,0.05)` | `rgba(0,0,0,0.08)` | Hairline on teleported tips / menus |
| `--pr-overview-handle` / `--pr-overview-span` / `--pr-overview-track-border` | `#FFFFFF` / white 6% / `#4A4A4A` | `#191919` / transparent / `#E0E0E0` | TimeOverviewBar brush handles + window + track seam (light span stays clear so the white `--pr-axis-track` is not washed grey) |
| `--pr-compare-field-fill` | `rgba(42,42,42,0.41)` | `#FFFFFF` | Compare-mode Report\|Operator field strip |
| `--pr-field-search-fill` / `--pr-field-search-ink` / `--pr-field-match-fill` | `#262626` / `#E0E0E0` / `#1D283C` | `#FFFFFF` / `#191919` / `#E8F0FE` | Aside field-search input + UI-43 match chip fill |
| `--pr-field-match-ink` | `#688AEC` | `#005FDB` | UI-43 match chip text (≥4.5:1 on each theme's match fill) |
| `--pr-row-hover` | white 2% | `#E8E8E8` | Subtle list-row hover on `--pr-bg-deep` (hints dock; not `--pr-surface-hover`) |
| `--pr-src-accent-hover` | `#5291FF` | `#2B6AE0` | SourceDiff empty-state / link hover (tracks `--pr-src-accent`) |
| `--pr-sol-grid` | white 12% | black 12% | SOL / Roofline dashed bar-track grid |
| `--pr-surface-hover` | `#424242` | `#F3F3F3` | Hover / active-item fill on raised chrome (e.g. `ContextMenu`) |
| `--pr-lane-fill` | `#1F1F1F` | `#F3F3F3` | Swimlane / gutter row fill (canvas + DOM) — same grey as shell |
| `--pr-lane-hover` | `#363636` | `#FFFFFF` | Hovered lane row (AC-07); light lifts toward white |
| `--pr-counter-marker` | `#FFFFFF` | `#191919` | OverviewCharts / CounterTrack hover sample outline, hold 1px ring, and stem — light flips so the chrome stays visible on F3 / white lanes |
| `--pr-lane-divider` | `#3A3A3A` | `rgba(0,0,0,0.04)` | Swimlane / gutter lane and Card-spacer 1px top and bottom edges |
| `--pr-chevron` | `#A8A8A8` | `#777777` | Disclosure carets (Card / folder) |
| `--pr-card-header-fill` | `#2A2A2A` | `#FFFFFF` | Card / PipeTrace / overview header strip (1230 顶部) |
| `--pr-card-header-hover` | `#323232` | `#F3F3F3` | Card header hover |
| `--pr-card-header-text` | `#E6E6E6` | `#191919` | Card strip title + metric trigger |
| `--pr-text` | `#E6E6E6` | `#191919` | Primary UI text |
| `--pr-text-muted` | `#9AA0A6` | `#999999` | Secondary labels |
| `--pr-view-tab` / `--pr-view-tab-active` | `#B3B3B3` / `#C8C8C8` | `#777777` / `#000000` | 概览 / 时间线 / 源码 tabs (1230 LightTheme_*) |
| `--pr-src-label` | `#B3B3B3` | `#191919` | Source tab captions, pane-bar labels, metric headers (1230 LightTheme_SourceCode) |
| `--pr-divider` | `#3A3A3A` | `#EEEEEE` | Row / panel seams |
| `--pr-aside-seam` | `#3A3A3A` | `rgba(0,0,0,0.12)` | Timeline ↔ stats aside seam (1230 报告统计 left edge) |
| `--pr-axis-tick` | `#313131` | `#DFDFDF` | Viewport/overview axis ticks |
| `--pr-axis-tick-muted` | `#313131` | `#DFDFDF` | Same as tick by default (band carries muting) |
| `--pr-axis-band-muted` | `#1B1B1B` | `#E8E8E8` | Region outside the overview brush window (darker than shell) |
| `--pr-axis-label` | `#C8C8C8` | `#777777` | AxisRuler major time labels (1230 mid-grey ink) |
| `--pr-axis-label-muted` | `#666666` | `#B0B0B0` | Major labels outside the overview brush window |
| `--pr-axis-base-label` | `#E0E0E0` | `#191919` | Viewport absolute base overlay (weight 600) |
| `--pr-axis-base-sep` | `#666666` | `#999999` | `+` between base and remainder tick label |
| `--pr-playhead` | `#3078F7` | `#317AF7` | Vertical scrubber / accent blue |
| `--pr-zoom-track` | `#1A1A1A` | `#E8E8E8` | Toolbar zoom range unfilled track |
| `--pr-gutter-name` | `#B0B0B0` | `#191919` | Swimlane gutter lane / folder label |
| `--pr-gutter-name-hover` | `#FFFFFF` | `#191919` | Label on hovered gutter row |
| `--pr-gutter-util-pct` | `#B0B0B0` | `#777777` | Util / cycle % in the bar |
| `--pr-util-track` | `#2A2A2A` | `#F2F2F2` | Util bar opaque base |
| `--pr-util-hatch` | `#3A3A3A` | `#E8E8E8` | Unfilled diagonal hatch stripe |
| `--pr-util-fill-high` | `rgba(255,255,255,0.08)` | `rgba(0,0,0,0.08)` | Util ≥ 50% fill |
| `--pr-util-fill-low` | `rgba(231,67,74,0.4)` | `rgba(231,67,74,0.4)` | Util &lt; 50% fill |
| `--pr-util-midline` | `rgba(255,255,255,0.1)` | `rgba(0,0,0,0.1)` | 50% dashed mark |

Duration / overview-cube / bandwidth fills stay theme-invariant (`--pr-color-duration-*`, `--pr-color-overview-cube`, `--pr-color-bandwidth-bar`). Card-bar and pipe category tokens flip under light — see tables below.

### Toolbar controls (`ReportToolbar`)

| Token / surface | Dark | Light (1230) | Notes |
|-----------------|------|--------------|-------|
| `--pr-chrome-edge` | `#3A3A3A` | `#EEEEEE` | Strip bottom border |
| `--pr-toolbar-search-fill` | `#2A2A2A` | `#FFFFFF` | Search pill (white chip on F3 strip) |
| `--pr-toolbar-pill-fill` | `#363636` | `#FFFFFF` | Zoom compound pill |
| `--pr-toolbar-icon-fill` / `--pr-toolbar-icon-ink` | `#363636` / `#B3B3B3` | `#FFFFFF` / `#777777` | Icon actions (guide, measure, …) |
| `--pr-toolbar-icon-hover-fill` / `--pr-toolbar-icon-hover-ink` | `#1E2A3E` / `#2D70E3` | `#E8F0FE` / `#2D70E3` | Hover / pressed |
| `--pr-toolbar-input-ink` / `--pr-toolbar-placeholder` | `#E0E0E0` / `#808080` | `#191919` / `#999999` | Search text |
| `--pr-toolbar-zoom-fill` | `#FFFFFF` | `#317AF7` | Filled zoom track (readable on light grey) |
| `--pr-toolbar-zoom-thumb` / `--pr-toolbar-zoom-ink` | `#C8C8C8` | `#777777` | Thumb + ± icons |
| `--pr-toolbar-zoom-hover-ink` | `#FFFFFF` | `#2D70E3` | Zoom ± hover ink (dark stays white; light uses the active-icon blue) |
| `--pr-toolbar-cannwork-hover-fill` | `rgba(255,255,255,0.08)` | `#E8F0FE` | 打开CANNWork hover fill |
| `--pr-toolbar-field-fill` | `#404040` | `#F3F3F3` | Display-control inputs |
| `--pr-aside-step-fill` | `#222121` | `#F3F3F3` | Baseline comparison `+` / `−` step buttons |
| Zoom track unfilled | `--pr-zoom-track` | `--pr-zoom-track` | Right of thumb |
| `--pr-src-bar-fill` | `#3F64AE` | `#BBD6FF` | Source metrics countBar / bar fill (1230 LightTheme_SourceCode). Hover lifts the fill to `#93CCFF` ([`1130/SourceCodeCompareFromTab`](./source/1130/SourceCodeCompareFromTab/screenshot.png), 1230 `VFCall_SourceCode`). When that lift covers the count, the dark label switches to `#1A1A1A`. A partial cover keeps the resting label with a dark halo. The label has no hover background. |
| SIMD Stall Sampling segments | fixed hues | fixed hues | `SIMD_STALL_SEGMENT_COLORS` / [UI-69](../context/decisions/UI.md). Hover lifts `#EEC060` / `#FFB5A0` / `#CEBDFF`. Tip % bars stay `#3F64AE`. |

Lane event-sequence fill matches `--pr-bg-deep` / `--pr-lane-fill`. Lane / Card-spacer top and bottom edges use `--pr-lane-divider` (light `1px solid rgba(0,0,0,0.04)`), not the opaque panel `--pr-divider`. Adjacent rows stack those edges into a 2px seam. The timeline↔aside seam uses `--pr-aside-seam` (light `rgba(0,0,0,0.12)` from 1230 报告统计), stronger than the lane row edges.

<a id="assembly-syntax"></a>

## Assembly syntax (#299)

SASS **Assembly** column inks ([`SourceMetricsTable`](../../src/ui/SourceView/SourceView.spec.md) `PR-SOURCE-036`) come from 1230 [`DesignSpec_CodeFontColorPalette`](./source/1230/DesignSpec_CodeFontColorPalette/). They are **syntax roles**, not category colours — do not reuse them for PIPE bars, swimlanes, or event fills. The 1230 hexes are normative on every Assembly row plane, including when an ink sits below 4.6:1. Dark `color_text_code_4` is the UI-spec label `#7ECEB2`.

| Token | 1230 token | Dark | Light | Role |
|-------|------------|------|-------|------|
| `--pr-asm-mnemonic` | `color_text_code_4` | `#7ECEB2` | `#127180` | Instruction name (`LDG`, `ADD`, `MOV`) |
| `--pr-asm-type` | `color_text_code_5` | `#A89FF9` | `#5531EB` | Instruction type / dotted modifiers (`.E.64`, `.GE.U32.AND`, `.s64`) and a guard, leading or trailing (`@!P0`) |
| `--pr-asm-register` | `color_text_code_1` | `#67AFFF` | `#0A59F7` | Register operand (`R40`, `S10`, `X29`, `PT`, `SR_CTAID.X`, `B0`, `R4.H0`, `R4.reuse`) |
| `--pr-asm-number` | `color_text_code_3` | `#36C18D` | `#158429` | Immediate / literal (`#0`, `#-24`, `0x4`, offset `0x8`) |
| `--pr-asm-operand` | `color_text_code_primary` | `#DFDFDF` | `#393939` | Any other operand — symbol, label, memory base |
| `--pr-asm-punct` | `color_text_code_gray` | `#777777` | `#939393` | Brackets, commas, backtick, angle brackets, offset `+`, guard/sign prefix (`!`, `-`, `\|`) |

The UI-43 search chip reuses a shared ink, `--pr-field-match-ink` — dark `#688AEC` (5.11:1 on the metrics plane, 4.53:1 on its `#1D283C` chip fill); light `#005FDB` (≥4.5:1 on `#E8F0FE`). It is declared once in `tokens.css` (overridden under `[data-theme='light']`) and read as `var(--pr-field-match-ink)` everywhere — no copied fallback. The Assembly column paints the chip over a syntax run, so a hit keeps the chip ink above the token colour.

Source editor canvas uses Sudu `baseTheme: 'light' | 'dark'` with pinned EditorBackground (`#FFFFFF` / `#1E1F22`). Source chrome (`--pr-src-*`) is on `.pr-root` from 1230 `LightTheme_SourceCode` (F3 headers / chrome, white editor + metrics).

## PIPE occupancy + category keys

Dark sampled primarily from PIPE bars in [`v930/compute-load`](./source/930/ComputeLoadAnalysis/screenshot.png) (and `entry.jpeg` swimlane), ordered as in sketches: Cube → Vector → MTE2 → MTE1 → FixP → MTE3 → Scalar. Light from 1230 [`LightTheme_Pipeline`](./source/1230/LightTheme_Pipeline/) 时钟周期 bars (Vector / MTE2 / MTE3 / Scalar) plus 泳道 pastels for Cube / MTE1; FixP and icache are OKLCH L≈0.82 lifts of the dark hues (no light PIPE sample).

| `colorKey` | Dark | Light (1230) | Role |
|------------|------|--------------|------|
| `cube` | `#007084` | `#BBD6FF` | PIPE Cube (overview stroke is the separate blue accent below) |
| `vector` | `#007464` | `#00F0D5` | PIPE Vector (dark overview stroke OKLCH `L+0.2` → `#56B19F`; light deepens pastel for white track) |
| `mte2` | `#985000` | `#FFC995` | PIPE MTE2 |
| `mte1` | `#885C00` | `#FFC9A7` | PIPE MTE1; yellow/gold (dark) / peach (light) event blocks |
| `fixp` | `#586C0C` | `#B9CF86` | PIPE FixP (olive) |
| `mte3` | `#A44830` | `#FFC9B6` | PIPE MTE3 (rust / peach-salmon) |
| `scalar` | `#1A743E` | `#5BEF8F` | PIPE Scalar |

Card bars (aside progress): dark `#5EC8D8` / `#5ED8A8`; light `#80D2E9` / `#83D998` (`--pr-color-card-bar-*`).

**Overview chart strokes (bright sparkline):** fill uses the same colour at `fill-opacity ≈ 0.45`. Non-Cube strokes are **not** CSS tokens — `overviewSeriesStroke` / `overviewStrokeHex` in `laneColors.ts` follow `setLaneColorTheme`: dark lifts dim fills by OKLCH `L+0.2`; light deepens pastel fills (≈`L−0.32` when L > 0.55) so strokes stay visible on white `--pr-axis-track`. **Cube exception:** dedicated blue `#3078F0` (`--pr-color-overview-cube` / `OVERVIEW_CUBE_STROKE`) — lifting pipe `cube` stays cyan, not the sketch blue. **通信** uses `mov` purple as-is (already L ≥ 0.62).

## Speed Of Light bars (standalone SOL section, DATA-65)

Sampled from the 1130 export's Speed Of Light card ([`1130/RooflineThroughput`](./source/1130/RooflineThroughput/screenshot.png)). The panel scopes them as per-row `--sol-*` custom properties inside `SpeedOfLightPanel` — component-local inks like the heatmap tokens below, not global `--pr-*` variables — so a host theme tint must not re-map them.

| Row | Fill (`--sol-fill`) | Hatch dark | Hatch light |
|-----|---------------------|------------|-------------|
| Cube | `#3F64AE` | `#4066B314` | `#8CA5CE1F` |
| Vector | `#007566` | `#00736614` | `#63ADA51F` |
| Memory | `#7456A7` | `#7359A614` | `#AD9CC51F` |

The fill paints the achieved portion; the remainder of the 0–100% track is a `-45deg` repeating hatch — `dark 0 2px, light 2px 4px` (4px period, 2px dark / 2px light) — with a `1px` inset ring in the fill colour. Percent labels are white `12px`; axis and row labels are `#999999`.

## Swimlane summary / selection-muted greys

Collapsed-folder **summary** bars and selection-**muted** leaf fills are theme-aware (`summaryEventFill` / `selectionMutedFill` in [`layout.ts`](../../src/swimlane/layout.ts)), not category pastels. Sampled from 1230 `LightTheme_Pipeline` swimlane greys; dark keeps the historical charcoal.

| Role | Dark | Light (1230) | Notes |
|------|------|--------------|-------|
| Summary bar fill | `#2C2C2C` | `#D0D0D0` | `SUMMARY_EVENT_FILL` / `_LIGHT` |
| Summary "N tasks" label | `#555555` | `#777777` | Dimmed ink on the gray fill |
| Selection-muted fill | `#2C2C2C` | `#D0D0D0` | Non-selected / non-neighbor under an active selection |
| Selection-muted label | `#969696` | `#777777` | Darker muted ink on light gray for contrast |

Leaf interval fills still follow `LANE_COLOR_HEX` / `LANE_COLOR_HEX_LIGHT` via `setLaneColorTheme`.

## Swimlane event accents (non-pipe)

| `colorKey` | Hex | Typical use in sketches |
|------------|-----|-------------------------|
| `mov` / `transfer` | `#B868F8` | Purple blocks (e.g. `MOV_OUT_TO_L1_*`) |
| `mov-muted` | `#6058A8` | Darker purple variant |
| `cube-lane` | `#3860A8` | Blue cube/instruction bands on timeline |
| `icache-read` | `#3D64AD` | Chrome Trace `ICACHE_READ` lane (instruction-cache read ticks) |
| `icache-miss` | `#E7434A` | Chrome Trace `ICACHE_MISS` ticks: red accent drawn over the lane's hit mesh (#291) |
| `icache-slot` | `#6B5B9A` | Chrome Trace `ICACHE_SLOT` lane (indigo-mauve sibling; distinct from mov purple) |
| `aten` / `mixed` | striped blue/green | Aten-style labels — prefer `cube-lane` + `scalar` stripe in renderer |

## Swim CounterTracks (Trace `ph:C`)

Stroke/fill from CTEF **`process_name`** via `colorForCounterProcess` ([UI-61](../context/decisions/UI.md) / [DATA-57](../context/decisions/DATA.md)). Memory util paints Utilization (%) `#0A6AA7` and Using Bytes `#00755F`. Other later series in a multi-series folder are L-lifted (`counterSeriesColor`). Paint alpha **0.45** (`counterLanePaint` `FILL_ALPHA`). A collapsed multi-series folder, including memory util `%` and KB, paints every series on one shared max; each expanded child uses its own `yMax`.

AICore occupancy bars and Sub-Core unit CounterTracks use the 1230 `ColorLegend_AIV0_AIV1_AIC` hues from design v215 ([UI-66](../context/decisions/UI.md) / [UI-68](../context/decisions/UI.md)): dark AIV0 `#1A743E`, AIV1 `#586E0F`, AIC `#007185`; light AIV0 `#83D998`, AIV1 `#B7D16A`, AIC `#80D2E9`. Speed of Light fills stay theme-invariant. Trace CounterTrack charts use the 1230 `ColorLegend` hues below ([UI-61](../context/decisions/UI.md)). That screen is dark-only, so these hexes do not flip in light theme.

| Source | Hex | Rule |
|--------|-----|------|
| Memory util Utilization (%) | `#0A6AA7` | 1230 ColorLegend. Series 0 / `Utilization (%)` |
| Memory util Using Bytes (KB) | `#00755F` | 1230 ColorLegend. Series 1 / `Using Bytes (KB)`. Heatmap used stays the 1230 Used end (`#3F64AE` dark / `#578AEF` light) |
| PUSHQ issue queue (`*_PUSHQ_*ISSUE*`) | `#935800` | 1230 ColorLegend Issue_Queue_Utilization |
| PUSHQ exec queue (`*_PUSHQ_*EXEC*`) | `#586E0F` | 1230 ColorLegend exec_queue_utilization |
| Unit util (`*_UNIT_UTILIZATION`) | `#7B54A4` | 1230 ColorLegend Unit_Utilization. Sub-Core AIC/AIV charts keep the AIV legend hues |
| Pipe-tied queues (`*_MTE1/2/3_*`, `*_CUBE_*`, `*_FIXP_*`, …) | matching active `LANE_COLOR_HEX*` | `colorForThread(process_name)` |
| Unknown | `#606060` | default |

No Trace `cname` mapping. Arg-key leaf names are not used for color.

<a id="heatmap"></a>

## Heatmap (memory utilization)

Cell / legend / lattice inks from 1230 [`DesignSpec_GridState`](./source/1230/DesignSpec_GridState/screenshot.png). The Access Count model is unchanged (#200): continuous intensity `(Read+Write)/viewMax` lerps Free → Used. Diagram unit hit-box blues stay the same pair ([memory-topology § Memory Utilization Heatmap](../views/memory-topology.md)). Grey 未分配 and red 失败 cells from that spec are unused.

Light cell values are the painted composites of the spec layers (`#FFFFFF` @ 70% / `#0A59F7` @ 40% over the allocated board). Dark allocated board is `#3F64AE` @ 40% over card `#333333`.

| Token | Dark | Light | Role |
|-------|------|-------|------|
| Heat cell / legend fill | RGB lerp `#AFC6FF` → `#3F64AE` | RGB lerp `#DCE6F8` → `#578AEF` | Continuous intensity: Free (0) → Used (1); `intensity = (Read+Write)/viewMax` |
| `--pr-heat-hi` | `#3F64AE` | `#578AEF` | Used / high end of heat fill; diagram hover (35%) / selected (45%) unit tint |
| `--pr-heat-lo` | `#AFC6FF` | `#DCE6F8` | Free / low end of heat fill; selected unit box hairline stroke on the diagram |
| `--pr-heat-board` | `#384764` | `#8AA9E9` | the board the grid's gaps cut into (the lattice between cells) |
| `--pr-heat-frame` | `rgba(255,255,255,0.3)` | `rgba(0,0,0,0.2)` | the grid's `2px` outer border |
| tab indicator | `--pr-text` | `--pr-text` | the active tab's short bar under its label |

`--pr-heat-*` live in [`tokens.css`](../../src/ui/tokens.css) and flip under `.pr-root[data-theme='light']`. Canvas fills use the same pair via [`heatColors.ts`](../../src/ui/StatsAside/MemoryHeatmapPanel/heatColors.ts).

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
  --pr-color-icache-miss: #e7434a;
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
  --pr-aside-wash: linear-gradient(181.55deg, rgba(244, 132, 12, 0.1) -20.986%, rgba(199, 98, 7, 0) 81.41%);
  --pr-bg-panel: #262626;
  --pr-surface-raised: #363636;
  --pr-surface-hover: #424242;
  --pr-divider: #3a3a3a;
  --pr-aside-seam: #3a3a3a;
  --pr-lane-divider: #3a3a3a;
  --pr-tab-inactive: #b3b3b3;
  --pr-axis-tick: #313131;
  --pr-axis-tick-muted: #313131;
  --pr-axis-band-muted: #1b1b1b;
  --pr-axis-label: #c8c8c8;
  --pr-axis-label-muted: #666666;
  --pr-axis-base-label: #e0e0e0;
  --pr-axis-base-sep: #666666;
  --pr-asm-mnemonic: #7eceb2;
  --pr-asm-type: #a89ff9;
  --pr-asm-register: #67afff;
  --pr-asm-number: #36c18d;
  --pr-asm-operand: #dfdfdf;
  --pr-asm-punct: #777777;
  --pr-field-match-ink: #688aec;
}
```

## Rules

1. Same `colorKey` must match across PIPE aside bars, overview series, and swimlane **event** fills when category is known.
2. **Gutter utilization bars** use threshold fills only (`--pr-util-fill-low` / `--pr-util-fill-high`) — not `colorKey` / pipe category hues. Dark: util &lt; 0.5 → `rgba(231,67,74,0.4)`, util ≥ 0.5 → `rgba(255,255,255,0.08)` on track `#2A2A2A` / hatch `#3A3A3A` (reads ~`#763437` / `#3D3D3D`). Light (1230): same red low-fill; high-fill `rgba(0,0,0,0.08)` on track `#F2F2F2` / hatch `#E8E8E8` (reads ~`#EBAAAD` / `#DADADA`). Track radius `4px`. Midline dash at 50%: `--pr-util-midline` (dark white 10%, light black 10%). Lane name / util-% inks: `--pr-gutter-name` / `--pr-gutter-util-pct` (`#B0B0B0` dark; `#191919` / `#777777` light).
3. Unknown swimlane category → neutral gray (`#606060`), not a random hue.
4. **Axis muting is a band, not a tick color.** Ticks are `--pr-axis-tick` everywhere; the region outside the overview brush window is painted `--pr-axis-band-muted` behind them. `--pr-axis-tick-muted` therefore resolves to the same value as `--pr-axis-tick` by default and exists only as a host override hook.
5. **`--pr-surface-raised`** is the fill for chrome floating above a panel: event tooltip, OP selector menu, display-control popover. Use the token rather than repeating `#363636`. Hover/active-item fill on that chrome uses **`--pr-surface-hover`** (`#424242`), never `--pr-divider` (a separator token). Teleport floating chrome into `.pr-root` (`resolvePrRootPortal`) so light `[data-theme='light']` tokens inherit — do not leave tips on bare `body` where only `:root` dark vars apply.
6. **Event states are derived, never palette entries.** One base colour per lane; `eventFill()` offsets it in OKLCH — `hover` and `selected` both `L+0.33`, with `selected` also `C×1.05` — and selection keeps the 2px white ring over the result. Hardcoding a second hue per lane is what produced the AC-08 defect, where hover and selection read as one state. Label colour follows from the fill (`L > 0.6` → dark), so it never needs picking either; both lifts cross that threshold, so labels invert under the pointer. A hovered block is exempt from the selection dim so that dark text on a light fill is not washed to mud.
7. Changing tokens requires updating this file and visual fixtures in the same PR.

## Related

- [UI_OVERVIEW.md](UI_OVERVIEW.md)
- [VIEW_DATA_REQUIREMENTS.md](../formats/VIEW_DATA_REQUIREMENTS.md)
- [COMPONENTS.md](../architecture/COMPONENTS.md) — `PipeOccupancyItem.colorKey`
