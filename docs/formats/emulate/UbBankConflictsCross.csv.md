# `UbBankConflictsCross.csv`

| | |
|--|--|
| **Contract object** | `UbBankConflictsCross` |
| **Profile** | `emulate` |
| **Catalog** | [SCHEMA.md](SCHEMA.md) |

| | |
|--|--|
| Kind | table |
| Gelu rows | 12 |
| CSV file | `UbBankConflictsCross.csv` |
| Role | Per-execution cross-instruction conflict detail from npu_emulate export. *inferred* UI for this slice uses the aggregate `UBCrossInstructionBankConflicts` column on AsmMetrics / SourceLineMetrics ([DATA-61](../../context/decisions/DATA.md)); detail rows stay data-only (no conflict-pair view). |

| Column | Type | Description |
|--------|------|-------------|
| `ExecInstrId` | `INTEGER` | FK → ExecutedInstructions. *inferred* |
| `ConflictInstrs` | `VARCHAR(64)` | Conflicting instruction ids / labels. *inferred* (out of UI scope this slice) |
| `ConflictCount` | `INTEGER` | Count / cardinality. *inferred* (out of UI scope this slice) |
| `CoreId` | `INTEGER` | Hardware / simulated core id. *inferred* |
| `CoreTypeId` | `INTEGER` | FK → CoreTypes. *inferred* |
