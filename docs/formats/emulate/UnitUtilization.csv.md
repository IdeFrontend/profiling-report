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
| Role | Sub-Core utilization time series → swim CounterTrack Card (#181 / [DATA-63](../../context/decisions/DATA.md)). |

| Column | Type | Description |
|--------|------|-------------|
| `Tick` | `INTEGER` | Simulation time in ticks (→ ns via KernelInfo `frequency_ghz`). |
| `Util` | `REAL` | Utilization fraction 0..1 (accept 0..100%). CounterTrack `v = Util × 100`. |
| `CoreId` | `INTEGER` | Hardware / simulated core id. |
| `CoreTypeId` | `INTEGER` | FK → CoreTypes (lane label AIC / AIV0 / AIV1). |

**Viewer:** `mergeSubCoreUtilization` builds a **Sub-Core utilization** CounterTrack Card (step-after, AICore / Trace util paint); same-`Tick` keeps last `Util` ([UI-68](../../context/decisions/UI.md)).
