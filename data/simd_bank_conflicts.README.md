# simd_bank_conflicts — DetailParameter bank-conflict args smoke

Tiny emulate leaf for [#182](https://github.com/IdeFrontend/profiling-report/issues/182) ([DATA-62](../docs/context/decisions/DATA.md) / [UI-67](../docs/context/decisions/UI.md)).

| Embed | Role |
|-------|------|
| `manifest.json` | Thin `{ profile: "emulate", schemaVersion: 1 }` |
| `core_0_tracing_report_0.json` | Five `ph:"X"` events with producer `conflict_count` / `conflict_instructions` (`instr_id` 434 / 769 / 774 / 903 / 1017) plus one plain event |

Playground: `?fixture=simd_bank_conflicts`. Kept **out of Git LFS** (~2 KiB) so the pack can ship without an LFS upload. Full producer packs (e.g. [`gelu.npu-rep`](gelu.npu-rep)) may omit these args when the analyzer table is empty.
