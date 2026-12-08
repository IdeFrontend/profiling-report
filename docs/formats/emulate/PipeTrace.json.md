# `PipeTrace.json`

| | |
|--|--|
| **Profile** | `emulate` |
| **Role** | Timeline swimlane (µs) |
| **Decision** | [DATA-46](../../context/decisions/interim/DATA.md#data-46) |

Producer **MUST** convert simulation ticks → **µs** when packing. When absent, native `core_*_tracing_report_*.json` may be merged ([FORMAT.md Viewer packer](FORMAT.md#viewer-packer-sept-30)).

## Event `args` (selection Parameters)

Complete (`ph:"X"`) instruction events may carry producer `args`. The swimlane adapter copies them onto `SwimEvent.args`; the bottom **详情** Parameters column renders non-hidden keys verbatim ([event-details](../../views/event-details.md)).

For guide §10 SIMD Bank Conflicts (Scatter/Gather), the producer attaches:

| Args key | Role |
|----------|------|
| `conflict_count` | Bank-conflict count for the selected instruction event |
| `conflict_instructions` | Conflicting instruction identifier(s) / payload for that event |

Absent keys → omit those rows ([DATA-30](../../context/decisions/DATA.md)). The viewer does **not** synthesize these from [`UBBankConflicts.csv`](UBBankConflicts.csv.md) ([DATA-62](../../context/decisions/DATA.md) / [UI-67](../../context/decisions/UI.md)).

## Example

Chrome Trace Event JSON with `ts` / `dur` in microseconds. See [views/timeline](../../views/timeline.md).
