# demo-recording skill

Browser demo recorder for the profiling-report playground. It contains two
modes: weekly before/after split-screen changes and a presenter-narrated tour.

Both modes hide the top fixtures bar in recordings by injecting CSS through
Playwright: `.playground__chrome { display: none !important; }`. The CSS is
reapplied after every navigation, reload, and newly created page. The chrome
stays in the DOM for selector compatibility, but scripts navigate by URL query
parameters (`fixture`, `scale`, `renderer`, `locale`) instead of clicking it.

## Layout

- `SKILL.md`: agent instructions and triggers.
- `scripts/run-changes.sh`: mode 1 wrapper. Prepares the old worktree, starts
  servers 5174 and 5173, records, composites, and cleans up.
- `scripts/run-tour.sh`: mode 2 wrapper. Starts server 5173, runs the scenario
  from the required `--scenario <path>`, and optionally adds voiceover.
- `scripts/changes.mjs`: records the five before/after scenes, draws
  per-segment AFTER highlight frames and badges, and runs ffmpeg.
- `examples/scenario.sh`: example full presenter-narrated playground scenario
  with highlight steps.
- `scripts/agent.mjs`: Playwright HTTP bridge with cursor, captions, subtitles,
  highlight overlays, and narration timestamps.
- `scripts/narrate.py`: edge-tts clip synthesis, timing fit, and Opus mux for the
  tour video.
- `scripts/narrate-changes.py`: per-scene edge-tts narration, timing fit, and
  Opus mux for the before/after video.

## Setup

```bash
cd /path/to/profiling-report
npm ci
npx playwright install chromium   # if the browser cache is empty
```

System ffmpeg must include `libvpx` and `libopus`. To use another binary, set
`FFMPEG=/path/to/ffmpeg`. For voiceover in either mode, install `edge-tts` and
set `EDGE_TTS=/path/to/edge-tts`, or put it on `PATH`. Both `narrate.py` and
`narrate-changes.py` need only the Python standard library; `python3` on `PATH`
is enough. Override with `PYTHON`.

## Weekly before/after example

```bash
bash .agents/skills/demo-recording/scripts/run-changes.sh \
  --out-dir /tmp/opencode/demo-changes \
  --base-ref ef35962e
```

Without `--base-ref`, the wrapper picks the last commit before seven days ago:

```bash
BASE_SHA="$(git rev-list -1 --before='7 days ago' HEAD)"
echo "$BASE_SHA"
```

Use another date expression with `BASE_BEFORE`:

```bash
BASE_BEFORE='last Thursday 23:59:59' \
  bash .agents/skills/demo-recording/scripts/run-changes.sh \
  --out-dir /tmp/opencode/demo-changes
```

The old worktree links `node_modules` from the repo root. It needs the repo's
installed dependencies and a clean working tree. The wrapper refuses to start
when port 5173 or 5174 already serves HTTP.

Example output paths:

```text
/tmp/opencode/demo-changes/demo-changes.webm
/tmp/opencode/demo-changes/changes-checks.json
```

Direct script use against running servers:

```bash
BEFORE_URL=http://127.0.0.1:5174 \
AFTER_URL=http://127.0.0.1:5173 \
BEFORE_REF=ef35962e \
DEMO_OUT_DIR=/tmp/opencode/demo-changes \
FFMPEG=/path/to/ffmpeg \
node .agents/skills/demo-recording/scripts/changes.mjs \
  --before-url http://127.0.0.1:5174 \
  --after-url http://127.0.0.1:5173 \
  --base-ref ef35962e \
  --out-dir /tmp/opencode/demo-changes
```

Add per-scene Simplified Chinese narration (default `--locale zh`):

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

`--locale zh|en` defaults to `zh`. The wrapper validates it before creating the
output directory and exports `DEMO_LOCALE`. For `zh`, UI URLs use `locale=zh-CN`,
captions and labels are Chinese, and the default voice is
`zh-CN-XiaoxiaoNeural`. For `en`, UI URLs use `locale=en` and the default voice
is `en-US-AriaNeural`. Voice precedence is `--voice`, then `EDGE_VOICE`, then
the locale default. `changes.mjs` checks the Chinese `AICore 并行使用率` card
label for `zh` and resolves a CJK font from installed candidates or
`fc-list :lang=zh`; it fails with an actionable error when no CJK font exists.
`FFMPEG_FONT` overrides the font. For `en`, the default font is DejaVu Sans.

`narrate-changes.py` accepts `--locale zh|en` (default `zh`) and `--voice`. An
explicit `--voice` wins over `EDGE_VOICE` and the locale default. It reads
`<out-dir>/changes-checks.json` for scene text and starts, synthesizes one clip
per scene, fits each clip into its scene slot with `atempo` up to 1.8x, mixes
the track with `adelay` and `amix`, and muxes Opus 96k into `demo-changes.webm`
while copying the video stream. It writes `changes-audio-timing.json` and
reports zero overlaps. Run it directly with explicit paths:

```bash
python3 .agents/skills/demo-recording/scripts/narrate-changes.py \
  --checks /path/changes-checks.json \
  --video /path/demo-changes.webm \
  --output /path/demo-changes.webm \
  --timing /path/changes-audio-timing.json \
  --locale en \
  --voice en-US-AriaNeural
```

Defaults are `<out-dir>/changes-checks.json`, the sibling `demo-changes.webm`,
the same output path, and the sibling `changes-audio-timing.json`. Override the
tools with `EDGE_TTS`, `FFMPEG`, `EDGE_VOICE`, and `--edge-tts`, `--ffmpeg`,
`--voice`.

Each scene's duration is the sum of its segment `durationMs` entries; current
scene totals are 11, 12, 12, 11, and 19.6 s. Cursor movement, fixed waits, and
scroll delays follow those durations, and the split-screen caption timing
follows the computed scene starts and totals. Each `SCENE_SPECS` entry in
`changes.mjs` has a `caption` and `segments` with `fixture`, `durationMs`,
`run`, and optional per-segment `highlights` for the AFTER pane:

```js
{
  caption: 'Roofline: ...',
  segments: [{
    fixture: 'simt_roofline',
    durationMs: 4000,
    run: runScene3Sol,
    highlights: [{ selector: '[data-testid="sol-card"]', badge: 'NEW · SOL' }],
  }],
}
```

Use `{ selector: '[data-testid="..."]' }`, a selector fallback array, or
`{ region: { x, y, width, height } }` relative to the 1280x800 clip. A segment
accepts one highlight object or an array. Add an optional `badge` label,
`badgeAnchor: { x, y }` in the clip for safe badge placement, and
`tone: 'neutral'` for a non-new-change frame. Highlights apply after the
segment runner by default; set `highlightAtMs` to apply them at that offset
instead, or call `ctx.applyHighlights()` from a runner after a key action.
Scene 3 highlights only the final `simt_roofline` segment, and scene 4 has no
highlights. The overlay stays inside the recorded viewport, so
split-screen labels and the caption band remain uncovered. Legacy
`highlightSceneN` checks keep the first highlight object or null;
`highlightsSceneN` and summary `sceneHighlightItems` carry all highlights.

Labels in the video come from `--base-ref` and `--after-ref` (`HEAD` by default).
The proof screenshots are under `<out-dir>/proof/`.

## Narrated tour example

`run-tour.sh` requires `--scenario <path>`. The full tour example lives at
`.agents/skills/demo-recording/examples/scenario.sh`. Each task should put its
own scenario in the task directory or `$DEMO_OUT_DIR/scenario.sh` without
committing it. `run-tour.sh` exports `DEMO_SCRIPTS_DIR` as the absolute skill
`scripts/` directory; copied scenarios that need helper scripts should use that
env fallback.

Record the example full scenario in Simplified Chinese (default):

```bash
bash .agents/skills/demo-recording/scripts/run-tour.sh \
  --scenario .agents/skills/demo-recording/examples/scenario.sh \
  --out-dir /tmp/opencode/demo-tour \
  --locale zh
```

Record and add Chinese voiceover:

```bash
EDGE_TTS=/path/to/edge-tts \
FFMPEG=/path/to/ffmpeg \
bash .agents/skills/demo-recording/scripts/run-tour.sh \
  --scenario .agents/skills/demo-recording/examples/scenario.sh \
  --out-dir /tmp/opencode/demo-tour \
  --locale zh \
  --narrate
```

Record and add English voiceover:

```bash
EDGE_TTS=/path/to/edge-tts \
FFMPEG=/path/to/ffmpeg \
bash .agents/skills/demo-recording/scripts/run-tour.sh \
  --scenario .agents/skills/demo-recording/examples/scenario.sh \
  --out-dir /tmp/opencode/demo-tour-en \
  --locale en \
  --narrate \
  --voice en-US-AriaNeural
```

`--locale zh|en` defaults to `zh`. The wrapper validates the value before
creating the output directory. `zh` maps to UI locale `zh-CN` and default voice
`zh-CN-XiaoxiaoNeural`; `en` maps to UI locale `en` and default voice
`en-US-AriaNeural`. Voice precedence is `--voice`, then `EDGE_VOICE`, then the
locale default. `run-tour.sh` exports `DEMO_LOCALE=zh|en` to the scenario.

Outputs:

```text
/tmp/opencode/demo-tour/demo.webm
/tmp/opencode/demo-tour/narration.json
/tmp/opencode/demo-tour/run.log
/tmp/opencode/demo-tour/audio-timing.json   # with --narrate
```

`run-tour.sh` runs `npm run predev`, starts Vite on 5173, runs the scenario
from `--scenario`, and cleans up the server and vendor file in `trap`. Slower
cursor and click pacing makes the full example scenario longer than the old
four-minute recording. The example script resolves `agent.mjs` via
`${DEMO_SCRIPTS_DIR:-$SCRIPT_DIR/../scripts}` and works from any current
directory.

`agent.mjs goto <url>` navigates to a URL and `agent.mjs reload` reloads the
current page; both reapply the hidden-chrome CSS. `examples/scenario.sh` reads
`DEMO_LOCALE` (default `zh`), uses `run goto` with `fixture`, `scale`,
`renderer`, and `locale` query parameters, and selects `locale=zh-CN` for `zh`
or `locale=en` for `en`. It localizes all narration and highlight labels for
`zh` (for example `这是性能分析报告演示界面。`) and keeps English text for `en`.
The final scene switches between Chinese and English and checks reload
persistence under both locales.

`agent.mjs` reads `DEMO_LOCALE` (default `zh`). For `zh`, it localizes action
captions such as `点击`, `悬停`, `输入`, `右键点击`, `滚动`, `拖动`, and `按下`,
and the default subtitle `打开 playground 样例 ...`. Overlay caption, subtitle,
and highlight CSS include CJK fallbacks before `sans-serif`:
`"Noto Sans SC","Microsoft YaHei","PingFang SC"`. The default URL uses the
selected locale (`locale=zh-CN` for `zh`).

`narrate.py` accepts `--locale zh|en` (default `zh`) and `--voice`. The default
voice is `zh-CN-XiaoxiaoNeural` for `zh` and `en-US-AriaNeural` for `en`; an
explicit `--voice` wins. `EDGE_VOICE` overrides the locale default when set.

The example scenario covers every headless-drivable feature area: overview
filters, sort, dock, banner, and operator open; timeline keyboard pan, wheel,
hints, measure, marquee, Alt-measure, context menu, display controls, selectors,
tooltips, cards, lanes, overview charts, counters, details, and resize; stats
aside cards, baselines, pipe, memory category and CSV fields, hardware,
roofline, Speed of Light, and topology; source search, find, sort, metrics,
Sudu, assembly, and views; source-diff baseline, compare, search, navigation,
sorting, selects, and exit; roofline legend, points, knee, mix, and SOL tooltips;
memory heat tabs, metric picker, tooltip fields, topology zoom and fullscreen;
dense FFN scroll, measure, display, trace, hover, details, and hints; CSV-only
report tabs, search, fields, and full CSV view; stress presets small, medium,
large, and lanes with WebGL and Canvas; Chinese and English locale persistence;
export dialog and download; and the URL-only `vector_muladd` fixture.

Native file pickers (Open file, baseline file input, source workspace pick),
the external User guide link, and non-drivable browser dialogs stay excluded.
The agent exposes `hover`, `type`, `rclick`, `wheel`, and `drag` commands in
addition to the original click, goto, reload, press, snapshot, say, highlight,
wait, start, and stop commands. Its HTTP and CLI contracts remain backward
compatible.

Mode 1 scenes show the week's changes and supporting interactions: assembly
syntax colouring; source-diff baseline pick, compare enter, search, navigation,
sort, selects, and exit; roofline legend toggles with real state change, point,
knee, mix, and SOL tooltips; memory heat tabs, metric picker, hover fields,
topology zoom, and fullscreen with no highlight; gelu timeline detail, scroll,
card metric, and counter tooltip, plus sample lane pin and collapse, overview
hover, measure, zoom, and context menu. Captions, per-segment AFTER highlights
and badges, and `changes-checks.json` record the corresponding checks.

Short manual agent check against a running server (add `DEMO_LOCALE=en` for English captions):

```bash
DEMO_OUT_DIR=/tmp/opencode/demo-smoke \
node .agents/skills/demo-recording/scripts/agent.mjs start \
  "http://127.0.0.1:5173/?fixture=sample&locale=en" \
  /tmp/opencode/demo-smoke/demo.webm
node .agents/skills/demo-recording/scripts/agent.mjs say "Playground is open."
node .agents/skills/demo-recording/scripts/agent.mjs highlight \
  '[data-testid="source-view"]' 'Source view' 2000
node .agents/skills/demo-recording/scripts/agent.mjs wait 1200
node .agents/skills/demo-recording/scripts/agent.mjs stop
```

Highlight syntax is `highlight <selector> [label] [duration_ms]`. The default
duration is 5200 ms. The attention frame and dimmed page appear in the recorded
video and remove themselves after the duration. In a scenario, write
`run highlight '<selector>' '<label>' <duration_ms>`; the example marks the
major feature areas across the tour.

## Notes

- Generated videos, logs, and proof images stay in the output directory. The
  default is `${TMPDIR:-/tmp}/profiling-report-demo`; never commit them.
- `DEMO_LOCALE` selects language for both modes (`zh` default, or `en`). Both
  `run-changes.sh` and `run-tour.sh` set it from `--locale`. `narrate.py` and
  `narrate-changes.py` take `--locale zh|en` and `--voice`; locale defaults are
  `zh-CN-XiaoxiaoNeural` and `en-US-AriaNeural`, and `--voice` wins.
- `predev` may rewrite `integrations/dsh-profiling-report/vendor/npu-rep-html.mjs`.
  Both wrappers restore it on exit.
- Both recording scripts hide `.playground__chrome` with injected CSS in
  recordings only; the app source is unchanged.
- Mode 1 records scenes defined in `changes.mjs`. Keep the selectors aligned with
  the playground when the weekly change list changes.
