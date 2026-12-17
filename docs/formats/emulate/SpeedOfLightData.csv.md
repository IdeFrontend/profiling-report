# `SpeedOfLightData.csv`

| | |
|--|--|
| **Contract object** | `SpeedOfLightData` |
| **Profile** | emulate (npu_emulate) — the only producer; npu-compute reports never carry it and never render SOL |
| **Catalog** | [SCHEMA.md](SCHEMA.md) (demo-packed in [`data/gelu.npu-rep`](../../../data/gelu.npu-rep); thin pack [`data/simt_gather_1d_roofline.npu-rep`](../../../data/simt_gather_1d_roofline.npu-rep)) |

| | |
|--|--|
| Kind | table |
| CSV file | `SpeedOfLightData.csv` |
| Role | Producer-calculated **Speed Of Light (SOL) [%]** per metric — consumed directly by the viewer, never re-derived. |
| Shipped | when non-empty; the viewer omits the SOL section when the file is absent |
| Demo | [`data/gelu.npu-rep`](../../../data/gelu.npu-rep) (playground `?fixture=gelu`) packs Cube 22.0 / Vector 74.5 / Memory 38.25 with a passing `speed_of_light` row; thin pack [`data/simt_gather_1d_roofline.npu-rep`](../../../data/simt_gather_1d_roofline.npu-rep) (`?fixture=simt_roofline`) |

| Column | Type | Description |
|--------|------|-------------|
| `SolType` | `VARCHAR(8)` | Metric identifier: `CUBE`, `VECTOR`, or `MEMORY`. Primary key — one row per metric. |
| `SolThroughput` | `REAL` | Throughput as a percentage of the corresponding hardware peak. |

## Contract

Authoritative schema: npu-simulator `npusim/prof/docs/sol_data_format.md` ([link](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/docs/sol_data_format.md)); analyzer `SpeedOfLightAnalyzer`.

- Only metrics that could be computed are present. When the DDR calculation is unavailable the `MEMORY` row is absent while the compute rows are still written — absence is **not** zero. A real 0 is valid data.
- `CUBE`: `ideal_mmad_cyc / summed_kernel_time × 100`, with the ideal cycles weighted by each MMAD instruction's `MatrixADtype` peak.
- `VECTOR`: `(SIMD_count / peak_ipc_SIMD + SIMT_count / peak_ipc_SIMT) / summed_kernel_time × 100` per AIV subcore type; 0 when no AIV subcore is active.
- `MEMORY`: DDR bytes over the active-window duration ÷ the chip-level `peak_bandwidth_map["OUT"]` × 100, sampled on the DFI clock.
- Before consuming a snapshot, check the latest [`AnalysisState.csv`](AnalysisState.csv.md) row with `AnalysisName = 'speed_of_light'`: `AnalysisPassed = 1` means success; a failed entry must not be rendered using rows left from an earlier snapshot. Table existence alone does not prove the analyzer ran.
- The three metrics must not be combined into one utilization figure: MEMORY runs on a different clock domain and the compute denominators sum kernel time per participating core.

## Viewer mapping

Only the emulate adapter reads the table (`speedOfLightFromSources` in `src/adapters/speedOfLight.ts` → `reportModel.speedOfLight`). The npu-compute adapter never reads it, so the SOL section stays hidden for device reports.

| Cell | Mapping |
|------|---------|
| `SolType` | `CUBE` → bar `cube`, `VECTOR` → `vector`, `MEMORY` → `memory` (case-insensitive; unknown ids skipped) |
| `SolThroughput` | `ratio = value / 100` (raw unclamped fraction; a negative value is invalid telemetry and is skipped) |
| row presence | one bar per present metric, canonical Cube / Vector / Memory order; missing row omits that bar |
| `AnalysisState.csv` | when packed, the latest `speed_of_light` row must pass; absent state still adapts |

See [speed-of-light](../../views/speed-of-light.md) and [DATA-65](../../context/decisions/DATA.md).
