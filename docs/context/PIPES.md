# Pipes

Swimlane pipe tokens from the compute and emulate profiles. A row is included only when **Compute** or **Emulate** is ✅. Slot labels (`*_SLOTnn`) and chrome-trace-only names are omitted.

| Column | Meaning |
|--------|---------|
| **Pipe** | Leaf pipe token |
| **Color** | ✅ when the lane has a specified swimlane color: [`laneColorKey`](../../src/domain/laneColors.ts) maps the token to a named palette key, or the 1230 `ColorLegend` specifies a CounterTrack hue for that lane |
| **Compute** | Compute-profile pipe: product `PipeTrace` tid, classic `PIPE_*` lane, or compute pipe spec |
| **Emulate** | Emulate-profile pipe: gelu / NPUSim nest name, hist `PipeName`, memory pipe, SIMT, or BUBBLES |

Rows are ordered by profile (compute and emulate, then compute-only, then emulate-only), then by color (✅ before ❌), then by pipe name in ascending order.

| Pipe | Color | Compute | Emulate |
|------|-------|---------|---------|
| CUBE | ✅ | ✅ | ✅ |
| FIXP | ✅ | ✅ | ✅ |
| MTE1 | ✅ | ✅ | ✅ |
| MTE2 | ✅ | ✅ | ✅ |
| MTE3 | ✅ | ✅ | ✅ |
| SCALAR | ✅ | ✅ | ✅ |
| PIPE_FIX | ✅ | ✅ | ❌ |
| PIPE_MTE1 | ✅ | ✅ | ❌ |
| PIPE_MTE2 | ✅ | ✅ | ❌ |
| PIPE_MTE3 | ✅ | ✅ | ❌ |
| PIPE_S | ✅ | ✅ | ❌ |
| PIPE_V | ✅ | ✅ | ❌ |
| VECTOR | ✅ | ✅ | ❌ |
| PIPE_M | ❌ | ✅ | ❌ |
| L0A | ✅ | ❌ | ✅ |
| L0B | ✅ | ❌ | ✅ |
| L0C | ✅ | ❌ | ✅ |
| L1 | ✅ | ❌ | ✅ |
| PUSHQ | ✅ | ❌ | ✅ |
| RVECEX | ✅ | ❌ | ✅ |
| RVECLD | ✅ | ❌ | ✅ |
| RVECLP | ✅ | ❌ | ✅ |
| RVECST | ✅ | ❌ | ✅ |
| RVECSU | ✅ | ❌ | ✅ |
| SCALAR_LDST | ✅ | ❌ | ✅ |
| UB | ✅ | ❌ | ✅ |
| UNIT_UTILIZATION | ✅ | ❌ | ✅ |
| BUBBLES | ❌ | ❌ | ✅ |
| FC | ❌ | ❌ | ✅ |
| ICACHE_EVENTS | ❌ | ❌ | ✅ |
| PUSHQ_DISPATCH | ❌ | ❌ | ✅ |
| QUEUE_EVENTS | ❌ | ❌ | ✅ |
| SIMD | ❌ | ❌ | ✅ |
| SIMT | ❌ | ❌ | ✅ |

**BUBBLES**, **SIMT**, **SIMD**, **FC**, **PUSHQ_DISPATCH**, and **PUSHQ_SLOT** swimlane rows stay in the adapted model and hide in the report unless **experimentalLanes** is on ([UI-71](./decisions/UI.md)). **PUSHQ** and its queue charts stay visible. SIMD and SIMT occupancy bars are not those rows and stay visible.
