# `SIMDStallReasonTypes.csv`

| | |
|--|--|
| **Contract object** | `SIMDStallReasonTypes` |
| **Profile** | `emulate` |
| **Catalog** | [SCHEMA.md](SCHEMA.md) |

| | |
|--|--|
| Kind | table |
| Gelu rows | 4 |
| CSV file | `SIMDStallReasonTypes.csv` |
| Role | Stall-reason dictionary for SIMD sampling labels ([DATA-64](../../context/decisions/DATA.md)). Gelu ships a 4-row demo dictionary. |

| Column | Type | Description |
|--------|------|-------------|
| `StallReasonId` | `INTEGER` | Reason id (matches `SIMDSamplingStats.StallReasonId`). |
| `StallReasonName` | `VARCHAR(20)` | Display / `StallsJson` key label. |
