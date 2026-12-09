# `SIMDStallsByAddr.csv`

| | |
|--|--|
| **Contract object** | `SIMDStallsByAddr` |
| **Profile** | `emulate` |
| **Catalog** | [SCHEMA.md](SCHEMA.md) |

| | |
|--|--|
| Kind | table |
| Gelu rows | 8 |
| CSV file | `SIMDStallsByAddr.csv` |
| Role | Per-PC SIMD stall sample map for Source \| SASS **SIMD Stall Sampling** ([DATA-64](../../context/decisions/DATA.md) / [UI-69](../../context/decisions/UI.md)). Gelu ships multi-reason demo JSON (totals from `SIMDSamplingStats`). |

| Column | Type | Description |
|--------|------|-------------|
| `SourceInstrAddr` | `INTEGER` | Report PC (join to AsmMetrics / SourceInstructions). |
| `StallsJson` | `TEXT` | JSON object reason-name → sample count. Non-empty object wins over `SIMDSamplingStats` aggregation for that PC; `{}` / empty → fall back to stats. |
