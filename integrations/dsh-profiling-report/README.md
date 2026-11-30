# dsh-profiling-report

DeepSeek Harness (`dsh`) plugin that converts Ascend / CANN **`.npu-rep`** archives into self-contained interactive HTML reports and previews them in the sidebar.

This package ships a vendored zero-dep CLI [`vendor/npu-rep-html.mjs`](vendor/npu-rep-html.mjs) (built from this monorepo’s `npm run build:report-shell`). It does **not** embed the Vue `@huawei/profiling-report` library into Harness’s React client.

## What you get

| Surface | Behavior |
|---|---|
| Tool `npu_rep_html` | Model-callable convert: `.npu-rep` → `.html` |
| Document preview | Opening a `.npu-rep` in the sidebar converts via the host and iframes the HTML (`sandbox="allow-scripts"`) |
| CannWork bridge | Analyze / stop / optimize / open-cannwork buttons in the HTML postMessage to the client; confirm modal → `remote.session.prompt` (queue) |
| Bundled skill | `skills/npu-rep-html/SKILL.md` for agent playbooks without the plugin |

Coding Tools **interactive** HTML preview is required for the viewer (static mode strips scripts).

## CLI resolve order

`NPU_REP_HTML` → packaged `vendor/npu-rep-html.mjs` → `~/.cache/npu-rep-html/<tag>/` (Windows `%LOCALAPPDATA%`) → GitCode download (last resort).

Refresh the vendor copy whenever the report-shell changes: `npm run build:report-shell` at the monorepo root also writes `integrations/dsh-profiling-report/vendor/npu-rep-html.mjs`.

Pin a local CLI:

```sh
export NPU_REP_HTML=/path/to/npu-rep-html.mjs
```

## CannWork ↔ DSH mapping

| HTML emit (`source: npu-rep-html`) | DSH client |
|---|---|
| `cannbot-request` | Confirm modal → queue user turn with full payload JSON (no 8KB truncate) |
| `open-cannbot-stop` | Local session status `stopped` + postMessage `cannbot-sessions` (no Harness cancel API in v1) |
| `perform-optimization` | Confirm → queue optimize lead-in + `{ report_path, op_name }` |
| `open-cannwork` | Confirm → short “continue analysis” queue text |

After iframe load the client posts `set-report-meta` with the absolute `.npu-rep` path so payload `report_path` is useful. Session chrome: per-`(reportPath, scope)` map flattened into the iframe; queue accept marks the scope `completed` (injected semantics).

## Coexistence with ops-tune-workbench

Safe to install beside [ops-tune-workbench](https://gitcode.com/jinyingqi/ops-tune-workbench): different Cordis ids, tools, and UI surfaces. That plugin consumes **unpacked product directories** (OPPROF_/PROF_/npu-compute unpack) and does not register a `.npu-rep` document previewer. This plugin owns direct `.npu-rep` open + HTML viz; use ops-tune for collect → verdict → baseline.

## Install into DeepSeek Harness

```sh
cd integrations/dsh-profiling-report
pnpm install --ignore-workspace
pnpm build
dsh plugin --profile web add .
dsh web
```

Throwaway profile:

```sh
DSH_HOME=/tmp/dsh-home-npu dsh plugin --profile web add "$PWD"
DSH_HOME=/tmp/dsh-home-npu dsh web --no-open --port 47311
```

### Bundled skill

Skills are **not** installed by `dsh plugin add`. Copy or symlink the skill into a scanned root:

```sh
# project (rank 200)
mkdir -p .agents/skills
cp -R integrations/dsh-profiling-report/skills/npu-rep-html .agents/skills/

# or user dsh home (rank 400)
mkdir -p "${DSH_HOME:-$HOME/.dsh}/skills"
cp -R integrations/dsh-profiling-report/skills/npu-rep-html "${DSH_HOME:-$HOME/.dsh}/skills/"
```

Or point `dsh-skill-filesystem` `customSkillDirs` at this package’s `skills/` directory (see comments in `cordis.patch.yml`). When the skill lives under this plugin, it resolves `../../vendor/npu-rep-html.mjs` before cache/download.

## Develop

### Host-only (`--patch`)

From a [deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) checkout:

```sh
node -e "console.log(require('node:url').pathToFileURL('$PWD/src/host/index.ts').href)"
# paste into dev/cordis.yml, then:
pnpm dsh web --patch /ABS/PATH/integrations/dsh-profiling-report/dev/cordis.yml
```

`--patch` does **not** load the browser half.

### Full GUI (host + client)

```sh
pnpm build
dsh plugin --profile web add .
dsh web
# after client edits: pnpm build && hard-refresh
```

### Checks

```sh
pnpm test
pnpm run verify:skill
pnpm run e2e:smoke
```

## Layout

```text
src/shared/     resolve CLI + generate HTML (unit-tested)
src/host/       npu_rep_html tool + POST /api/dsh-profiling-report/html
src/client/     .npu-rep preview + CannWork postMessage bridge
vendor/         packaged npu-rep-html.mjs (offline convert)
skills/         npu-rep-html SKILL.md for DSH skill roots
```

## Related

- Parent library / MSTT packaging: [../../Readme.md](../../Readme.md)
- HTML CLI skill: [../../.agents/skills/npu-rep-html/SKILL.md](../../.agents/skills/npu-rep-html/SKILL.md)
- Harness plugin template: https://github.com/kun2-5code/dsh-plugin-template
