# `VfPMUSynthTypes.csv`

| | |
|--|--|
| **Contract object** | `VfPMUSynthTypes` |
| **Profile** | `emulate` |
| **Catalog** | [SCHEMA.md](SCHEMA.md) |

| | |
|--|--|
| Kind | table |
| Gelu rows | 58 (demo Top-down dictionary; was empty until VF Top-down smoke pack) |
| CSV file | `VfPMUSynthTypes.csv` |
| Role | Vector-function (VF) metrics or metadata. *inferred* |

| Column | Type | Description |
|--------|------|-------------|
| `SynthId` | `INTEGER` | Identifier for `Synth`. *inferred* |
| `SynthName` | `VARCHAR(64)` | Human-readable name / label. *inferred* |
| `SynthParentId` | `INTEGER` | Identifier for `SynthParent`. *inferred* |
| `SynthLevel` | `INTEGER` | Synthetic PMU metric field. *inferred* |
| `SynthScope` | `INTEGER` | Synthetic PMU metric field. *inferred* |
