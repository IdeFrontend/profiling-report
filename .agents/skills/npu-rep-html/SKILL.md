---
name: npu-rep-html
description: >
  Generate a self-contained interactive HTML report from an Ascend/CANN `.npu-rep`
  (or classic cann-rep) profiling archive, and document the DSH sidebar flow.
  For "open <report>" call `npu_rep_open`; for "compare A with B" call
  `npu_rep_compare` — the plugin opens the native sidebar and renders a compact
  comparison card. Use the HTML export only for share/CI; do not convert to HTML
  for open or compare. When exporting, prefers a bundled `npu-rep-html.mjs`
  (env pin or dsh-profiling-report vendor), then the user cache, then fetches the
  latest GitCode release when needed. Installs Node >= 20 when missing or older.
  Works on Linux, macOS, and Windows.
---

# npu-rep HTML report

## One-shot open / compare

`npu_rep_open` and `npu_rep_compare` are one-shot UI actions. After calling either tool, do NOT call any other tool (no read/grep/pwsh/think), do NOT inspect the archive, and do NOT edit files. The tool result contains the final user-facing summary; reply with it in the user's language and stop. The sidebar is the analysis surface.

Turn a `.npu-rep` into one offline HTML file (interactive swimlane viewer). Needs **Node ≥ 20** and **`npu-rep-html.mjs`**. Prefer a local/bundled copy; only then use the [opdevtools/plugin_release](https://gitcode.com/opdevtools/plugin_release) GitCode release (fallback tag `1.5.5`). Do not publish or commit an ad-hoc downloaded script into the skill folder (the plugin may ship a monorepo-built `vendor/npu-rep-html.mjs`).

## Not this skill

If the user only wants to **open / preview / view** or **compare** reports inside DeepSeek Harness:

1. Do **not** load this skill for that request, convert, screenshot, or read the plugin source.
2. With `dsh-profiling-report` installed:
   - `открой <report>` / `open <report>` → call `npu_rep_open` with `path` (workspace-relative or absolute). The plugin opens the native preview in the sidebar.
   - `сравни A с B` / `compare A with B` → call `npu_rep_compare` with `current`, `baseline`, and optional `operator`. The plugin opens the comparison in the sidebar and renders a compact comparison card in the chat.
   - After `npu_rep_open`, answer with one short line: `Opened <name> in the sidebar.` (in the user's language).
   - After `npu_rep_compare`, answer in the user's language with a compact summary built from the tool result:
     ```
     Сравнение открыто в боковой панели.
     - Current: <opName> — <taskDurationUs> µs
     - Baseline: <opName> — <taskDurationUs> µs
     - Δ duration: <magnitude> µs (<decrease/increase>)
     - Operator: <operator>
     ```
     Use only the numbers returned by the tool (`summary.current`, `summary.baseline`, `summary.taskDuration`); do not invent other metrics. The full analysis is in the sidebar.
   - This is one-shot: do not run Think/Read/Pwsh or inspect the reports after the tool; answer with the tool's summary and stop.
3. Without the plugin: say so in one line and offer either install (`dsh plugin --profile <name> add <path-to-dsh-profiling-report>`) or an HTML export via this skill — do not start converting until they choose.

On Windows, including Git Bash (`uname -s` is `MINGW*`, `MSYS*`, or `CYGWIN*`), use the PowerShell blocks and `%LOCALAPPDATA%`. Do not install the Linux tarball there. On PowerShell, call `curl.exe`, not `curl` (`curl` is an alias of `Invoke-WebRequest`).

## Resolve the script

Order: **`NPU_REP_HTML` → bundled vendor → cache → GitCode download**.

1. If `NPU_REP_HTML` is set, use that path and do not download. If it is missing or not a file, stop and report the path.
2. If unset, look for a packaged vendor script (must exist, non-empty, first line `#!/usr/bin/env node`):
   - Skill under the Cordis plugin: `../../vendor/npu-rep-html.mjs` relative to this `SKILL.md` (`…/dsh-profiling-report/skills/npu-rep-html/` → `…/dsh-profiling-report/vendor/npu-rep-html.mjs`).
   - Skill under this monorepo `.agents/skills/npu-rep-html/`: `../../../integrations/dsh-profiling-report/vendor/npu-rep-html.mjs` relative to this `SKILL.md`.
   - If that file is usable, use it and skip cache/download.
3. Else resolve a cache path for the newest GitCode release that lists `npu-rep-html.mjs` (no token). Do **not** trust `releases/latest` alone — newer toolkit tags often omit this asset:

```bash
curl -fsSL "https://api.gitcode.com/api/v5/repos/opdevtools/plugin_release/releases?per_page=20&page=1"
# repeat page=2.. until you find assets[].name == npu-rep-html.mjs; pick the highest X.Y.Z tag
```

On Windows: `curl.exe -fsSL` with the same URLs. From that release’s `assets`, take `npu-rep-html.mjs` and use its `browser_download_url` (or `https://gitcode.com/opdevtools/plugin_release/releases/download/<tag>/npu-rep-html.mjs`). If no release lists the asset, fall back to tag `1.5.5`.

4. Cache path:
   - Linux and macOS: `$HOME/.cache/npu-rep-html/<tag>/npu-rep-html.mjs`
   - Windows: `%LOCALAPPDATA%\npu-rep-html\<tag>\npu-rep-html.mjs`
5. **Skip the download** only when that cache path exists, is non-empty, its first line is `#!/usr/bin/env node`, **and its sha256 matches the pin** for its tag (`KNOWN_SHA256`). A temp file, a partial download, an unpinned tag, or a checksum mismatch is not a cache hit: delete it and fall back to an older pinned cache tag or `NPU_REP_HTML`.
6. Otherwise download with a **GET that follows redirects** (`curl -fsSL` / `curl.exe -fsSL` already does). Do **not** use `curl -I` / HEAD: it returns **401**. A GET returns **302** to `file-cdn.gitcode.com`, then the script. Write the body to a temp file in the tag directory. Move it onto the cache path only after curl exits 0, the file is non-empty, the first line is `#!/usr/bin/env node`, **and the sha256 matches the pin** (`KNOWN_SHA256` in `integrations/dsh-profiling-report/src/shared/resolveCli.ts`; for tag `1.5.5`: `445393ad818f9412efa8944382c8b8b6402464143469bdd2b2317b32000583fe`). An unpinned tag must not be executed — prefer `NPU_REP_HTML` instead. If any check fails, delete the temp file and stop. Do not leave a partial file at the cache path.

Linux and macOS:

```bash
mkdir -p "$HOME/.cache/npu-rep-html/<tag>"
cache="$HOME/.cache/npu-rep-html/<tag>/npu-rep-html.mjs"
tmp=$(mktemp "$HOME/.cache/npu-rep-html/<tag>/npu-rep-html.mjs.XXXXXX")
if curl -fsSL -o "$tmp" "<browser_download_url>" \
  && [ -s "$tmp" ] \
  && [ "$(head -n 1 "$tmp")" = '#!/usr/bin/env node' ]; then
  mv "$tmp" "$cache"
else
  rm -f "$tmp"
  echo "npu-rep-html download failed" >&2
  exit 1
fi
```

Windows (PowerShell):

```powershell
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:LOCALAPPDATA "npu-rep-html\<tag>"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$cache = Join-Path $dir "npu-rep-html.mjs"
$tmp = Join-Path $dir ("npu-rep-html.mjs." + [guid]::NewGuid().ToString("N"))
& curl.exe -fsSL -o "`"$tmp`"" "`"<browser_download_url>`""
$ok = $LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $tmp) -and ((Get-Item -LiteralPath $tmp).Length -gt 0) -and ((Get-Content -LiteralPath $tmp -TotalCount 1) -eq '#!/usr/bin/env node')
if (-not $ok) {
  Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
  throw "npu-rep-html download failed"
}
# Same-volume replace. File.Replace is atomic; do not delete $cache first.
if (Test-Path -LiteralPath $cache) {
  [System.IO.File]::Replace($tmp, $cache, [NullString]::Value)
} else {
  [System.IO.File]::Move($tmp, $cache)
}
```

Do not search the working directory, `~/bin`, or the directory next to the `.npu-rep`. Do not run `npm run build:report-shell`.

## Node

Run `node -p "process.versions.node"`. If the major version is **≥ 20**, use that `node`. Do not downgrade a newer Node.

If `node` is missing or the major is **< 20**, install the current **Node 20** line, then prepend it to `PATH` and re-check. Stop if the install fails or the major is still < 20.

Prefer a version manager already on the machine. Linux and macOS: `nvm install 20 && nvm use 20`, or `fnm install 20 && fnm use 20`, or `n 20`. Windows: `fnm install 20`, then `fnm env --use-on-cd --shell powershell | Out-String | Invoke-Expression`, then `fnm use 20`; or nvm-windows `nvm install 20` and `nvm use` that 20.x. `n` does not run on Windows. If nvm-windows `nvm use` fails because the shell is not elevated, install the zip below instead.

Otherwise download the official Node 20 archive. Require the SHA-256 from `https://nodejs.org/dist/latest-v20.x/SHASUMS256.txt` to match before extract. Stage the checksum file, the archive, and the tree outside the live prefix. Replace the live prefix only after the staged tree contains the `node` binary. If an earlier step fails, delete the stage and leave the live prefix in place.

Linux and macOS: install into `$HOME/.local/npu-rep-node` (binary `bin/node`). If that prefix already has `bin/node` at major ≥ 20, only prepend `$HOME/.local/npu-rep-node/bin`. Match `uname -s` / `uname -m` (`Linux`→`linux`, `Darwin`→`darwin`, `x86_64`→`x64`, `aarch64` or `arm64`→`arm64`) to a `node-v20.*-<os>-<arch>.tar.xz` line. `MINGW*`, `MSYS*`, and `CYGWIN*` are Windows — stop and use the PowerShell block.

```bash
mkdir -p "$HOME/.local"
sums=$(mktemp)
tarball=$(mktemp)
stage=$(mktemp -d "$HOME/.local/npu-rep-node.staging.XXXXXX")
case "$(uname -s)" in
  Linux) os=linux ;;
  Darwin) os=darwin ;;
  MINGW*|MSYS*|CYGWIN*) echo "Windows detected ($(uname -s)); use the PowerShell Node block" >&2; exit 1 ;;
  *) echo "unsupported OS: $(uname -s)" >&2; exit 1 ;;
esac
case "$(uname -m)" in x86_64) arch=x64 ;; aarch64|arm64) arch=arm64 ;; *) echo "unsupported arch: $(uname -m)" >&2; exit 1 ;; esac
curl -fsSL -o "$sums" "https://nodejs.org/dist/latest-v20.x/SHASUMS256.txt" \
  && file=$(awk -v os="$os" -v arch="$arch" '$2 ~ "^node-v20\\.[0-9.]+-" os "-" arch "\\.tar\\.xz$" { print $2; exit }' "$sums") \
  && [ -n "$file" ] \
  && curl -fsSL -o "$tarball" "https://nodejs.org/dist/latest-v20.x/${file}" \
  && expected=$(awk -v file="$file" '$2 == file { print $1; exit }' "$sums") \
  && if command -v sha256sum >/dev/null 2>&1; then actual=$(sha256sum "$tarball" | awk '{ print $1 }'); else actual=$(shasum -a 256 "$tarball" | awk '{ print $1 }'); fi \
  && [ -n "$expected" ] && [ "$actual" = "$expected" ] \
  && tar -xJf "$tarball" -C "$stage" --strip-components=1 \
  && test -x "$stage/bin/node" \
  && rm -rf "$HOME/.local/npu-rep-node" \
  && mv "$stage" "$HOME/.local/npu-rep-node"
status=$?
rm -f "$sums" "$tarball"
if [ "$status" -ne 0 ]; then
  if [ ! -x "$stage/bin/node" ]; then rm -rf "$stage"; fi
  exit "$status"
fi
export PATH="$HOME/.local/npu-rep-node/bin:$PATH"
```

Windows: install into `%LOCALAPPDATA%\npu-rep-node` (the zip has `node.exe` at its root, not under `bin`). If that `node.exe` is already major ≥ 20, only prepend its directory. Arch: use `PROCESSOR_ARCHITEW6432` when set, otherwise `PROCESSOR_ARCHITECTURE`. `AMD64`→`win-x64`, `ARM64`→`win-arm64`. Any other arch: stop (there is no Node 20 `win-x86` build).

```powershell
$ErrorActionPreference = 'Stop'
$live = Join-Path $env:LOCALAPPDATA "npu-rep-node"
$liveNode = Join-Path $live "node.exe"
if ((Test-Path -LiteralPath $liveNode) -and ([int](& $liveNode -p "process.versions.node").Split('.')[0] -ge 20)) {
  $env:PATH = "$live;$env:PATH"
} else {
  $cpu = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
  $plat = switch ($cpu) { 'AMD64' { 'win-x64' } 'ARM64' { 'win-arm64' } default { throw "unsupported arch: $cpu" } }
  $work = Join-Path $env:LOCALAPPDATA ("npu-rep-node.staging." + [guid]::NewGuid().ToString("N"))
  New-Item -ItemType Directory -Force -Path $work | Out-Null
  $sums = Join-Path $work "SHASUMS256.txt"
  $zip = Join-Path $work "node.zip"
  $extract = Join-Path $work "extract"
  try {
    & curl.exe -fsSL -o "`"$sums`"" "https://nodejs.org/dist/latest-v20.x/SHASUMS256.txt"
    if ($LASTEXITCODE -ne 0) { throw "checksum download failed" }
    $hit = Select-String -LiteralPath $sums -Pattern ('^([0-9a-f]{64})\s+(node-v20\.[0-9.]+-' + [regex]::Escape($plat) + '\.zip)$') | Select-Object -First 1
    if (-not $hit) { throw "no Node 20 zip for $plat" }
    $expected = $hit.Matches[0].Groups[1].Value.ToLowerInvariant()
    $name = $hit.Matches[0].Groups[2].Value
    & curl.exe -fsSL -o "`"$zip`"" "`"https://nodejs.org/dist/latest-v20.x/$name`""
    if ($LASTEXITCODE -ne 0) { throw "node zip download failed" }
    $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $zip).Hash.ToLowerInvariant()
    if ($actual -ne $expected) { throw "node zip checksum mismatch" }
    Expand-Archive -LiteralPath $zip -DestinationPath $extract
    $inner = Get-ChildItem -LiteralPath $extract -Directory | Where-Object { Test-Path (Join-Path $_.FullName "node.exe") } | Select-Object -First 1
    if (-not $inner) { throw "staged zip has no node.exe" }
    if (Test-Path -LiteralPath $live) { Remove-Item -LiteralPath $live -Recurse -Force }
    Move-Item -LiteralPath $inner.FullName -Destination $live
  } catch {
    $staged = Get-ChildItem -LiteralPath $extract -Directory -ErrorAction SilentlyContinue |
      Where-Object { Test-Path (Join-Path $_.FullName "node.exe") }
    if (-not $staged) { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
    throw
  }
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
  $env:PATH = "$live;$env:PATH"
}
```

Re-check `node -p "process.versions.node"` and stop if the major is still < 20.

## Generate

```bash
node <script> <input.npu-rep> -o <output.html> [--name <title>] [--en|--zh]
```

Same arguments on Windows once `node` is on `PATH` (`node.exe` runs the `.mjs`; the shebang is not required to launch it).

- Default title: input basename when `--name` omitted
- Default locale: Chinese (`zh-CN`) when `--en` / `--zh` omitted; `--en` English, `--zh` Chinese
- Output is one interactive HTML file; open with a browser (`file://` works)
- Not for MSTT packaging — MSTT embeds the Vue library; this is share/CI only

## Example

```bash
node "$HOME/.cache/npu-rep-html/1.5.5/npu-rep-html.mjs" ./op.npu-rep -o ./op-report.html --en
```

```powershell
node "`"$env:LOCALAPPDATA\npu-rep-html\1.5.5\npu-rep-html.mjs`"" .\op.npu-rep -o .\op-report.html --en
```

Use the tag you just resolved, not a hardcoded `1.5.5`, when a newer release is current.

## After success

Tell the user the absolute output path and that they can open it in a browser.
