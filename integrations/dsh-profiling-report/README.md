# dsh-profiling-report

DeepSeek Harness (`dsh`) plugin: open Ascend / CANN **`.npu-rep`** (and classic cann-rep) archives **natively** in the web sidebar (Vue `@huawei/profiling-report` mounted from thin React chrome). HTML convert remains for share/CI only.

The Cordis React client stays purity-clean (`react` only). The Vue library ships as a separate Vite IIFE under `vendor/viewer/`, loaded at preview time.

| Surface | Behavior |
|---|---|
| Sidebar preview | Open a `.npu-rep` in Files → host `/bytes` → Vue `ProfilingReport` mount |
| Tool `npu_rep_html` | Model-callable convert to a sibling `.html` file (share/export) |
| CannWork bridge | Report buttons → confirm → `remote.session.prompt` (queue) |
| Bundled skill | `skills/npu-rep-html/` (optional; **not** installed by `dsh plugin add`) |

**Preview tip:** click the **`.npu-rep`** in the Files sidebar. Do not convert to HTML first. Emergency rollback: `window.__DSH_NPU_REP_PREVIEW__ = 'iframe'` (HTML convert + sandboxed iframe).

## Requirements

- [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) CLI **`dsh` ≥ 0.2.2-rc.1** (`dsh --version`)
- Node **20.18+ / 22.19+ / 24+**
- **Web** profile (`dsh web`). The **desktop** profile is Electron-managed; the CLI cannot install plugins into it.

## Install (local / linked)

From this package directory:

```sh
cd integrations/dsh-profiling-report   # or: cd /path/to/dsh-profiling-report
pnpm install --ignore-workspace        # if node_modules missing
pnpm run build:all                     # Vite viewer + Cordis host/client
dsh plugin --profile web add .
dsh web
```

### Deployable tarball (one file for DSH)

DSH installs **npm bundles**, not a single `.js`. Pack this plugin into one `.tgz` (includes `lib/`, `vendor/viewer/`, wasm/Sudu, `npu-rep-html`, patch):

```sh
cd integrations/dsh-profiling-report
pnpm install --ignore-workspace
pnpm run pack:bundle    # → dsh-profiling-report-0.1.0.tgz (runs build:all first)
dsh plugin --profile web add ./dsh-profiling-report-0.1.0.tgz
dsh web                 # restart profile after install
```

Not a literal single JS file: Cordis needs host + client + `cordis.patch.yml` + vendored viewer assets. The `.tgz` is the deployable unit.

What that does:

1. Builds `vendor/viewer/` (Vue IIFE + CSS), `vendor/assets/` (sql.js WASM + Sudu worker), `lib/index.js` (host), `lib/client.js` (browser).
2. `dsh plugin --profile web add .` runs pnpm in `~/.dsh/profiles/web`, adds a `link:` dependency, and appends `dsh-profiling-report` to `dsh.profile.bundles`.
3. `dsh web` boots the profile (default http://127.0.0.1:3080).

### Install from an absolute path

```sh
dsh plugin --profile web add /absolute/path/to/dsh-profiling-report
dsh web
```

Build that package first (`pnpm run build:all` there) so `lib/` and `vendor/` exist.

### After code changes

```sh
pnpm run build:all   # refresh viewer + lib/
dsh web              # restart (or hard-refresh the browser if only the client half changed)
```

You do **not** need to re-run `dsh plugin add` unless `package.json` / `cordis.patch.yml` / the package name changed.

### Uninstall

```sh
dsh plugin --profile web remove dsh-profiling-report
```

### Optional: install the agent skill

`dsh plugin add` does **not** register skills. To make `npu-rep-html` discoverable:

```sh
mkdir -p .agents/skills
cp -R integrations/dsh-profiling-report/skills/npu-rep-html .agents/skills/
```

## Verify

1. Start `dsh web` and open the UI.
2. In Files, open a `.npu-rep` (e.g. monorepo `data/gelu.npu-rep`).
3. The right sidebar should show the interactive report (native Vue mount — not “preview unavailable”).

Checks in this package:

```sh
pnpm test
pnpm run verify:skill
pnpm run e2e:smoke
```

## Preview modes

| Mode | How | Notes |
|---|---|---|
| **native** (default) | `POST /api/dsh-profiling-report/bytes` → `mountProfilingReport` | Playground/MSTT contract |
| **iframe** | `POST /api/dsh-profiling-report/html` → sandboxed iframe | Set `window.__DSH_NPU_REP_PREVIEW__ = 'iframe'` |

## CLI resolve order (HTML export only)

`NPU_REP_HTML` → packaged `vendor/npu-rep-html.mjs` → `~/.cache/npu-rep-html/<tag>/` → GitCode download.

```sh
export NPU_REP_HTML=/path/to/npu-rep-html.mjs   # optional pin
```

## CannWork ↔ DSH

Native path: library emits → React confirm → `remote.session.prompt` (queue).  
Iframe fallback still uses `postMessage` (`source: npu-rep-html` ↔ `dsh-profiling-report`).

| Emit | DSH client |
|---|---|
| `cannbot-request` | Confirm → queue full payload JSON |
| `open-cannbot-stop` | Local status `stopped` + sessions update |
| `perform-optimization` | Confirm → optimize lead-in + `{ report_path, op_name }` |
| `open-cannwork` | Confirm → short “continue analysis” text |

## Coexistence with ops-tune-workbench

Safe beside [ops-tune-workbench](https://gitcode.com/jinyingqi/ops-tune-workbench): different Cordis ids and surfaces. Ops-tune owns unpacked product dirs; this plugin owns direct `.npu-rep` open + Vue viz.

## Develop

**Full GUI:** `pnpm run build:all && dsh plugin --profile web add . && dsh web`

Viewer-only (from monorepo, needs root `node_modules` for vue/vite):

```sh
pnpm run build:viewer
```

## Layout

```text
src/shared/     path allowlist, bytes reader, routes, preview mode
src/host/       npu_rep_html tool + /bytes + /html + /assets/*
src/client/     .npu-rep preview (native mount + iframe fallback) + CannWork
viewer/         Vite Vue host (mountProfilingReport IIFE)
vendor/viewer/  built viewer.js + viewer.css
vendor/assets/  sql-wasm.wasm + sudu-worker.js
vendor/         npu-rep-html.mjs (share/export CLI)
skills/         npu-rep-html SKILL.md
```

## Related

- Parent library: [../../Readme.md](../../Readme.md)
- HTML skill: [../../.agents/skills/npu-rep-html/SKILL.md](../../.agents/skills/npu-rep-html/SKILL.md)
- Plugin template: https://github.com/kun2-5code/dsh-plugin-template
