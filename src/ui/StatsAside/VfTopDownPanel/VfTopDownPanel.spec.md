# VfTopDownPanel

| spec-id-prefix |
|----------------|
| PR-VFTD-*      |

Emulate AIV Top-down panel: stacked summary (L1 composition bar + dominant line) and detail-overlay waterfall. Parent `StatsAside` gates on capability `vfTopDown`. Packet: [vf-topdown](../../../../docs/views/vf-topdown.md).

## Acceptance Criteria

1. **PR-VFTD-001** — Summary L1 bar + dominant.
2. **PR-VFTD-002** — Vector side toggle / label (PIPE-style segmented well in summary and tree).
3. **PR-VFTD-003** — Tree default-expands synthetic `total` + all L1 under it + the hottest path; off-path deeper parents stay collapsed.
4. **PR-VFTD-004** — Tree row is `%` then Synth name (dotTrace-style; no right % column).
5. **PR-VFTD-005** — Tree siblings sort by `%` descending (under `total`).
6. **PR-VFTD-006** — `%` color heats light grey → amber with ratio (dotTrace timeline-style; ramp green floor `0x8a` for AA on the panel); selected row uses white for contrast on the selection fill.
7. **PR-VFTD-007** — L1 bar segment ↔ legend item share hover highlight (and dim siblings). Zero-ratio L1 segments are omitted from the bar (legend still lists them).
8. **PR-VFTD-008** — Tree rows are selectable (full-width highlight); ↑/↓ move; → expands / enters child / advances from a leaf; ← collapses / climbs to parent (synthetic `total` is the only depth-0 row). Side toggle exposes `aria-pressed`.
9. **PR-VFTD-009** — Synthetic root row is `100.00%` + localized `total` / `vfTopDownTotal` (busy-cycle partition frame).
10. **PR-VFTD-010** — Clicking an L1 bar segment emits `open-tree` with the active side + L1 key; tree mode honors `focusL1Key` / `initialSide` by selecting that L1 node and focusing the tree root.
