# `aicore_utilization.json`

| | |
|--|--|
| **Profile** | `emulate` |
| **Role** | AICore utilization / coverage overlay (MHTML §11.2.3.3; guide §3) |
| **Sept 30** | **in** — [FORMAT.md Viewer packer](FORMAT.md#viewer-packer-sept-30); [aicore-utilization](../../views/aicore-utilization.md) |

Optional leaf Chrome Trace JSON. Preferred source when present (already µs + coverage `%`).

## Shape

Top-level object with `traceEvents` (and often a misleading `displayTimeUnit: "ns"` — **treat event `ts`/`dur` as µs**, same class as [DATA-46](../../context/decisions/interim/DATA.md#data-46)).

| Event | Role |
|-------|------|
| `ph:"M"` `process_name` / `thread_name` | Metadata; thread names **AIC** / **AIV0** / **AIV1** |
| `ph:"X"` complete | **One** coverage bar per component (not a multi-sample `ph:C` series; [DATA-60](../../context/decisions/DATA.md)) |

### `ph:"X"` fields

| Field | Meaning |
|-------|---------|
| `name` | Component label (`AIC` / `AIV0` / `AIV1`) |
| `ts` | Interval start (**µs** on the timeline axis) |
| `dur` | Interval duration (**µs**) |
| `args.utilization` | Coverage percent string (e.g. `"68.81%"`) or numeric `0..1` / `0..100` — [DATA-60](../../context/decisions/DATA.md) |

**Coverage meaning:** component first-to-last span ÷ overall first-to-last span across recorded components. Gaps inside a component span are included; this is **not** pipeline busy time (guide §3).

## Gelu

Three `ph:"X"` events (AIC / AIV0 / AIV1) matching [`AiCoreOccupancy.csv`](AiCoreOccupancy.csv.md) after `frequency_ghz` tick→µs.
