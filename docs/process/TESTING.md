# Testing

Automated verification for profiling-report. Complements [DEVELOPMENT.md](DEVELOPMENT.md).

## Goals

- Encode specs as executable checks **before** feature code lands.
- Keep feedback fast for parsers and view-models; use the browser for swimlane interactions.
- Prove the **library** in this repo; do not require VS Code / MSTT for CI here.

## Stack (locked)

| Layer | Tool | Role |
|-------|------|------|
| Unit | **Vitest** | `.rep` parse, CSV parse, aggregations, Trace → `SwimlaneModel`, layout math |
| Component | **Vitest + Vue Test Utils** + happy-dom | `ProfilingReport`, stats/PIPE panels, selection emits |
| E2E | **Playwright** vs Vite **playground** | Load report, zoom/pan smoke, hover tooltip, select → detail |
| Visual (future) | Playwright screenshots | Future screenshot baselines for swimlane frames; current Playwright records trace on first retry |
| Lint / types | ESLint + `vue-tsc` | Static checks in CI before tests |
| DSH integration | Node test runner + Vitest + happy-dom | Plugin host, viewer bridge, HTML export, preview flows; React/Vue client tests in `integrations/dsh-profiling-report` |

Vitest uses `happy-dom` (`vitest.config.ts`) and includes `src/**/*.spec.ts`, `tests/unit/**/*.spec.ts`, and `tests/component/**/*.spec.ts`.

No Cucumber/Gherkin in v1. Map acceptance criteria to `describe` / `it` (or `test`) titles and stable **test ids**.

## Pyramid

```text
        /\
       /E2E\        few — critical user paths on playground
      /------\
     /Component\    panels, props, emits, selection wiring
    /----------\
   /    Unit     \  majority — formats, models, pure logic
  /----------------\
```

Prefer unit tests for anything that does not need DOM or Canvas. Prefer component tests for Vue state without full browser chrome. Prefer e2e for real pointer/zoom and canvas hit paths.

## What e2e covers and excludes

**In scope (this repo)**

- Playground mounts the library with `data/sample.lite.rep` by default (or fixture bytes via `?fixture=`)
- Timeline visible; zoom/pan smoke; hover tooltip; single select → detail strip (maps to [UX_SPEC](../ui/UX_SPEC.md) scenarios S1–S3)
- Smoke that PIPE / summary panels render (S1 / S4 bars); PR-E2E-024/025 also open the details overlay and assert `summary-category-list` and its delta badges (S5)

**Out of scope (v1 CI)**

- Opening files inside the MSTT VS Code extension
- MindStudio Insight / `.bin` paths
- Full visual parity with every PNG sketch (Phase 2 screenshot suite)

MSTT integration is verified manually or via mstt’s own tests after the library is published/linked.

## Fixtures

| Source | Use |
|--------|-----|
| [`data/sample.lite.rep`](../../data/sample.lite.rep) | Playground default fixture for e2e (hydrated with sampling/overview data) |
| [`data/out.rep`](../../data/out.rep) | Alternate report fixture (`?fixture=rep`) and integration fixture |
| [`data/out.trace.json`](../../data/out.trace.json) | Real trace fixture |
| [`data/ffn_dense.trace.json`](../../data/ffn_dense.trace.json) | Standalone Chrome Trace fixture (`?fixture=ffn_dense`) |
| `data/*.npu-rep` | Pack fixtures selected by `?fixture=`: `gelu`, `gelu_workspace`, `vector_muladd` (`vector_muladd_plain.npu-rep`), `aicore_util`, `simd_bank_conflicts`, `gather_2d`, `roofline_multi`, `simt_roofline` (`simt_gather_1d_roofline.npu-rep`), `source-diff` (`source-diff/demo.npu-rep`), `npu160` (`example160.npu-rep`), `exp` (`exp-optimized.rep`) |
| `tests/fixtures/` | Reserved directory; holds only `.gitkeep`. Real fixtures live under `data/` |
| Synthetic deps / stress | In-playground fixtures (`?fixture=deps`, `?fixture=stress&scale=...`) |

DSH integration tests live in `integrations/dsh-profiling-report/tests/` (Node test runner) and `tests/vitest/` (Vitest + happy-dom). Run `pnpm test` for both suites, `pnpm run test:vitest` for the Vitest client/viewer specs alone, `pnpm run test:coverage` for v8 coverage thresholds, `pnpm run check` for typecheck, tests, build, vendor drift, skill verification, and e2e smoke, and `pnpm run e2e:smoke` for the smoke check alone.

DSH integration tests live in `integrations/dsh-profiling-report/tests/` (Node test runner) and `tests/vitest/` (Vitest + happy-dom). Run `pnpm test` for both suites, `pnpm run test:vitest` for the Vitest client/viewer specs alone, `pnpm run test:coverage` for v8 coverage thresholds, `pnpm run check` for typecheck, tests, build, vendor drift, skill verification, and e2e smoke, and `pnpm run e2e:smoke` for the smoke check alone.

Rules:

1. Do not regenerate goldens casually — review binary/JSON diffs in PR.
2. Prefer asserting structured model fields over brittle full-file string equality where possible.
3. Pack/unpack scripts under `data/` remain the reference for container layout; unit tests should match [REP_FORMAT](../formats/REP_FORMAT.md).

## Mapping FEATURE_MATRIX → tests

Every **MVP (M)** row in [FEATURE_MATRIX.md](../ui/FEATURE_MATRIX.md) must eventually have ≥1 automated test. Where behavior is **Interim**, assert the interim rule and cite [decisions/interim/](../context/decisions/interim/) in the test title or comment (e.g. thin summary, hidden overview).

Suggested id scheme:

```text
PR-FMT-001   rep header / file table parse
PR-FMT-002   embed list matches out.rep
PR-VM-001    OpBasicInfo → summary fields
PR-VM-002    PipeUtilization → PIPE bar model
PR-SWIM-001  trace.json → processes/threads/events
PR-UI-001    ProfilingReport renders with fixture
PR-UI-002    select event emits detail payload
PR-E2E-001   playground loads sample.lite.rep (UX S1)
PR-E2E-002   hover shows tooltip               (UX S3)
PR-E2E-003   click selects event               (UX S3)
```

Put the id in the test title, e.g. `it('PR-E2E-002: hover shows tooltip', …)`.

Maintain a short checklist in the PR listing matrix feature → test id(s), and optionally UX scenario ids (S1–S9). Traceability from spec to test is now machine-checked via `npm run check:specs` — see [specs/README.md](../../specs/README.md) for the spec index. Phase 2 (P2) features may land without e2e until that phase starts, but must not be marked M without tests.

## CI gate

On every PR, `.github/workflows/ci.yml` runs split jobs in parallel:

| Job | Scope |
|-----|-------|
| `static` | `lint`, `typecheck`, `check:specs`, `check:design`, `check:questions`, `check:sample` |
| `unit-scaffold` | `test:scaffold` |
| `unit-feature` | `test:feature` (with Playwright Chromium installed) |
| `e2e-scaffold` | `test:e2e:scaffold` |
| `e2e-feature` | `test:e2e:feature` sharded across 3 matrix jobs |
| `html-report` | `build:report-shell`, `check:html-report` |
| `dsh-profiling-report` | `pnpm` typecheck, tests, build, vendor drift check, `verify:skill`, and `e2e:smoke` |

GitHub Actions sets `CI=true`, so the smoke fails on missing required artifacts or HTML conversion errors; the optional `dsh` profile install check stays optional.

The `verify` aggregator job needs every split job and fails unless each succeeds. Keep the job name `verify` so branch protection that requires it stays attached.

- `npm run ci` runs root lint, typecheck, doc/spec checks, scaffold tests, feature tests (`test:feature`), scaffold e2e, HTML report check, and DSH `npu-rep-html.mjs` vendor drift check. It does not run feature e2e.
- `npm run ci:tdd` runs `npm run ci` then `npm run test:e2e:feature` (feature e2e).

Do not merge if tests for the touched matrix IDs are missing or red.

## Local commands

Actual scripts in `package.json` and `integrations/dsh-profiling-report/package.json`:

```bash
npm test                     # vitest run (unit + component; includes co-located src/**/*.spec.ts)
npm run test:scaffold        # scaffold unit/component tests
npm run test:feature         # feature unit/component tests (all specs except scaffold)
npm run test:e2e             # playwright test (all e2e)
npm run test:e2e:scaffold    # playground.spec.ts (PR-SCAFFOLD-004 only)
npm run test:e2e:feature     # feature.spec.ts (incl. PR-E2E-017), hover-gap-measure.spec.ts, topology-zoom-geometry.spec.ts
npm run check:specs          # spec ↔ test traceability
npm run ci                   # root CI aggregate without feature e2e
npm run ci:tdd               # ci + feature e2e
npm run playground           # vite playground for manual checks

# In integrations/dsh-profiling-report
pnpm test                    # Node test runner for tests/*.test.ts + Vitest tests/vitest/**
pnpm run test:vitest         # Vitest client/viewer tests only (happy-dom)
pnpm run test:coverage       # Vitest + v8 coverage thresholds
pnpm run check               # typecheck + test + build + vendor:check + verify:skill + e2e:smoke
pnpm run verify:skill        # verify the packaged skill drop-in
node scripts/verify-skill-dropin.mjs --skill <dir>  # verify another skill directory
pnpm run e2e:smoke           # DSH smoke check (strict when CI=true)
```

## Renderer testing notes

- Assert against `SwimlaneModel` and the `SwimlaneRenderer` interface (setModel / setView / hitTest), not WebGL internals.
- Canvas vs WebGL backends should share the same contract tests; swap implementations without rewriting e2e selectors that use `data-testid` on Vue chrome.
- Pixel-perfect Canvas assertions are discouraged in unit tests; Playwright screenshot baselines are future work. Current Playwright records a trace on first retry.

## Related specs

- Formats: [REP_FORMAT](../formats/REP_FORMAT.md), [METRICS_AND_TRACE](../formats/compute/METRICS_AND_TRACE.md)
- UI: [INTERACTIONS](../ui/INTERACTIONS.md), [FEATURE_MATRIX](../ui/FEATURE_MATRIX.md)
- Architecture: [ARCHITECTURE](../architecture/ARCHITECTURE.md)
