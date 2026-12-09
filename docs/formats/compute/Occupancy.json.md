# `Occupancy.json`

| | |
|--|--|
| **Embed** | `Occupancy.json` |
| **Producer Section** | Any **kernel** mode Section ([COLLECTION_SECTIONS](COLLECTION_SECTIONS.md)) |
| **Replay mode** | kernel |
| **Index** | [FORMAT.md](FORMAT.md) |
| **Catalog kind** | `occupancy` ([DATA-56](../../context/decisions/DATA.md)) |

## UI / sample notes

§11.14 catalog CTEF embed for 流水视图显示 option **occupancy** (task / block occupancy timeline). Chrome Trace; retains replay tags and original system counter values. Timestamps / durations in **µs**.

**Not** the Occupancy Section’s warp file ([`SimtWarpOccupancy.json`](SimtWarpOccupancy.json.md)), **not** PIPE 占用率 ([`PipeUtilization.csv`](PipeUtilization.csv.md)), and **not** emulate `AiCoreOccupancy.csv`.

Present with other catalog files → toolbar radio menu; alone → swimlane without the selector. 统计分析 hides while this kind is selected (non-`pipeTrace`).
