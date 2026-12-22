# Test catalog

Index of test layers and stable **test ids**. Spec-to-test traceability lives in the spec files and is validated by `npm run check:specs` (`node scripts/check-spec-coverage.mjs`). See [specs/README.md](../specs/README.md) for the spec index, [docs/process/TESTING.md](../docs/process/TESTING.md) for the testing strategy, and [decisions/interim/](../docs/context/decisions/interim/).

## Current layers

| Layer | Location | Count | Command |
|-------|----------|-------|---------|
| Unit | `tests/unit/*.spec.ts`, co-located `src/**/*.spec.ts` | 56 + 73 files | `npm test` |
| Component | `tests/component/*.spec.ts` | 3 files | `npm run test:feature` |
| E2E | `tests/e2e/*.spec.ts` (Playwright) | 4 files | `npm run test:e2e` |
| DSH integration | `integrations/dsh-profiling-report/tests/*.test.ts` | 16 files | `pnpm test` in `integrations/dsh-profiling-report` |

The tables below map product specs and interim decisions to stable test ids.

## Scaffold (Milestone 1 — green)

| Id | Layer | File | Status |
|----|-------|------|--------|
| PR-SCAFFOLD-001 | unit | `tests/unit/scaffold.spec.ts` | green |
| PR-SCAFFOLD-002 | unit | `tests/unit/scaffold.spec.ts` | green |
| PR-SCAFFOLD-003 | component | `src/ui/ProfilingReport/ProfilingReport.spec.ts` | green |
| PR-SCAFFOLD-004 | e2e | `tests/e2e/playground.spec.ts` | green |

## Feature (Milestone 2+ — green)

| Id | Layer | File | Spec / interim |
|----|-------|------|----------------|
| PR-FMT-001 | unit | `tests/unit/parseRep.spec.ts` | REP_FORMAT |
| PR-FMT-002 | unit | `tests/unit/parseRep.spec.ts` | REP_FORMAT, DATA-31a |
| PR-VM-001 | unit | `tests/unit/viewModels.spec.ts` | DATA-33a |
| PR-VM-002 | unit | `tests/unit/viewModels.spec.ts` | DATA-28 |
| PR-VM-003 | unit | `tests/unit/viewModels.spec.ts` | DATA-32a, DATA-32 |
| PR-SWIM-001 | unit | `tests/unit/swimlaneModel.spec.ts` | COMPONENTS |
| PR-TIME-001 | unit | `tests/unit/formatTime.spec.ts` | UI-40 / UI-45 |
| PR-VIEW-001..003 | unit | `tests/unit/viewState.spec.ts` | INTERACTIONS, COMPONENTS |
| PR-RENDER-001..002 | unit | `tests/unit/canvasRenderer.spec.ts` | SwimlaneRenderer |
| PR-JSON-001..002 | unit | `tests/unit/loadReportSource.spec.ts` | PROC-3 standalone CTEF |
| PR-UI-001 | component | `tests/component/ProfilingReport.feature.spec.ts` | UX S1 |
| PR-UI-002 | component | `tests/component/ProfilingReport.feature.spec.ts` | INTERACTIONS |
| PR-UI-003 | component | `tests/component/ProfilingReport.feature.spec.ts` | DATA-30, VIEW_DATA_REQUIREMENTS |
| PR-UI-004 | component | `tests/component/ProfilingReport.feature.spec.ts` | UX S2 zoom-to-fit |
| PR-UI-005 | component | `tests/component/ProfilingReport.feature.spec.ts` | Search |
| PR-UI-006 | component | `tests/component/ProfilingReport.feature.spec.ts` | PROC-3 hide aside |
| PR-UI-007 | component | `tests/component/ProfilingReport.feature.spec.ts` | Time overview brush |
| PR-E2E-001 | e2e | `tests/e2e/feature.spec.ts` | UX S1, DATA-31a |
| PR-E2E-002 | e2e | `tests/e2e/feature.spec.ts` | UX S3 |
| PR-E2E-003 | e2e | `tests/e2e/feature.spec.ts` | UX S3 |
| PR-E2E-004 | e2e | `tests/e2e/feature.spec.ts` | UX S2 |
| PR-E2E-005 | e2e | `tests/e2e/feature.spec.ts` | PROC-3 |
| PR-E2E-006 | e2e | `tests/e2e/feature.spec.ts` | Overview brush + cursor line |
| PR-E2E-007 | e2e | `tests/e2e/feature.spec.ts` | WebGL dependency curves (`ffn_dense`) |
| PR-E2E-008 | e2e | `tests/e2e/feature.spec.ts` | Measure toggle active + masked design icon retints |

Put the id in the test title, e.g. `it('PR-E2E-002: hover shows tooltip', …)`.
