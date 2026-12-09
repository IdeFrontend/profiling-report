# `SIMDStallsByLine.csv`

| | |
|--|--|
| **Contract object** | `SIMDStallsByLine` |
| **Profile** | `emulate` |
| **Catalog** | [SCHEMA.md](SCHEMA.md) |

| | |
|--|--|
| Kind | table |
| Gelu rows | 0 |
| CSV file | `SIMDStallsByLine.csv` |
| Role | Per-source-line SIMD stall map for the Source pane **SIMD Stall Sampling** column ([DATA-64](../../context/decisions/DATA.md)). Often empty without a source map (gelu: 0 rows). |

| Column | Type | Description |
|--------|------|-------------|
| `SourceFileId` | `INTEGER` | FK → SourceFiles. |
| `DebugInfoLineNum` | `INTEGER` | 1-based source line. |
| `StallsJson` | `TEXT` | JSON object reason-name → sample count (same shape as `SIMDStallsByAddr`). |
