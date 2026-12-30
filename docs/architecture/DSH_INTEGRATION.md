# DeepSeek Harness integration

The Cordis plugin at [`integrations/dsh-profiling-report/`](../../integrations/dsh-profiling-report/) opens `.npu-rep` / `.rep` / `.ncrep` archives in a DeepSeek Harness (DSH) sidebar tab and exposes the `npu_rep_html`, `npu_rep_open`, `npu_rep_compare`, `npu_rep_stage`, and `npu_rep_report` tools. The same plugin serves the web profile (`dsh web`) and the desktop app; both renderers run the same client bundle, while the desktop profile is managed by the Electron shell.

## Surfaces

| Surface | Implementation |
|---|---|
| Document preview | Client half `src/client/index.ts` registers slot `sidebar.right.tab.document` and a `documentPreviews` definition for `npu-rep`, `rep`, `ncrep` with `priority: 'extension'`. |
| Native viewer | `POST /api/dsh-profiling-report/bytes` → vendored Vue IIFE `vendor/viewer/viewer.js` → `mountProfilingReport`. This is the default path and includes baseline comparison. |
| HTML fallback | `POST /api/dsh-profiling-report/html` → sandboxed iframe. Opt in with `window.__DSH_NPU_REP_PREVIEW__ = 'iframe'`. |
| Open tool | `npu_rep_open` validates a report path and the client tool view opens it in the sidebar through the public `openFile` callback. |
| Compare tool | `npu_rep_compare` validates two reports, writes a comparison descriptor, and the client opens the native comparison in the sidebar. Both tool views render a compact card in the chat. |
| HTML tool | Host half `src/host/index.ts` exposes `npu_rep_html` and resolves the vendored CLI; a workspace-relative `input` resolves against the session working directory. |
| Run inbox | `npu_rep_stage` copies a measured archive into the workspace inbox. The watcher converts and registers eligible entries, retries failures, and rebuilds the registry after restart. `npu_rep_report` publishes explicitly, `/reports` lists registry entries, and `/report` serves a registered report to a sandboxed tab. CANN Workbench shows its task report in Performance analysis. |
| CannWork bridge | Native preview → confirm → `remote.session.prompt` (queue). The preview tracks the queued turn with `remote.session.wait` and settles the section to `completed` once its request left the inbox queue and the session is idle with no pending input; an `input-required` stop (approval/question) is polled at a 1 s floor instead of being treated as finished. Scope statuses are recorded under the report path open when the status arrives, so switching files in a reused preview keeps each report's sessions separate. The iframe fallback uses `postMessage`, and both paths leave `CannbotPayload.collected_at` empty: neither has the archive collection time, so neither fabricates a view-time timestamp. |
| Skill | [`skills/npu-rep-html/`](../../integrations/dsh-profiling-report/skills/npu-rep-html/SKILL.md). `dsh plugin add` does not install skills; copy it separately. |

## Chat open and compare (public APIs)

Both tools use public extension points only:

- `npu_rep_open({ path, cwd? })` validates the report with the same path allowlist as `/bytes` and returns the resolved path. The client registers a `tool.call.toolview` view keyed `npu_rep_open`; the view calls the public `ToolCallOwnerProps.openFile` callback to open the report in the sidebar.
- `npu_rep_compare({ current, baseline, operator?, cwd? })` validates both reports, writes a comparison descriptor under `<current dir>/.dsh/compare/`, and returns its path. `operator` accepts a multi-operator baseline pack's stable id or its display label: the tool resolves the label to the id before comparing, writes that id into the descriptor, and rejects an operator that matches neither instead of silently comparing the pack root. The client view keyed `npu_rep_compare` opens the descriptor through `openFile`. The plugin also registers a `documentPreviews` definition for `.npu-rep-compare.json`; that previewer fetches the descriptor and both reports and mounts `ProfilingReport` with `initialBaseline`, using the public `createBaselinesHost` initial option.
- Both views render a compact card in the chat: report names (basenames), the operator when supplied, a status chip, and an "Open in sidebar" action. Auto-open is guarded by call id plus `sessionStorage` so replaying a conversation does not reopen old tabs.
- The comparison descriptor is a plain JSON file (`{ v, current, baseline, operator? }`) with absolute report paths; `operator` is the resolved baseline operator id, so the sidebar seeds the same operator the chat summary used. It is a public, inspectable artifact.
- Archive routes (`/bytes`, `/html`, `/publish`) resolve paths under host-side roots only: `DSH_PROFILING_REPORT_ROOTS`, the live session working directory, and the directories of the inputs the plugin's tools accepted in that session (absolute paths, or relative paths resolved through an explicit `cwd`; recorded host-side, and a request body never contributes roots). The live directory is resolved from the tab's session id through the DSH `sessions` and `workingDirectory` services, so a report opened directly from Files, and a preview tab restored after restart, stay readable without env configuration. When a live directory resolves, it replaces the cwd the tools learned from the session's durable header, so a session that moved its working directory stops serving the previous one; the directories of tool-accepted inputs stay roots. The session id is a capability token, not an authenticated identity: it selects one host-resolved workspace, so any local caller of the preview routes that knows a live session id can read that session's workspace, and the routes rely on the DSH client being trusted. A report opened with `npu_rep_open` or `npu_rep_compare` therefore stays readable in the sidebar even when it sits outside the workspace.
- `/bytes` has two size limits. `MAX_REPORT_BYTES` (512 MiB) bounds the octet-stream body, which the native viewer needs as one buffer. `MAX_JSON_ENVELOPE_BYTES` (32 MiB) bounds the base64 JSON fallback, because that envelope also holds the base64 text and its serialized copy. Above the JSON cap the host answers `413` with the report size and the client retries octet-stream once; if that fails too, the error carries the size instead of being decoded in the renderer. When the base64 fallback receives a non-JSON gateway page, the client reports `bytes failed (HTTP <status>)` instead of the JSON parser message.
- The bundled skill tells the agent when to call `npu_rep_open` vs `npu_rep_compare` and to answer with one short line after the tool.
- Sidebar chrome and tool cards ship `en` / `zh` / `ru` dictionaries; tool descriptions stay English because they are model-facing.

## Host, client, and viewer halves

- Host: `src/host/index.ts` → `lib/index.js` (ESM, Node). Cordis and `dsh-tools` resolve from the running profile, not from the bundle.
- Client: `src/client/index.ts` → `lib/client.js` (CJS, browser). Only `react` is external; everything else is bundled.
- Viewer: `viewer/` is a Vite app that imports the repository library from `src/`, so `vendor/viewer/viewer.js` and `vendor/viewer/viewer.css` must be rebuilt after library changes with `pnpm run build:viewer`. Build from an LF checkout (Linux, or a worktree with `core.autocrlf=false`): the bundle embeds Vue scope ids hashed from relative source paths plus source text, so a CRLF checkout produces a different bundle and fails `pnpm run vendor:check`.
- `lib/` is generated and ignored; `vendor/viewer/` is committed so the installed plugin does not need a Vite build.
- sql.js is bundled from its browser export, which requests `sql-wasm-browser.wasm`. The plugin publishes the byte-identical vendored `sql-wasm.wasm` under both names, and the host-provided `locateFile` takes precedence over the public `/sqljs/sql-wasm.wasm` path. This keeps the Source stalls available in the DSH native preview.

## Install and update

Build the deployable tarball:

```sh
cd integrations/dsh-profiling-report
pnpm install                      # only when the package has no node_modules
pnpm run build:all                # viewer + host/client
pnpm run pack:bundle              # dsh-profiling-report-<version>.tgz
```

Web profile:

```sh
dsh plugin --profile web add <tarball>
dsh web
```

Desktop profile:

1. Quit the DeepSeek Harness app.
2. `dsh plugin --profile desktop add <tarball>`. The CLI can add/remove plugins in the Electron-managed profile while the app is closed.
3. Start the app; the host loads `~/.dsh/profiles/desktop`.
4. Bump the package `version` whenever the client bundle changes. The plugin graph `rev` changes with the version, so the renderer fetches the fresh bundle; reusing a version can leave a cached client.

## Client activation invariants

- Cordis guards service property access. Reading `ctx.get('remote').session` outside the plugin's inject set throws `cannot get property "remote.session" without inject`. The exception escapes `apply()`, the entry is marked failed (`dsh-profiling-report: failed`), and neither the document slot nor the `documentPreviews` definition registers. The file then falls back to text/unviewable (for example, an external editor offer).
- Resolve optional services through nested `ctx.inject([...])`; keep the value lazy. See `src/client/remoteSession.ts`.
- Keep `documentPreviews` out of the top-level `inject` list. Wait for it through nested inject, the `internal/service` event, or the bounded poll, so a sibling-service visibility gap cannot park the fiber.
- Keep the top-level `inject` list to services that are always available (`slots`, `locale`).

## Verification

### Web

1. Start `dsh web` and open the UI.
2. Open Files → a `.npu-rep` report.
3. The sidebar mounts the native viewer: `#dsh-profiling-report-style` exists and `[data-testid="profiling-report"]` appears.
4. The console has no `dsh-profiling-report: failed` line.

### Desktop

Run checks in the Electron app, not in the web UI.

1. Prefer a separate Electron instance for automation: launch the app through Playwright `_electron` with a temporary `--user-data-dir`. If the app ignores that switch, quit the running instance first and start the app from the same shell.
2. Open a workspace report, then repeat the DOM checks above. The plugin style element and `[data-testid="profiling-report"]` prove the native mount.
3. Baseline comparison: open `data/exp-optimized.rep`, use the Baselines toolbar, add `data/exp-baseline.rep`, and Compare. The summary should read current `4.79 µs`, baseline `50.94 µs`, delta `46.15`, operator `exp_kernel`. In a narrow window the toolbar button moves into the overflow menu; widen the window or use that menu.
4. After install or update, restart the app and confirm the profile dependency in `~/.dsh/profiles/desktop/package.json` and the host process's `profiles/desktop` argument.
5. Confirm the renderer loaded the new client bundle: the cached client module map references the current plugin `rev`, not the previous one.

### Package checks

```sh
cd integrations/dsh-profiling-report
pnpm run check                # typecheck + tests + build + vendor:check + verify:skill + e2e:smoke
pnpm test                     # node --import tsx --test tests/*.test.ts
pnpm run build:all
pnpm run verify:skill
node scripts/verify-skill-dropin.mjs --skill <dir>   # verify another skill directory
```

`pnpm run check` needs only this package's install: `tsconfig.json` maps the `sql.js` types used by the shared repo-root `src/` sources imported by `src/host/index.ts` to this package's `@types/sql.js`, so typecheck runs without a repo-root `node_modules`. The full test suite must run through the `tsx` loader (`pnpm test`): `tests/host.test.ts` imports the host half, which pulls in the repo-root `src/` sources that use extensionless imports, so plain `node --test tests/*.test.ts` fails with `ERR_MODULE_NOT_FOUND` on that chain and also needs the package install for `@deepseek-ai/dsh-tools`. `pnpm run e2e:smoke` imports the same TypeScript modules and runs through the same loader (`node --import tsx scripts/e2e-smoke.mjs`), on the supported Node runtime. `pnpm run build:all` resolves the toolchain from this package's pinned install first and falls back to the monorepo install.

CI runs the plugin gate in the `dsh-profiling-report` job: `pnpm install --frozen-lockfile --ignore-scripts` (lifecycle scripts stay off so the pack-time `prepare` build cannot overwrite the committed viewer bundle), `pnpm run typecheck`, `pnpm test`, and `pnpm run vendor:check`, so the package suite and the committed viewer bundle are checked on every PR. With `CI=true`, `e2e:smoke` fails on missing required artifacts or HTML conversion errors; local runs keep the network-skip warning. The optional `dsh` profile install check stays optional in both local and CI runs.

### Known limitations

- Desktop window/session state is Electron-managed; always restart the app after a plugin update.

## Related

- [Package README](../../integrations/dsh-profiling-report/README.md)
- [MSTT integration](MSTT_INTEGRATION.md)
- [npu-rep-html skill](../../.agents/skills/npu-rep-html/SKILL.md)
