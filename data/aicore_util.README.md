# aicore_util — AICore utilization + gelu timeline smoke

Emulate leaf for [#180](https://github.com/IdeFrontend/profiling-report/issues/180): gelu’s swimlane (pipe events + Memory utilization CounterTracks) **plus** Core occupancy bars, so those lanes can be checked together.

| Embed | Role |
|-------|------|
| `manifest.json` | Emulate marker (from gelu) |
| `core_0_tracing_report_0.json` | Gelu timeline + mem-util `ph:C` pipes + demo SIMT warp and BUBBLES lanes |
| `aicore_utilization.json` | AICore coverage bars (AIC / AIV0 / AIV1) |
| `AiCoreOccupancy.csv` + `CoreTypes.csv` + `KernelInfo.csv` | CSV fallback (+ tick→µs) |
| `PipeUtilizationHist.csv` / `PipesUtilization.csv` / `InstrQueueTypes.csv` | PIPE aside (gelu) |

Playground: `?fixture=aicore_util`. Full producer pack: [`gelu.npu-rep`](gelu.npu-rep).
