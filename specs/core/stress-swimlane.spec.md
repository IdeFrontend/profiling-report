# Stress Swimlane Generator

| spec-id-prefix |
|----------------|
| PR-STRESS-*    |

Synthetic `SwimlaneModel` factory for playground Canvas vs WebGL paint A/B and the Onboard Card hierarchy (`generateStressSwimlane`; [UI-71](../../docs/context/decisions/UI.md)).

```ts
generateStressSwimlane(options?: StressSwimlaneOptions, preset?: StressSwimlanePreset): SwimlaneModel
stressSwimlaneStats(model: SwimlaneModel): StressSwimlaneStats
stressPresetFromQuery(value: string | null): StressSwimlanePreset
stressDefaultCollapsedIds(model: SwimlaneModel): string[]
```

## Behavior

**Hierarchy.** Presets emit one **Onboard** root with Card folders:

```text
Onboard
└── CardN
    └── CoreN
        └── Cube | Vec*
            └── ALL, SCALAR, FLOWCTRL, MTE1, CUBE, FIXP, MTE2, MTE3, CACHEMISS
```

Events only on pipe leaves. Synthetic `utilization` on folders and leaves. No Comm / Compute / HBM spacers.

**Presets (locked):**

| Preset | Cards | Cores / Card | Pipe leaves | Events / pipe | ≈ total events |
|--------|-------|--------------|-------------|---------------|----------------|
| small | 1 | Core0 × (Cube + Vec0; Vec0: 4 pipes) | 9+4=13 | 654 | **8_502** |
| medium | 2 | Core0 × (Cube + Vec0 + Vec1) | 2×3×9=54 | 6_000 | **324_000** |
| large | 2 | Core0–2 × (Cube+Vec0) = 6 cores | 2×6×9=108 | 6_667 | **~720_036** (108×6667) |
| lanes | 50 | Core0 × Cube (9 pipes) | 50×9=450 | 1 | **450** (many Cards, few events) |

Use exact integers in code so unit tests assert totals. Explicit `StressSwimlaneOptions` may override counts for tests.

**Default expand.** `stressDefaultCollapsedIds` keeps Onboard + every Card + **Core0** open; other `CoreN` folders start collapsed when a Card has 2+ cores (a sole core stays open).

**Timeline packing.** Per-thread busy time budget is `timeSpanNs * occupancy` (nanoseconds only). Idle gaps use the remaining span.

**Determinism.** Same `seed` yields identical event layouts.

**Same-unit dependencies.** After packing, pipe leaves can be wired with `EventRef` predecessors/successors. `StressSwimlaneOptions.linkDependencies` defaults **on for `small`**, **off for `medium`/`large`/`lanes`** (all-pairs nearest-per-pipe refs are too large for Sudu-class presets). When wiring runs: links stay inside that Unit (own pipe included). If A lists B as successor, B lists A as predecessor, and vice versa. `predecessor.endTime <= successor.startTime`. Each event that can link does: on every pipe in the Unit, the nearest valid successor (first start ≥ this end) and nearest valid predecessor (latest end ≤ this start) are included. Reverse edges from those nearest picks may add extra refs. Timeline-edge events may have an empty pred or succ list; the `dependencies` object is still present. Dedupes with a `${tid}:${index}` set, not a linear `some()` scan.

**Query helper.** `stressPresetFromQuery` accepts `small`/`medium`/`large`/`lanes`; unknown or null falls back to `medium`.

## Acceptance Criteria

1. **PR-STRESS-001**: Medium preset yields 1 Onboard root, 2 Cards, 54 pipe leaves, 324_000 events over 1e9 ns.
1. **PR-STRESS-002**: Same seed produces identical first events (deterministic).
1. **PR-STRESS-003**: Explicit options override preset sizes (event count and time span).
1. **PR-STRESS-004**: `stressPresetFromQuery` maps known values and falls back to `medium`.
1. **PR-STRESS-005**: When event count exceeds `timeSpanNs * occupancy`, occupancy still leaves idle gaps (not a solid 1 ns pack).
1. **PR-STRESS-006**: Tree shape is Onboard → Card → Core → Unit → pipes.
1. **PR-STRESS-007**: `stressDefaultCollapsedIds` keeps Onboard + Card + Core0 expanded; other Cores collapsed.
1. **PR-STRESS-008**: Stress models emit no `bands` (collapsed-group summary bars are computed by the viewer, not the producer).
1. **PR-STRESS-009**: Pipe-event deps stay in the same Unit, are bidirectional, and obey `pred.endTime <= succ.startTime`.
1. **PR-STRESS-010**: Every pipe event has `dependencies`; each Unit pipe contributes its nearest valid predecessor and successor.
1. **PR-STRESS-011**: `linkDependencies` defaults on for `small` and off for `medium`/`large`/`lanes`; `true` enables wiring on any preset.
1. **PR-STRESS-012**: Lanes preset yields 1 Onboard, 50 Cards, 450 pipe leaves, 450 events.

## Edge Cases

Unknown query string → `medium`. Custom options with a named preset still honor the option overrides. Dense packs that cannot fit without overlap wrap remaining events near the end of the span.

## Dependencies

[swimlane-model](./swimlane-model.spec.md).

## Changelog
- **2026-12-15** — UI-71: Onboard → Card → Core → Unit → Pipe; drop category spacers; collapse non-Core0 cores.
- **2026-11-24** — `lanes` preset: many Cards / few events for gutter windowing (`PR-STRESS-012`).
- **2026-09-03** — Stress models no longer emit `bands` (summary bars are viewer-computed); PR-STRESS-008.
- **2026-08-17** — Same-core wiring opt-in for medium/large (`linkDependencies`); Set dedupe; PR-STRESS-011.
- **2026-08-14** — Small/medium/large pipe events get same-core nearest predecessor/successor links.
- **2026-08-11** — Stress emits shared ProfilerStep bands (3/5/8 by preset).
- **2026-08-11** — Card → Core → pipe hierarchy; locked Sudu-class medium counts; default expand helper.
- **2026-08-10** — Fix busyBudget units (occupancy × span in ns; do not mix event count).
- **2026-08-10** — Spec for playground stress fixture (Canvas vs WebGL A/B).
