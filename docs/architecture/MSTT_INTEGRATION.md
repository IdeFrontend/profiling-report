# MSTT Integration

How the profiling-report Vue library plugs into Huawei OP DevTools (`mstt`) beside MindStudio Insight.

## Viewer boundary

| File type | Viewer |
|-----------|--------|
| `.csv` | Existing `CsvEditorProvider` |
| `.bin` | **MindStudio Insight** (`InsightDataViewerPanel` + `profiler_server`) — unchanged |
| `.json` | **profiling-report** when the file is Chrome Trace (same swimlane path as embedded `trace.json`; analytics aside hidden without CSV pack). Non-trace JSON policy: host decides; default do not send opaque Insight JSON here. |
| `.npu-rep` | **profiling-report** panel ([PROC-2](../context/decisions/PROC.md)). Hardware or **simulator** leaf — library detects via `manifest.json` ([PROC-8](../context/decisions/PROC.md)); host does **not** need a second extension ([PROC-6](../context/decisions/PROC.md)). |

Do **not** inject the library into Insight iframes. Insight remains a sealed third-party shell.

## Integration pattern

Mirror first-party Vue panels such as `StTestResultsPanel`:

1. Add a webview panel entry under MSTT `web/src/views/panels/profiling-report/` (name TBD).
2. Depend on the profiling-report package from the `web` workspace.
3. Host class (`ProfilingReportPanel` or similar): `createOrShow`, `HtmlTransformer` / Vite multi-entry HTML, typed postMessage if the panel shell needs extension APIs.
4. Pass report bytes (or path → extension reads file → posts buffer) into the Vue app; mount `<ProfilingReport :source="…" />`. Do **not** pass `allowHtmlExport` (it defaults false) or `experimentalLanes` (it defaults false, so BUBBLES, SIMT, SIMD, FC, PUSHQ_DISPATCH, and PUSHQ_SLOT swimlane rows stay hidden; PUSHQ and its queue charts stay visible). Offline HTML is engineer/CI share-out via `npu-rep-html`, not the MSTT webview packaging form. Hosts that want in-viewer download must serve `/npu-rep-html-template.txt` and pass `allowHtmlExport`.

Relevant existing MSTT touchpoints (paths may drift; search symbols):

| Step | Location (approx.) |
|------|--------------------|
| Performance file open | `plugin/src/class/operate-tree-provider.ts` → `openPerformanceFile` |
| View facade | `plugin/src/service/view-service.ts` |
| Opener | `plugin/src/core/view/view-opener.ts` |
| Insight panel | `plugin/src/class/insight-data-viewer-panel.ts` |
| Results scan | `plugin/src/core/performance/performance-run-data.ts` (`csv` \| `bin` \| `json` today) |
| Vue panel example | `plugin/src/class/st-test-results-panel.ts` + `web/src/views/panels/st-test-results/` |
| Architecture doc | `mstt/docs/performance.md` |

## Required MSTT changes (implementation phase)

1. **Scan / tree:** include `.npu-rep` in performance result file discovery (`PerformanceRunData.scanSubFiles` or equivalent).
2. **Open dispatch:** branch `openPerformanceFile` / `ViewOpener` for `.npu-rep` **and** Chrome Trace `.json` → profiling-report panel; keep `.bin` → `openInsight`. Do **not** register `.rep` / `.ncrep` as product open types ([PROC-2](../context/decisions/PROC.md)).
3. **Panel registration:** flavor/constants panel type id; contribute to `package.json` views/commands as needed.
4. **Dependency:** workspace package or npm link to profiling-report; Vite resolves Vue SFC from the library.
5. **i18n:** host-owned strings for “Profiling report”, load errors, etc. Map IDE/extension language → `locale` (`zh-CN` \| `en`, or `zh*` / `en*` prefixes) and pass it into the library. Library chrome uses [`src/i18n`](../../src/i18n/index.ts); see [LOCALIZATION.md](../ui/LOCALIZATION.md).
6. **User guide:** library emits `open-user-guide` with the URL; the host opens it after validating that it is http(s). Optional `userGuideUrl` on `<ProfilingReport>` overrides the library default. When omitted, the default follows `locale`: Chinese / omitted → `https://gitcode.com/cann/asc-vscode/blob/master/profiling-report.md`; English (`en*`) → `https://gitcode.com/cann/asc-vscode/blob/master/profiling-report.en.md`. In MSTT webviews, listen for `open-user-guide` and call `openExternal`.

## Message split (optional)

If the panel HTML is thin and the library runs entirely in the webview:

- Extension → webview: `{ type: 'load', bytes: ArrayBuffer, fileName, theme, locale }` (and theme/locale push messages when the IDE language changes)
- Webview → extension: `{ type: 'ready' | 'error' | 'select', … }`

Prefer feeding the library via Vue props inside the webview when possible (`:locale="locale"`); use postMessage only for host capabilities (save dialog, open external, theme/locale push).

**查看全部 (DATA-33d):** when the library emits `view-full-csv` with `{ fileName, text }`, the host should open the CSV in a **new editor tab** (or equivalent). Playground may use a blob URL in a new browser tab.

## Capabilities

Host may pass capability flags so the library hides Phase 2 UI until ready. **Canonical union** is defined in [COMPONENTS.md](COMPONENTS.md) (`ReportCapability`), including at least:

`roofline` | `memoryDiagram` | `dependencies` | `hardwareDetails` | `sourceTab` | `cacheTab` | `aicpu` | `measureMode`

**`sourceTab` (UI-37).** Derived on report packs (`.rep` / npu-rep / emulate) only when a non-mock `reportModel.sourceCorrelation` adapted. Packs without Source embeds omit the flag and the 源码 control. Pure Chrome Trace omits it. Host `capabilities` override replaces adapter flags — include `'sourceTab'` and a non-mock model to keep the tab when overriding. Hosts that open Source must serve the Sudu worker (`suduWorkerUrl` prop; same-origin). The editor uses the browser’s generic `monospace` family with no fallback stack; no font assets are required.

**`resolveSourceFile` ([#175](https://github.com/IdeFrontend/profiling-report/issues/175)).** Optional prop on `<ProfilingReport>`:

```ts
resolveSourceFile?: (request: {
  fileName: string;  // symbolizer FileName (often absolute)
  basename: string;  // e.g. gather_2d.asc
}) => Promise<string | null>;
```

Compute packs may ship [`objdump.txt`](../formats/compute/objdump.txt.md) / [`symbolizer.json`](../formats/compute/symbolizer.json.md) / [`summary.db`](../formats/compute/summary.db.md) without Ascend C source ([compute FORMAT](../formats/compute/FORMAT.md)). The library only looks inside pack payloads; it never opens disk paths. When adapted source text is the `// missing source embed: …` placeholder, the library calls this hook (once per missing file). Return UTF-8 source text to fill the editor (async after first paint is supported); return `null` or throw to keep the placeholder. Skip is automatic when [`.asc` / `.cpp`](../formats/compute/symbolizer.json.md#source-text) is already in the pack. The returned text is checked against the pack's recorded lines ([`objdump.txt`](../formats/compute/objdump.txt.md) source annotations); a disagreement surfaces the out-of-sync dialog ([#374](https://github.com/IdeFrontend/profiling-report/issues/374)). Hosts (VS Code / MSTT) should implement the hook via `workspace.fs` (Remote-SSH-safe) with an allowlist (workspace folders + report directory). View packet: [source](../views/source.md).

**`pickSourceWorkspace` (source workspace, [UI-64](../context/decisions/UI.md)).** One optional prop requests every source file with a path and fills the ones the pack omitted:

```ts
import * as vscode from 'vscode';
import type {
  PickSourceWorkspace,
  SourceWorkspaceFile,
} from '@huawei/profiling-report';

export const pickSourceWorkspace: PickSourceWorkspace = async (request) => {
  const picked = await vscode.window.showOpenDialog({
    canSelectFiles: false,
    canSelectFolders: true,
    canSelectMany: false,
  });
  const folder = picked?.[0];
  if (!folder) return null;
  const files: SourceWorkspaceFile[] = [];
  for (const { basename } of request) {
    const found = await vscode.workspace.findFiles(
      new vscode.RelativePattern(folder, `**/${basename}`),
      '**/{.git,node_modules}/**',
      1,
    );
    const uri = found[0];
    if (!uri) continue;
    files.push({
      path: vscode.workspace.asRelativePath(uri, false),
      text: new TextDecoder().decode(await vscode.workspace.fs.readFile(uri)),
    });
  }
  return { files };
};
```

Pass it as `:pick-source-workspace="pickSourceWorkspace"`. The hook receives the deduped `{ fileName, basename }` of every source file with a path, packed text included. The browser host opens a directory picker (`window.showDirectoryPicker()`) and reads only the requested basenames; VS Code / MSTT opens a folder and reads through `workspace.fs`, so Remote-SSH works. The library itself never opens a disk path.

**Fill only placeholders.** `workspaceSourceResolver` matches a picked file by exact path, then the longest shared suffix, then basename; an ambiguous tier counts as a miss, and a case-insensitive second pass runs before giving up. Only files whose text is still `// missing source embed: …` are replaced. Text already packed in the leaf stays authoritative and is never overwritten; `null`, a throw, or no match leaves the placeholder and the button visible when the model has a path-bearing file.

**Two buttons, two sides.** Workspace controls render only when the host passes the hook and the shown model has at least one path-bearing source file (`sourceResolveRequests(model).length > 0`), so empty and all-pathless models keep panes and View options with no inert picks. The single-pane Source tab shows **Pick source workspace** (`sourceWorkspacePick`) in the pane bar only while that gate holds and Sudu reports no load error, including path-bearing real-text and placeholder files. A missing-source placeholder also draws the `pr-sudu-pane__no-content` card with its own pick while that gate holds ([PR-SOURCE-037](../../src/ui/SourceView/SourceView.spec.md)), and a load error hides the bar pick. Source diff (源码对比) shows one button per pane: left = open report, right = the baseline row, both labelled `sourceImport` with the card pick keeping `sourceWorkspacePick` / `sourceWorkspaceBaselinePick`, each gated on the hook and a path-bearing file on that side. The right button shows whenever the hook exists and the baseline has at least one path-bearing source file, whether the baseline holds placeholders or packed text; an all-pathless baseline hides it. The picker receives every file with a path. Compare enablement and the default pair are described under **Compare mode** below; row 0 keeps its numeric aside role. A baseline pick writes a local overlay keyed `${baselineId}:${operatorId}` and never mutates the cached pack.

**Compare mode (源码对比, [UI-65](../context/decisions/UI.md)).** 源码对比 is enabled when the open report has a non-mock source correlation and at least one baseline is checked. No baseline source model is required. Compare opens on the first checked baseline whose adapted pack resolves a source correlation — `operatorReports[operatorId]?.reportModel.sourceCorrelation`, falling back to `reportModel.sourceCorrelation` — else on the first checked baseline.

The compare header carries two inline selectors. The report selector lists only checked baselines and titles each entry through `baselineDisplayTitle`. The operator selector lists the selected baseline's declared `operators`, falling back to the pack's operator keys, then `summary.opName`. Picking a different report moves the pair to that baseline and resets the operator to its default; re-picking the current report keeps the operator. Picking an operator swaps only the right pane.

A selected baseline with no source model or no files keeps the left pane and shows an explicit empty right pane (`sourceDiffBaselineEmpty`), with no workspace button. The right workspace pick shows while the hook exists, the baseline has at least one path-bearing file, and the title is set: it stays for a pack that carries source text or a baseline whose files all resolved, while an all-pathless baseline, a load error, or the placeholder's own no-content card pick hides the bar button.

Removing the selected checked baseline moves the pair to the baseline now at the removed position (else the last checked one) and resets the operator. Removing the last one exits compare. A manual exit or a new open report clears the pair, so the next open seeds the default again. Until the user picks a different report or an operator, each late `baselineReports` swap re-runs the default pair.

**Exported source text.** Only an open-report fill records matched text, keyed by file path and limited to files that changed from placeholder to real. `export-html` passes that map to `stitchHtmlReport`, which injects `window.__NPU_SOURCE_TEXTS__` before the report bytes; the exported shell rebuilds a pick with `sourceWorkspaceFromTexts` and fills the same placeholders. A baseline fill never enters the export. The CLI (`--source-workspace <dir>` on both generators) reads a directory with the same text-only rules, limited to source extensions (`.asc`, C/C++ sources and headers) and skipping dotfiles such as `.env`.

MVP/M1 host can pass `[]` or omit; library shows summary, PIPE, M1 detail tabs, and timeline without requiring capability flags for those. `memoryDiagram` / measure chrome may be gated.

`roofline` is derived when the report yields usable points; a host `capabilities` prop overrides the derived set wholesale.

**Baselines (对比基线).** Optional props on `<ProfilingReport>` — the baseline list is **host-owned** (the library renders and selects, never persists; host persistence via props/state, see [ARCHITECTURE](ARCHITECTURE.md)):

```ts
baselines?: Baseline[];           // { id, name, path, operators?, pickedAt? }
baselineRows?: BaselineRow[];     // { id, baselineId, operatorId } — row 0 is the primary
baselineReports?: BaselineReports; // { [baselineId]: { baselineId, report: AdaptedReport } }
pickBaselineFile?: () => Promise<{ path: string; name?: string } | null>;
recentBaselines?: Baseline[];     // the host's own report list for Add Recent
```

The toolbar's add-baseline control renders only when `pickBaselineFile` is provided. The hook opens the host file dialog (MSTT: VS Code open dialog / `workspace.fs`; return the absolute path and a display name — the library never reads the filesystem itself, same contract as `resolveSourceFile`; return `null` to cancel). The popover is a checkbox view of `recentBaselines`: every toggle and 添加报告文件 / **Add report file** emits `update:baselines` immediately (the checked set IS `baselines`); 基线对比 / **Compare baselines** emits `compare-baselines` to start comparing and closes the picker; while comparing the same slot is 取消对比 / **Cancel comparison**, which emits `cancel-comparison` (the root clears the rows and keeps the checked set). There is no Add baseline step. A pick joins as a checked entry immediately (`{ id, name, path, pickedAt }` — a path already in `recentBaselines` reuses that row's id and operators; only a path with no row mints a fresh id; `name` falls back to the path basename, `pickedAt` = the file mtime). Rows title through `baselineDisplayTitle` — a generated id (the OPPROF run id, a uuid, nothing) is replaced by the report filename + the timestamp.

**Comparison rows.** The aside renders one comparison row per `baselineRows` entry — `基线N` + the report dropdown (the checked set) + the operator dropdown (that baseline pack's operators) — with `+` to add a row and `−` on every row but the first. Every edit (add / remove / report switch / operator pick) emits the whole edited list as `update:baselineRows`; rows are host-owned like the checked baseline list. The root prunes rows whose baseline left the checked list; comparison starts only from 基线对比 / **Compare baselines**, which defaults one row to the first checked baseline when no rows exist; a checked set without rows is the plain, non-comparing state. 取消对比 / **Cancel comparison** clears the rows and keeps the list. The first row is the primary and cannot be removed; a row's operator defaults to the pack operator **matching the open report's opName**, else the pack's first, and a report switch resets it to that default. The host persists the rows where it sees fit (`globalState` / workspace storage). **Comparison data:** MSTT adapts each checked baseline's bytes via the public `loadReportSource` and passes `baselineReports` keyed by baseline id; packs stay cached while the baseline is checked, so a row switch to an already-adapted report paints in place, and a row whose pack is still missing paints no comparison. Row 0 drives the aside's inline deltas; the other rows are compared separately (never averaged) and surface only in the per-value hover popups — the current value plus every row's own value + delta. The bundled web glue synthesizes demo multi-operator packs for every adapted baseline so the dropdowns and popups paint per-operator values; entries without backing bytes (or an adaptation failure) degrade to no comparison for that row, never to the viewer's error state.

**Checkbox view.** MSTT passes its live **Performance results tree** as `recentBaselines` (`id` = the record `key`, `name` = the record `title` — the opprof run folder name `OPPROF_<YYYYMMDDHHMMSS>_<16 uppercase letters>` or the file-map basename — `path` = the record `dirPath`); the picker renders one checkbox per record; every toggle applies the checked set immediately (`update:baselines`). Pressing the comparison bar closes the baselines popover. The host persists the values where it sees fit (`globalState` / workspace storage). **Both bundled hosts already pass the contract** through the shared glue `src/host/baselinesHost.ts` — the playground (`playground/App.vue`, where the **baselines** link opens the picker; the checked set always starts empty) and the exported HTML shell (`report-shell/App.vue`, hidden file input; it passes no `recentBaselines` — a single file has no `/data` fixtures, so its picker shows the empty state plus the footer (添加报告文件 / **Add report file** + 基线对比 / **Compare baselines**)) — so the offline artifact carries the control; a new host must do the same or the control stays hidden. The glue keeps the list and rows in session state only (no persistence in the library or the bundled hosts); a custom pick lives until the page reloads, exactly like the other playground demo values. Browser hosts fabricate a display pseudo-path (`name (size B, mtime)`) because a File object exposes no real path — `ponytail:`-bounded, opaque identity; MSTT must return the absolute path from its own dialog.

## Non-goals for MSTT in v1

- Removing Insight download / `profiler_server` for `.bin`
- Replacing CSV custom editor
- Building a Vue performance-results tree (native tree stays)

## Success check

From an OP project with `opprof` (or `fileMapList`) containing a `.npu-rep`:

1. File appears in Performance results tree.
2. Click opens profiling-report panel (not Insight).
3. Swimlane + PIPE stats render from embedded data.
4. Clicking a `.bin` still opens Insight.
