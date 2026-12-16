# Speed Of Light

| | |
|--|--|
| **Id** | `speed-of-light` |
| **Panel / component** | `SpeedOfLightPanel` → `src/ui/StatsAside/SpeedOfLightPanel/` |
| **Capability** | _(none)_ — the `reportModel.speedOfLight` carrier is the gate |
| **Phase** | M2 |
| **Unification** | `adapt-mapper` (emulate only — npu-compute never carries SOL) |
| **Sept 30 (emulate)** | **in** when the producer packs `SpeedOfLightData.csv` |

## Sketches

![SOL card (1130 Roofline / Throughput state)](../ui/source/1130/RooflineThroughput/screenshot.png)

The card chrome (bars, hatch, axis) comes from this export. Its **placement** differs from the mock: issue [#384](https://github.com/IdeFrontend/profiling-report/issues/384) moves it out of the **Roofline 性能模型** section into its own stacked section directly after Roofline.

## Purpose

Shows the producer's **Speed Of Light (SOL) [%]** for the operator: how close **Cube**, **Vector**, and **Memory** came to their hardware peaks. The three metrics are calculated independently by the producer's analyzer; the viewer renders them, it does not derive them from Roofline or any other metric. The table is produced only by the simulator (npu_emulate, the `emulate` profile); npu-compute (device) reports never carry it and never show the section (issue [#384](https://github.com/IdeFrontend/profiling-report/issues/384)).

## View-model

| Field | Role | Required? |
|-------|------|-----------|
| `reportModel.speedOfLight.bars[]` | Cube / Vector / Memory rows, each with the raw unclamped `ratio` (`SolThroughput / 100`) | **Required to show** |
| capability `speedOfLight` | _(none — not part of the public capability set)_ | — |

Bars are emitted in canonical Cube / Vector / Memory order. A metric whose row is missing, `NA`, blank, non-numeric, or negative is omitted; a real 0 is valid. The ratio is stored unclamped (it may exceed 1); the view clamps only the painted width and the integer percent label to 0–100%.

## Hide rule

No bars → `reportModel.speedOfLight` omitted and the section omitted ([DATA-30](../context/decisions/DATA.md)). The section has no capability flag and does not depend on `roofline.points`; a SOL-only report shows it while the Roofline section stays hidden. For **npu-compute** the section is always hidden: the device profile does not carry `SpeedOfLightData.csv`, the compute adapter never emits the carrier, and no placeholder card is drawn.

## Compute fill

None — SOL is **emulate-only** (issue [#384](https://github.com/IdeFrontend/profiling-report/issues/384)). `adaptPayloads` (the npu-compute path) never reads `SpeedOfLightData.csv`, never derives bars from `PipeUtilization` / `Memory` / Roofline rows, and never sets `reportModel.speedOfLight`; even a compute pack that happened to pack the table renders no SOL section.

## Emulate fill

| Adapted field | Embed | Columns / notes | Status |
|---------------|-------|-----------------|--------|
| `speedOfLight.bars[]` | [`SpeedOfLightData.csv`](../formats/emulate/SpeedOfLightData.csv.md) | `SolType` + `SolThroughput`; duplicate metric rows keep the last finite value; `AnalysisState.csv` `speed_of_light` gate | `adapt-mapper` |
| not used | `PipeUtilizationHist.csv` / `PipesUtilization.csv` / `RooflinePoints.csv` / `RooflineBandwidthPeaks.csv` / `roofline.json` | SOL is **not** derived from pipe occupancy or Roofline (issue #384) | — |

The producer writes a `MEMORY` row only when the DDR data was collected and valid; when it is absent the Memory bar is simply omitted (it does not mean 0).

Demo data: [`data/gelu.npu-rep`](../../data/gelu.npu-rep) packs `SpeedOfLightData.csv` (Cube 22.0 / Vector 74.5 / Memory 38.25) and a passing `speed_of_light` row in `AnalysisState.csv`, so playground `?fixture=gelu` shows the card. Thin pack [`data/simt_gather_1d_roofline.npu-rep`](../../data/simt_gather_1d_roofline.npu-rep) (`?fixture=simt_roofline`) keeps a second SOL-only smoke.

## Related

- Spec: [SpeedOfLightPanel.spec.md](../../src/ui/StatsAside/SpeedOfLightPanel/SpeedOfLightPanel.spec.md)
- Decision: [DATA-65](../context/decisions/DATA.md) — standalone SOL section fed by `SpeedOfLightData.csv`; [DATA-37f](../context/decisions/interim/DATA.md#data-37f) — 内存单元 / 通路 / 搬运 tabs stay omitted
- Format: [`SpeedOfLightData.csv`](../formats/emulate/SpeedOfLightData.csv.md)
- Producer contract: npu-simulator [`sol_data_format.md`](https://gitcode.com/cann/npu-simulator/blob/master/npusim/prof/docs/sol_data_format.md)
- Issue: [#384](https://github.com/IdeFrontend/profiling-report/issues/384)
