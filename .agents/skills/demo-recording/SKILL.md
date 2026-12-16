---
name: demo-recording
description: >
  Record browser demo videos of the profiling-report playground.
  Use for demo video, weekly changes, before/after split-screen, or voiceover tasks.
  Mode 1 records weekly before/after UI changes from a base ref and current HEAD
  with two Vite servers, composites demo-changes.webm, and optionally adds per-scene
  edge-tts narration. Mode 2 records a narrated playground tour from a
  task-supplied scenario file (example: examples/scenario.sh), with highlight
  overlays and optional edge-tts voiceover.
---

# Demo recording

Two modes cover playground demo videos. Outputs go to an external directory; do
not commit generated videos.

Both recording scripts hide the top playground fixtures bar in the recorded video.
They inject CSS through Playwright that sets `.playground__chrome` to
`display: none !important` after every navigation, reload, and newly created
page. The header stays in the DOM, so existing test ids remain queryable. Do not
click its fixture, stress, renderer, or locale links; navigate with URL query
parameters (`fixture`, `scale`, `renderer`, `locale`) instead.

## Prerequisites

- Node.js 20 or newer with repo dependencies installed (`npm ci` in the repo root).
- Playwright Chromium cached, or `AGENT_EXECUTABLE_PATH` set to a Chromium binary.
- `ffmpeg` with `libvpx` and `libopus`, on `PATH` or in `FFMPEG`.
- Optional voiceover in both modes: `edge-tts` on `PATH` or in `EDGE_TTS`, plus Python 3.
- `git` and `curl`.

All scripts resolve the repo root from their own path. Run them from anywhere.

## Mode 1: weekly before/after split-screen

Record the same five UI scenes against an old worktree and current HEAD, then
composite a labelled 1920x700 split-screen WebM.

```bash
bash .agents/skills/demo-recording/scripts/run-changes.sh \
  --out-dir /tmp/opencode/demo-changes \
  --base-ref ef35962e
```

Add Simplified Chinese narration per scene with `--narrate` (default `--locale zh`):

```bash
EDGE_TTS=/path/to/edge-tts \
FFMPEG=/path/to/ffmpeg \
bash .agents/skills/demo-recording/scripts/run-changes.sh \
  --out-dir /tmp/opencode/demo-changes \
  --base-ref ef35962e \
  --narrate
```

Record English captions and narration:

```bash
EDGE_TTS=/path/to/edge-tts \
FFMPEG=/path/to/ffmpeg \
bash .agents/skills/demo-recording/scripts/run-changes.sh \
  --out-dir /tmp/opencode/demo-changes-en \
  --base-ref ef35962e \
  --locale en \
  --narrate
```

`--locale zh|en` selects UI language, captions, before/after labels, and
narration language. Default is `zh`. The wrapper validates `--locale` before
creating the output directory. `zh` maps to UI query `locale=zh-CN` and voice
`zh-CN-XiaoxiaoNeural`; `en` maps to `locale=en` and `en-US-AriaNeural`. Voice
precedence is `--voice`, then `EDGE_VOICE`, then the locale default. The wrapper
exports `DEMO_LOCALE=zh|en` to `changes.mjs` and passes `--locale` to
`narrate-changes.py`.

Default base ref: the commit before `7 days ago` on HEAD. Override with
`--base-ref <ref>` or `BEFORE_REF=<ref>`. Set `BASE_BEFORE` to another date
expression such as `"last Thursday 23:59:59"` when no ref is given.

The wrapper:

1. Resolves the base commit and creates a detached temporary worktree.
2. Links `node_modules` into the worktree and syncs fixtures.
3. Runs `predev` in the current repo.
4. Starts old Vite on 127.0.0.1:5174 and current Vite on 127.0.0.1:5173.
5. Runs `changes.mjs` to record and composite the clips. The AFTER pane draws
   per-segment highlight frames and badges on changed regions.
6. With `--narrate`, runs `narrate-changes.py` with `--locale` to synthesize one
   clip per scene, align them inside scene slots, and mux Opus 96k audio into
   `demo-changes.webm` with video stream copy.
7. On exit, kills both servers, removes the temporary worktree, and restores
   `integrations/dsh-profiling-report/vendor/npu-rep-html.mjs`.
8. Prints the output paths.

Outputs in `--out-dir` (default `${TMPDIR:-/tmp}/profiling-report-demo`):
`demo-changes.webm`, `changes-before.webm`, `changes-after.webm`,
`changes-checks.json`, `proof/`, `captions/`, server logs, and with `--narrate`
`changes-audio-timing.json`.

Edit `SCENE_SPECS` and the `runScene*` functions in `scripts/changes.mjs` to
match the changes of the week. Each scene's duration is the sum of its
segments' `durationMs`; current scene totals are 11, 12, 12, 11, and 19.6 s.
Each `SCENE_SPECS` entry has a `caption` and `segments`; each segment has
`fixture`, `durationMs`, `run`, and optional `highlights` applied on the AFTER
pane. Scene 3 highlights only its final `simt_roofline` segment; scene 4 has
no highlights. A segment may pass one highlight object or an array.
Each highlight accepts:
`{ selector: '[data-testid="..."]' }`, a fallback list
`{ selector: ['[data-testid="primary"]', '[data-testid="fallback"]'] }`, or a
viewport-relative `{ region: { x, y, width, height } }` in the 1280x800 clip.
Add an optional `badge` label, `badgeAnchor: { x, y }` in the clip for safe
placement, and `tone: 'neutral'` for a non-new-change frame. Segment highlights
apply after the segment runner by default; set `highlightAtMs` to apply them at
that offset instead, or call `ctx.applyHighlights()` from a runner after a key
action. Highlights stay inside the recorded viewport, so top labels and the
bottom caption band stay clear. Scenes may show several
highlights at once. Checks keep legacy `highlightSceneN` as the first highlight
object or null, plus `highlightsSceneN` and summary `sceneHighlightItems` arrays.

Run `scripts/changes.mjs` directly against existing servers with
`--before-url`, `--after-url`, `--base-ref`, `--after-ref`, and `--out-dir`, or
with `BEFORE_URL`, `AFTER_URL`, `BEFORE_REF`, `AFTER_REF`, `DEMO_OUT_DIR`.
Set `DEMO_LOCALE=zh|en` (default `zh`) to select URLs, captions, labels, and the
AICore utilization text check. For `zh`, `changes.mjs` resolves a CJK-capable
font from installed candidates or `fc-list :lang=zh`; override with
`FFMPEG_FONT=<path>`. `en` keeps DejaVu Sans at
`/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf`.
Run `narrate-changes.py` directly with configurable paths:

```bash
python3 .agents/skills/demo-recording/scripts/narrate-changes.py \
  --checks /path/changes-checks.json \
  --video /path/demo-changes.webm \
  --output /path/demo-changes.webm \
  --timing /path/changes-audio-timing.json \
  --locale zh \
  --voice zh-CN-XiaoxiaoNeural
```

Defaults: `--locale zh`, default voice `zh-CN-XiaoxiaoNeural` for `zh` and
`en-US-AriaNeural` for `en`, `--checks <out-dir>/changes-checks.json`, `--video`
next to the checks file named `demo-changes.webm`, `--output` equal to
`--video`, and `--timing` next to the checks file named
`changes-audio-timing.json`. An explicit `--voice` wins over `EDGE_VOICE` and
the locale default. It reads scene text
from `output.scenes` (or `output.narration`) and scene starts from
`output.sceneStarts`, `after.sceneStarts`, `before.sceneStarts`, or a `scenes`
list with `start` fields. It speeds a clip up to 1.8x and trims only when needed.
The timing file records starts, ends, tempo, and zero overlaps.

## Mode 2: narrated tour

```bash
bash .agents/skills/demo-recording/scripts/run-tour.sh \
  --scenario .agents/skills/demo-recording/examples/scenario.sh \
  --out-dir /tmp/opencode/demo-tour \
  --locale zh \
  --narrate
```

`--locale zh|en` selects UI language and narration language. Default is `zh`.
`zh` uses UI locale `zh-CN` and voice `zh-CN-XiaoxiaoNeural`; `en` uses UI
locale `en` and voice `en-US-AriaNeural`. Voice precedence is `--voice`, then
`EDGE_VOICE`, then the locale default. Record an English tour:

```bash
bash .agents/skills/demo-recording/scripts/run-tour.sh \
  --scenario .agents/skills/demo-recording/examples/scenario.sh \
  --out-dir /tmp/opencode/demo-tour-en \
  --locale en \
  --narrate
```

`run-tour.sh` requires `--scenario <path>`. The full tour example is at
`.agents/skills/demo-recording/examples/scenario.sh`. Each task should put its
own scenario in the task directory or `$DEMO_OUT_DIR/scenario.sh` without
committing it. `run-tour.sh` exports `DEMO_SCRIPTS_DIR` as the absolute skill
`scripts/` directory; copied scenarios that need helper scripts should use that
env fallback. The example resolves
`${DEMO_SCRIPTS_DIR:-$SCRIPT_DIR/../scripts}/agent.mjs` and works from any
current directory.

The wrapper validates `--locale` before creating the output directory, exports
`DEMO_LOCALE=zh|en`, runs `predev`, starts Vite on 127.0.0.1:5173, runs the
scenario file, and kills the server and restores the vendor file on exit.
`--narrate` runs `narrate.py` with `--locale` after recording. Omit it for a
silent video. Use `--voice` or `EDGE_VOICE` to change the voice.

Outputs in `--out-dir`: `demo.webm`, `narration.json`, `run.log`, optional
`audio-timing.json`, and logs. `narrate.py` overwrites `demo.webm` with the
Opus voiceover.

Run the example scenario directly against a running server on 5173:

```bash
DEMO_LOCALE=zh \
DEMO_OUT_DIR=/tmp/opencode/demo-tour \
DEMO_URL=http://127.0.0.1:5173 \
bash .agents/skills/demo-recording/examples/scenario.sh
```

`DEMO_LOCALE` defaults to `zh`. The example scenario writes Simplified Chinese
narration such as `这是性能分析报告演示界面。` for `zh`, keeps English text for
`en`, and maps `zh` to `locale=zh-CN` in scene URLs and locale-dependent
aria-label selectors (`筛选 Optype`, `排序 Task Duration`). The final scene
switches between Chinese and English and checks reload persistence.

`agent.mjs` writes bridge logs and `narration.json` to `DEMO_OUT_DIR`. The video
path is the second argument to `start`. Use `agent.mjs snapshot` to inspect
visible test ids before changing selectors. Use `agent.mjs goto <url>` for
navigation and `agent.mjs reload` for reloads; both reapply the hidden-chrome CSS.
`examples/scenario.sh` uses `run goto "$BASE_URL/?fixture=...&locale=$UI_LOCALE"`
(plus `scale` and `renderer` for stress scenes) instead of clicking hidden chrome
links. Cursor movement, pre-click, mouse-down, post-click, and key waits are
slower to match the changes pacing.

### Highlight overlay

Draw an attention frame around a visible element and dim the rest of the page:

```bash
node .agents/skills/demo-recording/scripts/agent.mjs highlight \
  '[data-testid="source-view"]' 'Source view' 2600
```

Syntax: `highlight <selector> [label] [duration_ms]`. The selector is required.
The label is optional and may contain spaces. `duration_ms` is optional and
defaults to `5200`; the valid range is 100 to 60000. The overlay is pointer
inert, sits above the page, appears in the recorded video, and removes itself
after the duration. `examples/scenario.sh` uses
`run highlight '<selector>' '<label>' <duration_ms>` lines on major feature
areas, including Source view, Source diff compare, Roofline, Speed of Light,
memory heatmap, topology, baselines, hints, CSV fields, and Export HTML.

### Feature coverage

`examples/scenario.sh` covers all headless-drivable playground features with
capability commands and URL navigation. Wrappers are hidden by injected CSS, so
fixture, stress, renderer, and locale states use query parameters.

- Overview: filter clear, sort, row select, operator open, dock suggestion, banner.
- Timeline: zoom, shortcuts, WASD, wheel pan, Shift+P lane pin, hints dock from the Performance analysis trigger, measure on and off,
  display controls and depth, trace and operator selectors, marquee, Alt-drag,
  right-click menu, card metric, lane pin, collapse, utilization tip, overview
  chart hover, counter tooltip, detail panel, gutter resize, event hover.
- Stats aside: close and reopen, card tooltips, pipe details, memory category
  tabs and search, hardware details, baseline bar rows and operator metrics.
- Baselines: picker open, cancel, confirm, recent rows, remove row.
- Source: typed search and clear, find next and prev, highest and lowest,
  sort asc and desc, metric and stack tooltips, Sudu right-click copy, view,
  file, navigate, and assembly selectors.
- Source diff: baseline select, compare enter and exit, search, navigation,
  sorting, compare report and operator selects.
- Roofline: AIV and AIC legend toggles with state checks, knee and point
  tooltips, mix labels, Speed of Light tooltip.
- Memory: heat tab switch, metric picker, cell tooltip fields, topology zoom,
  unit hover, metric selector, fullscreen enter and exit.
- Dense trace: wheel scroll, zoom, measure, display controls, trace selector,
  event hover, detail panel, hints dock.
- CSV report: `exp` fixture CSV tabs, search, clear, fields, view full CSV.
- Tour states: `vector_muladd` fixture, export dialog and download, stress
  small, medium, large, and lanes presets, WebGL and Canvas renderers, Chinese
  and English locale persistence across reload.

Skipped because headless Chromium cannot drive them safely: native OS file
pickers for Open file, baseline report file, and source workspace pick; the
external User guide link; and native browser dialogs.

`scripts/changes.mjs` shows this week's five scenes: assembly syntax colouring;
source-diff baseline pick, compare search, navigation, sort, selects, and exit;
roofline legend toggles and tooltips plus Speed of Light on the final segment;
memory heat tabs, metric picker, hover fields, and topology zoom and fullscreen
with no highlight; gelu timeline detail, scroll, card metric, CounterTrack
tooltip, plus sample lane controls, overview hover, measure, zoom, and context
menu. Each scene keeps its caption, per-segment highlights and badges, and
checks JSON entries aligned with the scene's `durationMs` totals.

## Environment variables

- `DEMO_OUT_DIR`: output directory. Default `${TMPDIR:-/tmp}/profiling-report-demo`.
- `FFMPEG`: ffmpeg binary. Default `ffmpeg` on `PATH`.
- `FFMPEG_FONT`: font for split-screen labels. Default DejaVu Sans for `en`;
  for `zh`, `changes.mjs` picks an installed CJK font or `fc-list :lang=zh`.
- `EDGE_TTS`, `EDGE_VOICE`, `PYTHON`: voiceover tool, voice, and interpreter for
  both modes; `narrate-changes.py` also accepts `--edge-tts`, `--ffmpeg`,
  `--locale`, `--voice`, `--checks`, `--video`, `--output`, `--timing`,
  `--clips-dir`.
- `DEMO_LOCALE`: locale, `zh` (default) or `en`, for both modes. Set by
  `run-changes.sh` and `run-tour.sh` from `--locale`; also read by
  `scripts/changes.mjs`, `examples/scenario.sh`, and `scripts/agent.mjs`.
  `changes.mjs` maps `zh` to `locale=zh-CN` and `en` to `locale=en`. Both
  `narrate.py` and `narrate-changes.py` accept `--locale zh|en` (default `zh`)
  and `--voice`.
- `BEFORE_URL`, `AFTER_URL`, `BEFORE_REF`, `AFTER_REF`, `BASE_BEFORE`: mode 1 inputs.
- `AGENT_EXECUTABLE_PATH`: optional Chromium binary override.
