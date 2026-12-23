# `AiCoreOccupancy.csv`

| | |
|--|--|
| **Contract object** | `AiCoreOccupancy` |
| **Profile** | `emulate` |
| **Catalog** | [SCHEMA.md](SCHEMA.md) |

| | |
|--|--|
| Kind | view |
| Gelu rows | 3 |
| CSV file | `AiCoreOccupancy.csv` |
| Role | AICore first-to-last instruction intervals for the utilization overlay (MHTML §11.2.3.3; guide §3). |
| Sept 30 | **in** — fallback when [`aicore_utilization.json`](aicore_utilization.json.md) is absent ([DATA-60](../../context/decisions/DATA.md)); [aicore-utilization](../../views/aicore-utilization.md) |

One first-to-last recorded instruction span per core/component. Gaps inside the span are included; this is **not** pipeline busy time.

| Column | Type | Description |
|--------|------|-------------|
| `CoreId` | `INTEGER` | Hardware / simulated core id. *inferred* |
| `CoreTypeId` | `INTEGER` | FK → [`CoreTypes`](CoreTypes.csv.md) (`1` AIC, `2` AIV0, `3` AIV1 on gelu). *inferred* |
| `TickStart` | `(unspecified)` | Start of the recorded interval, simulator ticks. Adapter parses as integer. *inferred* |
| `TickEnd` | `(unspecified)` | End of the recorded interval, simulator ticks. Adapter parses as integer. *inferred* |

**Tick → timeline µs:** `µs = ticks / (KernelInfo.frequency_ghz × 1000)` when `frequency_ghz` is finite and &gt; 0. One span per `(CoreId, CoreTypeId)`; duplicate rows of the **same pair** collapse to `min TickStart` / `max TickEnd`. Do **not** envelope across CoreIds. Blank / non-integer `CoreId` rows are skipped. Occupancy bars mark start/end only. CSV coverage `%` (tooltip, not bar height) when adapting without JSON: `(TickEnd − TickStart) / (max TickEnd − min TickStart) × 100` over **that core’s** kept rows.
