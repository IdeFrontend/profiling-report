# `AicoreOccupancy.json`

| | |
|--|--|
| **Embed** | `AicoreOccupancy.json` |
| **Producer Section** | Any **kernel** mode Section ([COLLECTION_SECTIONS](COLLECTION_SECTIONS.md)) |
| **Replay mode** | kernel |
| **Index** | [FORMAT.md](FORMAT.md) |
| **Catalog kind** | `occupancy` ([DATA-56](../../context/decisions/DATA.md)) |

## UI / sample notes

Preferred §11.14 catalog CTEF basename for 流水视图显示 option **occupancy** (AICore / task / block occupancy timeline). Chrome Trace; retains replay tags and original system counter values. Timestamps / durations in **µs**.

Legacy alias (still discovered): [`Occupancy.json`](Occupancy.json.md).

**Not** the Occupancy Section’s warp file ([`SimtWarpOccupancy.json`](SimtWarpOccupancy.json.md)), **not** PIPE 占用率 ([`PipeUtilization.csv`](PipeUtilization.csv.md)), and **not** emulate [`AiCoreOccupancy.csv`](../emulate/AiCoreOccupancy.csv.md).

The 流水视图显示 control stays visible even when only this catalog file is present. 统计分析 hides while this kind is selected (non-`pipeTrace`).
