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
| Role | Sub-Core utilization time series → AIC / AIV0 / AIV1 CounterTrack; the chart stays while the unit folder is expanded (#181 / [DATA-63](../../context/decisions/DATA.md)). |

| Column | Type | Description |
|--------|------|-------------|
| `Tick` | `INTEGER` | Simulation time in ticks (→ ns via KernelInfo `frequency_ghz`). |
| `Util` | `REAL` | Utilization fraction 0..1 (accept 0..100%). CounterTrack `v = Util × 100`. |
| `CoreId` | `INTEGER` | Hardware / simulated core id. |
| `CoreTypeId` | `INTEGER` | FK → CoreTypes (lane label AIC / AIV0 / AIV1). |

**Viewer:** `attachEmulateUtilizationLanes` attaches one step-after CounterTrack per `(CoreId, CoreTypeId)` onto the matching AIC / AIV0 / AIV1 unit folder; same-`Tick` keeps last `Util` inside that series ([UI-68](../../context/decisions/UI.md)). Labels come from `CoreTypes.csv` when present, else the occupancy default map `1`/`2`/`3` → AIC / AIV0 / AIV1. Unresolved `CoreTypeId` rows and blank / non-integer `CoreId` rows are skipped.
