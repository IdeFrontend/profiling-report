# `UnitUtilization.csv`

| | |
|--|--|
| **Contract object** | `UnitUtilization` |
| **Profile** | `emulate` |
| **Catalog** | [SCHEMA.md](SCHEMA.md) |

| | |
|--|--|
| Kind | table |
| Gelu rows | 736 |
| CSV file | `UnitUtilization.csv` |
| Role | Sub-Core utilization time series → variable-height swim bars (#181 / [DATA-59](../../context/decisions/DATA.md)). |

| Column | Type | Description |
|--------|------|-------------|
| `Tick` | `INTEGER` | Simulation time in ticks (→ ns via KernelInfo `frequency_ghz`). |
| `Util` | `REAL` | Utilization fraction 0..1 (accept 0..100%). Bar height. |
| `CoreId` | `INTEGER` | Hardware / simulated core id. |
| `CoreTypeId` | `INTEGER` | FK → CoreTypes (lane label AIC / AIV0 / AIV1). |

**Viewer:** `mergeSubCoreUtilization` builds a **Sub-Core utilization** swim process; same-`Tick` keeps last `Util`. Not CounterTracks ([UI-62](../../context/decisions/UI.md)).
