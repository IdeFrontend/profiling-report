# `SimtWarpOccupancy.json`

| | |
|--|--|
| **Embed** | `SimtWarpOccupancy.json` |
| **Producer Section** | **Occupancy** (Set `full`, kernel) — [COLLECTION_SECTIONS](COLLECTION_SECTIONS.md) |
| **Replay mode** | kernel |
| **Index** | [FORMAT.md](FORMAT.md) |
| **Catalog kind** | `warpOccupy` ([DATA-56](../../context/decisions/DATA.md)) |

## UI / sample notes

Preferred §11.14 CTEF basename for 流水视图显示 option **warp occupy**. SIMT Warp activity timeline in Chrome Trace format; generated when valid Warp records are collected. Timestamps / durations in **µs**.

Legacy aliases (still discovered): [`SimtWarpOccpy.json`](SimtWarpOccpy.json.md), `SimtWarpOccupy.json`, `simt_warp_occupancy.json`.

Do not confuse with [`AicoreOccupancy.json`](AicoreOccupancy.json.md) (AICore / task / block occupancy, catalog kind `occupancy`).

The 流水视图显示 control stays visible even when only this catalog file is present.
