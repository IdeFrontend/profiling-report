# Playground gelu source

| spec-id-prefix |
|----------------|
| PR-PLAYGROUND-* |

The playground gelu fixture loads `data/gelu.npu-rep` through the same byte path as every other file fixture. The Source tab shows the pack's embedded source ([#385](https://github.com/IdeFrontend/profiling-report/pull/385) / [DATA-61](../../docs/context/decisions/DATA.md)): one file, `/demo/gelu_custom.cpp`. The playground does not replace that model with path placeholders.

`gelu_workspace.npu-rep` stays the missing-embed pick path ([UI-64](../../docs/context/decisions/UI.md)).

## Behavior

**Embedded file.** Opening `?fixture=gelu` adapts the pack. The source file select lists `/demo/gelu_custom.cpp`. Its text is the packed `SourceLines` body, including the kernel include. The missing-source card is not shown.

**Export.** The gelu fixture still passes the raw bytes with HTML export enabled.

## Acceptance Criteria

1. **PR-PLAYGROUND-001** — Adapted gelu source is `/demo/gelu_custom.cpp` with embedded text.
1. **PR-PLAYGROUND-002** — App gelu fixture lists that file, hides the missing-source card, and keeps HTML export.

## Changelog

- **2026-12-16** — Gelu fixture shows the packed source instead of the placeholder paths (`unpack_rep.py` and siblings).
- **2026-12-10** — Initial spec (playground gelu demo source paths).
