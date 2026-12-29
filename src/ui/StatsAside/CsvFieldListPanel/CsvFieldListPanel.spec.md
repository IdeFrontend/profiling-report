# CsvFieldListPanel

| spec-id-prefix |
|----------------|
| PR-CSV-*       |

Reusable searchable CSV field list with tabs, optional block switcher, and 查看全部 (DATA-19 / DATA-29 / DATA-33d; sketches `v930/compute-load-detail`, `v930/search-highlight`, `v930/memory-load-detail`).

## Inputs

- **tables** — `CsvTableModel[]` (one per tab; hide empty).
- **csvTexts** — `Record<string, string>` raw CSV by `fileName` for 查看全部.
- **locale** — optional.
- **showBlockSwitcher** — when true (default), show block picker if any table has `blockIds`. Compute overlay passes false (`v930/compute-load-detail` / `v930/search-highlight` have search only).
- **showViewAll** — when true (default), show 查看全部. Compute overlay passes false; memory overlay keeps it (`v930/memory-load-detail`).
- **selectedBlockId** — optional v-model; parent (StatsAside) owns the id so topology labels stay in sync.

## Outputs

- **view-full-csv** — `{ fileName: string; text: string }` when 查看全部 clicked for the active tab.
- **update:selectedBlockId** — when the block picker changes (not on tab switch).

## Behavior

1. Tabs list present tables; selecting a tab switches the field list.
2. Bound **selectedBlockId** when it is in the active table’s `blockIds`; otherwise an internal fallback to that table’s first `blockId` (DATA-19 / DATA-29). Only the block picker emits `update:selectedBlockId` — tab switches do not write through. Rows filtered to the displayed `block_id`.
3. Search hides fields whose headers do not contain the query (case-insensitive substring). A match paints that slice as a `--pr-field-match-fill` chip with `--pr-field-match-ink` text, flush to the surrounding label (no pad). Values stay unchanged. Zero matches leave the list empty (no extra copy). The query persists across tab switches. Clear (×) empties the query and restores the full list. Same rule on compute and memory overlays.
4. Field list shows header → value for the first matching row of the selected block (or all columns from that row). Show literal `NA`. **Exception:** `ArchDiagramMetrics.csv` (EAV headers `ArchDiagramParameterName` / `ArchDiagramParameterValue`) lists **parameterName → value** for unique parameters (last row wins; gelu duplicates are deduped). Search filters parameter names and paints match chips the same way.
5. 查看全部 emits full CSV text for the active `fileName` — **only** when the active table is a **wide-row** projection (one selected row → many columns). Hidden for ArchDiagramMetrics EAV pivots (PR-CSV-008).

## Acceptance Criteria

1. **PR-CSV-001** — Renders a tab per table; switching tabs changes visible fields. `PipeUtilization.csv` / `ArithmeticUtilization.csv` / `ResourceConflictRatio.csv` tabs follow 1230 `LightTheme_Baseline` v215 (#505): `管道利用率` / `算术利用率` / `资源冲突比率` in zh-CN and the English labels in `en`.
2. **PR-CSV-002** — Block switcher filters rows by `block_id`.
3. **PR-CSV-003** — Search filters and highlights labels.
4. **PR-CSV-004** — 查看全部 emits `view-full-csv` with fileName + text.
5. **PR-CSV-005** — Tab switch does not emit `update:selectedBlockId` when the active table lacks the bound id; field list falls back internally.
6. **PR-CSV-006** — Flags hide block and 查看全部.
7. **PR-CSV-007** — ArchDiagramMetrics EAV pivots to parameterName → value (deduped; meta columns hidden).
8. **PR-CSV-008** — View all only for wide-row projection; hidden for ArchDiagram EAV even when `showViewAll` is true.
9. **PR-CSV-009** — Tab label for `PipeUtilizationHist.csv` is `Pipe Utilization`; fields use projected `aic_*` / `aiv0_*` / `aiv1_*` `*_ratio` keys ([UI-55](../../../../docs/context/decisions/UI.md)).
10. **PR-CSV-010** — Field VALUES display at most four decimals (`formatDetailValue`): `0.5052200000000001` → `0.5052`; shorter precision keeps its string.
11. **PR-CSV-011** — Field VALUES align to the **left** edge of the value column (details pages read value-first; 1130 `diff-detail` mockup), so every row's numbers start at the same x.

## Visual

Crops: [`visual/tabs-search.png`](./visual/tabs-search.png), [`visual/field-rows.png`](./visual/field-rows.png), [`visual/block-switcher.png`](./visual/block-switcher.png) — [`visual/provenance.yaml`](./visual/provenance.yaml).

| Token | Value |
|-------|--------|
| Active tab underline | `2px solid var(--pr-text)` (dark ≈ white; light primary ink — not playhead blue) |
| Inactive tab | `var(--pr-tab-inactive)` (dark `#b3b3b3` / fallback `#9a9a9a`; light `#666666`) |
| Search | radius `4px`; fill `--pr-field-search-fill` (`#262626` dark / `#FFFFFF` light); stroke magnifying-glass SVG `12×12` `#9a9a9a`; focus border `#3078f0` |
| Search match | substring chip: fill `--pr-field-match-fill`, text `--pr-field-match-ink` weight `600`, radius `3px`, pad `0` (flush; no gap); rest of label `--pr-text-muted`; non-matching rows hidden |
| Block pill | `.pr-block-pill` (`tokens.css`): bg `#2a2a2a` dark / `#FFFFFF` light; radius `4px`; custom chevron; no native arrow. Caption via `t('block')` — **分块** / **Block**. PIPE summary block select uses `CardMetricSelect` instead ([StatsAside](../StatsAside.spec.md)). |
| 查看全部 | `--pr-text-muted` `12px` |
| Field key | `--pr-text-muted`; value `--pr-text` left-aligned (PR-CSV-011) |
| Field list | fills leftover overlay height; `overflow: auto` (no `max-height` cap) |

## Design sketches

- [tabs-search](./visual/tabs-search.png) — from `v930/compute-load-detail`
- [field-rows](./visual/field-rows.png) — from `v930/compute-load-detail`
- [block-switcher](./visual/block-switcher.png) — from `v930/memory-load-detail`
- [compute-load-detail](../../../../docs/ui/source/930/ComputeLoadAnalysisDetails/screenshot.png) — full frame
- [search-highlight](../../../../docs/ui/source/930/SearchHighlight/screenshot.png) — search match chrome
- [memory-load-detail](../../../../docs/ui/source/930/MemoryLoadAnalysisDetails/screenshot.png) — full frame

## Changelog
- **2026-12-29** — Compute CSV tabs follow 1230 `LightTheme_Baseline` v215 (#505): zh-CN shows `管道利用率` / `算术利用率` / `资源冲突比率` (`PR-CSV-001`).
- **2026-12-21** — Light theme (#395): search / match / pill chrome use `--pr-field-*` and the light `.pr-block-pill` surface.
- **2026-11-23** — Details pages read value-first from the left edge (PR-CSV-011): field values are left-aligned.
- **2026-09-23** — Search restores filter **+** substring highlight chip (UI-43 reversed to filter + highlight).
- **2026-09-11** — Search was temporarily filter-only (UI-43); superseded 2026-09-23.
- **2026-08-31** — Zero matches show an empty list (no extra copy); search query persists across tab switches.
- **2026-08-28** — Search filters non-matching rows and still highlights the substring; match chip is flush (pad `0`). Same on compute and memory.
- **2026-08-24** — Search match is a navy chip + light-blue semi-bold text (`v930/search-highlight`).
- **2026-08-24** — Compute overlay omits block + 查看全部 (`v930/search-highlight`); `showViewAll` flag.
- **2026-08-24** — Search highlights matching label substrings; focus border + clear (`v930/search-highlight`).
- **2026-08-14** — Tab switch keeps bound block; internal fallback only (PR-CSV-005).
- **2026-08-13** — Field list fills overlay; drop max-height cap.
- **2026-08-13** — Optional `selectedBlockId` v-model; crop token table.
- **2026-08-07** — Initial M1 panel.
