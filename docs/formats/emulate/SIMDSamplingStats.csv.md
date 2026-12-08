# `SIMDSamplingStats.csv`

| | |
|--|--|
| **Contract object** | `SIMDSamplingStats` |
| **Profile** | `emulate` |
| **Catalog** | [SCHEMA.md](SCHEMA.md) |

| | |
|--|--|
| Kind | table |
| Gelu rows | 256 |
| CSV file | `SIMDSamplingStats.csv` |
| Role | Per-execution SIMD stall samples. Aggregated by `ExecutedInstructions.SourceInstrAddr` into Assembly **SIMD Stall Sampling** when `SIMDStallsByAddr.StallsJson` is empty ([DATA-64](../../context/decisions/DATA.md)). |

| Column | Type | Description |
|--------|------|-------------|
| `ExecInstrId` | `INTEGER` | FK → ExecutedInstructions. |
| `StallReasonId` | `INTEGER` | FK → `SIMDStallReasonTypes.StallReasonId` (label fallback = id string). |
| `StallCount` | `INTEGER` | Sample count for that reason on the execution. |
