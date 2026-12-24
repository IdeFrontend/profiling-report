# `SourceLineMetrics.csv`

| | |
|--|--|
| **Contract object** | `SourceLineMetrics` |
| **Profile** | `emulate` |
| **Catalog** | [SCHEMA.md](SCHEMA.md) |

| | |
|--|--|
| Kind | view |
| Gelu rows | 0 |
| CSV file | `SourceLineMetrics.csv` |
| Role | Contract DB object from npu_emulate export. *inferred* |

| Column | Type | Description |
|--------|------|-------------|
| `DebugInfoId` | `INTEGER` | Identifier for `DebugInfo`. *inferred* |
| `FileId` | `INTEGER` | Identifier for `File`. *inferred* |
| `LineId` | `INTEGER` | Identifier for `Line`. *inferred* |
| `LineNum` | `INTEGER` | Source line number or id. *inferred* |
| `ExecutionCount` | `(unspecified)` | Count / cardinality. *inferred* |
| `TickCount` | `(unspecified)` | Simulation time in ticks. *inferred* |
| `RelTime` | `(unspecified)` | Relative time as a 0..1 fraction (UI `bar`; [DATA-53](../../context/decisions/DATA.md)). |
| `UBBankConflicts` | `(unspecified)` | Bank / resource conflict counter. *inferred* (deferred; [DATA-53c](../../context/decisions/interim/DATA.md#data-53c)) |
| `UBCrossInstructionBankConflicts` | `(unspecified)` | Cross-instruction UB bank-conflict counter → Source \| SASS column when any non-null value ([DATA-61](../../context/decisions/DATA.md)). *inferred* |
| `VectorUtilization` | `(unspecified)` | Utilization ratio or percent. *inferred* |
| `DmaSrcStride` | `(unspecified)` | DMA / memory-copy geometry parameter. *inferred* |
| `DmaDstStride` | `(unspecified)` | DMA / memory-copy geometry parameter. *inferred* |
| `BurstNumber` | `(unspecified)` | DMA / memory-copy geometry parameter. *inferred* |
| `CacheLineCount` | `(unspecified)` | Count / cardinality. *inferred* |
| `CacheLineUtilization` | `(unspecified)` | Utilization ratio or percent. *inferred* |
| `MemAccessStride` | `(unspecified)` | DMA / memory-copy geometry parameter. *inferred* |
| `LiveGPRegisters` | `(unspecified)` | Register / SPR / predicate field. *inferred* |
| `LiveSharedRegisters` | `(unspecified)` | Register / SPR / predicate field. *inferred* |
| `ProcessedBytes` | `(unspecified)` | Size in bytes (or related unit). *inferred* |
| `MemoryTraffic` | `(unspecified)` | Memory-system related field. *inferred* |
| `BranchEfficiency` | `(unspecified)` | Efficiency / occupancy ratio. *inferred* |
| `WarpOccupancy` | `(unspecified)` | SIMT warp related field. *inferred* |
| `Active` | `(unspecified)` | Sampling counter bucket. *inferred* |
| `Stall` | `(unspecified)` | Stall cycles or stall-related counter. *inferred* |
| `EmptyTicks` | `(unspecified)` | Simulation time in ticks. *inferred* |
| `MemoryStall` | `(unspecified)` | Stall cycles or stall-related counter. *inferred* |
| `ExecutionStall` | `(unspecified)` | Stall cycles or stall-related counter. *inferred* |
| `QueueFullStall` | `(unspecified)` | Stall cycles or stall-related counter. *inferred* |
| `SyncStall` | `(unspecified)` | Stall cycles or stall-related counter. *inferred* |
| `InstrFetchStall` | `(unspecified)` | Stall cycles or stall-related counter. *inferred* |
| `PipeActive` | `(unspecified)` | Queue or pipe related field. *inferred* |
| `SIMDStallsJson` | `TEXT` | Stall cycles or stall-related counter. *inferred* |
| `VfCallRetired` | `INTEGER` or `REAL` | Optional per-line Vector L1 value for the source VFCALL `retired` segment. Current producer exports are raw integer issue-slot counts on the `VF`/`VFI` call line; older drafts may be fractional. When these columns are present, a positive value is the line count and `NULL` stays blank ([DATA-69](../../context/decisions/DATA.md), [DATA-70](../../context/decisions/DATA.md), [DATA-72](../../context/decisions/DATA.md)). |
| `VfCallFrontendBound` | `INTEGER` or `REAL` | Optional per-line Vector L1 value for `frontend_bound`. Same rule as `VfCallRetired`. |
| `VfCallBackendVecBound` | `INTEGER` or `REAL` | Optional per-line Vector L1 value for `backend_vec_bound`. Same rule as `VfCallRetired`. |
| `VfCallBackendAsuBound` | `INTEGER` or `REAL` | Optional per-line Vector L1 value for `backend_asu_bound`. Same rule as `VfCallRetired`. |
