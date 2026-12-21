# SpeedOfLightPanel

| spec-id-prefix |
|----------------|
| PR-SOL-*       |

Standalone **Speed Of Light (SOL) [%]** card (DATA-65 / issue #384) in the stacked `StatsAside`. `StatsAside` mounts it as its own section, directly after **Roofline 性能模型**, when `report.speedOfLight.bars` is non-empty. The panel takes no capability flag and has no dependency on `roofline.points`. It is **not** a tab of the Roofline performance model.

## Inputs

**Data SSOT:** [docs/views/speed-of-light.md](../../../../docs/views/speed-of-light.md), [DATA-65](../../../../docs/context/decisions/DATA.md).

**model** is a `SpeedOfLightModel` (`bars` for Cube / Vector / Memory), adapted from the producer's `SpeedOfLightData.csv`. The table is emulate-only: npu-compute reports never carry the model, so the panel never mounts for them. Each bar carries the raw unclamped `ratio` (`SolThroughput / 100`); the panel never reads other report fields. Optional **locale** for the visible row labels and tooltip.

## Behavior

Renders a raised `--pr-bg-panel` card (`#262626` dark / `#FFFFFF` light) with a **Cube → Vector → Memory** row per present bar on a 0–100% track: solid fill plus a hatched remainder, an integer percent label, and a dashed 20/40/60/80% grid overlay. The stored ratio is never mutated — only the painted width and integer label clamp to 0–100%. A bar with a non-finite ratio or an id outside the canonical set is omitted (normally the adapter already drops unusable rows).

Hovering or focusing a track opens one teleported tooltip with the row label and the **raw unclamped** `SOL` percent (two-decimal aside format, e.g. `150.00%`); it dismisses on mouse leave, pointer cancel, blur, Escape, aside scroll, window resize, and unmount. The tooltip mounts under `body`, so its fixed chrome (raised surface, border, radius, shadow, padding, and stacked label/value rows) paints from unscoped styles and component-scoped isolation never suppresses it; the card's own chrome stays scoped. Tracks are focusable `role="img"` elements whose aria name is the localized label + clamped percent; the track that owns the tip binds `aria-describedby`. Axis ticks and the visible row labels are decorative (`aria-hidden`).

## Acceptance Criteria

1. **PR-SOL-001** — Renders Cube / Vector / Memory in canonical order regardless of the model's bar order; a missing, non-finite, or unknown-id bar is omitted; the painted fill width and integer percent label clamp to 0–100% while the stored ratio stays raw; fewer than three rows drop the 168px full-card floor; the 0/20/40/60/80/100 axis and the 20/40/60/80 grid share their anchors.
2. **PR-SOL-002** — One teleported tooltip shows the row label and the raw unclamped `SOL` percent; it dismisses on leave, pointercancel, blur, Escape, aside scroll, resize, a parent-requested close (drill-in), and unmount, and flips to `right` / `bottom` near the viewport edge. Its house chrome paints on the `body`-teleported node (not suppressed by component-scoped styles) while the card chrome stays scoped. Tracks are focusable `role="img"` elements named label + clamped percent; `aria-describedby` binds only the track that owns the mounted tip; axis ticks and visible labels are `aria-hidden`.
3. **PR-SOL-003** — Card chrome/layout/tokens: `--pr-bg-panel` raised card, 8px radius, 16px inset, 168px floor only in the full three-row state; 64px label column; 16px tracks; 4px hatch period (2px dark / 2px light) with the design fill/hatch pairs; 1px dashed `--pr-sol-grid` overlay inset past the label column; percent label 3px inside the track; focus-visible ring on the focusable tracks only (the card is not a tab stop).

## Visual

The card states come from [`1130/RooflineThroughput`](../../../../docs/ui/source/1130/RooflineThroughput/screenshot.png) (bar images and axis). The placement differs from that mock by design: issue #384 moves the card out of the Roofline performance model into its own section.

| Token | Value |
|-------|-------|
| Card | `448×168` in the full three-row state (`min-height: 168px`); shrinks when a row is omitted; `--pr-bg-panel`, 8px radius, 16px inset |
| Axis / rows | 0/20/40/60/80/100% labels 12px/`--pr-text-muted`; 64px label column (13px/`--pr-text-muted`); 16px tracks; 16px row gap; percent label 12px/`--pr-text` at 3px inside the track |
| Fills / hatch | Cube `#3f64ae`, Vector `#007566`, Memory `#7456a7`; remainder `repeating-linear-gradient(-45deg, …)` at a **4px** period (**2px dark / 2px light**) with pairs `#4066b314`/`#8ca5ce1f`, `#00736614`/`#63ada51f`, `#7359a614`/`#ad9cc51f`; 1px fill-colour track ring |
| Grid | One overlay across the rows column (rows + 16px gaps), above fills/hatch, `pointer-events: none`: four 1px dashed `--pr-sol-grid` lines (white 12% dark / black 12% light) at 20/40/60/80% of the track |

## Dependencies

[view-models](../../../../specs/core/view-models.spec.md) (PR-VM-030 / 030b), [speed-of-light](../../../../docs/views/speed-of-light.md), [DATA-65](../../../../docs/context/decisions/DATA.md), [StatsAside.spec.md](../StatsAside.spec.md) (PR-STATS-071).

## Changelog

- **2026-12-21** — Light theme (#395): card / grid / inks use `--pr-bg-panel` / `--pr-sol-grid` / `--pr-text`.
- **2026-12-16** — Neighbor section title is **Roofline 性能模型** / **Roofline performance model** (issue [#292](https://github.com/IdeFrontend/profiling-report/issues/292)).
- **2026-12-11** — New panel for issue #384: the SOL card moves out of `RooflinePanel` into its own StatsAside section, fed by `SpeedOfLightData.csv`; the tooltip keeps only the raw SOL percent (no achieved/peak/level basis).
- **2026-12-11** — Review follow-up: drop the unreachable `.pr-sol:focus-visible` rule; only the focusable tracks paint the keyboard ring.
- **2026-12-15** — Review follow-up: move the teleported SOL tooltip chrome to an unscoped style block (RooflinePanel / EventTooltip parity) so its background, padding, border, and stacked layout paint on the `body`-teleported node; card styles stay scoped.
