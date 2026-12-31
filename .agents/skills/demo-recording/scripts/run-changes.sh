#!/usr/bin/env bash
# Record weekly single-screen new-feature demo from the current worktree.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../../.." && pwd)"
OUT_DIR="${DEMO_OUT_DIR:-${TMPDIR:-/tmp}/profiling-report-demo}"
PYTHON="${PYTHON:-python3}"
NARRATE=0
LOCALE="zh"
VOICE=""

usage() {
  echo "usage: run-changes.sh [--out-dir <dir>] [--locale zh|en] [--narrate] [--voice <name>]" >&2
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --out-dir)
      OUT_DIR="${2:?--out-dir needs a value}"
      shift 2
      ;;
    --locale)
      LOCALE="${2:?--locale needs a value}"
      shift 2
      ;;
    --narrate)
      NARRATE=1
      shift
      ;;
    --voice)
      VOICE="${2:?--voice needs a value}"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "unknown argument: $1" >&2
      usage
      exit 2
      ;;
  esac
done

case "$LOCALE" in
  zh)
    UI_LOCALE="zh-CN"
    DEFAULT_VOICE="zh-CN-XiaoxiaoNeural"
    ;;
  en)
    UI_LOCALE="en"
    DEFAULT_VOICE="en-US-AriaNeural"
    ;;
  *)
    echo "invalid --locale: $LOCALE (expected zh or en)" >&2
    usage
    exit 2
    ;;
esac

if [[ -z "$VOICE" ]]; then
  if [[ -n "${EDGE_VOICE:-}" ]]; then
    VOICE="$EDGE_VOICE"
  else
    VOICE="$DEFAULT_VOICE"
  fi
fi
export DEMO_LOCALE="$LOCALE"

mkdir -p "$OUT_DIR"
OUT_DIR="$(cd "$OUT_DIR" && pwd)"

if [[ ! -x "$REPO_ROOT/node_modules/.bin/vite" ]]; then
  echo "missing dependencies in $REPO_ROOT; run: npm --prefix \"$REPO_ROOT\" ci" >&2
  exit 1
fi

if curl -fsS -m 2 "http://127.0.0.1:5173/" >/dev/null 2>&1; then
  echo "port 5173 is already in use; stop the existing server first" >&2
  exit 1
fi

AFTER_PID=""

cleanup() {
  local status=$?
  trap - EXIT INT TERM
  if [[ -n "$AFTER_PID" ]] && kill -0 "$AFTER_PID" 2>/dev/null; then
    kill "$AFTER_PID" 2>/dev/null || true
    wait "$AFTER_PID" 2>/dev/null || true
  fi
  git -C "$REPO_ROOT" checkout -- integrations/dsh-profiling-report/vendor/npu-rep-html.mjs >/dev/null 2>&1 || true
  exit "$status"
}
trap cleanup EXIT INT TERM

npm --prefix "$REPO_ROOT" run predev >"$OUT_DIR/after-predev.log" 2>&1 || {
  tail -n 40 "$OUT_DIR/after-predev.log" >&2
  exit 1
}

VITE_BIN="$REPO_ROOT/node_modules/.bin/vite"
(cd "$REPO_ROOT" && exec "$VITE_BIN" --config playground/vite.config.ts --host 127.0.0.1 --port 5173) \
  >"$OUT_DIR/after-server.log" 2>&1 &
AFTER_PID=$!

wait_url() {
  local url="$1" log="$2" pid="$3" i
  for i in $(seq 1 120); do
    if curl -fsS -m 2 "$url" >/dev/null 2>&1; then
      return 0
    fi
    if ! kill -0 "$pid" 2>/dev/null; then
      break
    fi
    sleep 0.5
  done
  echo "server did not start: $url" >&2
  tail -n 30 "$log" >&2 || true
  return 1
}

wait_url "http://127.0.0.1:5173/?fixture=sample&locale=${UI_LOCALE}" "$OUT_DIR/after-server.log" "$AFTER_PID"

node "$SCRIPT_DIR/changes.mjs" \
  --after-url "http://127.0.0.1:5173" \
  --out-dir "$OUT_DIR"

if [[ "$NARRATE" == 1 ]]; then
  "$PYTHON" "$SCRIPT_DIR/narrate-changes.py" \
    --out-dir "$OUT_DIR" \
    --checks "$OUT_DIR/changes-checks.json" \
    --video "$OUT_DIR/demo-changes.webm" \
    --output "$OUT_DIR/demo-changes.webm" \
    --locale "$LOCALE" \
    --voice "$VOICE"
fi

echo "Demo changes video: $OUT_DIR/demo-changes.webm"
echo "Checks: $OUT_DIR/changes-checks.json"
if [[ "$NARRATE" == 1 ]]; then
  echo "Audio timing: $OUT_DIR/changes-audio-timing.json"
fi
