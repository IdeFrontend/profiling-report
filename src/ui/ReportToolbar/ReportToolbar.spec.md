# ReportToolbar

| spec-id-prefix |
|----------------|
| PR-TOOLBAR-*   |

Top toolbar with search, zoom controls, display-control popover (task display unit + dependency depth), measure (bars + Δt arrow) toggle, and aside panel toggle.

Crops: [`visual/search.png`](./visual/search.png), [`visual/zoom.png`](./visual/zoom.png), [`visual/actions.png`](./visual/actions.png), [`visual/measure-active.png`](./visual/measure-active.png), [`visual/display-control.png`](./visual/display-control.png), [`visual/op-selector.png`](./visual/op-selector.png), [`visual/op-selector-tabs.png`](./visual/op-selector-tabs.png), [`visual/op-selector-open.png`](./visual/op-selector-open.png), [`visual/timeline-trace-selector.png`](./visual/timeline-trace-selector.png) — provenance in [`visual/provenance.yaml`](./visual/provenance.yaml).

## Inputs

All inputs reflect current state owned by the parent: **searchQuery** drives the search input via v-model, **zoomPercent** fills the slider (log2-scaled integer: 0=fit / full span, 100=min window — same floor as Ctrl+wheel/`zoomAt`, not “1/100 of full”), **timeDisplayMode** (`'time' | 'cycles'`) selects the current display unit in the 显示控制 popover, **clockFreqMHz** (optional) shows the **CPU clocks** option when set, **dependencyDepth** sets hop count (default `1`, min `-1` = no hop cap, max `MAX_DEPENDENCY_DEPTH` = 100; walk is capped at 10 000 links per side), **asideVisible** and **asideAvailable** control toggle button state and visibility. Optional **locale** localizes button labels / `title` tooltips. Optional **title** shows in the toolbar header. Optional **measureMode** drives the caliper pressed state. Optional **operators** / **selectedOperatorId** drive the top-left OP selector (multi-operator packs only). Optional **timelineTraces** / **selectedTimelineTraceId** drive the 流水视图显示 radio selector (shown only when more than one §11.14 catalog embed is present). Optional **userGuideUrl** overrides the default guide URL opened by the trailing help button. Optional **baselines** (`Baseline[]`) feed the baseline control (对比基线); optional **recentBaselines** (`Baseline[]`) is the host report list; optional **comparing** swaps 基线对比 / **Compare baselines** for 取消对比 / **Cancel comparison**; optional **pickBaselineFile** is the host file dialog — when it is absent the baseline control is hidden entirely.

## Outputs

The toolbar emits user intent, not computed results. **zoom-in**, **zoom-out**, **zoom-to-fit** signal button clicks — the parent ProfilingReport computes the actual zoom. **update:zoomPercent** carries the slider value. **update:searchQuery** carries text input. **update:timeDisplayMode** carries the selected display mode (`'time'` or `'cycles'`). **update:dependencyDepth** carries the hop count. **update:asideVisible** toggles the panel. **update:measureMode** toggles measure mode. **update:selectedOperatorId** carries the chosen operator id from the OP selector. **update:selectedTimelineTraceId** carries the chosen §11.14 timeline kind. **open-user-guide** carries the guide URL from the trailing help button (toolbar also attempts `window.open`). **open-cannwork** carries the 打开CANNWork trigger click (R7). The host activates the CANNWork panel. **update:baselines** carries the checked set from the baseline picker (every checkbox toggle and 添加报告文件 / **Add report file**); **compare-baselines** carries the same list on 基线对比 / **Compare baselines**; **cancel-comparison** signals 取消对比 / **Cancel comparison**. The aside's Baseline dropdown is the only global selector — there are no per-row selection or + / − emits.

## Behavior

**Zoom controls.** Toolbar buttons signal intent — the parent computes zoom around the viewport center. Visually, zoom is a **compound pill**: magnifying-glass− · slider · magnifying-glass+ (not separate square ± buttons).

**Search.** Pill field with stroke magnifying-glass SVG (not unicode `⌕`).

**打开CANNWork (R7).** A pure-icon button (`data-testid="open-cannwork-trigger"`) sits **immediately left of the search field**, first control of the timeline toolbar strip — multi-colour `cannwork-analyse` glyph (same asset as the aside's idle 分析 button), localized `openCannwork` title / `aria-label`. Clicking only emits **open-cannwork**; the parent routes the intent (cooldown, host activation). Timeline tab only: the Source tab owns its own chrome, so the button — like search and zoom — is absent there.

**Aside toggle.** Visible only when `asideAvailable` is true. Square icon button with panel SVG.

**Display control.** Not an inline toolbar `<select>`. A **layers** icon button (`data-testid="toggle-display-control"`) opens a floating **显示控制** popover (`data-testid="display-control"`) with two fields. **任务显示单位** (`data-testid="time-display-mode"`, `update:timeDisplayMode`) is a `<select>` of **时间（自动）** (`'time'`) and — when `clockFreqMHz != null` — **CPU 时钟周期** (`'cycles'`), per [UI-40](../../../docs/context/decisions/UI.md) / [UI-45](../../../docs/context/decisions/UI.md); the clocks option hides when no OpBasicInfo freq is present. **任务连接层级** (`data-testid="dependency-depth"`, `update:dependencyDepth`) sets how many hops the swimlane dependency graph walks, `-1` for the whole chain, normalized through `normalizeDependencyDepth` so a cleared field yields the shared default rather than `NaN`; it commits on `change`, not per keystroke — a half-typed number must not rebuild the graph. Close via the **X**, a second press of the layers button, a pointerdown anywhere outside the wrap (trigger + panel), or **Escape**. In `'time'` mode wall-time units auto-scale from viewport span and overview axis density (no manual ms/µs/ns dropdown). Dependency *direction* is not here: it filters what the selected event shows, so it lives in the detail dock's [Relevent](../DetailPanel/DetailRelevant/DetailRelevant.spec.md) toolbar.

**Stepper.** The field carries its own ±1 buttons, inset at its right edge. Chrome's native spinner is not usable here — `appearance: none` does not remove it, it renders as a light-mode block on the dark field, and it takes no styling — so the pair is ours: two half-height buttons behind a hairline, in the same hover and active tints as the operator menu's rows. Both go through `normalizeDependencyDepth`, so a step cannot leave the range that typing cannot, and each disables on reaching its clamp (`MIN_DEPENDENCY_DEPTH` / `MAX_DEPENDENCY_DEPTH`) rather than silently no-opping. They are `aria-hidden` and out of the tab order on purpose: a number input already steps on ArrowUp / ArrowDown, so exposing them would announce a second copy of a control assistive tech can already reach. There is no press-and-hold repeat; the useful values are small and the rest is faster to type.

**Measure (M2).** A measure icon button between 流水视图显示 (when shown) / zoom-to-fit and display-control toggles measure mode. The button reflects the `measureMode` prop via `aria-pressed` and the `--on` class (shared with the other active action-icon states) and emits `update:measureMode` with the new boolean on click.

**Measure icon geometry (`visual/measure-active.png`).** Two vertical bars with a horizontal double-headed Δt arrow between them, supplied as the HDesign asset `icons/measure.svg`. The hand-drawn approximation this replaced is gone, and with it the constraints that policed it (open stroke chevrons, ~1px tip gap) — the asset is now the reference, not a set of rules for redrawing one.

**OP selector (multi-operator packs).** Rendered at the far left of the tab strip when `operators` has more than one entry, on both the Timeline and Source tabs (including compare mode). Sketch ([`visual/op-selector.png`](./visual/op-selector.png), [`visual/op-selector-open.png`](./visual/op-selector-open.png)): **text + thin chevron only** — no pill fill, no vertical divider. Trigger label shows the **selected operator** display name — the short OpName of that pack's first row, falling back to the archive stem (e.g. `add_custom` / `matmul_mock`), and appending ` (stem)` when two packs shorten to the same name; menu lists all operators. Chevron points down when closed, up when open. Selecting a menu item emits `update:selectedOperatorId` and closes the menu (re-selecting the active id does not emit). Keyboard: ArrowDown/Enter/Space open; Escape closes; ArrowUp/Down move; Enter/Space select. With zero or one operator, the tab strip shows no brand; the tabs start at the left edge.

**Timeline-trace selector (流水视图显示).** A **bars + focus-reticle** icon button (`pipeline-view` / `icons/pipeline-view.svg`, matching [`1130/pipeline-display-filter`](../../../docs/ui/source/1130/PipelineDisplayFilter/screenshot.png)) sits **immediately before measure** (`data-testid="timeline-trace-selector"`) and opens a radio menu of present §11.14 catalog embeds ([`visual/timeline-trace-selector.png`](./visual/timeline-trace-selector.png)). Shown only when `timelineTraces.length > 1`. Selecting a row emits `update:selectedTimelineTraceId` and closes (re-selecting the active id does not emit). Keyboard matches the OP menu: ArrowDown/Enter/Space open and focus the checked row; ArrowUp/Down move; Enter/Space select and return focus to the trigger; Escape closes, restores focus, and does not reach handlers outside the menu. Leaving the Timeline tab closes the menu and drops those document listeners. Dismiss also via outside pointerdown or a second press of the trigger. Unmatched kinds (e.g. `stat`) are omitted from the list.

**Secondary tabs ([UI-37](../../../docs/context/decisions/UI.md)).** **时间线** is always selectable. **源码** is in the strip only when `sourceTabEnabled` (real Source model); otherwise the control is absent. **详情** and **缓存** are not in the chrome.

**Zoom-to-fit.** Square icon button (fit/frame glyph), not a text label — accessible name via `aria-label` (i18n). Icon actions use the shared `.pr-icon-tip` CSS bubble (same reason as AC-20.2: native `title` waits ~1s).

**Shortcut help (PyPTO parity).** A **keyboard** glyph button sits **first** in the action-icon list — immediately after the zoom pill, before zoom-to-fit / measure / display-control / aside. It opens a floating **快捷键说明** popover (`data-testid="shortcut-help"`) mirroring PyPTO's `swimGraphShortCutKeyDescripiton` panel: **450px** card, **16px** radius; **鼠标操作** and **键盘操作** side-by-side (mouse: vertical movement = wheel glyph, single/box selection = left-click glyph; keyboard: zoom W|S and pan A|D as horizontal pairs); **组合操作** full-width below (scaling = wheel+Ctrl `/` single-finger; pan = left-click+Ctrl `/` double-finger; box select = left-click `/` box-select gesture; time measurement = left-click+Alt). Bindings render as PyPTO 24×24 multi-color SVG glyphs (`img[data-shortcut-icon]`) — not text `<kbd>` keycaps. Trackpad stand-ins (single-finger = pinch→ctrl-wheel zoom; double-finger = two-finger horizontal pan) match PyPTO's Combined rows. The panel is **teleported to `body`** with `position: fixed` (right-aligned under the trigger, clamped into the viewport) so toolbar `overflow-x: clip` cannot crop it. The panel closes via the X, a second press of the trigger, a pointerdown outside the wrap (trigger + panel), or **Escape** — the same dismiss contract as 显示控制. The shortcut action uses a distinct `keyboard` glyph; the `help` glyph is shared by the connection-level tip inside 显示控制 and the trailing user-guide action.

## Visual

Source band ~y=400–472 in [`source/930/EntryPoint/screenshot.png`](../../../docs/ui/source/930/EntryPoint/screenshot.png) (device px @ dump resolution). Control height **~28–29 px** CSS. Chrome strip is **min-height 60px** on one row; when tabs + toolbar no longer fit side-by-side the **whole** `.pr-toolbar` (search, zoom, actions) wraps to a second row together and the corner wash stretches with the taller chrome. If the second row is still too narrow, trailing icon actions crop (`overflow-x: clip`) while search and zoom stay visible; cropped trailing controls are marked `inert` so they leave the tab order. **Compare mode differs:** the two inline selects cap at `11.5rem` (`184px`) and ellipsize long labels inside the left group, so the row keeps its structure while space shrinks; when the left group and right actions no longer fit, the right group wraps to a second row, with `overflow-x: visible` so compare controls never crop or overlap (PR-TOOLBAR-036, PR-TOOLBAR-042).

The compare entry button (进入源码对比 / Compare source) is the flex item immediately before the View caption. The source toolbar is `justify-content: flex-end`, the button is the host's first child, and the teleported `.pr-source-view__views-row` sizes to its controls (`flex: 0 1 auto`, no `width: 100%`), so the button sits beside View rather than at the opposite end of a full-width row. `margin-right: 8px` is the gap before View, and `white-space: nowrap` keeps the label on one line. The button reuses the compare-exit box: `height: 28px`, `padding: 0 12px`, `border: 0`, `border-radius: 4px`, `background: #343434` (`#3d3d3d` on hover), `color: #b4b4b4`, `font-size: 12px`.

Lives in the **main** column only (above the timeline), not spanning the StatsAside — see [ReportLayout](../ReportLayout/ReportLayout.spec.md).

### Strip

| Token | Value |
|-------|--------|
| Height | `min-height: 60px` (`box-sizing: border-box`, includes bottom border); grows when the whole toolbar wraps to a second row |
| Padding | `8px` — vertical inset so a wrapped toolbar row is not flush with the tabs above or the axis below |
| Narrow host | Chrome `flex-wrap: wrap`; toolbar stays `nowrap` so search/zoom/actions jump together; second-row overflow uses `overflow-x: clip` (crop trailing icons, keep search/zoom); clipped trailing actions get `inert` |
| Background | `#1f1f1f` (`--pr-bg-deep`) |
| Border | `1px solid #3a3a3a` bottom |
| Corner wash | 208px-wide top-left blue fade, `top: 0; bottom: 0` so it fills the full chrome height (including a wrapped second row): `radial-gradient(59% 100.4% at 41% 0%, rgba(44,41,175,0.2) 0%, rgba(0,0,0,0) 100%)` over `linear-gradient(90deg, rgba(0,90,219,0.1) 3.614%, rgba(0,2,172,0) 76.501%)`; `pointer-events: none`. Radial horizontal radius is **59%** so the transparent stop lands on the box’s right edge (Figma’s `150.89%` left residual α at the clip → hard seam into `#1f1f1f`) |

### OP selector (`visual/op-selector.png`, `visual/op-selector-open.png`)

Source: [`v930/entry`](../../../docs/ui/source/930/EntryPoint/screenshot.png) (closed), [`v930/hardware-more-detail`](../../../docs/ui/source/930/ReportStatisticsMoreHardwareInfo/screenshot.png) (open). Context: [`visual/op-selector-tabs.png`](./visual/op-selector-tabs.png).

| Token | Value |
|-------|--------|
| Trigger | Transparent — **no** pill fill, **no** border, **no** vertical divider |
| Trigger label | Selected operator display name (short OpName of the pack's first row, archive-stem fallback; e.g. `add_custom`) — white, 18px / weight 700 / line-height 26px / letter-spacing 0 |
| Chevron | Thin stroke `10×10`, color `#c8c8c8`; down when closed, rotated 180° when open |
| Gap label↔chevron | `4px` |
| Menu bg | `#363636` (`--pr-surface-raised`) |
| Menu radius | `8px` |
| Menu border | none |
| Item radius | `4px` |
| Item text | `#d0d0d0` / 12px; hover `#ffffff` on `rgba(255,255,255,0.1)`; active `#ffffff` on `rgba(49,122,247,0.2)`. Hover must **lighten** against the menu, never darken |
| Visible when | `operators.length > 1` |

### Search (`visual/search.png`)

| Token | Value |
|-------|--------|
| Height | `28px` |
| Width | `190px` |
| Shape | Rounded rect: `border-radius: 4px` (not capsule) |
| Background | `#2a2a2a` |
| Border | none (or `1px solid #3a3a3a` if needed) |
| Icon | `search` design icon `16×16`, color `#9a9a9a`, left inset |
| Input padding | `0 12px 0 32px` (right `28px` when clear × is shown) |
| Placeholder | `#808080`; text `#e0e0e0`; font `12px` |
| Clear | × button (`data-testid="search-clear"`) **sibling** of the search `<label>` (not nested) when `searchQuery` is non-empty; `@mousedown.prevent` keeps focus on mouse clear; `@click` / Enter / Space clear and refocus the input |
| Focus | `:focus` has no ring (mouse click); `:focus-visible` uses an **inset** playhead `box-shadow` so the ring is not clipped by toolbar `overflow-x: clip`; clear × has its own `:focus-visible` outline |

### Zoom pill (`visual/zoom.png`)

| Token | Value |
|-------|--------|
| Container | Single control, height `28px`, `border-radius: 4px`, bg `#363636` |
| Zoom out / in | `zoom-out` / `zoom-in` design icons — magnifying glass with − / + inside (not bare ± text); `16×16`, color `#c8c8c8` |
| Buttons | Transparent, no separate square border; padding `4px 6px` |
| Slider | Width ~`100px`; track height `2px`; filled (left) `#ffffff`; unfilled `#1a1a1a`; thumb `10px` circle `#c8c8c8` |
| Gap | `4px` between icon / slider / icon inside pill |

### Action icon buttons (`visual/actions.png`)

Resting fill from `v930/entry` actions strip; hover/pressed from `v930/hardware-more-detail` (layers under cursor + active chart).

| Token | Value |
|-------|--------|
| Size | Square `28×28`; glyph `16×16` |
| Radius | `6px` |
| Border | none (no stroke ring); `:focus` has no outline (mouse click); `:focus-visible` uses playhead outline for keyboard Tab |
| Background (rest) | `#363636` (not transparent) |
| Icon (rest) | `#b3b3b3` |
| Hover / `:active` / `--on` / `aria-pressed` / `aria-expanded` | bg `#1e2a3e`; icon `#2d70e3` |
| Gap between buttons | `4px` |

Sketch shows **seven** action icons (fit, measure, chart, flag, deps, layers, help). Implemented: fit, measure (caliper), **layers → 显示控制**, **help → user guide**, and **baselines (对比基线)** — the baselines trigger uses the mockup's own add-baseline icon (extracted from `docs/ui/source/1130/add-baseline.jpeg`, the highlighted toolbar action in the 增加基线操作 scene); remaining icons (chart, deps) stay visual-reference until their capabilities land.

**Filter.** A filter-funnel button (`FilterIcon`, `data-testid="toggle-filter"`, `data-toolbar-clip`) sits in the timeline action-icon list immediately after zoom-to-fit and before 流水视图显示 / measure. A clipped toolbar pins it to the visible end of the bar (`pr-filter-wrap--pin`) and does not mark it `inert`. It opens a baseline-styled checkbox popover (`data-testid="card-filter"`): each core id groups the top-level cards that contain a `Core{id}.*` lane. The core row label is `cardFilterCore` (`核心 {id}` / `Core {id}`). A card with no `Core{id}.*` lane whose name starts with `AIC_` or `AIV{n}_` joins the group for that prefix, and hiding that row drops the card. Rows follow the order they are given, which is the timeline gutter order. When more than one top-level row is present, an **All** checkbox (`card-filter-all`, `filterAll`) sits above them, separated by a horizontal rule (`card-filter-all-rule`), and checks or unchecks every row; both are omitted when there is only one and the search is empty. A search that still lists one row keeps All Matching. A search field (`card-filter-search`) sits above that row and uses the timeline search pill (magnifier, `#2a2a2a` fill, no border, clear ×), stretched to the panel width. A non-empty query lists only rows whose label contains it: a core stays when its own label matches (with every card) or when a card under it matches (then only those cards). All is then labeled `filterAllMatching` (全部匹配 / All Matching) and checks or unchecks only the listed rows, without writing a whole-card key for a core row. The panel keeps the width it has when it opens, so typing in the search does not resize it, and a narrower window caps that width to the window minus the panel's side margins, including below the 240px floor. Cards with no core lane are listed flat (`card-filter-ungrouped`), with no core checkbox. Each card name carries its full text in `title`, so a name clipped by the 480px panel cap stays readable. Every box starts checked. Checking or unchecking a core sets every card under it; the core box is checked only when every card under it is checked, including cards the search does not list, indeterminate when some are, and a click on an indeterminate core checks them all. A card toggle emits `update:hiddenCardCores` immediately (`processId\\0coreId` pairs that are hidden; an empty core id hides the whole card). Unchecking All also adds that whole-card key, so a card that still has a non-core lane is removed. Unchecking a core writes only that core's pair. Checking one row of a card hidden as a whole leaves that card's other cores hidden. The trigger keeps the active icon style while any card is hidden. The popover closes on a second press, outside pointerdown, Escape, or the X. An Escape that is still composing (`isComposing` or key code 229) does not close it. An empty list shows `filterNoCards`. A query that matches nothing shows `filterNoMatches`, and that message has `role="status"`.

**User guide.** A **help** glyph button sits **last** in the action-icon list (after aside and HTML export when present). It emits `open-user-guide` with `userGuideUrl` (default `https://gitcode.com/opdevtools/plugin_release/blob/main/README.md#profiling-report-用户指南`) and also calls `window.open` in a new tab. The page is Chinese-only; English hosts override `userGuideUrl`. Distinct from the connection-level tip inside 显示控制, which also uses the `help` glyph.

**HTML export.** When `htmlExportAvailable` is true, a **Download HTML Report** control sits immediately before user-guide (`data-testid="export-html"`). Click emits `export-html`. Default is hidden. ProfilingReport turns it on when `allowHtmlExport` is true (default false) and `source` bytes exist; report-shell leaves it false because it already *is* the bundle.

**Baselines (对比基线).** An **add-baseline** glyph button (`data-testid="toggle-baselines"`, `data-toolbar-clip`) sits after the aside toggle (before HTML export / user-guide when those are shown). It renders only when `pickBaselineFile` is provided — the hook's absence hides the control. The popover, checkbox list and its actions belong to [BaselinePicker](BaselinePicker/BaselinePicker.spec.md); the toolbar forwards its `update:baselines`, `compare-baselines` and `cancel-comparison` emits verbatim and forwards `comparing` down.

### Compare chrome (source-diff)

Source: [`1130/…baseline和源码diff_源码对比`](../../../docs/ui/source/1130/1130_仿真上板公共_baseline和源码diff_源码对比.jpeg) (7680×4320 = 4 image px per CSS px). The compare band reuses the Timeline chrome: `60px` tall, `8px` padding, `#3a3a3a` bottom edge and the top-left accent wash. Only the structural left group (title → labeled report/operator field) is compare-specific; the shared search pill (`190px`, radius `4px`, icon `16px`) and the `6px` action-icon radius are the Timeline tokens.

| Token | Value |
|-------|--------|
| Band | `60px` tall (same `.pr-chrome` box), `padding: 8px`, bg `#1f1f1f` |
| Wash | visible: same 208px top-left accent fade as Timeline |
| Edges | no top inset line; `border-bottom: 1px solid #3a3a3a` |
| Operator trigger (tab strip) | same `.pr-op-select__trigger` as the Timeline tab: `padding: 4px 6px`, `font-size: 18px` / `700` / lh `26px`; x = band `8px` inset |
| Title 源码对比 | first item of the compare left group; `12px` / `400` / `#ffffff`; `8px` gap to the field |
| Field chrome | one `.pr-compare__field` shared strip (`28px`, radius `4px`, `padding: 0 12px`, `rgba(42,42,42,0.41)`) holding both sub-selects — same tokens as the aside baseline row |
| Report caption | `.pr-compare__k` `Report:` / `报告：` (`12px` / `#999999`) before the report select |
| Operator caption | `.pr-compare__k` `Operator:` / `算子：` before the operator select |
| Report select | inline `CardMetricSelect` (`compare-report-select`); `max-width: 11.5rem` (`184px`), value ellipsis; lists only the checked baselines, labelled by `baselineDisplayTitle`; aria label `sourceDiffReport: <title>`; emits `update:primaryBaselineId` |
| Operator select | inline `CardMetricSelect` (`compare-operator-select`); value ellipsis; lists the selected baseline's operators, labelled by `ReportOperator.label` then the id; aria label `sourceDiffOperator: <label>`; emits `update:compareOperatorId` |
| Exit comparison | label `#b4b4b4`; box `114.41×28`, bg `#343434` (unchanged) |
| Right group | after exit: search, then 6 icon actions (find next/prev, highest, sort asc/desc, lowest); gaps `8px` |
| Narrow widths | each select stays capped at `11.5rem` and ellipsizes its label; when the band runs out of room the compare toolbar wraps (`flex-wrap: wrap`, `overflow-x: visible`) and the right group drops to a second row instead of being cropped |
| Search pill | width `190px`, radius `4px`, input padding-left `32px`, icon `16px` at `left: 10px`, placeholder `#999999`; label→field gap `4px` |
| Action icons | radius `6px` (Timeline base); `28×28`, gap `8px` |

### Display control popover

Source / crop: [`v930/hardware-more-detail`](../../../docs/ui/source/930/ReportStatisticsMoreHardwareInfo/screenshot.png), [`visual/display-control.png`](./visual/display-control.png).

| Token | Value |
|-------|--------|
| Trigger | `display-config` design icon (stacked layers); `aria-expanded`; `--on` when open |
| Panel bg | `#363636` |
| Panel border | `1px solid #5e5e5e` |
| Panel radius | `12px` |
| Panel padding | `20px 22px 22px` |
| Shadow | soft `0 6px 20px rgba(0,0,0,0.55)` |
| Title | `13px` / `600` / `#ffffff` |
| Close | `close` design icon, `#b3b3b3` |
| Section label | `12px` / `#b2b2b2` |
| Help | `help` design icon as a `<button type="button">` (so clicks do not activate the depth field label); tip referenced via `aria-describedby`; hover/focus bubble on `--pr-surface-raised`, `11px` / `#e6e6e6`, above the icon |
| Time unit select | `#404040` bg, radius `6px`, height `32px`, text `#ffffff`, `appearance: none` |
| Time unit chevron | Down triangle on the select's right (`right: 12px`), `#b3b3b3`, `pointer-events: none` so clicks reach the field |
| Depth input bg | `#404040` |
| Depth input radius | `6px` |
| Depth input height | `32px`; text `#ffffff`; `40px` right padding to clear the stepper |
| Stepper | Two `28px` half-height buttons inset at the field's right edge; `1px rgba(255,255,255,0.08)` hairline down the left and between them; outer corners follow the field at `5px` |
| Stepper chevrons | Shared [`Chevron`](../Chevron.vue) at `direction="up"` / `"down"`, `#b3b3b3` |
| Stepper hover / active | `rgba(255,255,255,0.1)` / `rgba(49,122,247,0.2)` with `--pr-text-accent` — the operator menu's two tints (AC-21.3) |
| Stepper at a clamp | `disabled`, `#5e5e5e`, `cursor: default` |

### Icons

Rendered by [`PrIcon`](../PrIcon.vue) as CSS-masked spans, so the button tints one asset through
`currentColor` across rest / hover / active instead of shipping a glyph per state. Assets live in
[`src/ui/icons/`](../icons); the HDesign originals stay in
[`docs/ui/review/icons/`](../../../docs/ui/review/icons) as provenance.

The exports carry Figma's invisible bookkeeping — duplicate copies of each path at
`fill-opacity="0"` or `stroke-opacity="0"`, plus a full-bleed frame rect. Those are stripped on
import (`zoom-in` alone went 9.7 kB → 0.5 kB) because anything over Vite's 4 kB
`assetsInlineLimit` is emitted as a separate file, which a consumer of the library bundle would
not serve.

| Name | Source export | Used by |
|------|---------------|---------|
| `search` | `操作图标-搜索(search-new).svg` | Search field (AC-02) |
| `zoom-in` / `zoom-out` | `ic_public_zoom_in.svg` / `ic_public_zoom_out1.svg` | Zoom pill (AC-03) |
| `stats` | `性能统计.svg` | Aside toggle (AC-04) |
| `measure` | `measure_icon.svg` | Measure toggle |
| `display-config` | `泳道图显示配置.svg` | 显示控制 trigger |
| `help` | `帮助.svg` | 任务连接层级 help (AC-20.2); user-guide action (PR-TOOLBAR-024) |
| `close` | `ic_public_close.svg` | 显示控制 close (AC-20.5) |
| `keyboard` | `icon.svg` | 快捷键说明 trigger (PR-TOOLBAR-021) |
| `add-baseline` | `1130/add-baseline` crop (mockup extraction; provenance `docs/ui/review/icons/add-baseline-1130.png`) | Baselines trigger (PR-TOOLBAR-029) |

Zoom-to-fit keeps its hand-drawn frame glyph — no design export was supplied for it.

### Full strip (`visual/toolbar.png`)

Composite of search + zoom + actions at chrome height for layout spacing.

## Acceptance Criteria

1. **PR-TOOLBAR-001** — Emits update:searchQuery on text input. An IME composition does not emit until it ends, and Enter during that composition does not submit the search.
2. **PR-TOOLBAR-002** — Emits zoom-in on button click.
3. **PR-TOOLBAR-003** — Emits `zoom-out` on button click.
4. **PR-TOOLBAR-004** — Emits `zoom-to-fit` on button click.
5. **PR-TOOLBAR-005** — Layers button opens 显示控制 with a `time-display-mode` select and a `dependency-depth` field; the popover is not visible until open; the select emits `update:timeDisplayMode`.
6. **PR-TOOLBAR-006** — Emits `update:asideVisible` on toggle.
7. **PR-TOOLBAR-007** — Measure toggle (`toggle-measure`) renders the `measure` icon (`data-testid="measure-icon"`); emits `update:measureMode` on click.
8. **PR-TOOLBAR-007b** — Active measure toggle uses `aria-pressed="true"` and `--on`.
9. **PR-TOOLBAR-007c** — *WITHDRAWN (2026-09-01)* — policed the arrowhead geometry of the hand-drawn measure glyph, which the HDesign asset replaced.
10. **PR-TOOLBAR-008** — Search exposes a magnifier icon (`data-testid="search-magnifier"`); zoom root uses compound pill class; zoom ± are icon buttons (not bare text-only ± outside a pill).
11. **PR-TOOLBAR-009** — Strip uses `--pr-bg-deep`; search `#2a2a2a`; zoom pill `#363636`; zoom track filled `#ffffff` / unfilled `#1a1a1a`. `.pr-chrome` is `min-height: 60px` with `flex-wrap: wrap` and `padding: 8px` so the whole `.pr-toolbar` (search + zoom + actions, itself `nowrap`) jumps to a second row together when it no longer fits beside the tabs, with vertical inset so the wrapped row is not flush with the tabs or the axis; `overflow-x: clip` then crops trailing icon actions if the second row is still too narrow. Search and zoom stay visible.
12. **PR-TOOLBAR-010** — Display-control popover closes via X, toggling the layers button, a pointerdown outside the wrap (trigger + panel), or Escape.
13. **PR-TOOLBAR-011** — 显示控制 carries the dependency depth field; emits normalized on change.
14. **PR-TOOLBAR-013** — OP selector renders for multiple operators; trigger shows selected operator label; menu lists operators; selecting emits `update:selectedOperatorId`; Escape/Enter/Arrow supported; re-select does not emit; open state clears when selector unmounts.
15. **PR-TOOLBAR-014** — OP selector hidden for zero or one operator; no brand fallback, the tab strip starts with the tabs.
16. **PR-TOOLBAR-015** — OP selector is text+chevron (transparent, no pill/divider); trigger type is 18px / 700 / 26px lh.
17. **PR-TOOLBAR-016** — Design icons render as `PrIcon` masked spans tinted by `currentColor`, so one asset serves both rest and active states; `16×16`.
18. **PR-TOOLBAR-017** — The 任务连接层级 help control is a `<button type="button">` with a CSS hover/focus bubble (`data-testid="connection-level-help"`), not a native `title`. The tip has `role="tooltip"` and is linked from the button via `aria-describedby`; the button's `aria-label` is the short `helpConnectionLevel` name (distinct from the tip's `connectionLevelHelp` text) so AT does not announce the explanation twice.
19. **PR-TOOLBAR-018** — The corner wash is the strip's first child, painting above the strip background and below the tabs, pinned with `top: 0; bottom: 0` so it fills the full `.pr-chrome` height (including when the toolbar wraps). Radial horizontal radius is **59%** so opacity reaches 0 at the 208px right edge (no hard seam into `#1f1f1f`). `.pr-chrome` is `position: relative` with **no** `z-index` or `isolation`: a stacking context there would trap the OP menu and 显示控制 popover inside the strip. `.pr-tabs` is positioned so labels paint over the wash.
20. **PR-TOOLBAR-019** — The depth field's own stepper buttons emit `update:dependencyDepth` ±1 through `normalizeDependencyDepth`, disable at each clamp, and stay out of the tab order and the accessibility tree.
21. **PR-TOOLBAR-020** — Trailing toolbar icon actions (`toggle-shortcuts`, `zoom-to-fit`, filter, timeline-trace when shown, measure, display-control, aside, baselines when the host hook is present, html-export when shown, user-guide) carry `data-toolbar-clip`; when `overflow-x: clip` crops them past the toolbar's right edge they receive `inert` so keyboard focus cannot land on an invisible control. The filter action is the exception: it keeps the attribute, stays active, and its wrap is pinned to the visible end of the bar, because it is the only control that can show a hidden card again. Search and zoom are never marked.
22. **PR-TOOLBAR-021** — The shortcut-help action renders **first** in the action list (immediately after the zoom pill, before `zoom-to-fit`), using the `keyboard` glyph (`data-testid="toggle-shortcuts"`, `data-toolbar-clip`).
23. **PR-TOOLBAR-022** — Clicking the shortcut-help trigger opens the `shortcut-help` popover listing mouse / keyboard / combined bindings (W/S/A/D, Ctrl+wheel, Ctrl+drag, Alt+click); it closes via the X, a second press, an outside pointerdown, or Escape.
24. **PR-TOOLBAR-023** — The popover renders bindings as PyPTO 24×24 SVG glyphs (`img[data-shortcut-icon]` for W/S/A/D, mouse wheel/click, Ctrl, Alt, single-finger, double-finger, box-select) and labels all sections through i18n (`shortcuts` / `mouseControl` / `keyboardControl` / `combinedControl`). Layout is Mouse‖Keyboard side-by-side with Combined full-width below; Combined scaling/pan/box-select rows include `/`-separated trackpad/gesture stand-ins.
25. **PR-TOOLBAR-024** — The user-guide action renders **last** among `data-toolbar-clip` actions (`data-testid="open-user-guide"`, `help` glyph). Click emits `open-user-guide` with `userGuideUrl` (default `DEFAULT_USER_GUIDE_URL`) and calls `window.open(…, '_blank', 'noopener,noreferrer')`.
26. **PR-TOOLBAR-025** — When `searchQuery` is non-empty, a clear × (`data-testid="search-clear"`, `aria-label` from `searchClear`) appears as a **sibling** of the search `<label>` (not inside it); `@mousedown.prevent` avoids stealing focus before mouse clear; `@click` and keyboard **Enter** / **Space** emit `update:searchQuery` with `''` then refocus the input. Search `:focus-visible` uses an inset playhead ring (not an outer outline) so it is not clipped by `.pr-chrome` / `.pr-toolbar` `overflow-x: clip`.
27. **PR-TOOLBAR-026** — Tab strip: **概览** renders first only when `overviewTabEnabled` (default false) and is never the landing tab; **时间线** is active by default. **源码** is absent until `sourceTabEnabled`, then emits `update:activeTab`; **概览** also emits `update:activeTab`. **详情** and **缓存** are not rendered ([UI-37](../../../docs/context/decisions/UI.md)).
28. **PR-TOOLBAR-027** — When `htmlExportAvailable` is true, `export-html` renders immediately before `open-user-guide` and emits `export-html` on click. When false (default), the control is absent. User-guide remains last among `data-toolbar-clip` actions.
29. **PR-TOOLBAR-028** — Toolbar icon / zoom buttons tip via shared `.pr-icon-tip` (`aria-label` → CSS `::after`), not native `title` (same ~1s delay / light OS chrome as AC-20.2). Tip opens **below** the control so `.pr-chrome` / `.pr-root` overflow does not clip it. Trailing `data-toolbar-clip` tips (and `.pr-icon-tip--end`) right-align so the chrome's `overflow-x: clip` does not crop them.
30. **PR-TOOLBAR-029** — Timeline-trace selector hidden when fewer than two traces; shown with the `pipeline-view` (bars + focus reticle) glyph immediately before measure when two or more; emits `update:selectedTimelineTraceId` on select; re-select does not emit; ArrowDown/Enter/Escape match the OP menu; leaving Timeline drops the menu listeners.
31. **PR-TOOLBAR-030** — 打开CANNWork renders on the timeline tab immediately left of the search field (`open-cannwork-trigger`, `cannwork-analyse` glyph, localized `openCannwork` name) and emits **open-cannwork** on click; the Source tab chrome omits it (R7).
32. **PR-TOOLBAR-031** — **概览** is gated by `overviewTabEnabled` (default false, hidden); **时间线** stays rendered and active.
33. **PR-TOOLBAR-032** — The baselines control (`toggle-baselines`, add-baseline glyph, `data-toolbar-clip`) sits after the aside toggle and before HTML export / user-guide.
34. **PR-TOOLBAR-033** — The baselines control is absent when `pickBaselineFile` is not provided; with the hook the control renders and the checked set flows through `update:baselines` on every toggle / Add report file.
35. **PR-TOOLBAR-034** — The toolbar exposes `closeBaselinesPicker()` (next to `syncToolbarClipInert`): it calls the picker's exposed `close()` and dismisses an open baselines popover — the root wires it to the aside's `baseline-bar-down` (review PR #234).
36. **PR-TOOLBAR-035** — The toolbar forwards the picker's `compare-baselines` (the checked list) and `cancel-comparison` emits verbatim, and passes `comparing` through to the picker.
37. **PR-TOOLBAR-040** — The compare chrome has **no** `export-html` button (export stays in the normal report chrome only). It renders two inline `CardMetricSelect`s: `compare-report-select` lists the checked `baselines` and is labelled by `baselineDisplayTitle`; `compare-operator-select` lists the selected baseline's `operators` and is labelled by `ReportOperator.label`, falling back to the id. Neither control is a native `<select>`; the report select emits `update:primaryBaselineId` and the operator select emits `update:compareOperatorId`.
38. **PR-TOOLBAR-041** — The compare chrome reuses the Timeline band: `60px` tall with `padding: 8px`, `border-bottom: 1px solid #3a3a3a`, no inset top line, corner wash visible, toolbar gap `8px`. The compare left group is a `flex` row with an `8px` gap (title → shared field), title `#ffffff` at weight `400`, exit label `#b4b4b4`. The report and operator selects sit in one `.pr-compare__field` (`28px`, radius `4px`, `rgba(42,42,42,0.41)`) with visible `Report:` / `Operator:` captions (`#999999`), matching the aside baseline row. The compare search pill reuses the Timeline tokens (`190px`, radius `4px`, `32px` text inset, icon `16px` at `10px`, placeholder `#999999`), and compare action icons keep the `6px` base radius with `8px` gaps. Exit box, labels, status bar, and the tab-strip operator selector (x `8` in both tabs) are unchanged.
39. **PR-TOOLBAR-042** — Picking a report emits `update:primaryBaselineId` with that baseline id; the root switches the right pane and resets the operator to the new baseline's default. Picking an operator emits `update:compareOperatorId` and swaps only the right pane. Long labels shrink with an ellipsis inside the left group before the right action group wraps, so no compare control overlaps or clips at 640–1920px.
40. **PR-TOOLBAR-043** — On the Source tab the compare entry is always rendered: `disabled` when `compareAvailable` is false and enabled otherwise. The disabled state is greyed (`opacity: 0.45`, `cursor: default`) and its hover does not change the background.
41. **PR-TOOLBAR-044** — The filter action (`toggle-filter`, `FilterIcon`) renders immediately after `zoom-to-fit`. It opens `card-filter` (`role="dialog"`, `tabindex="-1"`, no `aria-modal`), moves focus to the first checkbox, and cycles Tab inside the panel, including when focus is on the panel itself. The trigger exposes `aria-expanded` and `aria-haspopup="dialog"` (`aria-controls` the panel while it is open); it does not use `aria-pressed`. When the panel does not fit below the trigger it uses the side with more free space and caps its height to that space, including after the row list changes while it is open. It paints `cardFilterEntries` in that order. With more than one top-level row, `card-filter-all` is first, followed by `card-filter-all-rule`, and checks every row; a single top-level row has neither, unless a search still lists that row. A core checkbox checks every card under it, including cards the search does not list; unchecking one card leaves the core indeterminate; clicking that core checks every card again. Cards with no core are a flat `card-filter-ungrouped` row. Each card toggle emits `update:hiddenCardCores` with the hidden `processId\\0coreId` pairs. A search field (`card-filter-search`) sits above All and uses the timeline search pill, stretched to the panel width. While it is non-empty, rows whose labels do not contain the query are hidden, All is labeled `filterAllMatching`, and that checkbox changes only the rows still listed. The panel keeps the width it has when it opens, so typing in the search does not resize it, and a narrower window caps that width to the window minus the panel's side margins, including below the 240px floor. Each checkbox is positioned inside its row, and the panel itself does not scroll, so scrolling the list and then toggling a row leaves the rows in view.

## Edge Cases

- asideAvailable=false → toggle button hidden.
- Search query initially empty, user types to filter; clear × appears and empties the query.
- Popover closed → `display-control` not in DOM (or not visible).

## Design sketches

- [toolbar](./visual/toolbar.png) — full strip from `v930/entry`
- [search](./visual/search.png) — from `v930/entry`
- [zoom](./visual/zoom.png) — from `v930/entry`
- [actions](./visual/actions.png) — all seven icons from `v930/entry`
- [measure-active](./visual/measure-active.png) — active measure icon (bars + open stroke Δt arrow) from `v930/task-measure-mode`
- [display-control](./visual/display-control.png) — from `v930/hardware-more-detail`
- [op-selector](./visual/op-selector.png) — closed OP算子 text+chevron from `v930/entry`
- [op-selector-tabs](./visual/op-selector-tabs.png) — OP + 时间线 context + chrome gradient from `v930/entry`
- [op-selector-open](./visual/op-selector-open.png) — open menu from `v930/hardware-more-detail`
- [timeline-trace-selector](./visual/timeline-trace-selector.png) — 流水视图显示 trigger + radio menu from `1130/pipeline-display-filter`
- [v930 entry](../../../docs/ui/source/930/EntryPoint/screenshot.png) — full layout context
- [hardware-more-detail](../../../docs/ui/source/930/ReportStatisticsMoreHardwareInfo/screenshot.png) — 显示控制 popover + layers trigger + open OP menu
- [task-measure-mode](../../../docs/ui/source/930/TaskTimeMeasurementMode/screenshot.png) — measure mode active
- [pipeline-display-filter](../../../docs/ui/source/1130/PipelineDisplayFilter/screenshot.png) — full-frame 流水显示筛选 mockup

## Changelog
- **2026-12-08** — A core checkbox counts every card in the core, including cards the search hides (`PR-TOOLBAR-044`).
- **2026-12-08** — The filter panel's 240px floor yields on a narrower window (`PR-TOOLBAR-044`).
- **2026-12-08** — A narrow window caps the filter panel to the window minus its side margins (`PR-TOOLBAR-044`).
- **2026-12-08** — A clipped toolbar pins the filter trigger to the visible end of the bar (`PR-TOOLBAR-020`).
- **2026-12-08** — Enter during an IME composition does not submit the search (`PR-TOOLBAR-001`).
- **2026-12-04** — A search that leaves one row keeps All Matching (`PR-TOOLBAR-044`).
- **2026-12-04** — The filter trigger keeps its active style while any card is hidden (`PR-TOOLBAR-044`).
- **2026-12-04** — A filter query that matches nothing shows `filterNoMatches`, not the empty-report copy (`PR-TOOLBAR-044`).
- **2026-12-04** — The filter trigger names its panel with `aria-controls` only while the panel is open (`PR-TOOLBAR-044`).
- **2026-12-04** — A composing Escape does not close the filter (`PR-TOOLBAR-044`).
- **2026-12-03** — Filter card names expose their full text in `title` (`PR-TOOLBAR-044`).
- **2026-12-03** — Search query updates when an IME composition ends, not on the intermediate text (`PR-TOOLBAR-001`).
- **2026-12-03** — An empty filter list shows `filterNoCards` (`PR-TOOLBAR-044`).
- **2026-12-03** — Filter popup search sits above All and uses the timeline search pill, stretched to the panel width. A non-empty query renames All to All Matching and toggles only the listed rows. The panel width stays at the width it has when it opens. A card named `AIC_` / `AIV{n}_` with no `Core{id}.*` lane joins that core group (`PR-TOOLBAR-044`).
- **2026-12-02** — Timeline filter popup lists cards under each core id; hidden pairs emit `update:hiddenCardCores` (`PR-TOOLBAR-044`).
- **2026-11-29** — Compare report/operator selects share one aside-style field with `Report:` / `Operator:` captions (`PR-TOOLBAR-041`).
- **2026-11-27** — Baselines popup: forwards the picker's immediate `update:baselines`, `compare-baselines` and `cancel-comparison` emits plus its `comparing` input (PR-TOOLBAR-033 restated, PR-TOOLBAR-035).
- **2026-11-26** — Compare chrome replaces the static primary-baseline text with two inline `CardMetricSelect`s (`PR-TOOLBAR-040`..`PR-TOOLBAR-042`): `compare-report-select` over the checked baselines and `compare-operator-select` over the selected baseline's operators; the `.pr-compare__baseline` label/value and its `305px` CSS are removed.
- **2026-11-25** — Spec prose corrected: `PR-TOOLBAR-041` no longer lists the removed compare dock as unchanged, and the OP-selector changelog entry now states the tab strip must be visible on Source compare.
- **2026-11-25** — Compare chrome aligned to the Timeline chrome (`PR-TOOLBAR-041`): band `40 → 60px` with `padding: 5.5px 8px → 8px`, `#2a2a2a` edges → no inset line + `1px solid #3a3a3a` bottom, corner wash restored; compare toolbar/left-group/right-group gaps normalised to `8px`; compare search pill `184px`/`6px`/`44.75px` → shared `190px`/`4px`/`32px`; compare action-icon radius `4 → 6px`.
- **2026-11-25** — Brand text removed from the tab strip; the OP selector now renders on Source compare while the tab strip is visible, replacing the duplicate compare-chrome trigger (`PR-TOOLBAR-014`). Compare entry button gets an `8px` left gap.
- **2026-11-20** — Compare baseline select shrinks `305→96px` before the toolbar wraps (`PR-TOOLBAR-042`): base width `96px` (`width: 96px`, `max-width: 305px`, `min-width: 96px`); the left group is `flex: 1 1 auto`, so one row holds from ~960px up (two rows when the whole toolbar runs out at 800px and below). Compare toolbar keeps `flex-wrap: wrap` + `overflow-x: visible`.
- **2026-11-19** — Compare chrome matches the 1130 source-diff sketch (`PR-TOOLBAR-041`): flat band (wash hidden), `#2a2a2a` edges, `305px` baseline select, `#ffffff`/`400` title, measured left-group gaps, `184px` / `6px` compare search pill, `4px` compare action-icon radius. Timeline/source tokens unchanged.
- **2026-11-18** — Brand carries a native `title` with the full report name so clipped text stays readable (`PR-TOOLBAR-014`). The selector label is the pack's first-row short `OpBasicInfo` opName, with ` (stem)` appended when two packs shorten to the same name.
- **2026-11-16** — Review PR #234: the toolbar exposes `closeBaselinesPicker()` (PR-TOOLBAR-034) so the root can close the baselines popover when the aside's Baseline / Operator bar is used.
- **2026-11-16** — 流水视图显示 uses the product `pipeline-view` glyph (bars + focus reticle) and sits immediately before measure (not a Source-tab `list` icon after measure).
- **2026-11-13** — **概览** is gated by `overviewTabEnabled` (default false / hidden); **时间线** stays rendered (`PR-TOOLBAR-031`, `PR-TOOLBAR-026`).
- **2026-11-12** — Design crop for 流水视图显示 radio selector from 1130 mockup (`timeline-trace-selector.png`).
- **2026-11-12** — **概览** added first in the tab strip; **时间线** stays the default landing tab (`PR-TOOLBAR-026`).
- **2026-11-11** — Baselines trigger glyph replaced: the mockup's own add-baseline icon (extracted from `docs/ui/source/1130/add-baseline.jpeg`) replaces the flag (Product decision, UI-62 icon part).
- **2026-11-10** — Review pass 2: clip scan re-runs when a conditional clip member (baselines trigger, HTML export) appears/disappears — their scrollWidth change does not fire the ResizeObserver; PR-TOOLBAR-020 restated to include the baselines trigger.
- **2026-11-10** — Review pass: action-icon button block moved to the shared `tokens.css` (the BaselinePicker trigger in a child component needs it too; PR-TOOLBAR-009c now reads tokens.css); flag row = HDesign 时间轴打点 export.
- **2026-11-10** — Baselines (对比基线) control after the aside toggle; hidden without `pickBaselineFile`; forwards `update:baselines` (`PR-TOOLBAR-032` / `033`).
- **2026-10-30** — 打开CANNWork trigger (CANNWork 优化 R7, `PR-TOOLBAR-030`): pure-icon button immediately left of the search field on the timeline tab, emitting `open-cannwork`; absent on the Source tab like the rest of the timeline strip.
- **2026-10-21** — **详情** / **缓存** removed from the tab strip ([UI-37](../../../docs/context/decisions/UI.md)). **源码** stays disabled; **时间线** stays the only active tab (`PR-TOOLBAR-026`).
- **2026-10-12** — User-guide default URL is the Profiling Report section of the plugin README (`https://gitcode.com/opdevtools/plugin_release/blob/main/README.md#profiling-report-用户指南`). English hosts override `userGuideUrl`.
- **2026-10-06** — ProfilingReport `allowHtmlExport` defaults false; toolbar control still opt-in via `htmlExportAvailable`.
- **2026-10-05** — Toolbar HTML action label is **Download HTML Report** / **下载 HTML 报告** (`exportHtml`).
- **2026-10-05** — HTML export action (`PR-TOOLBAR-027`) immediately before user-guide when the host opts in.
- **2026-10-01** — User-guide default URL is `https://gitcode.com/opdevtools/plugin_release/blob/main/profiling-report.md` (`PR-TOOLBAR-024`). The demo does not ship a `/guide/` page. English hosts override `userGuideUrl`.
- **2026-09-10** — Secondary tabs: 源码 / 详情 / 缓存 disabled ([UI-37](../../../docs/context/decisions/UI.md)); `PR-TOOLBAR-026`. Time display cites UI-40 / UI-45.
- **2026-09-09** — Search clear × + inset `:focus-visible` ring so the focus border is not clipped (`PR-TOOLBAR-025`).
- **2026-09-07** — User-guide action (rightmost `help` glyph) opens `userGuideUrl` (`PR-TOOLBAR-024`); sketch trailing help claimed.
- **2026-09-07** — Toolbar icon / zoom buttons: no `:focus` ring on mouse click; restore `:focus-visible` outline for keyboard Tab.
- **2026-09-07** — Shortcut-help Combined rows add PyPTO trackpad/gesture stand-ins (single-finger, double-finger, box-select) with `/` separators (`PR-TOOLBAR-023`).
- **2026-09-04** — Shortcut-help popover teleports to `body` (fixed) so toolbar `overflow-x: clip` cannot crop the 450px card.
- **2026-09-04** — Shortcut-help popover matches PyPTO layout (Mouse‖Keyboard + Combined) and 24×24 SVG glyphs (`PR-TOOLBAR-023`).
- **2026-09-03** — Shortcut-help action (`keyboard` glyph, first in the action list) + 快捷键说明 popover (`PR-TOOLBAR-021` / `022` / `023`).
- **2026-09-03** — Chrome `padding: 8px` so a wrapped toolbar row is not flush with the tabs or the axis (`PR-TOOLBAR-009`).
- **2026-09-03** — Display-control closes on Escape (`PR-TOOLBAR-010`); clipped trailing icon actions get `inert` so they leave the tab order (`PR-TOOLBAR-020`).
- **2026-09-02** — Whole toolbar wraps to a second row together; wash stretches with `top/bottom: 0`; second-row overflow still crops trailing icons (`PR-TOOLBAR-009` / `018`).
- **2026-09-02** — Chrome stays one row on narrow hosts: `nowrap` + `overflow-x: clip`; trailing icon actions crop, search/zoom stay (`PR-TOOLBAR-009`). *(Superseded — whole-toolbar wrap restored; see above.)*
- **2026-09-02** — Corner wash radial horizontal radius `150.89%` → `59%` so the fade completes inside the 208px box (no hard seam into `#1f1f1f`; PR-TOOLBAR-018).
- **2026-09-02** — Chrome strip uses `min-height: 60px` (not fixed `height`) so a wrapped action row is not cropped (`PR-TOOLBAR-009`).
- **2026-09-02** — Chrome strip (OP selector + tabs + actions) single-row band is `60px` (`PR-TOOLBAR-009`).
- **2026-09-02** — PR-TOOLBAR-017: help control becomes a real `<button>` with `aria-describedby` on the tip (was a focusable `generic` span whose `aria-label` browsers ignore). PR-TOOLBAR-018: wash height is `100%` of the strip rather than a fixed 60px that spilled under `.pr-main`.
- **2026-09-01** — PR-TOOLBAR-010: a pointerdown outside the wrap (trigger + panel) dismisses 显示控制 immediately, matching the usual popover expectation. Previously only the X and a second press of the layers button closed it.
- **2026-09-01** — PR-TOOLBAR-019: the depth field gets a custom stepper. AC-20.6 dropped Chrome's native spinner because it renders as a light-mode block on the dark field; the field was then left with no step affordance at all, which Product asked to restore. `Chevron` gains a `direction` prop so the pair reuses the existing glyph, and `MIN_DEPENDENCY_DEPTH` replaces the `-1` literal that the clamp, the markup and the disabled state would otherwise each repeat.
- **2026-09-01** — Corner wash moved here from the report root, where `.pr-main` covered it (PR-TOOLBAR-018; PR-ROOT-006 withdrawn).
- **2026-09-01** — HDesign icons for search / zoom / stats / measure / 显示控制 / help / close via `PrIcon` masks at `16×16`; help gains a CSS hover bubble (PR-TOOLBAR-016/017). PR-TOOLBAR-007c withdrawn with the hand-drawn measure glyph.
- **2026-09-02** — Added 任务显示单位 (Time auto vs CPU clocks) dropdown to 显示控制, gated on `clockFreqMHz`; PR-TOOLBAR-005 restated for `time-display-mode`.
- **2026-08-27** — Removed manual time-unit dropdown from 显示控制; wall-time labels auto-scale per UI-40; PR-TOOLBAR-005 restated.
- **2026-08-21** — Reset `opMenuOpen` when OP selector unmounts (single-op swap).
- **2026-08-21** — OP menu: `useId` + menu ref for focus; restore trigger focus on Escape/select.
- **2026-08-21** — OP selector trigger shows selected operator label (not fixed OP算子).
- **2026-08-20** — OP selector trigger type: 18px / weight 700 / line-height 26px.
- **2026-08-20** — Corner blue wash moved to ProfilingReport root (208×60); chrome strip back to flat `--pr-bg-deep`.
- **2026-08-20** — OP selector matches sketch: text+chevron (no pill), OP算子 brand trigger, mild navy chrome gradient; crops + PR-TOOLBAR-015.
- **2026-08-20** — OP selector at strip far-left for multi-operator packs; PR-TOOLBAR-013/014.
- **2026-08-20** — Depth came back to 显示控制 as PR-TOOLBAR-011: it scopes the swimlane graph, not the selection, so it belongs with the other view-wide settings. Only direction stayed in the dock.
- **2026-08-20** — Dependency display and depth left 显示控制 for the detail dock's Relevent toolbar, where the selection they filter already lives; PR-TOOLBAR-011/012 dropped with them.
- **2026-08-18** — Depth input clamps to `MAX_DEPENDENCY_DEPTH` (100); `max` attribute set on `<input>`.
- **2026-08-17** — Depth tooltip notes 10 000-link-per-side cap.
- **2026-08-17** — Dependency depth number field in 显示控制 (default 1, −1 no hop cap); PR-TOOLBAR-012.
- **2026-08-14** — Dependency display dropdown in 显示控制 (all / predecessors / successors); PR-TOOLBAR-011.
- **2026-08-12** — Measure icon = open stroke chevrons + gap from bars (not filled triangles); PR-TOOLBAR-007c.
- **2026-08-12** — Measure caliper toggle restored between fit and display-control; PR-TOOLBAR-007.
- **2026-08-11** — Action icon rest `#363636` / `#b3b3b3`; hover & pressed `#1e2a3e` / `#2d70e3`; radius `6px` (sketch-sampled).
- **2026-08-11** — Display-control popover tokens from sketch: panel `#363636` / radius `12px` / border `#5e5e5e`; select `#404040` / radius `6px`.
- **2026-08-11** — Time unit via layers → 显示控制 popover (not inline select); PR-TOOLBAR-005/010.
- **2026-08-11** — Strip `#1f1f1f`; zoom track filled `#ffffff` / unfilled `#1a1a1a`; toolbar main-column only.
- **2026-08-11** — Measure caliper toggle temporarily hidden from toolbar chrome.
- **2026-08-07** — Search/zoom corner radius `4px` (sketch), not capsule `14px`.
- **2026-08-07** — Visual tokens for search/zoom pills and square icon actions; PR-TOOLBAR-008.
- **2026-08-07** — Measure mode toggle (M2) on existing toolbar.
- **2026-08-05** — Initial spec.
