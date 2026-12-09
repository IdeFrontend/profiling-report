# `summary.db` (PC sampling + SourceCounter)

| | |
|--|--|
| **Embed** | `summary.db` |
| **FileInfo `type` (160-byte)** | `5` (sqlite3) |
| **Required for Source tab?** | One of [symbolizer.json](symbolizer.json.md) / summary.db |
| **Producer Sections** | CSV-producing Sections, **PmSampling**, and/or **SourceCounter** ([COLLECTION_SECTIONS](COLLECTION_SECTIONS.md)) |
| **Replay mode** | kernel |
| **Index** | [FORMAT.md](FORMAT.md) |
| **View** | [source](../../views/source.md) |
| **Parser** | `readPcSamplingDb` (+ `ensurePcSamplingSql`) — PC sampling only today; SourceCounter reader is a follow-on ([DATA-65](../../context/decisions/DATA.md)) |
| **Open** | [DATA-55](../../context/questions/DATA.md) (remaining compute Source metrics / fixtures); [DATA-66](../../context/questions/DATA.md) unit mapping |

SQLite. Generated when valid CSV data is written to the database, or when a **PmSampling** or **SourceCounter** collection completes. Metric CSVs may also appear as same-named tables ([SCHEMA.md](SCHEMA.md) § `summary.db`).

## PC sampling (adapted)

Reader accepts **exactly one** of two producer schemas (no mixing; case-significant column names). Prefer [`pc_sampling`](summary.db.md#pc_sampling) when both table names exist.

**Sampling Stall** on a PC = sum of present stall counters (tooltip breakdown). Mapped source lines: sum stall + instructions; average occupancy. Hosts must `await ensurePcSamplingSql()` (or use ProfilingReport’s load path) before adapting packs with `summary.db`. Corrupt / missing sql.js → warn + zero stalls; report still loads.

## `pc_sampling` {#pc_sampling}

| | |
|--|--|
| **Parent embed** | [`summary.db`](summary.db.md) |
| **Table name** | `pc_sampling` |
| **Typical origin** | Fixture / older packs |
| **Index** | [FORMAT.md](FORMAT.md) |

| Column | Role |
|--------|------|
| `pc_offset` | PC as hex text (e.g. `0x198`) |
| `IBuf_Empty`, `Nop_Cycles`, `Scoreboard_Not_Ready`, `Register_bank_conflict`, `Resource_conflict`, `Warp_Level_Sync`, `Divergence_Stack_Spill`, `Others` | Stall counters |
| `Instructions_Executed`, `Warp_Occupancy` | Optional; absent → those metrics stay 0 ([DATA-55](../../context/questions/DATA.md)) |

## Example

Schema + rows from [`data/gather_2d/summary.db`](../../../data/gather_2d/summary.db):

```sql
CREATE TABLE pc_sampling (
  "pc_offset" TEXT PRIMARY KEY NOT NULL,
  "IBuf_Empty" INTEGER NOT NULL,
  "Nop_Cycles" INTEGER NOT NULL,
  "Scoreboard_Not_Ready" INTEGER NOT NULL,
  "Register_bank_conflict" INTEGER NOT NULL,
  "Resource_conflict" INTEGER NOT NULL,
  "Warp_Level_Sync" INTEGER NOT NULL,
  "Divergence_Stack_Spill" INTEGER NOT NULL,
  "Others" INTEGER NOT NULL
);

-- sample rows (hex PC text)
INSERT INTO pc_sampling VALUES ('0x388', 0, 8, 0, 0, 0, 0, 0, 0);
INSERT INTO pc_sampling VALUES ('0x350', 0, 0, 0, 0, 0, 0, 0, 0);
INSERT INTO pc_sampling VALUES ('0x7b8', 0, 16, 0, 0, 0, 0, 0, 0);
-- Sampling Stall(0x388) = 8; Sampling Stall(0x7b8) = 16
```

## Related

- Alternate producer spelling: [PcSampling](summary.db.md#PcSampling)
- Embed rules: [summary.db](summary.db.md)

## `PcSampling` {#PcSampling}

| | |
|--|--|
| **Parent embed** | [`summary.db`](summary.db.md) |
| **Table name** | `PcSampling` |
| **Typical origin** | Producer `libnpu_compute_processor` |
| **Index** | [FORMAT.md](FORMAT.md) |

| Column | Role |
|--------|------|
| `address` | PC as integer (decimal) |
| `ibuf_empty`, `nop_cycles`, `scoreboard_not_ready`, `register_bank_conflict`, `resource_conflict`, `warp_level_sync`, `divergence_stack_spill`, `others` | Stall counters |

## Example

Producer-shaped table (values from unit fixture / customer pack):

```sql
CREATE TABLE PcSampling(
  address INTEGER NOT NULL PRIMARY KEY,
  ibuf_empty INTEGER NOT NULL CHECK(ibuf_empty>=0),
  nop_cycles INTEGER NOT NULL CHECK(nop_cycles>=0),
  scoreboard_not_ready INTEGER NOT NULL CHECK(scoreboard_not_ready>=0),
  register_bank_conflict INTEGER NOT NULL CHECK(register_bank_conflict>=0),
  resource_conflict INTEGER NOT NULL CHECK(resource_conflict>=0),
  warp_level_sync INTEGER NOT NULL CHECK(warp_level_sync>=0),
  divergence_stack_spill INTEGER NOT NULL CHECK(divergence_stack_spill>=0),
  others INTEGER NOT NULL CHECK(others>=0)
);

INSERT INTO PcSampling VALUES (408, 0, 8, 0, 0, 0, 0, 0, 0);       -- 0x198
INSERT INTO PcSampling VALUES (616, 0, 272, 18360, 0, 0, 0, 0, 0); -- 0x268
-- Sampling Stall(0x268) = 272 + 18360 = 18632
```

Reader normalizes `address` to hex `pcOffset` for joins against [`objdump.txt`](objdump.txt.md).

## Related

- Alternate fixture spelling: [pc_sampling](summary.db.md#pc_sampling)
- Embed rules: [summary.db](summary.db.md)

## SourceCounter / `source_counter` {#sourcecounter}

| | |
|--|--|
| **Parent embed** | [`summary.db`](summary.db.md) |
| **Table name** | Prefer `source_counter`; also accept `SourceCounter` ([DATA-65](../../context/decisions/DATA.md)) |
| **Producer Section** | **SourceCounter** (Set `full`, kernel) |
| **Index** | [FORMAT.md](FORMAT.md) |
| **Decision** | [DATA-65](../../context/decisions/DATA.md) |

Distinct from [`pc_sampling`](summary.db.md#pc_sampling) / [`PcSampling`](summary.db.md#PcSampling); both may coexist in one DB. Pairs with [`objdump.txt`](objdump.txt.md) when SourceCounter (or PmSampling) is collected.

**Join:** column **`Address`** (integer PC) → hex `pcOffset` (same normalization as `PcSampling.address`) for joins against [`objdump.txt`](objdump.txt.md) / symbolizer.

| Column (producer display / prose) | Source \| SASS fill |
|-----------------------------------|---------------------|
| `Address` | Join key (not a metric column) |
| Instruction executed | Instructions Executed |
| Instruction time | Instruction time |
| Instruction type | Instruction type (asm) |
| live register | live register |
| avg.cache_lines_num | Cache line count |
| avg.cache_line_utilization (percent) | Cache line Utilization |
| ub bank conflict | UB bank conflict count (SIMT SourceCounter; not emulate Cross-Instruction) |
| active threads | SIMT active thread count |

Readers match columns case-insensitively after normalizing spaces / dots / underscores. **Not adapted yet** — `readPcSamplingDb` ignores this table until a SourceCounter reader lands; until then compute non-stall columns stay 0 / omitted ([DATA-55](../../context/questions/DATA.md)).

## Unit mapping table {#unit-mapping}

| | |
|--|--|
| **Parent embed** | [`summary.db`](summary.db.md) |
| **Producer name** | 单位映射表 (unit mapping) |
| **Open** | [DATA-66](../../context/questions/DATA.md) · board [#367](https://github.com/IdeFrontend/profiling-report/issues/367) |

Table name, columns, and consuming UI surface are **open**. Not the viewer’s Memory* CSV → topology `EDGE_MAP`. Stub only until DATA-66.
