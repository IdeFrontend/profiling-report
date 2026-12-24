# `VfPMUSynthViewPerSubcore.csv`

| | |
|--|--|
| **Contract object** | `VfPMUSynthViewPerSubcore` |
| **Profile** | `emulate` |
| **Catalog** | [SCHEMA.md](SCHEMA.md) |

| | |
|--|--|
| Kind | view |
| Gelu rows | 11 (demo inject) |
| CSV file | `VfPMUSynthViewPerSubcore.csv` |
| Role | Vector-function (VF) metrics or metadata. *inferred* |

| Column | Type | Description |
|--------|------|-------------|
| `CoreId` | `INTEGER` | Hardware / simulated core id. *inferred* |
| `CoreTypeId` | `INTEGER` | FK → CoreTypes. *inferred* |
| `SynthId` | `INTEGER` | Identifier for `Synth`. *inferred* |
| `SynthName` | `VARCHAR(64)` | Human-readable name / label. Vector L1 source VFCALL segments are `syn_c_retired`, `syn_c_frontend_bound`, `syn_c_backend_vec_bound`, and `syn_c_backend_asu_bound`, or the short labels `retired`, `frontend_bound`, `backend_vec_bound`, and `backend_asu_bound` ([UI-73](../../context/decisions/UI.md)). |
| `SynthParentId` | `INTEGER` | Identifier for `SynthParent`. *inferred* |
| `SynthParentName` | `VARCHAR(64)` | Human-readable name / label. *inferred* |
| `SynthLevel` | `INTEGER` | Synthetic PMU metric field. *inferred* |
| `SynthValue` | `REAL` | Synthetic PMU metric field. *inferred* |
