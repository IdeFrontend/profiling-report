# `app_communication_summary.jsonl`

| | |
|--|--|
| **Embed** | `app_communication_summary.jsonl` (legacy alias `app_summary.jsonl`) |
| **Producer Section** | **Communication** ([COLLECTION_SECTIONS](COLLECTION_SECTIONS.md)) |
| **Replay mode** | **application** (Section belongs to **no Set**) |
| **Index** | [FORMAT.md](FORMAT.md) |
| **Decision** | [DATA-67](../../context/decisions/DATA.md) · board [#365](https://github.com/IdeFrontend/profiling-report/issues/365) |

## Record shape

One JSON object per line. Two categories:

| `category` | `Scope` | `Device Id` | When |
|---|---|---|---|
| `DeviceCommunicationSummary` | `"Device"` | non-negative integer | one row per identified device |
| `AppCommunicationSummary` | `"All Devices"` | `"All"` | optional whole-run row; may include `Status` |

Duration fields are **microseconds**. A value is a number, or `"NA"` when that interval (or an overlap that depends on it) is unavailable.

| Field | Meaning |
|---|---|
| `Compute Duration(us)` | Length of compute intervals on the fusion tracks |
| `Communication Duration(us)` | Length of communication intervals |
| `Overlap Duration(us)` | Length of their intersection |

Example:

```json
{"category":"DeviceCommunicationSummary","Scope":"Device","Device Id":0,"Compute Duration(us)":30,"Communication Duration(us)":10,"Overlap Duration(us)":10}
{"category":"AppCommunicationSummary","Scope":"All Devices","Device Id":"All","Compute Duration(us)":0,"Communication Duration(us)":0,"Overlap Duration(us)":0,"Status":"complete"}
```

## Viewer

Consuming surface is the existing 整体耗时 duration-breakdown bar ([UI-32](../../context/decisions/UI.md)) — not new cards. Display **ms**. `Communication Duration(us)` overlays 通信; `Overlap Duration(us)` overlays 通算重叠 (tooltip). Jsonl `Compute Duration(us)` is the fusion-track envelope and is **not** the 计算 segment — 计算 stays the remainder of the displayed task duration so the three bar parts sum to the card total. No 头开销 field in this file; `OpInfoSummary.compute_overhead_time` remains that segment when present, else 0 when this file supplies 通信 ([DATA-67](../../context/decisions/DATA.md) / PR-VM-026b). Distinct from per-op [`summary.jsonl`](summary.jsonl.md) `communication_time`. Reports have no Device Id: prefer All Devices unless that row is all-zero while a Device row has a collected duration.

## Related

- Timeline sibling: [`CommunicationTrace.json`](CommunicationTrace.json.md)
- Legacy CTEF basename: [`Communication.json`](Communication.json.md)
