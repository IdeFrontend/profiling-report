# Compute profile — data sections

**Profile:** `compute` (npu-compute / device OP profiling).

Flat list of leaf embeds (one markdown file per pack section). File name is `{section}.md` — strip `.md` to get the exact FileInfo / payload basename.

Shared container: [formats README](../README.md). Emulate: [../emulate/FORMAT.md](../emulate/FORMAT.md).
Producer collection Sections (Sets / Replay Mode): [COLLECTION_SECTIONS.md](COLLECTION_SECTIONS.md).
Producer field catalog notes: [SCHEMA.md](SCHEMA.md). UI fill crosswalk: [METRICS_AND_TRACE.md](METRICS_AND_TRACE.md). View packets: [../../views/](../../views/).

## Sections

| Section |
|---------|
| [`ArithmeticUtilization.csv`](ArithmeticUtilization.csv.md) |
| [`app_communication_summary.jsonl`](app_communication_summary.jsonl.md) |
| [`HardwareInfo.jsonl`](HardwareInfo.jsonl.md) |
| [`L2Cache.csv`](L2Cache.csv.md) |
| [`Memory.csv`](Memory.csv.md) |
| [`MemoryL0.csv`](MemoryL0.csv.md) |
| [`MemoryL1.csv`](MemoryL1.csv.md) |
| [`MemoryUB.csv`](MemoryUB.csv.md) |
| [`objdump.txt`](objdump.txt.md) |
| [`AicoreOccupancy.json`](AicoreOccupancy.json.md) |
| [`Occupancy.json`](Occupancy.json.md) |
| [`OpBasicInfo.csv`](OpBasicInfo.csv.md) |
| [`PipeTrace.json`](PipeTrace.json.md) |
| [`CommunicationTrace.json`](CommunicationTrace.json.md) |
| [`Communication.json`](Communication.json.md) |
| [`SimtWarpOccupancy.json`](SimtWarpOccupancy.json.md) |
| [`SimtWarpOccpy.json`](SimtWarpOccpy.json.md) |
| [`PipeUtilization.csv`](PipeUtilization.csv.md) |
| [`ResourceConflictRatio.csv`](ResourceConflictRatio.csv.md) |
| [`Sampling.json`](Sampling.json.md) |
| [`summary.db`](summary.db.md) |
| [`summary.jsonl`](summary.jsonl.md) |
| [`symbolizer.json`](symbolizer.json.md) |
| [`trace.json`](trace.json.md) |

## Notes

- §11.14 流水视图显示 catalog embeds (preferred: [`CommunicationTrace.json`](CommunicationTrace.json.md) / [`AicoreOccupancy.json`](AicoreOccupancy.json.md) / [`SimtWarpOccupancy.json`](SimtWarpOccupancy.json.md) / [`PipeTrace.json`](PipeTrace.json.md); legacy: [`Communication.json`](Communication.json.md) / [`Occupancy.json`](Occupancy.json.md) / [`SimtWarpOccpy.json`](SimtWarpOccpy.json.md); µs) win over classic [`trace.json`](trace.json.md) when present ([DATA-56](../../context/decisions/DATA.md)).
- Optional Ascend C / C++ source text embeds (`.asc` / `.cpp` / `.h`) have **variable** basenames; matching rules live under [`symbolizer.json.md`](symbolizer.json.md#source-text).
- Nested SQLite tables (`pc_sampling` / `PcSampling`, SourceCounter / `source_counter`, `FieldUnitMap`) are specified **inside** [`summary.db.md`](summary.db.md), not as separate files.
- **No Speed Of Light.** [`SpeedOfLightData.csv`](../emulate/SpeedOfLightData.csv.md) is produced only by npu_emulate, so npu-compute packs never carry it. The compute adapter never emits `speedOfLight` and never derives SOL from `PipeUtilization` / `Memory` / Roofline rows — the SOL section is always hidden for npu-compute ([DATA-65](../../context/decisions/DATA.md), issue [#384](https://github.com/IdeFrontend/profiling-report/issues/384)).
- Lookup accepts `Summary.jsonl` / `SUMMARY.jsonl` as the same embed; only [`summary.jsonl.md`](summary.jsonl.md) is kept.
- Producer Section / Set / Replay Mode matrix: [`COLLECTION_SECTIONS.md`](COLLECTION_SECTIONS.md).
