# dsh-profiling-report

DeepSeek Harness (`dsh`) plugin that converts Ascend / CANN **`.npu-rep`** archives into self-contained interactive HTML reports and previews them in the sidebar.

This package wraps the published zero-dep CLI [`npu-rep-html.mjs`](https://gitcode.com/opdevtools/plugin_release) (same pipeline as [`.agents/skills/npu-rep-html`](../../.agents/skills/npu-rep-html/SKILL.md)). It does **not** embed the Vue `@huawei/profiling-report` library into Harness’s React client.

## What you get

| Surface | Behavior |
|---|---|
| Tool `npu_rep_html` | Model-callable convert: `.npu-rep` → `.html` |
| Document preview | Opening a `.npu-rep` in the sidebar converts via the host and iframes the HTML (`sandbox="allow-scripts"`) |
| Bundled skill | `skills/npu-rep-html/SKILL.md` for agent playbooks without the plugin |

Coding Tools **interactive** HTML preview is required for the viewer (static mode strips scripts).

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

Pin a local CLI (skip GitCode download):

```sh
export NPU_REP_HTML=/path/to/npu-rep-html.mjs
```

### Bundled skill (Phase 0)

Skills are **not** installed by `dsh plugin add`. Copy or symlink the skill into a scanned root:

```sh
# project (rank 200)
mkdir -p .agents/skills
cp -R integrations/dsh-profiling-report/skills/npu-rep-html .agents/skills/

# or user dsh home (rank 400)
mkdir -p "${DSH_HOME:-$HOME/.dsh}/skills"
cp -R integrations/dsh-profiling-report/skills/npu-rep-html "${DSH_HOME:-$HOME/.dsh}/skills/"
```

Or point `dsh-skill-filesystem` `customSkillDirs` at this package’s `skills/` directory (see comments in `cordis.patch.yml`).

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
src/client/     .npu-rep document previewer (iframe)
skills/         npu-rep-html SKILL.md for DSH skill roots
```

## Related

- Parent library / MSTT packaging: [../../Readme.md](../../Readme.md)
- HTML CLI skill: [../../.agents/skills/npu-rep-html/SKILL.md](../../.agents/skills/npu-rep-html/SKILL.md)
- Harness plugin template: https://github.com/kun2-5code/dsh-plugin-template
