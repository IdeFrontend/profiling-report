# DetailSummary

| spec-id-prefix |
|----------------|
| PR-DSUM-*      |

Left column of the selection detail dock: selected event name and formatted times.

## Inputs

**selected** is a `SelectedEvent`. Optional **locale** localizes labels. Start / duration / end use **per-value** auto units (`formatTimePartsAuto` / `formatDisplayTimePartsAuto`) — not the viewport zoom unit.

## Outputs

Purely presentational — no emitted events.

## Behavior

Identity card: a circular op glyph, the event name, an optional type pill, and an inset panel with start / duration / end. Each metric picks its unit from that value's magnitude (columns may show different units). **Duration** value cells show **4** significant digits; **start / end** use viewport `nsPerPx` for zoom-aware fraction digits (fall back to 4 significant digits when omitted). The cell `title` hover keeps full precision with unit (under `nsPerPx`, at least as many digits as the cell, capped at ns resolution). Mounted by `DetailPanel` when a selection exists.

The pill under the name carries the instruction or op type (the sketch shows `MOV_OUT_TO_L1_MULTI_ND2NZ` under `FIX_LOC_TO_DST`). Producers spell that field differently, so the first present of `op_type`, `kernel_type`, `kernel_name`, `type`, `cat` in `args` wins and the pill hides when none is there.

**The card fits its figures; it never crops them and never stretches.** Start / duration / end are the reason the card exists, so they set its width: the three metric cells keep their automatic minimum (no `min-width: 0`) and carry no ellipsis, and `DetailPanel` gives the card a `min-content` track. The card therefore grows for a wide value and shrinks for a narrow one, and the width it does not need goes to the Parameter and Relevent columns rather than padding the card out.

Only the metrics resist shrinking. The **name and type pill still ellipsize**, so a long kernel name cannot widen the card past the figures — which would defeat the point, since the name has a hover title and the figures are what the card is for.

This trades a stable width for uncropped values: the card is a little wider or narrower per selection (about 40px across a fixture, mostly the unit suffix, since `tabular-nums` fixes the digits). Heights stay constant, so the timeline above never moves.

Every cell that truncates carries its full text in `title`, so a hover recovers what the ellipsis ate. The value line carries one too, but for a different reason — it is not cropped, it is *rounded* (duration to 4 significant digits; start/end to zoom-aware fraction digits), and a nanosecond-resolution Ascend timestamp is exactly the case where the dropped digits matter. The value hover includes the unit.

The metric **value line** shows number + unit (`479.6 ms`); the caption below is the field name only (`Start` / `Duration` / `End`). Units may differ across columns when magnitudes differ.

**Unit chrome (intentional).** Digits use **one** font size and weight for every scale (`s` / `ms` / `µs` / `ns`). Distinction is the **suffix text**, not size- or hue-per-unit. The unit beside the value is slightly muted vs the number; do **not** tint value or unit by unit family.

## Acceptance Criteria

1. **PR-DSUM-001** — Renders event name.
2. **PR-DSUM-002** — Renders start / duration / end with unit beside the value (per-value auto unit; duration **4** significant digits; start/end `nsPerPx` when provided); captions are field names only; digit chrome is uniform across units (no size/tint-by-unit).
3. **PR-DSUM-003** — Shows the type pill from `args` when present and hides it otherwise.
4. **PR-DSUM-004** — Every truncating cell carries its full-precision text as a hover title.
5. **PR-DSUM-005** — The metric cells never crop: they keep their automatic minimum width and carry no ellipsis, and the card takes a `min-content` track so it fits them without stretching. The name and pill still ellipsize.

## Visual

Normative crop: [`visual/identity-card.png`](./visual/identity-card.png) — [`visual/provenance.yaml`](./visual/provenance.yaml). Digits share one size; unit suffix is muted text beside the value (not color-coded by unit). Identity card `--pr-detail-card-fill` on `--pr-bg-dock` (dark 5% white on `#262626`; light `#FFFFFF` on `#F3F3F3`).

## Design sketches

- [identity-card](./visual/identity-card.png) — raised 「详情」 left event card from `v930/detail-strip-raised`
- [Event details](../../../../docs/ui/source/930/ClickFloatingBottomBar/screenshot.png) — full frame

## Dependencies

[format-time](../../../../specs/core/format-time.spec.md).

## Changelog
- **2026-12-21** — Light theme (#395): identity card uses `--pr-detail-card-fill` on `--pr-bg-dock`.
- **2026-09-10** — Hover titles under `nsPerPx` stay ≥ cell precision (PR-DSUM-004 / PR-TIME-009).
- **2026-09-09** — Start/end use zoom-aware `nsPerPx` digits (PR-TIME-011); duration stays 4 significant digits.
- **2026-09-01** — PR-DSUM-005: the card's fixed 290px track becomes `min-content` and the metric cells lose `min-width: 0` and their ellipsis, so start / duration / end are never cropped and the card claims only the width they need. 290px was chosen off one sketch frame and cropped as soon as a value ran wide.
- **2026-08-28** — Intentional: uniform digit chrome; unit via suffix text (no size/tint-by-unit).
- **2026-08-28** — Unit beside the value (`479.6 ms`); caption is Start/Duration/End only.
- **2026-08-28** — Value cells: 4 significant digits; hover titles keep full precision.
- **2026-08-28** — Per-value auto units for Start/Dur/End; drop `timeScaleUnit` prop.
- **2026-08-20** — PR-DSUM-004: hover titles on the truncating cells (metric values and the type pill); the name already had one.
- **2026-08-20** — Glyph redrawn on a regular hexagon (r=11 about 16,16): the ring's three broken strokes and three nodes now sit on real hexagon vertices, and the cube fills it with a visible seam between faces, as in the sketch.
- **2026-08-20** — Glyph ring 46px, matching the sketch.
- **2026-08-20** — Glyph redrawn from the sketch: a solid isometric cube in a broken hexagonal node ring with three dots, replacing the hollow wireframe hexagon and its four-dot star.
- **2026-08-20** — Surfaces sampled from the sketch rather than eyeballed: card `#313131` on the `#262626` dock, metric panel `#3c3c3c`, and the type pill takes the sketch's muted `#7356a6` instead of the bright swimlane `mov` purple — the pill is dock chrome, not an event block.
- **2026-08-31** — Same surfaces restated as translucent white per design hand-off (AC-10): card and metric panel are both `rgba(255,255,255,0.05)`, which composite over the dock to the `#313131` / `#3b3b3b` above. Card is a fixed **290px** track at `8px` radius (superseded 2026-09-01); the metric panel is `60px` tall with `10px 12px` padding, a `1px solid rgba(255,255,255,0.05)` border, and lays its three metrics out as a flex row with `16px` gaps rather than equal grid thirds.
- **2026-08-13** — Sketch card proportions: larger node glyph, unit moved into the metric captions.
- **2026-08-13** — Identity card layout (glyph, type pill, inset metric panel).
- **2026-08-10** — Renamed from DetailStrip; visual pack is identity card only.
- **2026-08-05** — Initial DetailStrip spec.
