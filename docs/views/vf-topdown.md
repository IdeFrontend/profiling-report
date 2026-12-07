# VF Top-down

| | |
|--|--|
| **Id** | `vf-topdown` |
| **Panel / component** | `VfTopDownPanel` → `src/ui/StatsAside/VfTopDownPanel/` |
| **Capability** | `vfTopDown` |
| **Phase** | P2 |
| **Unification** | `adapt-mapper` |
| **Sept 30 (emulate)** | **out** of Sept 30 MVP; **in** for Phase 2 when Synth L1 roots exist |

## Sketches

_Sketch gap: no 930/1130 mockup yet. Interaction chrome follows PIPE / duration-card patterns in StatsAside. Reference HTML sample (SIMD V100 PMU summary / bottleneck / per-VF) is design input only — do not port light Material chrome._

## Purpose

Emulate AIV **Top-down** cycle attribution: L1 mix (Retired | Frontend Bound | Backend Vec Bound | Backend Asu Bound) plus a dominant-bottleneck line in the stacked aside; title+chevron opens a detail overlay with the expandable Synth waterfall. Overlay rows are **dotTrace-style** — `%` then Synth name (no two-column name/% table), siblings sorted by `%` desc, `%` heats light grey→amber with ratio (white when the row is selected); full-width selection with ↑/↓ and →/← expand/collapse. A synthetic UI root **`total`** at `100%` frames the busy-cycle partition for the selected Vector side; default expand is the hottest path plus **all L1** under `total`. Clicking an L1 composition-bar segment opens the tree overlay and selects that L1 node. Complements PIPE occupancy (`PipesUtilization` busy ratio) — PIPE is busy ratio; Top-down explains *why* cycles did not retire.

## View-model

| Field | Role | Required? |
|-------|------|-----------|
| `reportModel.vfTopDown.sides[]` | Per Vector side (`aiv0` / `aiv1`) tree + L1 segments + dominant | **Required to show** (at least one side with L1 roots) |
| `vfTopDown.sides[].nodes[]` | Flat Synth nodes with parent links | Required when side shown |
| `vfTopDown.sides[].l1[]` | Ordered L1 composition segments (`ratio` 0..1) | Required when side shown |
| `vfTopDown.sides[].dominantBound` / `dominantResource` | Hot stall labels + ratios | Optional |
| capability `vfTopDown` | Feature gate | **Derived** when a Vector side has L1 roots; host `capabilities` overrides wholesale |

## Hide rule

No usable Synth L1 roots on any AIV side → omit panel and capability ([DATA-30](../context/decisions/DATA.md)). Never invent Synth % from raw `VfPMUValues` ([DATA-45](../context/decisions/interim/DATA.md#data-45) stance). Cube / AIC-only synth is N/A — section never offers a Cube side.

## Compute fill

| Adapted field | Embed | Columns / notes | Status |
|---------------|-------|-----------------|--------|
| — | — | Compute profile has no VF PMU Synth | **out-of-scope** |

## Emulate fill

| VM field | Source embed(s) | Join key(s) | Derivation |
|----------|-----------------|-------------|------------|
| `vfTopDown.sides[]` | Prefer [`VfPMUSynthViewPerSubcore.csv`](../formats/emulate/VfPMUSynthViewPerSubcore.csv.md); else join [`VfPMUSynthTypes.csv`](../formats/emulate/VfPMUSynthTypes.csv.md) + [`VfPMUSynthValuesPerSubcore.csv`](../formats/emulate/VfPMUSynthValuesPerSubcore.csv.md) (+ [`CoreTypes.csv`](../formats/emulate/CoreTypes.csv.md)) when the view is empty or has no Vector rows | `SynthId`; side from `CoreTypeId` → `AIV0`/`AIV1` (CoreTypes name, else gelu numeric 2/3) | Build parent tree; `SynthValue` as ratio 0..1 (clamp per cell; percent scale when the **last-wins L1 label sum** is &gt; 1.5 — covers 96.5/1.2 partitions without rescaling ~1.0 unit fractions or double-counting duplicate L1 names). Average duplicate `SynthId` rows across `CoreId` within a side; clear unknown/self parents **and** break parent cycles on the back-edge **before** the scale vote so cycle-promoted L1 roots share the bar's scale; keep AIV0 and AIV1 separate |
| `sides[].l1` | Same | SynthLevel == 1 (or parent null) names in `{retired, frontend_bound, backend_vec_bound, backend_asu_bound}` | Fixed segment order; `colorKey` → `--pr-color-td-*` |
| `dominantBound` | L1 | — | Max among `frontend_bound` / `backend_vec_bound` / `backend_asu_bound` |
| `dominantResource` | Descendants of dominant bound | — | Max leaf in the bound's subtree; omitted when the bound itself is a leaf |

**Scope:** report / subcore only — **ignores** the aside block switcher (no `block_id` on Synth). Side control is section-local Vector 0 \| Vector 1 (UI-54-like; plain label when a single side).

**Not used here:** raw `VfPMUValues` / Metrics for formula invention; bottleneck SVG (prefer later arch plating, [DATA-48](../context/questions/DATA.md)); Per-VF tab waits on `VfPMUSynthViewPerVf` / `VfIPC` (slice 2).

## Adapter

| Profile | Entry | Notes |
|---------|-------|-------|
| compute | — | omit |
| emulate | `adaptEmulate` → `vfTopDownFromEmulateTexts` | Capability `vfTopDown` when any Vector side has L1 |

Code: `src/adapters/vfTopDownEmulate.ts`.

## Related

- UX scenario: [UX_SPEC](../ui/UX_SPEC.md) S5 (aside drill-in family)
- FEATURE_MATRIX: [FEATURE_MATRIX](../ui/FEATURE_MATRIX.md) P2 VF IPC / PMU Top-down
- Co-located spec: `src/ui/StatsAside/VfTopDownPanel/VfTopDownPanel.spec.md`
- Product MHTML §: sibling to reserved §11.2.3.7 VF IPC ([product-sections](product-sections.md))
- Colors: [COLOR_TOKENS](../ui/COLOR_TOKENS.md) `--pr-color-td-*`
