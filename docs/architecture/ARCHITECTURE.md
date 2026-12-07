# Architecture

## Packaging decision

profiling-report ships as a **reusable Vue 3 library** consumed by host apps (MSTT first), **not** as a sealed HTML webview bundle.

This supersedes the webview-bundle recommendation in the archived [SWIMLANE_WEBVIEW_REUSE_REPORT.md](../archive/research/SWIMLANE_WEBVIEW_REUSE_REPORT.md) for this project. Reasons:

- MSTT already builds first-party panels with Vue 3 + Vite + Ant Design Vue.
- A library integrates via normal imports, shared theming, and typed props/emits.
- Hosts keep VS Code webview lifecycle; the library stays framework-UI only.

## Integration strategy: shared UI + adapters

MSTT and PyPTO both want a **pypto-like timeline UX**, but their on-disk semantics differ (see [FORMATS_COMPARISON.md](../formats/FORMATS_COMPARISON.md)). This project does **not** build a single uber-viewer that natively understands Insight `.bin`, full PyPTO schedule payloads, and `.npu-rep` as equal first-class modes.

**Decision:** share **Vue swimlane/report components and the renderer** behind canonical models; use **per-format adapters** and **capability flags** for what each host/format can supply.

**Rejected:** one mega component with a combinatorial matrix of all product features and file types.

```mermaid
flowchart LR
  HW["hardware adaptPayloads"] --> Models["SwimlaneModel + ReportViewModel"]
  SIM["simulator adaptEmulate"] --> Models
  Pypto["PyPTO adapter later"] --> Models
  Models --> SharedUI["Shared Vue swimlane + panels"]
  SharedUI --> MsttHost["MSTT host"]
  SharedUI --> PyptoHost["PyPTO host optional"]
  Bin["Insight .bin"] --> Insight["MindStudio Insight"]
```

| Layer | Owns |
|-------|------|
| **Adapter** | Map raw bytes/files → `SwimlaneModel` and optional `ReportViewModel`; **profile-specific** rules stay here ([ADAPTERS.md](../formats/ADAPTERS.md)) |
| **Shared UI** | Swimlane chrome, panels, interactions; driven only by canonical models + capabilities |
| **Host** | File I/O, VS Code APIs, theme/locale, navigation; opens `.npu-rep` only — profile detection is in-library ([PROC-8](../context/decisions/PROC.md)) |
| **Insight** | Legacy `.bin` (and system profiles) — **outside** this library |

Adapters must not call `useViewServer()`, `window.vscode`, or host routers. Capabilities (e.g. `roofline`, `dependencies`, `memoryDiagram`, `archDiagram`, `memoryHeatmap`, `vfIpc`, `callStacks`) hide UI the current profile does not support.

**Phasing**

1. **v1 hardware:** `npu-rep` hardware adapter + MSTT host; classic `cann-rep` / sample `.rep` remain engineering fixtures.
2. **v1 simulator (M4 / Sept 30):** detect `manifest.json` → `adaptEmulate` (Timeline + PIPE + ArchDiagramMetrics Architecture Diagram + CANNBot compute/memory; summary chrome **out** per [DATA-47](../context/decisions/DATA.md)).
3. **Later (optional):** PyPTO adapter; simulator Phase 2 capability panels (heatmap, dedicated arch chrome, VF IPC, …).

**Explicit non-goal:** parsing or rendering MindStudio Insight `.bin` inside this library. **Do not** silently remap simulator CSVs into hardware embeds ([DATA-45](../context/decisions/interim/DATA.md#data-45)).

## Single package, internal modules

Prefer **one package at the repo root** (matches [DEVELOPMENT.md](../process/DEVELOPMENT.md)); split into a `packages/` workspace later only if publishing requires it:

```text
profiling-report/
  src/
    adapters/       # npu-rep / CTEF parse → canonical models (classic cann-rep fixtures too)
    domain/         # types, viewState, utilization, formatTime, laneColors
    i18n/           # message catalogs
    swimlane/       # CanvasSwimlaneRenderer + SwimlaneCanvas.vue
    ui/             # ProfilingReport + composed panels
    index.ts        # narrow public exports
  playground/       # Vite demo / Playwright target
  tests/
  data/             # canonical golden fixtures
```

Logical names used in docs:

| Module | Responsibility |
|--------|-----------------|
| **adapters** | Format adapters — v1: `npu-rep` reader (+ classic `cann-rep` fixtures), CSV → `ReportViewModel`, Chrome Trace → `SwimlaneModel` |
| **domain** | Format-agnostic models and pure helpers (time, view window, colors, utilization) |
| **swimlane** | Timeline renderer + Vue canvas wrapper; no VS Code APIs |
| **ui** | Vue components composing the report shell |

Normative inventory of models, adapters, renderer APIs, and Vue components (with design justifications): **[COMPONENTS.md](COMPONENTS.md)**.

## Data flow (v1: `npu-rep` adapter)

The diagram below is the **product adapter path**. Classic `cann-rep` fixtures and other adapters produce the same models and skip the product-container-specific parse.

```mermaid
flowchart LR
  RepFile[".npu-rep bytes"] --> RepAdapter["adapters: npu-rep"]
  RepAdapter --> CSVs["CSV tables"]
  RepAdapter --> Trace["trace.json"]
  CSVs --> ViewModel["ReportViewModel"]
  Trace --> SwimModel["SwimlaneModel"]
  ViewModel --> VueUI["ui: ProfilingReport"]
  SwimModel --> Swimlane["swimlane: Vue + renderer"]
  VueUI --> Host["MSTT webview panel"]
  Swimlane --> VueUI
```

### Host responsibilities

- Read file from disk / remote into `ArrayBuffer` or `Uint8Array`
- Create VS Code `WebviewPanel`, CSP, asset URIs
- Inject theme / locale
- Route open events for `.npu-rep` (leave `.bin` to Insight; [PROC-2](../context/decisions/PROC.md))
- Optional: persist UI state (zoom, selected event id)
- Pass `capabilities` appropriate to the opened format

### Library responsibilities

- Run the selected adapter (v1: `npu-rep`; classic `cann-rep` fixtures still parse)
- Build canonical view-models
- Render shared swimlane and panels according to capabilities
- Emit events: `ready`, `select`, `error`, plus chrome forwards (`view-full-csv`, `open-user-guide`, `export-html`, …) — canonical set in [COMPONENTS.md](COMPONENTS.md). `error` is load/parse only; HTML export is opt-in (`allowHtmlExport`, default false) and is not MSTT’s packaging form. Host persistence of zoom/selection is optional via props/state, not a required `configChange` emit.

### Suggested public API (illustrative)

```ts
// Props — prefer feeding models after adapt, or raw source for the npu-rep adapter
interface ProfilingReportProps {
  source?: ArrayBuffer | Uint8Array | ParsedReport;
  swimlaneModel?: SwimlaneModel;
  reportModel?: ReportViewModel;
  theme?: 'light' | 'dark'; // 'light' is accepted and currently paints the dark palette
  locale?: string;
  capabilities?: ReportCapability[]; // see COMPONENTS.md for full union
}

// Emits
type ProfilingReportEmits = {
  ready: [];
  select: [event: SelectedEvent | null];
  error: [error: { message: string; cause?: unknown }];
};
```

Library must **not** depend on `useViewServer()`, `window.vscode`, or PyPTO DevUI.

## Canonical models (library-owned)

Align swimlane DTO with the reuse report’s TraceModel spirit. **Adapters converge here**; UI never branches on “is this PyPTO vs npu-rep” except via capabilities and optional `args`.

```ts
interface SwimlaneModel {
  processes: SwimProcess[];
  minTime: number; // ns
  maxTime: number;
  metadata?: Record<string, unknown>;
}

interface SwimProcess {
  id: string;
  name: string; // Card0, … or flat CTEF process name
  utilization?: number;
  threads: SwimThread[];
}

interface SwimThread {
  id: string;
  name: string;
  utilization?: number; // 0..1 for gutter bar (folders + leaves)
  events: SwimEvent[]; // leaves; folders use []
  children?: SwimThread[]; // nested folders (计算, Core, Unit, Pipe, …)
}

interface SwimEvent {
  id: string;
  name: string;
  startTime: number;
  duration: number;
  args?: Record<string, unknown>;
  dependencies?: { predecessors: string[]; successors: string[] };
}
```

`ReportViewModel` aggregates OpBasicInfo + pipe/memory/arithmetic summaries for the right panel (primarily the `npu-rep` adapter).

## Renderer strategy

See [SWIMLANE_IMPLEMENTATIONS.md](../archive/research/SWIMLANE_IMPLEMENTATIONS.md).

- **MVP:** Canvas 2D (or thin WebGL) sufficient for sample-scale traces; Vue chrome around it.
- **Target:** Hybrid — TypeScript WebGL interval layer (Sudu coverage-AA idea) + DOM/Canvas overlays for text and hit-testing.
- Copy-paste from PyPTO allowed for layout math, color tables, time formatting — strip host coupling.

## Theming

- Prefer CSS variables compatible with MSTT / VS Code theme injection.
- Dark default matching sketches; light mode supported via tokens.

## Testing fixtures

- Golden unpack of `data/out.rep`
- Unit tests for head/file-info parsing and adapter → model mapping
- Component / e2e fixture: load sample bytes in the Vite **playground** ([TESTING.md](../process/TESTING.md))

## Copy-paste policy

| Allowed | Not required |
|---------|----------------|
| PyPTO `eventRender` / mipmap / time utils ideas | Refactoring pypto_toolkit |
| Trace → process/thread mapping concepts | Shared monorepo with pypto |
| Sudu shader math (reimplement in TS) | Maven/TeaVM dependency on sudu-editor |
