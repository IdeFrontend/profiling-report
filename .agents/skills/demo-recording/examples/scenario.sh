#!/usr/bin/env bash
# Full presenter-narrated demo scenario for the profiling-report playground.
# Skipped features: native OS file picker dialogs (Open file, Baselines Add report
# file, Import source workspace) cannot be driven headlessly, and the external
# User guide link opens outside the playground. Browser dialogs are also skipped.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPTS_DIR="${DEMO_SCRIPTS_DIR:-$SCRIPT_DIR/../scripts}"
AGENT_MJS="$SCRIPTS_DIR/agent.mjs"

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
  node "$AGENT_MJS" "$@" --out-dir "$OUT_DIR" 2>&1 | tee -a "$LOG"
}

STOP_AGENT=0
cleanup() {
  local status=$?
  trap - EXIT INT TERM
  if [[ "$STOP_AGENT" == 1 ]]; then
    node "$AGENT_MJS" stop --out-dir "$OUT_DIR" >/dev/null 2>&1 || true
  fi
  exit "$status"
}
trap cleanup EXIT INT TERM

SAMPLE="$BASE_URL/?fixture=sample&locale=en"

# a. Intro and fixture switching
run start "$SAMPLE" "$VIDEO"
STOP_AGENT=1
run say "This is the profiling report playground. It opens bundled report fixtures by URL."
run highlight '[data-testid="profiling-report"]' 'Profiling report' 2200
run wait 6200
run say "Query parameters also load the URL-only vector_muladd fixture, and example loads a different report."
run goto "$BASE_URL/?fixture=vector_muladd&locale=en"
run wait 4800
run snapshot vector-muladd
run say "The vector_muladd fixture is open without any fixture link."
run goto "$BASE_URL/?fixture=example&locale=en"
run wait 4600
run snapshot example
run say "I return to Sample to explore every headless-drivable feature."
run goto "$SAMPLE"
run wait 4800

# b. Overview: filters, sorts, dock, suggestion, banner, operator open
run say "Overview lists operators with filter and sort headers, a dock, a banner, a suggestion action, and operator open."
run click '[data-testid="tab-overview"]'
run wait 1600
run snapshot overview
run highlight '[data-testid="operator-overview"]' 'Operator overview' 2400
run wait 2800
run click '[aria-label="Filter Optype"]'
run wait 700
run snapshot overview-filter
run click '.pr-operator-overview__filter-option:has-text("vector") input'
run wait 900
run snapshot overview-filter-applied
run click '.pr-operator-overview__filter-clear'
run wait 700
run click '[aria-label="Sort Task Duration"]'
run wait 800
run snapshot overview-sort
run click '.pr-operator-overview__row .pr-operator-overview__op-name:has-text("add_custom")'
run wait 1000
run snapshot overview-operator-open
run click '[data-testid="tab-overview"]'
run wait 500
run say "The dock carries the optimization suggestion trigger, and the banner marks an underutilized operator."
run highlight '[data-testid="operator-overview-dock"]' 'Overview dock' 2400
run wait 2800
run snapshot overview-dock
run goto "$BASE_URL/?fixture=example&locale=en"
run wait 4600
run click '[data-testid="tab-overview"]'
run wait 600
run highlight '[data-testid="operator-overview-banner"]' 'Underutilization banner' 2000
run wait 2300
run snapshot overview-banner
run goto "$SAMPLE"
run wait 4800
run click '[data-testid="tab-overview"]'
run wait 600
run click '[data-testid="overview-optimize-trigger"]'
run wait 800
run snapshot overview-suggestion
run wait 1000

# c. Timeline toolbar, WASD, wheel, hints trigger, marquee, Alt measure, context menu
run say "The Timeline tab shows traces with zoom, shortcuts, display controls, trace selector, operator selector, and editing gestures."
run click '[data-testid="tab-timeline"]'
run wait 5200
run snapshot timeline
run click '[data-testid="op-selector"]'
run wait 600
run snapshot op-selector
run press Escape
run click '[data-testid="toggle-timeline-trace"]'
run wait 600
run snapshot trace-selector
run press Escape
run click '[data-testid="zoom-in"]'
run wait 650
run click '[data-testid="zoom-in"]'
run wait 650
run click '[data-testid="zoom-out"]'
run wait 650
run click '[data-testid="zoom-to-fit"]'
run wait 900
run say "Keyboard gestures pan with W, A, S, and D. The Performance analysis trigger opens the hints dock."
run press KeyD
run wait 350
run press KeyS
run wait 350
run press KeyA
run wait 350
run press KeyW
run wait 700
run wheel '[data-testid="swim-body"]' 0 240 3
run wait 700
run click '[data-testid="performance-hints-trigger"]'
run wait 900
run snapshot hints-dock
run highlight '[data-testid="performance-hints-dock"]' 'Performance hints dock' 2200
run wait 2500
run click '[data-testid="performance-hints-expander"]'
run wait 700
run snapshot hints-expanded
run click '[data-testid="performance-hints-close"]'
run wait 700
run click '[data-testid="toggle-shortcuts"]'
run wait 800
run snapshot shortcuts
run click '[data-testid="shortcut-help-close"]'
run wait 700
run click '[data-testid="toggle-display-control"]'
run wait 700
run snapshot display-control
run hover '.pr-toolbar__display-help' 0.5 0.5
run wait 700
run snapshot connection-help
run click '[data-testid="time-display-mode"]'
run wait 300
run press ArrowDown
run wait 200
run press Enter
run wait 600
run click '[data-testid="dependency-depth-up"]'
run wait 650
run click '[data-testid="dependency-depth-down"]'
run wait 650
run click '[data-testid="display-control-close"]'
run wait 650
run say "Dragging on the swimlane draws a marquee selection. Alt-drag measures a span, and right-click opens the context menu."
run drag '[data-testid="swim-body"]' 0.3 0.45 0.55 0.55
run wait 900
run snapshot marquee
run drag '[data-testid="swim-body"]' 0.35 0.5 0.58 0.5 Alt
run wait 900
run snapshot alt-measure
run rclick '[data-testid="swim-body"]' 0.45 0.4
run wait 800
run snapshot context-menu
run click '[data-testid="context-menu-scrim"]'
run wait 500
run click '[data-testid="toggle-measure"]'
run wait 900
run snapshot measure-on
run click '[data-testid="toggle-measure"]'
run wait 700
run snapshot measure-off

# d. Timeline cards and panels
run say "Cards show event tooltips, metric selectors, lane gutters with pin, collapse, utilization tooltip, and overview chart hover."
run highlight '[data-testid^="card-strip-"]' 'Timeline cards' 2200
run wait 2400
run click '[data-testid="zoom-to-fit"]'
run wait 1200
run hover '[data-testid="swim-body"]' 0.594 0.34
run wait 800
run snapshot event-tooltip
run clickAt '[data-testid="swim-body"]' 0.594 0.34
run wait 900
run snapshot detail-panel
run click '[data-testid="detail-panel-close"]'
run wait 600
run click '[data-testid="card-metric-select"]'
run wait 600
run snapshot card-metric-menu
run click '[data-testid="card-metric-option-utilization"]'
run wait 800
run snapshot card-metric-selected
run hover '[data-testid="lane-util"]' 0.5 0.5
run wait 800
run snapshot lane-util-tip
run click '[data-testid="lane-pin"]'
run wait 700
run snapshot lane-pinned
run click '[data-testid^="gutter-collapse-"]'
run wait 800
run snapshot lane-collapsed
run click '[data-testid^="gutter-collapse-"]'
run wait 700
run say "Overview charts hover shows samples."
run hover '[data-testid="overview-chart-col"]' 0.45 0.5
run wait 900
run snapshot overview-chart-hover
run hover '[data-testid="gutter-resize-handle"]' 0.5 0.5
run drag '[data-testid="gutter-resize-handle"]' 0.5 0.5 0.6 0.5
run wait 700
run snapshot gutter-resized

# e. Stats aside and overlays
run say "The side panel shows summary cards, duration tooltips, pipe occupancy, topology, and hardware details."
run click '[data-testid="toggle-aside"]'
run wait 800
run snapshot aside-hidden
run click '[data-testid="toggle-aside"]'
run wait 1000
run highlight '[data-testid="stats-summary"]' 'Stats summary' 2200
run wait 2500
run hover '[data-testid="stats-duration-value"]' 0.5 0.5
run wait 800
run snapshot stats-duration-tooltip
run hover '[data-testid="stats-aicore-util-score"]' 0.5 0.5
run wait 800
run snapshot stats-card-tooltip
run click '[data-testid="pipe-details"]'
run wait 1100
run snapshot pipe-details
run click '[data-testid="stats-aside-back"]'
run wait 700
run say "Memory details contain category tabs, search, field lists, and diff fields when a baseline is active."
run click '[data-testid="topology-details"]'
run wait 1100
run snapshot memory-details
run highlight '[data-testid="summary-category-list"]' 'Memory summary categories' 2200
run wait 2500
run click '.pr-summ__tab:not(.pr-summ__tab--active)'
run wait 700
run snapshot memory-category-tab
run type '[data-testid="summary-search"]' p
run wait 800
run snapshot memory-search
run click '[data-testid="summary-search-clear"]'
run wait 600
run click '[data-testid="stats-aside-back"]'
run wait 700
run click '[data-testid="stats-aside-more"]'
run wait 1000
run snapshot hardware-details
run click '[data-testid="stats-aside-back"]'
run wait 700
run say "Roofline and Speed of Light panels sit in the aside when the report carries those measurements, followed by topology controls."
run highlight '[data-testid="stats-topology"]' 'Memory topology' 2400
run wait 2700
run click '[data-testid="topology-zoom-in"]'
run wait 650
run snapshot topology-zoom
run click '[data-testid="topology-fullscreen"]'
run wait 1100
run snapshot topology-fullscreen
run click '[data-testid="topology-fullscreen-back"]'
run wait 800

# f. Stats aside baseline bar and picker
run say "The baseline bar and the Baselines popover list recent reports, toggle rows, add and remove rows, and choose metrics."
run click '[data-testid="toggle-baselines"]'
run wait 900
run snapshot baselines-picker
run highlight '[data-testid="baselines-popover"]' 'Baseline picker' 2200
run wait 2500
run click '.pr-baseline__item--check:nth-of-type(1) input'
run wait 600
run click '[data-testid="baseline-compare"]'
run wait 1400
run snapshot baselines-compared
run click '[data-testid="aside-baseline-operator-select"]'
run wait 500
run click '[data-testid="aside-baseline-operator-option-gelu"]'
run wait 900
run snapshot baseline-operator
run hover '[data-testid="stats-duration-diff"]' 0.5 0.5
run wait 800
run snapshot baseline-diff-tip
run click '[data-testid="baseline-row-add"]'
run wait 900
run snapshot baseline-row-added
run click '[data-testid="toggle-baselines"]'
run wait 700
run click '[data-testid="baselines-close"]'
run wait 600
run click '[data-testid="baseline-row-remove-2"]'
run wait 800
run snapshot baseline-row-removed

# g. Source tab: search, navigation, metrics, Sudu
run say "The Source tab combines Sudu code, typed search, find navigation, sorting, metrics rows, stall tooltips, assembly selectors, and context actions."
run click '[data-testid="tab-source"]'
run wait 1600
run snapshot source
run type '[data-testid="source-search"]' add
run wait 800
run snapshot source-search
run click '[data-testid="source-find-next"]'
run wait 650
run click '[data-testid="source-find-prev"]'
run wait 650
run click '[data-testid="source-nav-highest"]'
run wait 650
run click '[data-testid="source-sort-desc"]'
run wait 650
run click '[data-testid="source-sort-asc"]'
run wait 650
run click '[data-testid="source-nav-lowest"]'
run wait 700
run click '[data-testid="source-search-clear"]'
run wait 650
run highlight '[data-testid="source-pane-source"]' 'Sudu source pane' 2200
run wait 2500
run hover '[data-testid="source-metric-bar"]' 0.5 0.5
run wait 850
run snapshot source-metric-tooltip
run rclick '[data-testid="sudu-editor-host"]' 0.45 0.45
run wait 800
run snapshot sudu-context-menu
run click '[data-testid="sudu-context-copy"]'
run wait 650
run click '[data-testid="source-view-select"]'
run wait 500
run snapshot source-view-picker
run click '[data-testid="source-view-select-menu"] [role="option"]'
run wait 850
run snapshot source-view-changed
run click '[data-testid="source-file-select"]'
run wait 500
run snapshot source-file-picker
run press Escape
run click '[data-testid="source-navigate-by"]'
run wait 500
run snapshot source-navigate-menu
run click '[data-testid="source-navigate-by-menu"] [role="option"]'
run wait 750
run click '[data-testid="source-sort-desc"]'
run wait 750
run snapshot source-sort-desc
run click '[data-testid="source-sort-asc"]'
run wait 650
run click '[data-testid="source-view-select"]'
run wait 400
run click '[data-testid="source-view-select-menu"] [role="option"]:last-child'
run wait 1000
run snapshot assembly-view
run click '[data-testid="source-asm-select"]'
run wait 500
run snapshot asm-file-picker
run press Escape
run click '[data-testid="source-asm-navigate-by"]'
run wait 500
run snapshot asm-navigate-menu
run press Escape
run click '[data-testid="source-view-select"]'
run wait 400
run click '[data-testid="source-view-select-menu"] [role="option"]:first-child'
run wait 850

# h. Baselines picker cancel, recent baseline, confirm
run say "Back on Timeline, the Baselines picker supports clear, cancel, confirm, and recent baseline rows."
run click '[data-testid="tab-timeline"]'
run wait 1000
run click '[data-testid="toggle-baselines"]'
run wait 900
run snapshot baselines-popover
run click '[data-testid="baseline-cancel-compare"]'
run wait 800
run snapshot baselines-cancelled
run click '.pr-baseline__item--check:nth-of-type(2) input'
run wait 600
run snapshot baselines-recent-select
run click '[data-testid="baseline-compare"]'
run wait 1200
run snapshot baselines-confirmed

# i. Source diff fixture
run say "The Source Diff fixture bundles a baseline for side-by-side source comparison, search, navigation, sorting, selects, and exit."
run goto "$BASE_URL/?fixture=source-diff&locale=en"
run wait 5000
run click '[data-testid="toggle-baselines"]'
run wait 900
run snapshot source-diff-baselines
run click '.pr-baseline__item:has-text("source-diff mid")'
run wait 1600
run click '[data-testid="baselines-close"]'
run wait 700
run click '[data-testid="tab-source"]'
run wait 1200
run snapshot source-diff-source
run click '[data-testid="compare-enter"]'
run wait 1600
run snapshot source-diff-compare
run type '[data-testid="compare-search"]' add
run wait 800
run click '[data-testid="compare-find-next"]'
run wait 600
run click '[data-testid="compare-find-prev"]'
run wait 600
run click '[data-testid="compare-nav-highest"]'
run wait 600
run click '[data-testid="compare-nav-lowest"]'
run wait 600
run click '[data-testid="compare-sort-asc"]'
run wait 650
run click '[data-testid="compare-sort-desc"]'
run wait 650
run click '[data-testid="compare-report-select"]'
run wait 500
run click '[data-testid="compare-report-menu"] [role="option"]'
run wait 700
run click '[data-testid="compare-operator-select"]'
run wait 500
run click '[data-testid="compare-operator-menu"] [role="option"]'
run wait 700
run snapshot compare-selects
run highlight '[data-testid="source-diff-view"]' 'Source diff compare' 2600
run wait 2900
run click '[data-testid="compare-exit"]'
run wait 900
run snapshot source-diff-exited

# j. Roofline and SOL
run say "The Roofline fixture shows legend group toggles with real series effect, point and knee tooltips, and mix labels."
run goto "$BASE_URL/?fixture=roofline_multi&locale=en"
run wait 5200
run snapshot roofline
run highlight '[data-testid="roofline-panel"]' 'Roofline panel' 2400
run wait 2700
run click '[data-testid="roofline-leg-head"][data-group="aiv"]'
run wait 750
run click '[data-testid="roofline-leg-head"][data-group="aiv"]'
run wait 750
run click '[data-testid="roofline-leg-head"][data-group="aic"]'
run wait 750
run click '[data-testid="roofline-leg-head"][data-group="aic"]'
run wait 800
run hover '[data-testid="roofline-knee-hit"]' 0.5 0.5
run wait 750
run snapshot roofline-knee
run hover '[data-testid="roofline-point"]' 0.5 0.5
run wait 750
run snapshot roofline-point
run click '[data-testid="roofline-leg-item"]'
run wait 850
run snapshot roofline-legend-item
run hover '[data-testid="roofline-mix"]' 0.5 0.5
run wait 750
run snapshot roofline-mix
run say "The emulation fixture adds the Speed of Light card with per-metric tooltips."
run goto "$BASE_URL/?fixture=simt_roofline&locale=en"
run wait 5200
run snapshot sol
run hover '[data-testid="sol-track"]' 0.5 0.5
run wait 750
run snapshot sol-tooltip
run highlight '[data-testid="sol-card"]' 'Speed of Light card' 2200
run wait 2500

# k. Memory fixture: topology fullscreen, heat tabs, heat view metric, tooltips, metric menu
run say "The gelu fixture adds a fullscreen topology with memory heat maps, tabs, view metric picker, and detailed hover fields."
run goto "$BASE_URL/?fixture=gelu&locale=en"
run wait 5000
run snapshot gelu
run say "Counter lanes show per-counter values on hover."
run wheel '[data-testid="swim-body"]' 0 900 30
run wait 900
run hover '[data-testid="swimlane"]' 0.45 0.693
run wait 900
run snapshot counter-tooltip
run click '[data-testid="topology-zoom-in"]'
run wait 700
run click '[data-testid="topology-fullscreen"]'
run wait 1100
run snapshot heat-fullscreen-topology
run highlight '[data-testid="memory-heatmap-panel"]' 'Memory heatmap' 2200
run wait 2500
run click '[data-testid="heat-tab-ub"]'
run wait 700
run click '[data-testid="heat-tab-l0c"]'
run wait 800
run snapshot heat-tab-switch
run click '[data-testid="heat-tab-ub"]'
run wait 700
run click '[data-testid="heat-view-select"]'
run wait 600
run snapshot heat-metric-picker
run press Escape
run hover '[data-testid="heat-grid"]' 0.45 0.45
run wait 950
run snapshot heat-cell-tooltip
run hover '[data-testid="topology-fullscreen-overlay"] [data-testid="memory-unit-ub"]' 0.5 0.5
run wait 800
run snapshot topology-unit-hover
run click '[data-testid="topology-fullscreen-back"]'
run wait 800
run click '[data-testid="topology-metric-select"]'
run wait 500
run snapshot topology-metric-menu
run press Escape

# l. Dense FFN: scroll, measure, display controls, event hover, detail
run say "The Dense FFN fixture loads a large timeline with scrolling, measure, display controls, event hover, and details."
run goto "$BASE_URL/?fixture=ffn_dense&locale=en"
run wait 5000
run snapshot dense
run wheel '[data-testid="swim-body"]' 0 420 1
run wait 900
run snapshot dense-scroll
run click '[data-testid="zoom-in"]'
run wait 850
run snapshot dense-zoom
run click '[data-testid="toggle-measure"]'
run wait 850
run snapshot dense-measure
run click '[data-testid="toggle-measure"]'
run wait 600
run click '[data-testid="toggle-display-control"]'
run wait 650
run snapshot dense-display-control
run click '[data-testid="display-control-close"]'
run wait 550
run hover '[data-testid="swim-body"]' 0.32 0.12
run wait 850
run snapshot dense-event-hover
run clickAt '[data-testid="swim-body"]' 0.32 0.12
run wait 800
run snapshot dense-detail
run click '[data-testid="detail-panel-close"]'
run wait 600
run click '[data-testid="zoom-to-fit"]'
run wait 1400

# m. Metrics-only report CSV details, export dialog
run say "The exp fixture is a metrics-only pack. I open memory CSV details, search fields, and view full CSV."
run goto "$BASE_URL/?fixture=exp&locale=en"
run wait 5200
run snapshot csv-report
run click '[data-testid="topology-details"]'
run wait 700
run highlight '[data-testid="csv-field-list"]' 'CSV field list' 2200
run wait 2500
run click '[data-testid="csv-tabs"] button:nth-of-type(2)'
run wait 750
run snapshot csv-tab
run type '[data-testid="csv-search"]' a
run wait 800
run snapshot csv-search
run click '[data-testid="csv-search-clear"]'
run wait 600
run click '[data-testid="csv-view-all"]'
run wait 1300
run snapshot csv-full-tab
run say "Export HTML Report opens a progress dialog and downloads a self-contained file on standard reports."
run goto "$SAMPLE"
run wait 6200
run highlight '[data-testid="export-html"]' 'Download HTML Report' 2400
run wait 2700
run click '[data-testid="export-html"]'
run wait 5200
run snapshot exported
run highlight '[data-testid="stats-duration-card"]' 'Summary duration card' 2000
run wait 2300

# n. Stress presets and renderer
run say "Stress presets small, medium, large, and lanes run through URL parameters with WebGL and Canvas renderers."
run goto "$BASE_URL/?fixture=stress&scale=small&locale=en"
run wait 4200
run snapshot stress-small
run goto "$BASE_URL/?fixture=stress&scale=medium&locale=en"
run wait 4200
run snapshot stress-medium
run goto "$BASE_URL/?fixture=stress&scale=large&locale=en"
run wait 4600
run snapshot stress-large
run goto "$BASE_URL/?fixture=stress&scale=lanes&locale=en"
run wait 4600
run snapshot stress-lanes
run goto "$BASE_URL/?fixture=stress&scale=medium&renderer=webgl&locale=en"
run wait 5000
run snapshot stress-webgl
run goto "$BASE_URL/?fixture=stress&scale=medium&renderer=canvas&locale=en"
run wait 4600
run snapshot stress-canvas

# o. Locale switch and reload persistence
run say "The locale switch changes labels between Chinese and English, and the query choice survives a reload."
run goto "$BASE_URL/?fixture=stress&scale=medium&renderer=canvas&locale=zh-CN"
run wait 5200
run snapshot locale-zh
run reload
run wait 4400
run snapshot locale-zh-reload
run goto "$BASE_URL/?fixture=stress&scale=medium&renderer=canvas&locale=en"
run wait 5200
run snapshot locale-en
run stop
STOP_AGENT=0
