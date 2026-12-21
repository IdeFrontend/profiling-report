# RooflinePanel

| spec-id-prefix |
|----------------|
| PR-ROOF-*      |

Log-log roofline bottleneck chart (npu-compute §11.8). `StatsAside` mounts it when the `roofline` capability is present (adapter-derived when points exist, or host-passed). The panel itself takes no flag; the gate lives in its parent. The Speed Of Light card is a separate section (`SpeedOfLightPanel`) and is **not** part of this panel (DATA-65 / issue #384).

## Inputs

**Data SSOT:** [docs/views/roofline.md](../../../../docs/views/roofline.md), [DATA-37](../../../../docs/context/decisions/DATA.md#data-37).

**model** is a `RooflineViewModel` (`points`, `mixLabels`, `series`). Optional **locale** for the svg `aria-label` / legend text (the visible section title lives in `StatsAside`'s section head, not here).

## Behavior

Renders a log-log SVG: X = Ops/Byte, Y = TOps/s. Draws per-series theoretical roofs (`min(peakCompute, peakBW_GBs * intensity / 1000)`), measured points as circles (off the roofs), filled rounded-square knees on each ridge, and op-mix labels. Hover on a **point** or **knee** opens a teleported floating tooltip (EventTooltip / StatsAside card-tip chrome). Clicking a measured point or a ridge square pins that tip so it stays open, and the pinned tip can copy its lines (**PR-ROOF-016**). Hovering a different marker opens that marker's tip as well; the pinned tip stays until the pointer leaves the hovered marker. Legend ↔ roof/knee hover is bidirectional (shared series emphasis). Each legend **chart title** independently toggles that series' roof (knee + wash share) **and** measured points mapped via `seriesId`; **AIV：** / **AIC：** heads (fullwidth colon) toggle all series in the group (any on → all off; all off → all on). The head stays on while at least one child series is on. Points with no matching series stay drawn. Parent hides the panel when there are no points — empty `points` renders an empty root (no chart chrome).


Emulate packs may pass many dtype×bandwidth series ([DATA-57a](../../../../docs/context/decisions/interim/DATA.md#data-57a)), including `aic-tf32-hf32` and dashed secondary bandwidth roofs; legend scrolls horizontally when dense (`overflow-y: hidden` so a vertical bar never appears). When the legend overflows, vertical wheel over the legend maps to horizontal scroll.

## Acceptance Criteria

1. **PR-ROOF-001** — Renders chart with at least one measured point, a roof path, and a **filled rounded-square** knee per series. Sketch rule (`report-stats-duration-source`): **circles** for measured points off the roofs; **filled rounded squares** (`8×8`, `rx=2`, legend-matched, series-color fill) for ridge knees on the lines. Hollow measured points fill `--pr-bg-panel`.
2. **PR-ROOF-001b** — Raised chart card includes under-roof `#3078f0` gradient wash.
3. **PR-ROOF-002** — Shows mix labels when present.
4. **PR-ROOF-002b** — Sketch-calibrated layout via `rooflineLayout.ts`: chart **440×303** @ **480px** aside; scaled `PAD.l` **47**; **op-mix and TOps/s share one alphabetic baseline** at `y = PAD.t − TOPS_GAP` (just above the plot). **Do not** place mix inside the plot (`PAD.t + inset` / former `MIX_TOP_INSET`) — that placement is rejected. **TOps/s** start-anchored at SVG `x=0` (same vertical line as aside title / AIV / AIC); **Ops/Byte** grid-aligned; markers not clipped; SVG display width tracks the card (`width: 100%`).
5. **PR-ROOF-003** — Empty points → no chart SVG.
6. **PR-ROOF-004** — Hover point opens a **teleported** floating tooltip (`position: fixed`, EventTooltip / `pr-stat-tip` chrome) beside the pointer with the point label plus intensity (`Ops/Byte`) and performance (`TOps/s`). The hovered circle grows from `r=4` to `r=5` while that tip is open (diameter 8→10, same step as CounterTrack active markers) and returns to `r=4` on dismiss. No in-card tip band under the SVG — the card does not shift on hover and x-tick / Ops/Byte labels stay visible. Preferred placement is below-right of the pointer (`left` / `top` = pointer + 12px). A flip (the max-width / wrapped-name box would leave the viewport) anchors that edge with `right` / `bottom` so the near edge stays 12px from the pointer — the estimate (`280×144`) decides the flip and does not set `left`. After the tip paints, a layout clamp pulls any remaining overflow inside the viewport pad so wrapped name / value labels are not cropped. Replacing the model keeps the tip on the current point with the same id. Leaving the point, scrolling `.pr-aside__body`, resizing the window, `pointercancel`, or a drill-in (`asideSurface` change) dismisses an unpinned tip (StatsAside card-tip contract). A selected point keeps its tip across leave and `pointercancel` (**PR-ROOF-016**). A model that drops the hovered id clears the tip and a later model that brings that id back does not resurrect it.
7. **PR-ROOF-005** — Interim host shape (root `peakComputeTops` / `peakBandwidthGBs`, no `series`) still draws a roof without throwing.
8. **PR-ROOF-006** — Legend at the top of the raised card (**no** in-card **Roofline** chart title — the section title is `StatsAside`'s section-head `h4`); shared CSS grid columns so the nth AIV / AIC swatches align; heads (`AIV：` / `AIC：`, fullwidth colon) `#b3b3b3` lighter than series labels `#999999` ([`1230/RooflineDisplayOptimization`](../../../../docs/ui/source/1230/RooflineDisplayOptimization/)). Horizontal overflow scrolls on a **wrapper** (`overflow-x: auto` + `overflow-y: hidden`); the grid itself does not own overflow. The grid reserves `padding-bottom: 8px`, equal to the webkit scrollbar. `scrollbar-width` is not set on that element (Chromium would drop the webkit bar); Firefox gets `scrollbar-width: thin` only under `@supports not selector(::-webkit-scrollbar)`. When `scrollWidth > clientWidth`, wheel over the legend maps `deltaY` (or `deltaX`) into `scrollLeft` and `preventDefault`s so the aside does not scroll instead.
9. **PR-ROOF-007** — Log domains are data-driven decade floors/ceils with **no** hard X/Y cap (including no `1e-3` / `1e-4` floor once samples exist); chip-scale peaks and ridges beyond the product crop (`100K` Ops/Byte / `1e5` TOps/s) still fit on-axis. When floor===ceil (lone power-of-ten), open **one decade** of span so SVG coordinates stay finite (**PR-ROOF-007b**).
10. **PR-ROOF-008** — Bidirectional series emphasis: hovering a legend item **or** that series' roof / knee thickens the matching roof (slope + plateau), dims the other roofs / knees, and lights the matching legend label; leaving clears the highlight. Roof hit-testing uses a transparent **12px** stroke (paint stays 2 / lit 3.5); knees keep an **8×8** paint square inside a **16×16** transparent hit pad. Hover does nothing while that series is hidden (**PR-ROOF-010**).
11. **PR-ROOF-009** — Hovering a ridge **knee** (not the roof stroke) opens the same teleported tip chrome with series `label`, ridge intensity `p_peak×1000/b_peak` (`Ops/Byte`), `peakComputeTops` (`TOps/s`), and `peakBandwidthGBs` (`GB/s`). The knee that owns the tip grows from **8×8** to **10×10** (still centered on the ridge) and returns to 8×8 on leave. Legend or roof emphasis does not change the paint size. Roof-path hover still emphasizes the series (**PR-ROOF-008**) without opening the tip.

12. **PR-ROOF-010** — Each legend chart title is a button that independently toggles that series on/off (roof, knee, under-roof wash contribution) **and** measured points whose `seriesId` maps to it. Group heads (`AIV：` / `AIC：`) toggle **all** series in that group: if any child is on, the click turns every child off; if all are off, the click turns every child on. The head's `aria-pressed` / `--off` state is **on** whenever at least one child series is on. Points with no / unmatched `seriesId` stay drawn. Log domains stay from **all** series + points — toggles do **not** rescale the axes. Every series may be off. Hidden titles, heads, and **swatches** use disabled gray `#666666` (`--off`; no strikethrough; swatch fill replaces the series color) per [`1230/RooflineDisplayOptimization`](../../../../docs/ui/source/1230/RooflineDisplayOptimization/); hover emphasis skips a hidden series. Series on-colors match that frame (`#8E81F4` / `#ED448A` / `#36C18D` / `#E7434A` / `#3979F9` / `#87C859` / `#F69E39`).

13. **PR-ROOF-016** — Clicking a measured point or a ridge square, or Enter/Space on the focused marker, pins its tooltip at that position (a repeated keydown does not toggle it, and Space is still cancelled so the page does not scroll). Enter or Space moves focus to the copy button; clearing the pin returns focus to that marker while focus is still inside the dialog. The tip stops following the pointer, and `mouseleave` / `pointercancel` do not dismiss it. The selected circle stays `r=5` and the selected square stays **10×10**, each with a `var(--pr-text)` stroke (white on dark / near-black on light), `role="button"`, `aria-pressed`, and its label. Clearing the selection removes that stroke; the click focus ring is not a selection border. Leaving the marker clears that pointer-focus flag so a later keyboard focus shows the accent ring. A selected square keeps that series' emphasis after the pointer leaves (matching roof and legend lit, other roofs and knees dim), the same as hovering the square; hovering another series replaces it until that hover ends. If that hovered series disappears, emphasis returns to the selected square, or clears when the pin is a point. Clicking the same marker again, Escape, or a click outside the tip and the marker clears the pin. Hiding the selected marker's group clears the pin and leaves a hover tip from a still-visible group. Clicking the other kind of marker moves the pin. Hovering a different circle or square opens that marker's tip beside the pinned one. When the preferred side would cover the pin, the hover tip moves to another side of that same marker; leaving it removes only the hover tip. Clicking that hovered marker pins the tip in that same place. Aside scroll, window resize, and a model replace that keeps the marker id re-place a pinned tip from the marker when it has a box; a hidden chart — including an ancestor with `display: none`, observed on the card so no scroll or resize event is required — or a hidden/dropped marker clears the pin. Unpinned hover tips still dismiss on leave, scroll, resize, and `pointercancel`. While the tip is pinned, it is a non-modal `role="dialog"` named with the marker label (the hover tip stays `role="tooltip"`). The marker's `aria-describedby` points at the dialog's text, not the copy button. Its background is translucent (`rgba(54, 54, 54, 0.72)`) so the chart shows through, and an upper-right copy button writes the tip's label and value lines to the clipboard. A copy that finishes after the pin moved, closed, or had its values replaced does not mark the new tip copied. The button label is **复制** / **Copy** and reads **已复制** / **Copied** after a successful write. Hover-only tips have no copy button.

## Visual

Normative crop: [`visual/roofline.png`](./visual/roofline.png) — [`visual/provenance.yaml`](./visual/provenance.yaml). Cross-check raised card + under-roof wash against [`v930/detail-strip-raised`](../../../../docs/ui/source/930/ClickFloatingBottomBar/screenshot.png). 内存单元 / 通路 / 搬运 tabs are **omitted** (DATA-37f).

| Token | Value |
|-------|--------|
| Title | **Not rendered by the panel** — `StatsAside`'s section-head `h4` (`14px` / `600` / `--pr-text`, `t('roofline')`: **Roofline 性能模型** / **Roofline performance model**, issue [#292](https://github.com/IdeFrontend/profiling-report/issues/292)) sits outside the raised card |
| Raised card | Uniform `--pr-bg-panel` (`#262626` dark / `#FFFFFF` light) for header + plot + tick gutters; `8px` radius; soft inset top highlight (no outer border) |
| Chart title | **Omitted** inside the card (section-head title only) |
| Plot well | `--pr-bg-panel` (same as card) |
| Insets | Card pad **8px 8px 6px**; legend, TOps/s, and SVG share the left edge |
| Legend | Top of raised card; scrollport wraps the grid (`overflow-x: auto` + `overflow-y: hidden`, webkit H-scrollbar **8px**; Firefox `scrollbar-width: thin` only when `::-webkit-scrollbar` is unsupported) so the classic bar cannot clip rows; wheel over an overflowing scrollport maps to `scrollLeft`; grid is `max-content + repeat(n, max-content)` with `padding-bottom: 8px` across AIV then AIC so nth swatches align; heads `#b3b3b3` (off `#666666` when no child is on), labels `#999999` (off `#666666`), `12px`; 8×8 swatches with **2px** radius (series color on, `#666666` off) + full series labels as buttons; title click toggles that series, head click toggles the whole group (**PR-ROOF-010** / [`1230/RooflineDisplayOptimization`](../../../../docs/ui/source/1230/RooflineDisplayOptimization/)); bidirectional series highlight with roofs/knees when that series is on (**PR-ROOF-008**) |
| Roof | Per-series stroke color (AIV/AIC legend palette); stroke **`2px`** (lit **`3.5px`** on series hover); **AIV** dashed / **AIC** solid on **both** slope and plateau (`4 3`). Dashed roofs use **butt** caps so the 3px gap stays open at 3.5px (round caps would close it). |
| Area wash | Vertical `#3078f0` under the topmost ridge: 16% → 10% @40% → 5% @75% → 0% at floor |
| Mix annotation | Two-tone on the **TOps/s** row (**same** alphabetic baseline `PAD.t − TOPS_GAP`, centered): names `--pr-text-muted`, percents `--pr-text`, `12px`; `label (percent.toFixed(6)%)`, comma-separated. **Locked:** must not sit inside the plot under the top grid |
| Axis / ticks | `#999999` `12px`; ticks as decimals; x ticks at `plotBottom + 16`; y ticks at tick line `+ 4`; **TOps/s** start-anchored at SVG `x=0` (alphabetic baseline `PAD.t − TOPS_GAP`); **Ops/Byte** start-anchored `4px` right of plot on bottom grid line |
| Chart SVG | Intrinsic **`440×303`** viewBox @ **480px** aside; CSS `width: 100%` |
| Plot inset | `PAD` `{ l: 47, r: 66, t: 28, b: 39 }` — sketch `{34,48,20,28}` scaled by `440/320`; plot frame has no stroke |
| Header→plot | Legend at card top; card→SVG **6px**; point hover tip is teleported (not an in-card band) |
| Point tip | Teleported `pr-tooltip` chrome: `--pr-surface-raised`, 12px radius, 8×10 pad, 12px/1.45, min 180 / max 280; bold label + Ops/Byte + TOps/s lines; below-right of the pointer by 12px. Flip (max box would leave the viewport; height estimate covers ~4 wrapped name lines plus knee’s three value lines) uses `right` / `bottom` so the near edge stays 12px from the pointer; after paint, clamp the far edge inside the viewport pad so labels are not cropped; unpinned dismiss on leave / aside scroll / resize / `pointercancel` / drill-in. A selected point keeps the tip (`pointer-events: auto`, `padding-right: 34px`, translucent `color-mix` of `--pr-surface-raised` at 72%, non-modal `role="dialog"`) with a 22px copy button at the upper right. A missing or rejected `clipboard.writeText` falls back to `execCommand('copy')` and shows Copied only when that succeeds and the pin is unchanged (**PR-ROOF-016**) |
| Knee tip | Same chrome (`data-tip-kind="knee"`): series label + ridge Ops/Byte + peak TOps/s + peak GB/s (**PR-ROOF-009**) |
| Grid | `#4a5568` (blue-grey; visible on the `--pr-bg-panel` well) |
| Markers | Measured points (off roofs) = filled/hollow **circles** (`r=4`, series color; `r=5` while that point's tip is open or the point is selected). Roof knees (on ridges) = **filled rounded squares** (`8×8` paint in a **16×16** hit pad, `rx=2`, interactive; **10×10** while that knee's tip is open or the knee is selected). Knees paint under points so a pad cannot steal point hover. Dimmed knees use **0.7** opacity (roofs **0.28**). Both marker kinds render **outside** plot clip |

## Dependencies

[view-models](../../../../specs/core/view-models.spec.md) (PR-VM-009), DATA-37a–f, [roofline](../../../../docs/views/roofline.md).

## Changelog
- **2026-12-21** — Light theme (#395): card / hollow points / tip use `--pr-bg-panel` / `--pr-surface-raised`.
- **2026-12-17** — The pinned tip copies through a textarea when `navigator.clipboard` is missing or rejects (PR-ROOF-016).
- **2026-12-17** — Hiding the chart through an ancestor clears the pinned tip without a scroll or resize event (PR-ROOF-016).
- **2026-12-17** — Enter or Space on a marker moves focus to the pinned tip's copy button, and clearing that pin returns focus to the marker (PR-ROOF-016).
- **2026-12-16** — Issue [#292](https://github.com/IdeFrontend/profiling-report/issues/292): section title `t('roofline')` is **Roofline 性能模型** / **Roofline performance model** (was 瓶颈分析 / bottleneck analysis).
- **2026-12-16** — Hiding the selected marker's group leaves a hover tip from another group (PR-ROOF-016).
- **2026-12-16** — Hiding the chart through an ancestor clears the pinned tip (PR-ROOF-016).
- **2026-12-16** — Removing a series hovered from its roof or legend clears that emphasis (PR-ROOF-016).
- **2026-12-16** — A copy that finishes after the pinned values change does not mark the new tip copied (PR-ROOF-016).
- **2026-12-16** — A repeated Space on a focused marker is cancelled so the page does not scroll (PR-ROOF-016).
- **2026-12-15** — A pinned tip is a non-modal dialog; the hover tip stays a tooltip (PR-ROOF-016).
- **2026-12-15** — A hovered knee that disappears drops its roof emphasis while a pin stays (PR-ROOF-016).
- **2026-12-15** — A copy that finishes after the pin changes does not mark the new pin copied (PR-ROOF-016).
- **2026-12-15** — A repeated Enter or Space on a focused marker does not toggle the pin (PR-ROOF-016).
- **2026-12-15** — Clicking the marker that owns the hover tip pins that tip in place (PR-ROOF-016).
- **2026-12-15** — A pinned tip uses a translucent background so the chart shows through (PR-ROOF-016).
- **2026-12-15** — A model replace that keeps the selected marker id re-places the pinned tip on that marker (PR-ROOF-016).
- **2026-12-15** — A selected marker's white stroke clears with the selection; the click focus ring is not that border (PR-ROOF-016).
- **2026-12-15** — A hover tip that would cover a pinned tip moves to another side of the hovered marker instead of dropping below the pin (PR-ROOF-016).
- **2026-12-15** — A selected ridge square keeps that series' roof emphasis after the pointer leaves (PR-ROOF-016).
- **2026-12-15** — A ridge square pins the same way as a measured point. Hovering a different marker opens a second tip; the pinned tip stays (PR-ROOF-016).
- **2026-12-15** — Clicking a measured point pins its tooltip (leave / pointercancel keep it; scroll and resize re-place it) and an upper-right copy button writes the label and values (issue #254 / PR-ROOF-016). The chart SVG is `role="group"` so those point buttons stay in the accessibility tree.
- **2026-12-11** — DATA-65 re-resolved for issue #384: the **Roofline | Throughput** tabs and the SOL card are removed from this panel. SOL lives in its own `SpeedOfLightPanel` section and is not derived from Roofline metrics.
- **2026-12-18** — Legend heads use fullwidth `AIV：` / `AIC：`; series palette matches `1230/RooflineDisplayOptimization` on-swatches (#423).
- **2026-12-18** — Legend on/off colors from `1230/RooflineDisplayOptimization` (`#b3b3b3` / `#999999` → `#666666` on text + swatch; no strikethrough).
- **2026-12-17** — Per-series legend title toggles + group heads that sync all children; head stays on while any child is on (#293 / #380 / PR-ROOF-010).
- **2026-12-03** — AIV/AIC legend heads independently toggle that group's roofs (issue #293 / PR-ROOF-010).
- **2026-12-03** — New SOL labels are localized for both product locales even where the 1130 mock shows English: zh-CN **吞吐量** tab, **光速（SOL）[%]** title, **Cube / Vector / 内存** rows; en keeps the mock wording. `Roofline` and the Cube/Vector unit names stay English in both (DATA-65).
- **2026-12-02** — DATA-65 **Roofline | Throughput** tabs and the **Speed Of Light (SOL) [%]** card: tabs are chrome outside the raised card, default Roofline, hidden when no SOL bar; both panels stay mounted with `v-show` so `aria-controls` stays valid. The Throughput tab paints Cube / Vector / Memory on a 0–100% axis with solid fill + a 4px/2px-2px hatched remainder, an integer percent label and one dashed 20/40/60/80 grid overlay, clamping the raw ratio only at display time. Bars are focusable; the teleported tip shows the always-on raw `SOL` percent plus the `pipe active / elapsed` or `achieved / peak` basis and dismisses on leave, blur, Escape, scroll, resize, pointercancel, tab switch, drill-in and report reset (`viewEpoch`); a block-scope model swap keeps the tab (PR-ROOF-015 / 015b / 011 / 012 / 013 / 014).
- **2026-11-30** — Tip flip height estimate raised to cover knee value lines + wrapped emulate names; after paint, clamp the far edge inside the viewport pad so tooltip labels are not cropped (PR-ROOF-004). Emulate point tip titles keep the full `FunctionName` (DATA-57a; no 45-char truncate).
- **2026-11-19** — Product review: the mix labels read through the panel's ONE two-decimal format (PR-STATS-060): `84.100000%` becomes `84.10%`.

- **2026-11-25** — A left/above tip flip anchors with `right` / `bottom` (12px from the pointer) instead of `left`/`top` minus the 280px estimate. The marker that owns the open tip grows 8→10px (circle `r` 4→5, knee 8×8→10×10).
- **2026-11-25** — Knee tip only (PR-ROOF-009); legend ↔ series highlight (PR-ROOF-008) with dimmed knees at 0.7; larger roof/knee hit pads; points paint above knee pads; aside scroll dismisses tip without clearing series emphasis; legend wheel → horizontal scroll (PR-ROOF-006).
- **2026-11-25** — Point hover uses a teleported floating tooltip (PR-ROOF-004) dismissed on leave / aside scroll / resize / `pointercancel` / drill-in, and a dropped point id does not resurrect when that id returns. Legend scroll moves to a wrapper (`overflow-y: hidden`) with `padding-bottom: 8px` and an 8px webkit bar (`scrollbar-width: thin` is Firefox-only) so the bar cannot clip the AIV/AIC rows.
- **2026-11-10** — The panel no longer renders its own `h4` title: `StatsAside`'s roofline section head owns the visible title (with the roofline cannbot group beside it). The svg `aria-label` keeps using `t('roofline')`.
- **2026-10-22** — Dashed AIV roofs use butt caps so the `4 3` gap stays open at the lit 3.5px stroke.
- **2026-10-22** — Roof stroke style: **AIV** dashed, **AIC** solid (slope + plateau).
- **2026-10-22** — **Locked (PR-ROOF-002b):** op-mix stays on the **TOps/s** row (shared alphabetic baseline above the plot). In-plot `MIX_TOP_INSET` placement is explicitly rejected — do not reintroduce in review loops.
- **2026-10-21** — Multi-series roof tokens: per-series stroke (not `#3078f0`), `2px` roofs, dashed slope+plateau, square knees; experimental legend→roof highlight (PR-ROOF-008).
- **2026-09-14** — Out of the current release: kept in code, hidden behind the opt-in `roofline` capability in `StatsAside` (no surface change to the panel itself).
- **2026-09-02** — Chart SVG uses `width: 100%` (viewBox stays **440×303**) so aside scroll never needs a horizontal bar.
- **2026-09-02** — Aside **480px** (Product); chart **440×303** from content well.
- **2026-09-01** — (superseded 2026-11-25) Hover tooltip was an in-card reserved tip slot under the SVG.
- **2026-09-01** — Fixed aside **468px** (v930 sketch); chart **428×294** scales from sketch **320×220** baseline.
- **2026-09-01** — Card head→plot `gap` 8px (+6 under GM/L2).
- **2026-08-31** — Mix labels anchored to plot top (`PAD.t + 10`), not mid-plot sketch band.
- **2026-08-31** — Sketch pixel pass: `PAD.l` 34; Ops/Byte 11.5% from right; frame stroke off.
- **2026-08-27** — TOps/s above top y-tick (left gutter), mirroring Ops/Byte on `100`.
- **2026-08-27** — Layout: tighter GM/L2→plot gap (`PAD.t` 14, card gap 2); Ops/Byte centered on `100` tick.
- **2026-08-27** — Whole raised card uniform `#262626` (header + plot + gutters); title outside on aside.
- **2026-08-27** — SVG/tick-gutter bg `#262626` (sketch grey around plot, not card `#161616`).
- **2026-08-27** — Pixel pass: outer well `#1a1a1a`, card `#161616`, mix two-tone (`#999` / `#fff`), Ops/Byte in axis gutter.
- **2026-08-27** — Labels: decimal ticks, Ops/Byte inside plot; card chrome `#1a1a1a` (sketch header mode).
- **2026-08-27** — Sketch pixel pass: GM/L2 header, roof vertex markers, mix `toFixed(6)`, softer ridge-anchored wash.
- **2026-08-26** — Re-tuned gradient (ridge-anchored alpha curve) + chart type sizes from detail-strip-raised samples; raised card `#161616`.
- **2026-08-26** — Raised chart card + under-roof accent gradient (detail-strip-raised / report-stats); roof accent `#3078f0`.
- **2026-08-13** — Crop token table; tabs remain omitted (DATA-37f).
- **2026-08-10** — Initial M2 interim panel.
