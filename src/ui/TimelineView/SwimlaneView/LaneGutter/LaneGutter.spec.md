# LaneGutter

| spec-id-prefix |
|----------------|
| PR-GUTTER-*    |

Left-side vertical gutter showing Card / nested lane hierarchy, lane names, and metric-driven util bars. Scroll-synced with the swimlane canvas so lane labels align with event rows.

**Deferred ([UI-47](../../../../../docs/context/questions/deferred.md)):** the sketch mid-row bar-chart / **统计** control between lane title and util bar is **out of this iteration** — do not ship click behavior or tooltip.

Crops: [`visual/expanders.png`](./visual/expanders.png), [`visual/expander-detail.png`](./visual/expander-detail.png), [`visual/gutter-util.png`](./visual/gutter-util.png), [`visual/util-bars.png`](./visual/util-bars.png), [`visual/util-midline.png`](./visual/util-midline.png), [`visual/util-midline-detail.png`](./visual/util-midline-detail.png), [`visual/pin-lanes.png`](./visual/pin-lanes.png), [`visual/pin-icon-detail.png`](./visual/pin-icon-detail.png), [`visual/pin-hover-tooltip.png`](./visual/pin-hover-tooltip.png) — provenance in [`visual/provenance.yaml`](./visual/provenance.yaml).

## Inputs

**groups** is an array of Card groups `{ id, name, lanes }` where each lane is a recursive node `{ id, name, color, bar?, utilization?, children?, categoryKey? }`.

- **Root** (`SwimProcess`: Onboard / Simulator after UI-71 nest, or a flat Card) → group header only.
- **Nested folder** (`children` non-empty) → lane-style row with chevron + util bar; no canvas events.
- **Leaf** (no children) → lane row; util bar optional.
- **`categoryKey`** (`comm` \| `compute` \| `hbm`) — when set, gutter shows the localized label (`t(lane*)`) instead of raw `name`.

**bar** (`GutterBarDisplay`) carries `{ barWidth, label, thresholdColor? }` from the parent for the active gutter metric (see [gutter-metrics.spec.md](../../../../specs/core/gutter-metrics.spec.md)). When **bar** is absent but **utilization** (0..1) is set, render legacy pipe-ratio mode (`barWidth = utilization × 100`, label = rounded `%`, `thresholdColor = true`). Parent builds this from `SwimlaneModel`, assigning colors via `colorVarForLaneName`. Flat CTEF (no `children`) still works as Card → leaf lanes.
**collapsedIds** (optional `string[]`) — ids of Cards or nested folders whose **descendants** are hidden (the collapsed node row itself stays visible for nested folders; collapsing a Card hides all its lanes). Parent owns collapse; the canvas paints the full tree and applies the same ids as paint-only folds.

**pinnedLaneIds** (optional `string[]`, read-only) — ids of **leaf** lanes currently pinned. Parent owns pin order; gutter uses this to render filled vs outline pushpin state on originals. Pinned duplicates render in `SwimlaneView`'s sticky strip (see [`SwimlaneView.spec.md`](../SwimlaneView.spec.md)).

## Outputs

**scroll** fires when the user scrolls the gutter. The parent reads the gutter's `scrollTop` and propagates it as `scrollY` to the swimlane canvas. The element is exposed via `defineExpose` for imperative scroll sync in the reverse direction.

**toggle-group** fires with a **folder** node `id` when the user clicks a folder row. **Card** expand/collapse is emitted by `SwimlaneView` Card strips (not this gutter). Parent toggles that id in `collapsedIds`.

**pin-lane** fires with a **leaf** lane `id` when the user clicks an unpinned pushpin. **unpin-lane** fires with the same shape when the user clicks a pinned pushpin on an original row. Parent updates `pinnedLaneIds` immutably (see [`view-state.spec.md`](../../../../../specs/core/view-state.spec.md)).

## Behavior

### Hierarchy + expanders

| Element | Visual (normative) |
|---------|-------------------|
| Card chrome | Owned by `SwimlaneView` full-width strips: caret `--pr-chevron`, label `14px` / `700` / `22px` / `--pr-card-header-text`, fill `--pr-card-header-fill` (dark `#2a2a2a`, light `#ffffff`), row `40px`. Gutter contributes only a transparent **40px spacer**. |
| Nested folder chevron | Open-angle stroke caret on lane-style rows that have `children`. Expanded = **down**; collapsed = **right**. Color `--pr-chevron` (`#a8a8a8` dark / `#777777` light). Layout box `10×10`, stroke ~1.2px. |
| Leaf chevron | **Omitted**. |
| Lane / folder label | `11px` / weight `400` / `--pr-gutter-name` (`#b0b0b0` dark, `#191919` light); row height `22px` (`LANE_HEIGHT`); truncated with ellipsis. |
| Indent | Depth 0 under Card: pad-left `24px` (= group pad `8` + chev `10` + gap `6`). Each nested level adds `14px`. |
| Separators | Each Card spacer and lane/folder paints a `1px` `--pr-lane-divider` top and bottom (dark `#3a3a3a`, light `rgba(0,0,0,0.04)`). Adjacent rows stack those edges into a 2px seam. |
| Gutter surface | Lane rows `#1f1f1f` dark / `#f3f3f3` light (`--pr-bg-deep` / `--pr-lane-fill`). The gutter keeps its `1px solid --pr-border-gutter` right edge. |

Clicking a **folder** lane toggles expand/collapse (`aria-expanded`). Card toggle is on the SwimlaneView strip. Collapse hides descendants; parent syncs canvas row heights.

### Util bars (metric-driven)

Each lane **and folder** row optionally shows a util bar whose **width** and **label** come from **bar** (or legacy **utilization**). Parent selects metric via Card-header dropdown ([SwimlaneView.spec.md](../SwimlaneView.spec.md)). See **Visual** below.

#### Label formats per metric

Normative computation for **时钟周期**: [gutter-metrics.spec.md](../../../../specs/core/gutter-metrics.spec.md) § **clockCycle formula** (absolute `*_total_cycles` → bare cycle label; **barWidth** = shared event coverage on **interval** lanes).

| Metric | `bar.label` (thick bars) | `barWidth` | Fill color |
|--------|--------------------------|------------|------------|
| 利用率 (utilization) | `NN%` | Interval lanes: event coverage % (0–100). Ratio CounterTracks: time-weighted mean % ([DATA-59](../../../../../docs/context/decisions/DATA.md)) | Red when &lt; 50%; gray when ≥ 50% |
| 时钟周期 (clockCycle) | Bare absolute cycle count (no `µs` / unit suffix) | **Same** as interval utilization (event coverage) | Same as utilization (`thresholdColor`) |
| Legacy pipe ratio | `NN%` | `utilization × 100` | true |

**Thin bars** (pipe leaves) show fill width only; **omit in-track text** for all metrics — value appears in a hover tooltip on the **util column** (full lane height hit target; title excluded) (**PR-GUTTER-016**). **Thick bars** show **label** inside track, right-aligned.

### Pin (leaf lanes only)

Pushpin control on **leaf** rows only — not on nested folders or Card spacers. Click toggles pin state via `pin-lane` / `unpin-lane`. Duplicates render in the sticky pinned strip owned by `SwimlaneView`; originals stay in tree order below.

| Element | Visual (normative) |
|---------|-------------------|
| Pin control | Absolute at gutter **left edge** (`left ≈ 6px`); **not** depth-indented. Layout box **16×16** |
| Visibility | **Pinned:** always visible (filled). **Unpinned:** hover only — leaf gutter row, or pin `:focus-visible` (not events-chart hover) |
| Unpinned (lane hover) | **Outline** pushpin; stroke `--pr-chevron` (`#a8a8a8` dark / `#777777` light) |
| Pinned / pin hover | **Solid fill** accent blue `#4a90e2` (match toolbar measure-active) |
| Tooltip | Localized **置顶** / **Pin to top** (`t('pin')`) on hover/focus over pushpin; teleported to `body` (fixed, above the pin) so row culling cannot clip it; EventTooltip chrome — `--pr-surface-raised` (`#363636` dark / `#FFFFFF` light), `1px solid --pr-tip-border`, `0 0 16px rgba(0,0,0,0.2)`, radius `8px` |
| Row hover | Full gutter row highlight `--pr-surface-raised` (`#363636` dark / `#FFFFFF` light) when pointer over the leaf **or folder** gutter row **or** that row’s events-chart band (`hoveredLaneId`), and the label uses `--pr-gutter-name-hover` (`#FFFFFF` dark / `#191919` light). Gutter `pointerenter`/`pointerleave` emit `lane-hover` so the canvas paints the track half to match (`setHoveredLane`). Canvas band hover does **not** reveal the unpinned pushpin |
| Accessibility | Focusable `button`; `aria-label` **置顶**; pinned state reflected in `aria-pressed` |

**Indent:** leaf and folder pad-left stay **`24px + depth×14px`** (pin does not add a column). Pin sits in the left margin to the left of chevrons/names at every depth.

## Visual

### Util bars (`visual/gutter-util.png`, `visual/util-bars.png`, `visual/util-midline.png`, `visual/util-midline-detail.png`)

| Token | Value |
|-------|--------|
| Track width | `110px` (fixed column) |
| Thick height | `16px` — folders and depth-0 leaves (`通信`, `储存HBM`, `计算`, `CoreN.*`) |
| Thin height | `8px` — pipe leaves under Core (`ALL`, `SCALAR`, `MTE*`, …) |
| Shape | Rounded rect, radius by bar height: **4px** on the 16px thick bar, **2px** on the 8px thin one. Never a full capsule / `height/2` — 4px on an 8px bar rounds the ends into a stadium |
| Track / unfilled | Gray **diagonal hatch** — repeating `-45deg` stripes `--pr-util-hatch` on `--pr-util-track` (dark `#3a3a3a`/`#2a2a2a`; light `#e8e8e8`/`#f2f2f2`) |
| Value fill | **Both metrics:** util &lt; 0.5 → `--pr-util-fill-low`; util ≥ 0.5 → `--pr-util-fill-high` — high at exactly 50% (`thresholdColor`). Never pipe/category `lane.color`. Dark: red `0.4` / white `0.08`; light: red `0.4` / black `0.08` (1230). Composited over opaque `--pr-util-track` so the hatch stops at the filled edge |
| Midline | `1px dashed var(--pr-util-midline)` at `left: 50%` for **both** metrics; above fill, under text; omit on empty slots |
| Bar text | **Thick bars only**, inside track, right-aligned, `padding-right: 6px`. **Thin bars omit text** |
| Text font | 10px, weight 600, tabular-nums, `--pr-gutter-util-pct` (`#b0b0b0` dark, `#777777` light) |
| Layout | `grid-template-columns: minmax(0,1fr) 110px` (name + util) |

**Do not** place `%` to the left of the bar. Flat CTEF (all depth-0 leaves) uses thick bars only.

### Expanders (`visual/expanders.png`, `visual/expander-detail.png`)

| Token | Value |
|-------|--------|
| Icon style | **Open-angle** stroke chevron (CSS borders), not filled `▾`/`▸` |
| Expanded | Down-pointing caret (`v`), color `--pr-chevron` (`#a8a8a8` dark / `#777777` light) |
| Collapsed | Right-pointing caret |
| Nested folders | Chevron on lane-style rows with children |
| Leaf lanes | No expander chevron |
| Interaction | Folder row click → `toggle-group`. **Card** expand/collapse is owned by `SwimlaneView` Card strips (not the gutter spacer). |

### Pin pushpin (`visual/pin-lanes.png`, `visual/pin-icon-detail.png`, `visual/pin-hover-tooltip.png`)

Source: `v930/hardware-more-detail` (Core2.Cube expanded gutter). See [`visual/provenance.yaml`](./visual/provenance.yaml).

| Token | Value |
|-------|--------|
| Icon | PyPTO / DevUI pushpin thumbtack (`src/ui/icons/pushpin.svg` outline, `pushpin-fill.svg` solid) |
| Layout box | `16×16` (PyPTO DevUI pushpin native size) |
| Position | Flush **left** of gutter row (absolute); same x at every nest depth |
| Visibility | Unpinned: only while leaf gutter row hovered (or pin focused). **Pinned: always visible** (original + sticky strip) |
| Unpinned | Outline stroke `--pr-chevron` (`#a8a8a8` dark / `#777777` light) |
| Pinned / pin hover | Solid fill `#4a90e2` |
| Tooltip | **置顶** |
| Row hover | `--pr-surface-raised` on the full gutter leaf row; label `--pr-gutter-name-hover` (`#FFFFFF` dark / `#191919` light) |

## Acceptance Criteria

1. **PR-GUTTER-001** — Renders lane names for each group (including nested when expanded).
2. **PR-GUTTER-002** — Shows bar label **inside** the util track (right-aligned) on thick bars when **bar** or **utilization** is set.
3. **PR-GUTTER-003** — Nested folders show open-angle carets; leaf lanes have **no** chevron; folder click emits `toggle-group` with node id. Card expand UI lives on SwimlaneView strips (gutter Card is a spacer).
4. **PR-GUTTER-004** — When a Card id is in `collapsedIds`, child lanes are hidden. When a nested folder id is collapsed, its descendants are hidden but the folder row remains.
5. **PR-GUTTER-005** — Nested indent increases with depth; only the root `SwimProcess` uses group-header spacer chrome.
6. **PR-GUTTER-006** — **Both metrics** (`thresholdColor`): `--pr-util-fill-low` when `barWidth` &lt; 50 and `--pr-util-fill-high` when ≥ 50; never pipe-category colors. Thick class on folders/depth-0; thin on deeper leaves. Thin bars omit the in-track label (value via hover tooltip — **PR-GUTTER-016**). The fill sits on an opaque `--pr-util-track` base (solid, unhatched); thin radius 2px / thick 4px.
7. **PR-GUTTER-007** — Filled util tracks show a vertical `1px dashed var(--pr-util-midline)` midline at **50%** for both utilization and clockCycle (shared event-coverage bars); empty util slots do not.
8. **PR-GUTTER-008** — Card row is a non-interactive 40px spacer (`data-testid` `gutter-group-*`); no Card toggle button in the gutter.
9. **PR-GUTTER-009** — When **bar** is set, width and label follow active metric format; **utilization** alone keeps legacy `%` behavior.
10. **PR-GUTTER-010** — Leaf rows include a pushpin control (DOM); folder/Card rows omit pin. Unpinned pin hidden until leaf gutter hover (or focus); **pinned pin always visible**. Does **not** appear from events-chart hover.
11. **PR-GUTTER-011** — Unpinned outline `--pr-chevron` on lane hover; pinned/pin-hover solid `#4a90e2`. Pin stays flush-left (not depth-indented).
12. **PR-GUTTER-012** — Pushpin hover/focus shows localized pin tooltip (`置顶` / `Pin to top`).
13. **PR-GUTTER-013** — Click unpinned pin emits `pin-lane`; pinned emits `unpin-lane`.
14. **PR-GUTTER-014** — When `categoryKey` is set, gutter labels follow `locale` (`通信`/`Comm`, `计算`/`Compute`, `储存HBM`/`HBM storage`).
15. **PR-GUTTER-015** — A hovered lane row (gutter pointer, folder or leaf, or inbound `hoveredLaneId`) fills `--pr-surface-raised` (`#363636` dark / `#FFFFFF` light) and paints the label `--pr-gutter-name-hover` (`#FFFFFF` dark / `#191919` light); gutter pointer emits `lane-hover` so the track paints to match; the pin tooltip carries EventTooltip chrome.
16. **PR-GUTTER-016** — Hovering **or focusing** the **thin util column** (`[data-testid=lane-util]`, `tabindex=0`) on a leaf lane shows the metric **label** after a **400ms** delay. The hit target is the full **lane height** in that column (top border to bottom border), not only the 8px painted bar — so pointers above/below the bar still open the tip. Tooltip uses EventTooltip / pin chrome, is teleported to `body`, and follows the cursor at **+12px / +12px** on pointer move (focus opens at the column center). Hovering the lane title, pin, or other gutter chrome does **not** show this tip. Thick bars keep the in-track label and do **not** show this tip. Leave / blur cancels a pending delay and hides the tip.
17. **PR-GUTTER-017** — While a Card/folder is animating (`collapseAnim`), its descendant rows sit inside a `.pr-gutter__collapse` wrapper whose inline `height` (`hiddenHeight × visible`) and `opacity` (`visible`) tween; `overflow: hidden` is applied only during the tween so the pin tooltip is not clipped at rest.
18. **PR-GUTTER-018** — A leaf with `rowCount` renders one title cell `rowCount × LANE_HEIGHT` (name + util + pin vertically centered) with a single bottom border — no per-sub-row gutter rows.
19. **PR-GUTTER-019** — A collapsed multi-series CounterTrack folder (`counterFolder` + id in `collapsedIds`) uses **`COUNTER_LANE_HEIGHT` (26px)** on the folder row (inline height / flex-basis / min-height), matching canvas fold `keepExtra`. Expanded memory counter folders stay **`LANE_HEIGHT` (22px)**. A Sub-Core unit folder (`counterFolderPersistent`) stays **26px** while expanded.
20. **PR-GUTTER-020** — When the parent passes a positive **viewportHeight** and there are more than 16 Card groups, the gutter mounts only groups whose band intersects the viewport plus 240px overscan; off-screen runs collapse to height spacers so `scrollHeight` stays honest. Spacer math uses the same row heights as the mounted gutter: counter leaves and collapsed counter folders are `COUNTER_LANE_HEIGHT` (26px), not `rowCount * LANE_HEIGHT`. A Card group that holds keyboard focus stays mounted when its band leaves that window (same idea as card-strip focus). With no viewport (or ≤16 groups) every group stays mounted.
21. **PR-GUTTER-021** — Lane rows and Card spacers set `content-visibility: auto` with `contain-intrinsic-size` equal to their real row height. The pin tooltip is teleported to `body` so that paint containment does not clip it. Collapse wrappers are not culled.
22. **PR-GUTTER-022** — An in-flight collapse tween resizes the windowed Card band.
23. **PR-GUTTER-023** — Lane rows and Card spacers use `1px` `--pr-lane-divider` top and bottom rules (light `rgba(0,0,0,0.04)`); adjacent rows stack to a 2px seam.

## Edge Cases

| State | Behavior |
|---|---|
| Empty groups array | Empty gutter |
| Groups with zero lanes | Card spacer rendered, no lane rows |
| Standalone CTEF (no pipe data) | All lanes show empty util slot (no label) |
| Absolute CounterTrack leaf (queue / bytes) | Empty util slot — no bar ([DATA-59](../../../../../docs/context/decisions/DATA.md) / [UI-62](../../../../../docs/context/decisions/UI.md)) |
| Ratio CounterTrack leaf | Util bar = time-weighted mean `%` over model span |
| Metric switch on Card | Parent recomputes **bar** on lanes under that Card only |
| Flat CTEF (no `children`) | Card → leaf lanes only (MVP-compatible) |
| Very long thread names | CSS text-overflow truncation |
| Scroll position mismatch | Bidirectional sync corrects |
| Pin leaf inside collapsed folder | Original pin control hidden while ancestor collapsed; **pinned strip duplicate stays** (id remains in **pinnedLaneIds**) |
| Pin across Cards | Pushpin on any visible leaf regardless of Card/process ancestry |
| Duplicate pin click | Idempotent — no duplicate entries in `pinnedLaneIds` |
| Events chart hover | Matching gutter leaf/folder gets `--pr-surface-raised` and `--pr-gutter-name-hover` via `hoveredLaneId`; unpinned pushpin stays hidden. The canvas paints `--pr-lane-hover` (`#363636` dark / `#FFFFFF` light) across the track half of that row (`setHoveredLane`, behind events) |
| Gutter header hover | Leaf or folder gutter `pointerenter` emits `lane-hover` with the row id; `pointerleave` emits `null` — parent drives both canvases’ track highlight |

## Design sketches

- [expanders](./visual/expanders.png) — from `v930/entry`
- [expander-detail](./visual/expander-detail.png) — from `v930/entry`
- [gutter-util](./visual/gutter-util.png) — from `v930/entry`
- [util-bars](./visual/util-bars.png) — from `v930/entry`
- [util-midline](./visual/util-midline.png) — from `v930/entry`
- [util-midline-detail](./visual/util-midline-detail.png) — from `v930/entry`
- [pin-lanes](./visual/pin-lanes.png) — from `v930/hardware-more-detail`
- [pin-icon-detail](./visual/pin-icon-detail.png) — from `v930/hardware-more-detail`
- [pin-hover-tooltip](./visual/pin-hover-tooltip.png) — from `v930/hardware-more-detail`
- [hardware-more-detail](../../../../../docs/ui/source/930/ReportStatisticsMoreHardwareInfo/screenshot.png) — full frame (Core2.Cube expanded)

## Dependencies

[gutter-metrics.spec.md](../../../../specs/core/gutter-metrics.spec.md), [SwimlaneView.spec.md](../SwimlaneView.spec.md).

## Changelog
- **2026-12-21** — Lane / Card-spacer rows paint `--pr-lane-divider` on both top and bottom so adjacent rows stack to a 2px seam; light stays `rgba(0,0,0,0.04)` (`PR-GUTTER-023`). Hover fill / label use `--pr-surface-raised` / `--pr-gutter-name-hover` (light `#FFFFFF` / `#191919`) (`PR-GUTTER-015`).
- **2026-11-25** — An in-flight collapse tween resizes windowed Card bands so spacers stay aligned with the canvas (`PR-GUTTER-022`).
- **2026-11-25** — Gutter window spacers use counter row height so off-screen Cards stay aligned with the canvas (`PR-GUTTER-020`).
- **2026-11-25** — DATA-59: utilization `barWidth` is event coverage on interval lanes and the time-weighted mean on ratio CounterTracks.
- **2026-11-24** — Window Card groups to the viewport plus overscan when there are more than 16 groups (`PR-GUTTER-020`). Off-screen gutter rows use `content-visibility: auto` (`PR-GUTTER-021`).
- **2026-09-10** — PR-GUTTER-016: thin util tip also opens on keyboard focus (`tabindex=0`); pointer hit target remains full lane height.
- **2026-09-10** — PR-GUTTER-016: thin util value tip hit target is full lane height in the util column (not only the 8px bar paint); title/pin still excluded.
- **2026-09-08** — Multi-row leaf renders one tall title cell `rowCount × LANE_HEIGHT` (`PR-GUTTER-018`).
- **2026-09-07** — Whole-lane hover (AC-07): gutter leaf/folder `pointerenter`/`pointerleave` emit `lane-hover` so the track paints `#363636` with the header; folders participate in both directions.
- **2026-09-07** — Renumber collapse-wrapper AC to `PR-GUTTER-017` (open #45 claims `PR-GUTTER-016` for the thin util value tooltip).
- **2026-09-03** — PR-GUTTER-017: descendant rows wrapped in `.pr-gutter__collapse` so the collapse tween animates inline height + opacity; overflow hidden only while animating.
- **2026-09-02** — Thin util value tip: full-lane hit target, 400ms delay, cursor-follow (+12/+12) (`PR-GUTTER-016`).
- **2026-09-01** — PR-GUTTER-015: row hover moves `#252525` → `--pr-surface-raised` (`#363636`) and lifts the label to `#fff`. Both UCD crops (AC-07, AC-19) measure `#363636`, and AC-19 calls out the label change the pin slice did not implement. The pin tooltip's chrome was specified as "EventTooltip chrome: `#2a2a2a` / `#555`", which AC-09 moved out from under it; it now names the raised-surface values directly. (Numbered 015 so master's `categoryKey` keeps `PR-GUTTER-014`.)
- **2026-09-01** — Card strip 40px with `14px` / `700` / `22px` / `#e6e6e6` label (AC-17); gutter spacer and `LANE_GROUP_HEADER_HEIGHT` follow.
- **2026-09-01** — `categoryKey` localizes card category labels (`PR-GUTTER-014`); see [LOCALIZATION.md](../../../../../docs/ui/LOCALIZATION.md).
- **2026-08-31** — Events-chart leaf hover highlights matching gutter row `#252525` via `hoveredLaneId`; unpinned pushpin still gutter-only.
- **2026-08-28** — Unpinned pushpin: gutter hover only (not events-chart). Row highlight later restored for chart→header hint.
- **2026-08-28** — Pin glyph: PyPTO/DevUI `pushpin` / `pushpin-fill` SVG assets under `src/ui/icons/`.
- **2026-08-28** — Pinned pushpin stays visible on original + sticky strip; unpinned remains hover-only.
- **2026-08-28** — Pin hover-only, flush-left (no depth indent); row `#252525` on gutter hover; leaf indent unchanged (`24 + depth×14`).
- **2026-08-27** — Renumber pin ACs to `PR-GUTTER-010`…`013` (reserve `009` for #45 gutter-metrics).
- **2026-08-27** — Pin pushpin on leaf rows; crops + visual tokens from `v930/hardware-more-detail` (`PR-GUTTER-010`…`013`). Tests deferred until implementation.
- **2026-09-01** — Util bars: thin (8px) radius drops to 2px, thick (16px) keeps 4px; the fill composites over an opaque `--pr-util-track` so it reads solid and the hatch ends at the filled edge instead of running through it.
- **2026-08-27** — Metric-aware **bar** payload; per-metric labels and coloring; PR-GUTTER-009.
- **2026-08-21** — Util bars: 50% dashed midline (`PR-GUTTER-007`); tight midline crops. Card spacer renumbered to `PR-GUTTER-008`.
- **2026-08-13** — Card chrome moved to SwimlaneView full-width strips; gutter Card is spacer.
- **2026-08-11** — Util bars: thick/thin by depth; red/gray threshold fills only.
- **2026-08-11** — Nested Card → category → Core → pipe; Card-only group header; folder lane-rows with util.
- **2026-08-07** — Util bars inside track; open-angle carets.
