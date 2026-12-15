---
name: demo-recording
description: >
  Record browser demo videos of the profiling-report playground.
  Use for demo video, weekly changes, before/after split-screen, or voiceover tasks.
  Mode 1 records weekly before/after UI changes from a base ref and current HEAD
  with two Vite servers and composites demo-changes.webm. Mode 2 records a narrated
  playground tour with scenario.sh and optional edge-tts voiceover.
---

# Demo recording

Two modes cover playground demo videos. Outputs go to an external directory; do
not commit generated videos.

## Prerequisites

- Node.js 20 or newer with repo dependencies installed (`npm ci` in the repo root).
- Playwright Chromium cached, or `AGENT_EXECUTABLE_PATH` set to a Chromium binary.
- `ffmpeg` with `libvpx` and `libopus`, on `PATH` or in `FFMPEG`.
- Optional voiceover: `edge-tts` on `PATH` or in `EDGE_TTS`, plus Python 3.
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

Default base ref: the commit before `7 days ago` on HEAD. Override with
`--base-ref <ref>` or `BEFORE_REF=<ref>`. Set `BASE_BEFORE` to another date
expression such as `"last Thursday 23:59:59"` when no ref is given.

The wrapper:

1. Resolves the base commit and creates a detached temporary worktree.
2. Links `node_modules` into the worktree and syncs fixtures.
3. Runs `predev` in the current repo.
4. Starts old Vite on 127.0.0.1:5174 and current Vite on 127.0.0.1:5173.
5. Runs `changes.mjs` to record and composite the clips.
6. On exit, kills both servers, removes the temporary worktree, and restores
   `integrations/dsh-profiling-report/vendor/npu-rep-html.mjs`.
7. Prints the output paths.

Outputs in `--out-dir` (default `${TMPDIR:-/tmp}/profiling-report-demo`):
`demo-changes.webm`, `changes-before.webm`, `changes-after.webm`,
`changes-checks.json`, `proof/`, `captions/`, and server logs.

Edit `SCENES` and `runScene` in `scripts/changes.mjs` to match the changes of the
week. Run `scripts/changes.mjs` directly against existing servers with
`--before-url`, `--after-url`, `--base-ref`, `--after-ref`, and `--out-dir`, or
with `BEFORE_URL`, `AFTER_URL`, `BEFORE_REF`, `AFTER_REF`, `DEMO_OUT_DIR`.

## Mode 2: narrated tour

```bash
bash .agents/skills/demo-recording/scripts/run-tour.sh \
  --out-dir /tmp/opencode/demo-tour \
  --narrate
```

The wrapper runs `predev`, starts Vite on 127.0.0.1:5173, runs `scenario.sh`,
and kills the server and restores the vendor file on exit. `--narrate` runs
`narrate.py` after recording. Omit it for a silent video. Use `--voice` or
`EDGE_VOICE` to change the voice.

Outputs in `--out-dir`: `demo.webm`, `narration.json`, `run.log`, optional
`audio-timing.json`, and logs. `narrate.py` overwrites `demo.webm` with the
Opus voiceover.

Run `scenario.sh` directly against a running server on 5173:

```bash
DEMO_OUT_DIR=/tmp/opencode/demo-tour \
DEMO_URL=http://127.0.0.1:5173 \
bash .agents/skills/demo-recording/scripts/scenario.sh
```

`agent.mjs` writes bridge logs and `narration.json` to `DEMO_OUT_DIR`. The video
path is the second argument to `start`. Use `agent.mjs snapshot` to inspect
visible test ids before changing selectors.

## Environment variables

- `DEMO_OUT_DIR`: output directory. Default `${TMPDIR:-/tmp}/profiling-report-demo`.
- `FFMPEG`: ffmpeg binary. Default `ffmpeg` on `PATH`.
- `FFMPEG_FONT`: font for split-screen labels. Default DejaVu Sans.
- `EDGE_TTS`, `EDGE_VOICE`, `PYTHON`: voiceover tool, voice, and interpreter.
- `BEFORE_URL`, `AFTER_URL`, `BEFORE_REF`, `AFTER_REF`, `BASE_BEFORE`: mode 1 inputs.
- `AGENT_EXECUTABLE_PATH`: optional Chromium binary override.
