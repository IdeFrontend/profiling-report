#!/usr/bin/env bash
# Full presenter-narrated demo scenario for the profiling-report playground.
# Skipped features: native file picker dialogs (Open file, Baselines Add report
# file, Import source workspace) cannot be driven in headless Chromium, and the
# external User guide link opens outside the playground. Export HTML does work
# on standard reports and is covered at the end.
set -euo pipefail
cd "$(dirname "$0")"

OUT_DIR="${DEMO_OUT_DIR:-${1:-${TMPDIR:-/tmp}/profiling-report-demo}}"
BASE_URL="${DEMO_URL:-http://127.0.0.1:5173}"
VIDEO="${2:-$OUT_DIR/demo.webm}"
mkdir -p "$OUT_DIR"
export DEMO_OUT_DIR="$OUT_DIR"

LOG="$OUT_DIR/run.log"
: > "$LOG"

run() {
  local line='$ node agent.mjs'
  for arg in "$@"; do
    line+=" \"$arg\""
  done
  printf '%s\n' "$line" | tee -a "$LOG"
  node agent.mjs "$@" --out-dir "$OUT_DIR" 2>&1 | tee -a "$LOG"
}

# a. Intro and fixture switching
run start "$BASE_URL/?fixture=sample&locale=en" "$VIDEO"
run say "This is the profiling report playground. It opens bundled report fixtures by URL."
run wait 7600
run say "The Example fixture link loads a different bundled report."
run goto "$BASE_URL/?fixture=example&locale=en"
run wait 4100
run say "The Example fixture is open."
run wait 6000
run say "I switch back to the Sample fixture to explore its tabs and controls."
run goto "$BASE_URL/?fixture=sample&locale=en"
run wait 4800
run say "The Sample fixture is ready. Next I open the Overview tab."

# b. Overview tab
run wait 5800
run say "The Overview tab lists every operator. I filter to vector operators, then clear the filter."
run click '[data-testid="tab-overview"]'
run wait 1500
run snapshot overview
run click '[aria-label="Filter Optype"]'
run wait 700
run snapshot vector-filter
run click '.pr-operator-overview__filter-option:has-text("vector") input'
run wait 900
run snapshot vector-filter
run click 'button:has-text("Clear")'
run wait 700
run snapshot clear-filter
run click '[aria-label="Filter Optype"]'
run wait 500
run say "Next I sort by Task Duration and select the add_custom operator row."
run click '[aria-label="Sort Task Duration"]'
run wait 800
run snapshot sort
run click '.pr-operator-overview__row .pr-operator-overview__op-name:has-text("add_custom")'
run wait 900
run snapshot selected-operator
run wait 2200

# c. Timeline tab
run say "The Timeline tab shows the operator trace with zoom, shortcuts, measurement, and display controls."
run click '[data-testid="tab-timeline"]'
run wait 6800
run snapshot timeline
run say "I zoom in twice, then zoom out and return to fit."
run click '[data-testid="zoom-in"]'
run wait 800
run click '[data-testid="zoom-in"]'
run wait 800
run click '[data-testid="zoom-out"]'
run wait 800
run snapshot zoomed
run click '[data-testid="zoom-to-fit"]'
run wait 1100
run say "The shortcuts help overlay lists keyboard shortcuts. I open and close it."
run click '[data-testid="toggle-shortcuts"]'
run wait 800
run snapshot shortcuts
run click '[data-testid="shortcut-help-close"]'
run wait 3800
run say "Measure mode shows durations and gaps on the timeline."
run click '[data-testid="toggle-measure"]'
run wait 3200
run snapshot measure
run say "The display control popover changes time display mode and dependency depth."
run click '[data-testid="toggle-display-control"]'
run wait 800
run snapshot display-control
run click '[data-testid=time-display-mode]'
run wait 400
run press ArrowDown
run wait 250
run press Enter
run wait 700
run snapshot display-cycles
run click '[data-testid="dependency-depth-up"]'
run wait 800
run snapshot display-depth
run click '[data-testid="display-control-close"]'
run wait 700

# d. Stats aside
run say "The Overview side panel summarizes stats. I collapse and restore it, then open pipe, topology, and hardware details."
run wait 800
run click '[data-testid="toggle-aside"]'
run wait 900
run snapshot aside-hidden
run click '[data-testid="toggle-aside"]'
run wait 1000
run snapshot aside-shown
run click '[data-testid="pipe-details"]'
run wait 1100
run snapshot pipe-details
run click '[data-testid="stats-aside-back"]'
run wait 700
run click '[data-testid="topology-details"]'
run wait 1100
run snapshot topology-details
run click '[data-testid="stats-aside-back"]'
run wait 700
run click '[data-testid="stats-aside-more"]'
run wait 1100
run snapshot stats-more
run click '[data-testid="stats-aside-back"]'
run wait 700

# e. Source tab
run say "The Source tab shows source panes, source metrics, find-in-source, and sorting controls."
run click '[data-testid="tab-source"]'
run wait 1500
run snapshot source
run click '[data-testid="source-find-next"]'
run wait 900
run snapshot source-find
run click '[data-testid="source-sort-asc"]'
run wait 900
run snapshot source-sorted
run highlight '[data-testid="source-view"]' 'Source view' 2600
run wait 1400

# f. Baselines picker
run say "The Baselines picker lists saved reports and comparison options."
run click '[data-testid="tab-timeline"]'
run wait 1000
run click '[data-testid="toggle-baselines"]'
run wait 900
run snapshot baselines
run click '[data-testid="baselines-close"]'
run wait 800
run snapshot baselines-closed

# g. Source diff fixture
run say "The Source Diff fixture bundles a baseline for side-by-side source comparison."
run goto "$BASE_URL/?fixture=source-diff&locale=en"
run wait 5000
run say "The Source Diff fixture is open. I select the bundled source-diff mid baseline."
run click '[data-testid="toggle-baselines"]'
run wait 900
run snapshot source-diff-baselines
run click '.pr-baseline__item:has-text("source-diff mid")'
run wait 2500
run snapshot source-diff-baseline-selected
run click '[data-testid="baselines-close"]'
run wait 700
run say "I open the Source tab and enter compare source mode to show both panes."
run click '[data-testid="tab-source"]'
run wait 1300
run snapshot source-diff-source
run click '[data-testid="compare-enter"]'
run wait 1600
run snapshot source-diff-compare
run highlight '[data-testid="source-diff-view"]' 'Source diff compare' 2600
run wait 1400

# h. Roofline fixture
run say "The Roofline Multi fixture displays roofline charts and hardware utilization details."
run goto "$BASE_URL/?fixture=roofline_multi&locale=en"
run wait 5700
run say "The Roofline Multi fixture shows utilization scores and the selected Roofline side panel tab."
run wait 7200
run snapshot roofline

# i. Dense trace fixture
run say "The Dense FFN trace fixture loads a large timeline with many stacked events."
run goto "$BASE_URL/?fixture=ffn_dense&locale=en"
run wait 5100
run say "The dense FFN timeline is visible. I zoom in, then use zoom to fit."
run wait 900
run snapshot dense
run click '[data-testid="zoom-in"]'
run wait 1000
run snapshot dense-zoom
run click '[data-testid="zoom-to-fit"]'
run wait 2800
run snapshot dense-fit

# j. Stress presets and renderer
run say "The Stress fixture exposes presets and renderer switches for synthetic heavy traces."
run goto "$BASE_URL/?fixture=stress&scale=medium&locale=en"
run wait 5800
run say "The stress fixture starts at the medium preset with 324,000 events in auto renderer."
run wait 1000
run snapshot stress-auto
run goto "$BASE_URL/?fixture=stress&scale=medium&locale=en"
run wait 4000
run say "I reload the medium preset, then switch the timeline renderer to WebGL and check the status line."
run goto "$BASE_URL/?fixture=stress&scale=medium&renderer=webgl&locale=en"
run wait 5500
run say "The status line reports the WebGL renderer."
run wait 900
run snapshot stress-webgl
run goto "$BASE_URL/?fixture=stress&scale=medium&renderer=canvas&locale=en"
run wait 2400
run say "Now the status line reports the Canvas 2D renderer."
run wait 4600
run snapshot stress-canvas

# k. Locale switch
run say "The locale switch changes interface labels between Chinese and English."
run goto "$BASE_URL/?fixture=stress&scale=medium&renderer=canvas&locale=zh-CN"
run wait 5800
run say "The interface labels are now in Chinese."
run wait 700
run snapshot locale-zh
run goto "$BASE_URL/?fixture=stress&scale=medium&renderer=canvas&locale=en"
run wait 5800
run say "The interface labels are back in English."
run wait 4200
run snapshot locale-en

# l. Export HTML
run say "Export HTML Report is available on standard reports. I switch to the Sample fixture to run it."
run goto "$BASE_URL/?fixture=sample&locale=en"
run wait 7900
run say "On the Sample report, Download HTML Report builds a self-contained HTML file."
run wait 700
run highlight '[data-testid="export-html"]' 'Download HTML Report' 2600
run wait 800
run click '[data-testid="export-html"]'
run wait 5200
run say "The export finished and downloaded sample.lite.html."
run wait 1200
run snapshot exported
run wait 4500
run stop
