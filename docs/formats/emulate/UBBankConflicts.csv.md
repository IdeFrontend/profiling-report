# `UBBankConflicts.csv`

| | |
|--|--|
| **Contract object** | `UBBankConflicts` |
| **Profile** | `emulate` |
| **Catalog** | [SCHEMA.md](SCHEMA.md) |

| | |
|--|--|
| Kind | table |
| Gelu rows | 0 (CSV absent / empty; playground conflict UI uses timeline `args` — see [`simd_bank_conflicts.README.md`](../../../data/simd_bank_conflicts.README.md)) |
| CSV file | `UBBankConflicts.csv` |
| Role | Analyzer output: per-instruction UB read/write bank-conflict results (guide §10). *inferred* |

| Column | Type | Description |
|--------|------|-------------|
| `UBBankConflictId` | `INTEGER` | Identifier for `UBBankConflict`. *inferred* |
| `ExecInstrId` | `INTEGER` | FK → ExecutedInstructions. *inferred* |
| `ReadConflicts` | `INTEGER` | Bank / resource conflict counter. *inferred* |
| `WriteConflicts` | `INTEGER` | Bank / resource conflict counter. *inferred* |

## Viewer

The report viewer does **not** join this CSV into a dedicated surface. Product UI for scatter/gather bank conflicts is producer-attached timeline event `args` keys `conflict_count` and `conflict_instructions`, rendered as ordinary **DetailParameter** rows on [event-details](../../views/event-details.md) ([DATA-62](../../context/decisions/DATA.md) / [UI-67](../../context/decisions/UI.md); [#182](https://github.com/IdeFrontend/profiling-report/issues/182)). Name alignment with CSV `ReadConflicts` / `WriteConflicts` is a producer concern — the viewer shows the args keys verbatim.
