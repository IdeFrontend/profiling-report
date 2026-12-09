# `app_communication_summary.jsonl`

| | |
|--|--|
| **Embed** | `app_communication_summary.jsonl` |
| **Producer Section** | **Communication** ([COLLECTION_SECTIONS](COLLECTION_SECTIONS.md)) |
| **Replay mode** | **application** (Section belongs to **no Set**) |
| **Index** | [FORMAT.md](FORMAT.md) |
| **Open** | [DATA-64](../../context/questions/DATA.md) · board [#365](https://github.com/IdeFrontend/profiling-report/issues/365) |

## Producer notes

Per-device computation time, communication time, and overlap time. Generated when devices are identified.

## Viewer

**Not adapted yet.** Closest existing surface: `OpInfoSummary` communication / overhead / overlap fields in [`summary.jsonl`](summary.jsonl.md) → duration breakdown bar. Do not invent a parser or new cards until DATA-64 lands (sample JSONL or field list + UI role).

## Related

- Timeline sibling: [`CommunicationTrace.json`](CommunicationTrace.json.md)
- Legacy CTEF basename: [`Communication.json`](Communication.json.md)
