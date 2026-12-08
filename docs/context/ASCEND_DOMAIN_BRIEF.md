# Ascend Domain Brief

Short onboarding for people joining **profiling-report**. For product goals and operator-developer user-experience detail, continue with [PROJECT_GOALS.md](PROJECT_GOALS.md) and [DOMAIN_AND_USERS.md](DOMAIN_AND_USERS.md).

---

## 1. What Ascend is

**Ascend** (昇腾) is Huawei’s **NPU** (Neural Processing Unit) product line for artificial-intelligence training and inference — the Ascend analogue of NVIDIA’s graphics-processing-unit line for deep learning.

| Term | Meaning |
|------|---------|
| **Ascend** | Hardware product family (for example Ascend 910 training and Ascend 310 inference-class chips) |
| **NPU** | Neural Processing Unit — the device that runs neural-network compute |
| **AI Core** | Compute core on the Neural Processing Unit; runs Cube, Vector, and memory-transfer work |
| **CANN** | *Compute Architecture for Neural Networks* — Huawei’s software stack for Ascend (CUDA-class role) |

If you know CUDA: **Ascend hardware ≈ graphics processing unit**, **CANN ≈ CUDA + libraries + graph compiler + tooling**.

---

## 2. Ecosystem (who does what)

```text
┌─────────────────────────────────────────────────────────┐
│  Frameworks                                              │
│  MindSpore (native) · PyTorch (torch_npu) · TensorFlow / │
│  PaddlePaddle                                            │
├─────────────────────────────────────────────────────────┤
│  Application programming interfaces                      │
│  AscendCL (C / Python)                                   │
├─────────────────────────────────────────────────────────┤
│  Graph compile / optimize                                │
│  Graph Engine · Ascend Optimization Engine (auto-tune)   │
├─────────────────────────────────────────────────────────┤
│  Operators                                               │
│  Built-in Operator Plugin Package · Ascend C · Tensor    │
│  Boost Engine                                            │
├─────────────────────────────────────────────────────────┤
│  Runtime · Task scheduler · Driver                       │
├─────────────────────────────────────────────────────────┤
│  Ascend Neural Processing Unit hardware (AI Cores,       │
│  High Bandwidth Memory, …)                               │
└─────────────────────────────────────────────────────────┘
```

| Layer | Role |
|-------|------|
| **MindSpore** | Huawei framework; first-class Ascend path via Graph Engine |
| **torch_npu** | PyTorch ↔ CANN bridge (CUDA-backend-shaped programming interface → AscendCL) |
| **AscendCL** | Device, context, stream, model, and operator programming interfaces |
| **Graph Engine (GE)** | Turns framework graphs into Ascend intermediate representation; fusion, layout, memory optimizations |
| **Operator Plugin Package (OPP)** | Prebuilt operator library (convolution, matrix multiply, and similar) |
| **Ascend C** | C++-class programming interface for **custom operators** (our primary users write these) |
| **Tensor Boost Engine (TBE)** | Lower-level domain-specific language for hand-tuned operators |
| **msprof / framework profilers** | Collect CANN and Neural Processing Unit (and optionally framework) performance data |

**This project’s users** are mostly **operator developers** in **MSTT** (Visual Studio Code Operator Development Tools), not cluster training operators. They tune one kernel (or a small fused set) for speed and correctness on AI Cores.

---

## 3. AI Core architecture (why our metrics look like this)

Modern Ascend cores are often **decoupled**: **AIC** (AI Cube) and **AIV** (AI Vector) can run as separate sides under software scheduling. Reports therefore split counters into `aic_*` and `aiv_*`.

### Compute pipes

Work runs on parallel **pipes** (hardware execution engines). Occupancy ≈ fraction of time a pipe was busy.

| Pipe | Job |
|------|-----|
| **Cube** | Matrix multiply / cube arithmetic (high floating-point-operations-per-second path). Inputs L0A/L0B → result L0C |
| **Vector** | Elementwise, reductions, and flexible math; data lives in the **Unified Buffer** |
| **Scalar** | Control flow, addressing; stalls often show here |
| **MTE1** (Memory Transfer Engine 1) | On-chip moves, for example **L1 → L0A/L0B** |
| **MTE2** (Memory Transfer Engine 2) | Bring data in, for example **Global Memory → L1 / Unified Buffer** |
| **MTE3** (Memory Transfer Engine 3) | Write back, for example **Unified Buffer → Global Memory** |
| **FixPipe / FixP** | Drain Cube results **L0C → L1 / Global Memory** (format conversion and similar) |

**Operator type** in reports:

- `vector` — Vector side dominant (`aiv_*`; Cube columns often `NA`)
- `cube` — Cube side dominant
- `MIX` — both sides matter → user interface shows Cube | Vector toggle

**Block Dim** / `block_id`: how many AI Core blocks launch the operator. Imbalance across blocks wastes device time; comma-separated-value tables are keyed by `block_id`.

### Memory hierarchy (report language)

```text
High Bandwidth Memory / Global Memory  (device DRAM-class / global memory)
    ↕  Memory Transfer Engine 2 / 3 / FixPipe
L2 cache (shared-ish on-chip)
    ↕
L1  (per-core scratch for Cube path)
    ↕  Memory Transfer Engine 1
L0A / L0B / L0C  (Cube operands / accumulate)
Unified Buffer  (Vector / Scalar scratch)
```

| Buffer | Typical use |
|--------|-------------|
| **High Bandwidth Memory / Global Memory** | Off-core memory; bandwidth ceilings show up in Memory and roofline views |
| **L2** | Cache between Global Memory and cores; hit rates in `L2Cache.csv` |
| **L1** | Large per-core buffer on Cube path |
| **L0A / L0B / L0C** | Cube left, right, and accumulate buffers |
| **Unified Buffer (UB)** | Vector and Scalar working set; Memory Transfer Engine 2 / 3 traffic |

A classic Cube dataflow: **Global Memory → L1 → L0A/L0B → Cube → L0C → FixPipe → Global Memory**.  
A classic Vector dataflow: **Global Memory → Unified Buffer → Vector → Unified Buffer → Global Memory**.

---

## 4. Profiling stack (how data is collected)

```text
Operator author (Ascend C / tiling)
        │
        ▼
Build and run with profiling
  · msprof command-line interface → CANN / Neural Processing Unit layers
  · MindSpore / Ascend PyTorch Profiler → plus framework layer
  · npu_emulate                     → cycle-accurate simulator pack
        │
        ▼
Artifacts
  · .bin          → MindStudio Insight (deep instruction / Source / Cache)
  · .npu-rep      → profiling-report (this library) in MSTT
  · Chrome Trace  → same swimlane path when opened as .json
```

| Artifact | Consumer | Grain |
|----------|----------|-------|
| **`.bin`** | MindStudio Insight | Instruction-level Gantt, source map, cache |
| **`.npu-rep` (hardware)** | **profiling-report** | Operator aggregates (comma-separated values) + Chrome Trace swimlane |
| **`.npu-rep` (emulate)** | **profiling-report** | Simulator tick / instruction timeline + simulator metrics |
| **PyPTO swimlane** | pypto-tools (user-experience reference) | Schedule / task orchestration |

**Industry mental model (NVIDIA):**

| Need | NVIDIA | Ascend (simplified) |
|------|--------|---------------------|
| Find where time goes | Nsight Systems | Insight system modes / other timelines (out of this library) |
| Explain this kernel | Nsight Compute | Insight `.bin` (deep) + **`.npu-rep` + this user interface** (portable operator report) |

Details: [MARKET_AND_COMPETITORS.md](MARKET_AND_COMPETITORS.md).

---

## 5. `.npu-rep` structure

**`.npu-rep`** is the product report container MSTT opens with this library. It is a little-endian binary pack: a fixed **head**, then a table of **file-info** records, then raw **payload** bytes for each embedded file. Nested operator archives are themselves small `.npu-rep` leaves inside an outer pack.

```text
[Head]                         magic "npu-rep", version, origin, counts, total length
[FileInfo × fileInfoCount]     name, type, length, absolute offset per embed
[payload 1] … [payload N]      contiguous bytes (comma-separated values, JSON, text, SQLite, nested archive, …)
```

| Concept | Meaning |
|---------|---------|
| **Head** | Identifies the pack (`npu-rep` magic), version, collection **origin**, how many embeds, and total file size |
| **FileInfo** | One row per embedded file: basename, type enum, byte length, absolute offset into the container |
| **Payload** | The file bytes themselves — metric tables, trace, source embeds, or a nested operator archive |
| **Flat leaf** | Single-operator pack: embeds are the metric / trace / source files directly |
| **Nested container** | Outer pack whose FileInfo entries are **nested operator archives** (each payload is another `npu-rep`); the viewer’s operator selector switches among them |

**Origin** (head field) marks how the data was collected: `1` compute (hardware), `2` simulator, `3` sanitizer. Profile detection for adapters also uses leaf contents: an emulate leaf carries **`manifest.json`**; otherwise the leaf is treated as compute (hardware).

**Typical compute embeds** (hardware leaf):

| Embed | Role |
|-------|------|
| `OpBasicInfo.csv`, summary / hardware JSON lines | Operator identity, duration, frequencies, hardware context |
| `PipeUtilization.csv`, `ArithmeticUtilization.csv`, `ResourceConflictRatio.csv` | Pipe and arithmetic counters |
| `Memory.csv`, `MemoryL0.csv`, `MemoryUB.csv`, `L2Cache.csv` | Memory-path and cache metrics |
| `trace.json` / `PipeTrace.json`, `Sampling.json` | Swimlane timeline and optional overview counters |
| Source pack (optional) | See section 7 — Source tab |

**Emulate** leaves use a different contract (`manifest.json` plus simulator tables / traces). Do not silently remap simulator tables into hardware-shaped comma-separated-value columns.

Normative detail: [formats/README.md](../formats/README.md), [npu-rep.spec.md](../../specs/core/npu-rep.spec.md). Classic engineering fixture (`cann-rep` / sample `.rep`): [REP_FORMAT.md](../formats/REP_FORMAT.md).

---

## 6. What this project is

**profiling-report** is a reusable **Vue 3** library: a PyPTO-like **swimlane timeline** plus **report aside**, driven by adapters from `.npu-rep`.

- **Host:** MSTT webview (primary). Insight stays for `.bin`.
- **Not:** an all-in-one viewer for every Insight mode, or a CUDA / Nsight competitor.

```text
.npu-rep bytes
   → adapters (hardware | emulate)
   → SwimlaneModel + ReportViewModel (+ optional SourceCorrelationModel)
   → shared Vue user interface (timeline + aside panels + Source tab when present)
```

Architecture: [ARCHITECTURE.md](../architecture/ARCHITECTURE.md).

---

## 7. Metrics and views we display

Data lives as **embeds** inside `.npu-rep` (comma-separated-value tables, JSON, Chrome Trace, and optional source files). Missing or all-`NA` values → **hide** the panel; never invent numbers.

Chrome tabs in the shell: **Timeline** is always available; **Overview** (概览) — operator table plus underutilization dock — appears only when the pack carries operator rows; **Source** (源码) appears only when the pack adapts a real source-correlation model. **Details** and **Cache** tabs are not in this library’s chrome (Insight remains for deep `.bin` Source / Cache).

### Timeline (main pane)

| Source | What you see |
|--------|----------------|
| `trace.json` (Chrome Trace) | Multi-lane Gantt: busy and idle intervals on pipes and cores |
| Lane gutter | Utilization percent or absolute **clock cycles** (`*_total_cycles`) |
| `Sampling.json` `ph:C` | Optional Cube / Vector (and other) overview counter tracks |

### Report summary (aside cards)

| Metric | Typical source | Meaning |
|--------|----------------|---------|
| Task duration | `OpBasicInfo` | Total operator wall time (microseconds) |
| Operator name / type / Block Dim / process identifier | `OpBasicInfo` | Identity and launch shape |
| Compute (tera floating-point operations per second) | `ArithmeticUtilization` / summary | Measured versus peak Cube \| Vector |
| Bandwidth read \| write | `Memory` / summary | Global Memory bandwidth versus peak (for example speed-of-light gigabytes per second) |
| AI Core parallel / balance | summary | How evenly cores are used |

### PIPE occupancy

From `PipeUtilization.csv` (`aic_*` / `aiv_*` ratios). Horizontal bars, for example:

| Side | Bars (examples) |
|------|-----------------|
| **Cube** | Cube, Memory Transfer Engine 1, Memory Transfer Engine 2, FixPipe, Scalar, instruction-cache miss |
| **Vector** | Vector, Memory Transfer Engine 2, Memory Transfer Engine 3, Scalar, instruction-cache miss |

`All` = mean of non-`NA` ratios across blocks; picking a `block_id` uses that row.

### Compute / memory detail tables (aside)

| Embed | Content |
|-------|---------|
| `PipeUtilization` | Per-pipe times, ratios, cycles, stalls |
| `ArithmeticUtilization` | Cube / Vector floating-point-operations-per-second mixes (FP32 / FP16 / …) |
| `ResourceConflictRatio` | Wait / conflict ratios |
| `Memory` / `MemoryL0` / `MemoryUB` | Path bandwidth, traffic, usage percent |
| `L2Cache` | Hit / miss rates |

### Source tab (源码)

Answers: *which Ascend C line maps to which assembly instruction, and where did program-counter sampling stall?*

Shown only when the leaf adapts a **real** source-correlation model (not a mock). Without those embeds, the Source control is **absent**.

| Embed | Role |
|-------|------|
| `objdump.txt` | Disassembly rows (address + instruction text) |
| `symbolizer.json` | Maps program-counter addresses to source file name and line |
| `summary.db` | SQLite table `pc_sampling` (or producer `PcSampling`): Sampling Stall, and optionally Instructions Executed / Warp Occupancy |
| `.asc` (and similar) | Ascend C (or related) source text matched by basename to the symbolizer |

The Source surface is a dual pane: **source text** beside **assembly (SASS-style)** with bidirectional line ↔ instruction maps and per-row / rolled-up sampling metrics. Timeline `Code` frames can jump into those files at the mapped line when present.

Contract: [source-correlation.spec.md](../../specs/core/source-correlation.spec.md). Decision: [UI-37](decisions/UI.md).

### Other panels (by phase / capability)

| Panel | Question it answers |
|-------|---------------------|
| **Memory topology** | Is L1, Unified Buffer, Global Memory, or High Bandwidth Memory the limiter? (scalable vector graphics plus edge labels) |
| **Roofline** | Compute-bound versus memory-bound versus intensity |
| **Hardware details** | Chip / core counts / frequencies for the run |
| **Emulate architecture diagram / heatmap** | Simulator memory layout and bandwidth (capability-gated) |

Field-level mapping: [METRICS_AND_TRACE.md](../formats/compute/METRICS_AND_TRACE.md). Product sections → views: [product-sections.md](../views/product-sections.md).

---

## 8. How operator developers use it

1. Write and tune Ascend C (or related) operator and tiling.
2. Profile on device and/or run **npu_emulate**.
3. Open **`.npu-rep`** from the MSTT performance tree → this user interface.
4. Ask: *How long? Which pipes are hot? Where is idle time? Are cores balanced? Memory-bound?* On the Source tab (when present): *Which source line maps to this stall?*
5. Change code → re-profile. For Insight-grade instruction / Cache depth on device dumps, open **`.bin`** in Insight.

Pain points and user-experience scenarios: [DOMAIN_AND_USERS.md](DOMAIN_AND_USERS.md).

---

## 9. Quick glossary

| Term | One-liner |
|------|-----------|
| **AIC / AIV** | Cube side / Vector side of the AI Core |
| **PIPE** | Hardware execution engine (Cube, Vector, Memory Transfer Engines, and similar) |
| **Block Dim** | Number of AI Core blocks launched |
| **`NA`** | Missing counter — ignore in averages; not zero |
| **High Bandwidth Memory / Global Memory / Unified Buffer / L0 / L1 / L2** | Memory hierarchy levels (see section 3) |
| **MSTT** | Operator Development Tools (Visual Studio Code) — primary host |
| **MindStudio Insight** | Deep `.bin` viewer |
| **`.npu-rep`** | Portable report pack: head + file-info table + embedded payloads (metrics, trace, optional source) |
| **FileInfo** | Directory entry inside `.npu-rep` naming one payload and its type / offset / length |
| **Chrome Trace / CTEF** | `trace.json` event format for the swimlane |
| **Source correlation** | Bidirectional map between Ascend C lines and assembly, plus program-counter sampling metrics |
| **Capability** | Flag so the user interface hides panels the current pack cannot fill |

Full glossary: [DOMAIN_AND_USERS.md section 7](DOMAIN_AND_USERS.md#7-glossary).

---

## Related reading

| Doc | Why |
|-----|-----|
| [PROJECT_GOALS.md](PROJECT_GOALS.md) | Why this library exists |
| [DOMAIN_AND_USERS.md](DOMAIN_AND_USERS.md) | Users, pain points, stories |
| [MARKET_AND_COMPETITORS.md](MARKET_AND_COMPETITORS.md) | Nsight analogues |
| [ARCHITECTURE.md](../architecture/ARCHITECTURE.md) | Vue library + adapters |
| [formats/README.md](../formats/README.md) | `.npu-rep` container, profiles, detection |
| [FORMATS_COMPARISON.md](../formats/FORMATS_COMPARISON.md) | Insight versus hardware versus emulate versus PyPTO |
| [source-correlation.spec.md](../../specs/core/source-correlation.spec.md) | Source tab adapt contract |
| [FEATURE_MATRIX.md](../ui/FEATURE_MATRIX.md) | What ships when |
| Official Ascend / CANN docs | [hiascend.com](https://www.hiascend.com/) documentation center (Graph Engine, Ascend C, profiling) |
