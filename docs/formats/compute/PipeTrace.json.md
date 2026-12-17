# `PipeTrace.json`

## UI / sample notes

Product Chrome-trace timeline for compute leaves. Timestamps / durations in **µs** (despite possible `displayTimeUnit: "ns"` label) — [formats README](../README.md) §4.

§11.14 catalog member: 流水视图显示 option **pipe trace** (default when present with other catalog files) — [DATA-56](../../context/decisions/DATA.md). Classic / sample packs may ship [`trace.json`](trace.json.md) in **ns** instead when the catalog is empty.

Product pids are often `group{N}.veccore{M}` / `group{N}.aicore{M}` with no `process_name` / `thread_name` metadata. `groupN` is a producer process group on **one** device, not a physical Card (`HardwareInfo` `npu count` is typically 1). The adapter folds those into **Onboard → Card0 → Core{N}_{M} → Vec|Cube → pipe** ([UI-71](../../context/decisions/UI.md)); `tid` (SCALAR / VECTOR / …) is the pipe leaf. Without that pid shape or `nestCardTree`, lanes stay as producer names ([DATA-35](../../context/decisions/DATA.md)).
