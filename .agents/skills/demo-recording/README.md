# demo-recording skill

Browser demo recorder for the profiling-report playground. It contains two
modes: weekly before/after split-screen changes and a presenter-narrated tour.

## Layout

- `SKILL.md`: agent instructions and triggers.
- `scripts/run-changes.sh`: mode 1 wrapper. Prepares the old worktree, starts
  servers 5174 and 5173, records, composites, and cleans up.
- `scripts/run-tour.sh`: mode 2 wrapper. Starts server 5173, runs the tour
  scenario, and optionally adds voiceover.
- `scripts/changes.mjs`: records the five before/after scenes and runs ffmpeg.
- `scripts/scenario.sh`: full presenter-narrated playground scenario.
- `scripts/agent.mjs`: Playwright HTTP bridge with cursor, captions, subtitles,
  and narration timestamps.
- `scripts/narrate.py`: edge-tts clip synthesis, timing fit, and Opus mux.

## Setup

```bash
cd /path/to/profiling-report
npm ci
npx playwright install chromium   # if the browser cache is empty
```

System ffmpeg must include `libvpx` and `libopus`. To use another binary, set
`FFMPEG=/path/to/ffmpeg`. For voiceover, install `edge-tts` and set
`EDGE_TTS=/path/to/edge-tts`, or put it on `PATH`. `narrate.py` needs only the
Python standard library; `python3` on `PATH` is enough. Override with `PYTHON`.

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

Labels in the video come from `--base-ref` and `--after-ref` (`HEAD` by default).
The proof screenshots are under `<out-dir>/proof/`.

## Narrated tour example

Record the full scenario:

```bash
bash .agents/skills/demo-recording/scripts/run-tour.sh \
  --out-dir /tmp/opencode/demo-tour
```

Record and add English voiceover:

```bash
EDGE_TTS=/path/to/edge-tts \
FFMPEG=/path/to/ffmpeg \
bash .agents/skills/demo-recording/scripts/run-tour.sh \
  --out-dir /tmp/opencode/demo-tour \
  --narrate \
  --voice en-US-AriaNeural
```

Outputs:

```text
/tmp/opencode/demo-tour/demo.webm
/tmp/opencode/demo-tour/narration.json
/tmp/opencode/demo-tour/run.log
/tmp/opencode/demo-tour/audio-timing.json   # with --narrate
```

`run-tour.sh` runs `npm run predev`, starts Vite on 5173, runs the scenario, and
cleans up the server and vendor file in `trap`. Full scenario recording takes
about four minutes.

Short manual agent check against a running server:

```bash
DEMO_OUT_DIR=/tmp/opencode/demo-smoke \
node .agents/skills/demo-recording/scripts/agent.mjs start \
  "http://127.0.0.1:5173/?fixture=sample&locale=en" \
  /tmp/opencode/demo-smoke/demo.webm
node .agents/skills/demo-recording/scripts/agent.mjs say "Playground is open."
node .agents/skills/demo-recording/scripts/agent.mjs wait 1200
node .agents/skills/demo-recording/scripts/agent.mjs stop
```

## Notes

- Generated videos, logs, and proof images stay in the output directory. The
  default is `${TMPDIR:-/tmp}/profiling-report-demo`; never commit them.
- `predev` may rewrite `integrations/dsh-profiling-report/vendor/npu-rep-html.mjs`.
  Both wrappers restore it on exit.
- Mode 1 records scenes defined in `changes.mjs`. Keep the selectors aligned with
  the playground when the weekly change list changes.
