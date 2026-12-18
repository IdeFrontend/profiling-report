import type {
  BandwidthCardModel,
  ComputeCardModel,
  CsvTableModel,
  MemoryHeatmapBlock,
  MemoryHeatmapUnit,
  MemoryTopologyModel,
  PerformanceHintItem,
  PipeOccupancyItem,
  ReportCapability,
  ReportOperatorRow,
  ReportViewModel,
  RooflineViewModel,
  SpeedOfLightModel,
  SummaryCategory,
  SummaryMetrics,
  SwimThread,
  SwimlaneModel,
} from '../src/domain/types';

export interface StressReportFixture {
  report: ReportViewModel;
  capabilities: ReportCapability[];
}

interface UnitInfo {
  card: SwimThread;
  core: SwimThread;
  unit: SwimThread;
  pipes: SwimThread[];
}

const PIPE_SIDE_DEFS = {
  cube: [
    { id: 'cube', label: 'Cube', pipe: 'CUBE', colorKey: 'cube', fallback: 0.68 },
    { id: 'mte2', label: 'MTE2', pipe: 'MTE2', colorKey: 'mte2', fallback: 0.57 },
    { id: 'mte1', label: 'MTE1', pipe: 'MTE1', colorKey: 'mte1', fallback: 0.52 },
    { id: 'fixp', label: 'FixP', pipe: 'FIXP', colorKey: 'fixp', fallback: 0.41 },
    { id: 'scalar', label: 'Scalar', pipe: 'SCALAR', colorKey: 'scalar', fallback: 0.36 },
    { id: 'icache', label: 'ICache Miss', pipe: 'CACHEMISS', colorKey: 'default', fallback: 0.12 },
  ],
  vector: [
    { id: 'vector', label: 'Vector', pipe: 'ALL', colorKey: 'vector', fallback: 0.61 },
    { id: 'mte2', label: 'MTE2', pipe: 'MTE2', colorKey: 'mte2', fallback: 0.49 },
    { id: 'mte3', label: 'MTE3', pipe: 'MTE3', colorKey: 'mte3', fallback: 0.44 },
    { id: 'scalar', label: 'Scalar', pipe: 'SCALAR', colorKey: 'scalar', fallback: 0.33 },
    { id: 'icache', label: 'ICache Miss', pipe: 'CACHEMISS', colorKey: 'default', fallback: 0.1 },
  ],
} as const;

function clampUtil(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(0.99, Math.max(0.01, value));
}

function round4(value: number): number {
  return Number(value.toFixed(4));
}

function collectUnits(model: SwimlaneModel): UnitInfo[] {
  const units: UnitInfo[] = [];
  for (const process of model.processes) {
    for (const card of process.threads) {
      if (!card.children?.length) continue;
      for (const core of card.children) {
        if (!core.children?.length) continue;
        for (const unit of core.children) {
          if (!unit.children?.length) continue;
          const pipes = unit.children.filter((t) => !t.children?.length && t.events.length > 0);
          units.push({ card, core, unit, pipes });
        }
      }
    }
  }
  return units;
}

function pipeRatio(
  units: UnitInfo[],
  unitMatch: (name: string) => boolean,
  pipeName: string,
  fallback: number,
): number {
  const values: number[] = [];
  for (const { unit, pipes } of units) {
    if (!unitMatch(unit.name)) continue;
    const leaf = pipes.find((p) => p.name.toUpperCase() === pipeName);
    if (!leaf) continue;
    const u = leaf.utilization;
    if (u != null && Number.isFinite(u)) values.push(u);
  }
  if (values.length === 0) return fallback;
  return clampUtil(values.reduce((a, b) => a + b, 0) / values.length);
}

function buildPipeOccupancy(units: UnitInfo[], durationUs: number): PipeOccupancyItem[] {
  const items: PipeOccupancyItem[] = [];
  for (const side of ['cube', 'vector'] as const) {
    const unitMatch = (name: string) =>
      side === 'cube' ? /^cube/i.test(name) : /^vec/i.test(name);
    for (const def of PIPE_SIDE_DEFS[side]) {
      const ratio = round4(pipeRatio(units, unitMatch, def.pipe, def.fallback));
      items.push({
        id: `${side}:${def.id}`,
        label: def.label,
        ratio,
        colorKey: def.colorKey,
        side,
        absoluteValue: round4(ratio * durationUs),
      });
    }
  }
  return items;
}

function buildOverviewSeries(
  model: SwimlaneModel,
  scale: number,
): ReportViewModel['overviewSeries'] {
  const start = model.minTime;
  const end = Math.max(start + 1, model.maxTime);
  const sampleCount = 64;
  const phase = scale * 0.37;
  const cube: { t: number; v: number }[] = [];
  const vector: { t: number; v: number }[] = [];
  for (let i = 0; i < sampleCount; i++) {
    const frac = i / (sampleCount - 1);
    const t = Math.round(start + (end - start) * frac);
    const wave = Math.sin(frac * Math.PI * 4 + phase);
    const ripple = Math.sin(frac * Math.PI * 13 + phase) * 0.2;
    cube.push({ t, v: round4(clampUtil(0.66 + wave * 0.16 + ripple)) });
    vector.push({
      t,
      v: round4(clampUtil(0.54 + Math.cos(frac * Math.PI * 3 + phase) * 0.14 - ripple)),
    });
  }
  return [
    { id: 'cube', label: 'Cube', points: cube },
    { id: 'vector', label: 'Vector', points: vector },
  ];
}

function csvEscape(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function makeTable(
  fileName: string,
  headers: string[],
  rows: Record<string, string>[],
): { table: CsvTableModel; csv: string } {
  const blockIds = [...new Set(rows.map((r) => r.block_id).filter((id): id is string => id != null))];
  const csvLines = [
    headers.join(','),
    ...rows.map((row) => headers.map((h) => csvEscape(row[h] ?? '')).join(',')),
  ];
  return { table: { fileName, headers, rows, blockIds }, csv: `${csvLines.join('\n')}\n` };
}

function buildCsvTables(
  blocks: number,
  unitFactor: number,
  metrics: {
    aicFlops: number;
    aivFlops: number;
    gmReadBw: number;
    gmWriteBw: number;
  },
): {
  computeTables: CsvTableModel[];
  memoryTables: CsvTableModel[];
  csvTexts: Record<string, string>;
} {
  const blockIds = Array.from({ length: blocks }, (_, i) => String(i));
  const formatFops = (tflops: number) => String(Math.round(tflops * 1200 * 1e6));
  const headersByTable: Record<string, string[]> = {
    'PipeUtilization.csv': [
      'block_id',
      'aic_cube_ratio',
      'aic_mte1_ratio',
      'aic_mte2_ratio',
      'aic_fixpipe_ratio',
      'aic_scalar_ratio',
      'aiv_vec_ratio',
      'aiv_mte2_ratio',
      'aiv_mte3_ratio',
      'aiv_scalar_ratio',
    ],
    'ArithmeticUtilization.csv': [
      'block_id',
      'aic_cube_fops',
      'aic_time(us)',
      'aiv_vec_fops',
      'aiv_time(us)',
      'aic_mac_ratio',
      'aic_mac_fp16_ratio',
      'aiv_vec_fp16_ratio',
    ],
    'ResourceConflictRatio.csv': [
      'block_id',
      'aic_l0a_bank_conflict_ratio',
      'aic_l0b_bank_conflict_ratio',
      'aic_l0c_bank_conflict_ratio',
      'aiv_ub_bank_conflict_ratio',
    ],
    'Memory.csv': [
      'block_id',
      'aic_main_mem_read_bw(GB/s)',
      'aiv_main_mem_read_bw(GB/s)',
      'aic_main_mem_write_bw(GB/s)',
      'aiv_main_mem_write_bw(GB/s)',
      'gm_read_bw(GB/s)',
      'gm_write_bw(GB/s)',
    ],
    'L2Cache.csv': ['block_id', 'l2_read_hit_rate', 'l2_write_hit_rate', 'l2_hit_rate'],
    'MemoryL0.csv': [
      'block_id',
      'l0a_hit_rate',
      'l0b_hit_rate',
      'l0c_hit_rate',
      'l0a_read_bw(GB/s)',
      'l0b_read_bw(GB/s)',
    ],
    'MemoryUB.csv': [
      'block_id',
      'ub_hit_rate',
      'ub_read_bw(GB/s)',
      'ub_write_bw(GB/s)',
      'ub_bank_conflict_ratio',
    ],
  };

  const rowsByTable: Record<string, Record<string, string>[]> = {};
  for (const fileName of Object.keys(headersByTable)) rowsByTable[fileName] = [];

  for (let i = 0; i < blocks; i++) {
    const blockId = blockIds[i]!;
    const factor = round4((0.9 + (blocks % 7) * 0.015 + (i % 7) * 0.02) * unitFactor);
    const f = (v: number) => round4(clampUtil(v * factor)).toFixed(4);
    rowsByTable['PipeUtilization.csv']!.push({
      block_id: blockId,
      aic_cube_ratio: f(0.68),
      aic_mte1_ratio: f(0.52),
      aic_mte2_ratio: f(0.57),
      aic_fixpipe_ratio: f(0.41),
      aic_scalar_ratio: f(0.36),
      aiv_vec_ratio: f(0.61),
      aiv_mte2_ratio: f(0.49),
      aiv_mte3_ratio: f(0.44),
      aiv_scalar_ratio: f(0.33),
    });
    rowsByTable['ArithmeticUtilization.csv']!.push({
      block_id: blockId,
      aic_cube_fops: formatFops(metrics.aicFlops),
      'aic_time(us)': '1200',
      aiv_vec_fops: formatFops(metrics.aivFlops),
      'aiv_time(us)': '1200',
      aic_mac_ratio: f(0.64),
      aic_mac_fp16_ratio: f(0.58),
      aiv_vec_fp16_ratio: f(0.51),
    });
    rowsByTable['ResourceConflictRatio.csv']!.push({
      block_id: blockId,
      aic_l0a_bank_conflict_ratio: f(0.18),
      aic_l0b_bank_conflict_ratio: f(0.14),
      aic_l0c_bank_conflict_ratio: f(0.1),
      aiv_ub_bank_conflict_ratio: f(0.22),
    });
    const aicRead = Math.round(metrics.gmReadBw * 0.53);
    const aicWrite = Math.round(metrics.gmWriteBw * 0.53);
    rowsByTable['Memory.csv']!.push({
      block_id: blockId,
      'aic_main_mem_read_bw(GB/s)': String(aicRead),
      'aiv_main_mem_read_bw(GB/s)': String(metrics.gmReadBw - aicRead),
      'aic_main_mem_write_bw(GB/s)': String(aicWrite),
      'aiv_main_mem_write_bw(GB/s)': String(metrics.gmWriteBw - aicWrite),
      'gm_read_bw(GB/s)': String(metrics.gmReadBw),
      'gm_write_bw(GB/s)': String(metrics.gmWriteBw),
    });
    rowsByTable['L2Cache.csv']!.push({
      block_id: blockId,
      l2_read_hit_rate: round4(0.82 + (i % 3) * 0.02).toFixed(4),
      l2_write_hit_rate: round4(0.78 + (i % 4) * 0.015).toFixed(4),
      l2_hit_rate: round4(0.86 - (i % 3) * 0.01).toFixed(4),
    });
    rowsByTable['MemoryL0.csv']!.push({
      block_id: blockId,
      l0a_hit_rate: round4(0.88 + (i % 3) * 0.01).toFixed(4),
      l0b_hit_rate: round4(0.86 + (i % 4) * 0.01).toFixed(4),
      l0c_hit_rate: round4(0.91 - (i % 3) * 0.01).toFixed(4),
      'l0a_read_bw(GB/s)': round4(360 * factor).toFixed(2),
      'l0b_read_bw(GB/s)': round4(320 * factor).toFixed(2),
    });
    rowsByTable['MemoryUB.csv']!.push({
      block_id: blockId,
      ub_hit_rate: round4(0.84 + (i % 5) * 0.01).toFixed(4),
      'ub_read_bw(GB/s)': round4(420 * factor).toFixed(2),
      'ub_write_bw(GB/s)': round4(380 * factor).toFixed(2),
      ub_bank_conflict_ratio: f(0.22),
    });
  }

  const tables = Object.keys(headersByTable).map((fileName) => {
    const built = makeTable(fileName, headersByTable[fileName]!, rowsByTable[fileName]!);
    return { fileName, ...built };
  });
  const byName = new Map(tables.map((t) => [t.fileName, t]));
  const computeNames = [
    'PipeUtilization.csv',
    'ArithmeticUtilization.csv',
    'ResourceConflictRatio.csv',
  ];
  const memoryNames = ['Memory.csv', 'L2Cache.csv', 'MemoryL0.csv', 'MemoryUB.csv'];
  const csvTexts: Record<string, string> = {};
  for (const t of tables) csvTexts[t.fileName] = t.csv;
  return {
    computeTables: computeNames.map((n) => byName.get(n)!.table),
    memoryTables: memoryNames.map((n) => byName.get(n)!.table),
    csvTexts,
  };
}

function buildSummaryCategories(
  computeTables: CsvTableModel[],
  memoryTables: CsvTableModel[],
): SummaryCategory[] {
  const titleById: Record<string, string> = {
    PipeUtilization: 'PIPE Utilization',
    ArithmeticUtilization: 'Arithmetic Utilization',
    ResourceConflictRatio: 'Resource Conflict Ratio',
    Memory: 'Memory',
    L2Cache: 'L2 Cache',
    MemoryL0: 'Memory L0',
    MemoryUB: 'Memory UB',
  };
  const all = [...computeTables, ...memoryTables];
  return all.map((table) => {
    const id = table.fileName.replace(/\.csv$/i, '');
    const fields: { key: string; value: string }[] = [];
    for (const header of table.headers) {
      if (header === 'block_id') continue;
      const values = table.rows
        .map((r) => Number(r[header]))
        .filter((n) => Number.isFinite(n));
      if (values.length === 0) continue;
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      fields.push({ key: header, value: mean.toFixed(4) });
    }
    return { id, title: titleById[id] ?? id, fields };
  });
}

function buildBandwidthCards(summary: SummaryMetrics): BandwidthCardModel[] {
  const peakGBs = summary.gmBwTheoreticalGBs ?? 1600;
  return [
    { id: 'input', sides: [{ side: 'aicore', measuredGBs: summary.gmReadBw ?? 900, peakGBs }] },
    { id: 'output', sides: [{ side: 'aicore', measuredGBs: summary.gmWriteBw ?? 720, peakGBs }] },
  ];
}

function buildComputeCard(summary: SummaryMetrics): ComputeCardModel {
  return {
    sides: [
      {
        side: 'aic',
        measuredTflops: summary.aicFlops ?? 320,
        peakTflops: summary.aicFlopsTheoretical ?? 512,
      },
      {
        side: 'aiv',
        measuredTflops: summary.aivFlops ?? 200,
        peakTflops: summary.aivFlopsTheoretical ?? 384,
      },
    ],
  };
}

function buildRoofline(scale: number): RooflineViewModel {
  const series: RooflineViewModel['series'] = [
    {
      id: 'aic-fp16',
      group: 'aic',
      label: 'AIC FP16',
      color: '#B4E04A',
      peakComputeTops: 512,
      peakBandwidthGBs: 1600,
      slopeStyle: 'solid',
    },
    {
      id: 'aiv-fp16',
      group: 'aiv',
      label: 'AIV FP16',
      color: '#8C78F0',
      peakComputeTops: 384,
      peakBandwidthGBs: 1600,
      slopeStyle: 'dashed',
    },
  ];
  const intensities = [4, 10, 24, 56, 128, 300];
  const fractionsAic = [0.62, 0.71, 0.78, 0.83, 0.79, 0.68];
  const fractionsAiv = [0.56, 0.64, 0.7, 0.76, 0.74, 0.66];
  const points: RooflineViewModel['points'] = [];
  const scaleBias = Math.min(0.92, 0.78 + scale * 0.01);
  series.forEach((s, sIdx) => {
    intensities.forEach((intensity, i) => {
      const fraction = Math.min(
        0.92,
        (sIdx === 0 ? fractionsAic[i]! : fractionsAiv[i]!) * scaleBias,
      );
      const roof = Math.min(
        s.peakComputeTops,
        (intensity * s.peakBandwidthGBs) / 1000,
      );
      points.push({
        id: `${s.id}-p${i}`,
        label: `${s.label} / gemm_${i}`,
        intensity,
        performance: round4(roof * fraction),
        style: i % 2 === 0 ? 'solid' : 'hollow',
        color: s.color,
        seriesId: s.id,
      });
    });
  });
  return {
    points,
    mixLabels: [
      { id: 'gemm', label: 'GEMM', percent: 58 },
      { id: 'vec', label: 'Vector', percent: 27 },
      { id: 'mte', label: 'MTE', percent: 15 },
    ],
    series,
  };
}

function buildMemoryTopology(scale: number): MemoryTopologyModel {
  const l2PeakPct = Math.min(98, 72 + scale * 2);
  const cubePct = Math.min(98, 60 + scale * 2);
  const vecPct = Math.min(98, 52 + scale * 2);
  return {
    nodes: [
      { id: 'gm', label: 'GM' },
      { id: 'l2', label: 'L2 Cache', peakPct: l2PeakPct },
      { id: 'mte2', label: 'MTE2' },
      { id: 'mte1', label: 'MTE1' },
      { id: 'mte3', label: 'MTE3' },
      { id: 'l1', label: 'L1' },
      { id: 'l0a', label: 'L0A' },
      { id: 'l0b', label: 'L0B' },
      { id: 'l0c', label: 'L0C' },
      { id: 'cube', label: 'Cube' },
      { id: 'fixp', label: 'FixP' },
      { id: 'aic_scalar', label: 'AIC Scalar' },
      { id: 'ub', label: 'UB' },
      { id: 'vec', label: 'Vec' },
      { id: 'aiv_scalar', label: 'AIV Scalar' },
      { id: 'simt', label: 'SIMT' },
    ],
    edges: [
      { id: 'gm-l2', from: 'gm', to: 'l2', label: '900 GB/s' },
      { id: 'l2-mte2', from: 'l2', to: 'mte2', label: '480 GB/s' },
      { id: 'l2-mte3', from: 'l2', to: 'mte3', label: '420 GB/s' },
      { id: 'mte2-l1', from: 'mte2', to: 'l1', label: '480 GB/s' },
      { id: 'mte1-l0a', from: 'mte1', to: 'l0a', label: '360 GB/s' },
      { id: 'mte1-l0b', from: 'mte1', to: 'l0b', label: '320 GB/s' },
      { id: 'cube-fixp', from: 'cube', to: 'fixp', label: '512 GOps/s' },
      { id: 'l2-ub', from: 'l2', to: 'ub', label: '420 GB/s' },
      { id: 'ub-vec', from: 'ub', to: 'vec', label: '380 GB/s' },
    ],
    plates: [
      { node: 'cube', label: `${cubePct.toFixed(2)}%`, value: cubePct },
      { node: 'vec', label: `${vecPct.toFixed(2)}%`, value: vecPct },
      { node: 'aic_scalar', label: '36.00%', value: 36 },
      { node: 'aiv_scalar', label: '33.00%', value: 33 },
      { node: 'simt', label: '24.00%', value: 24 },
    ],
  };
}

function buildMemoryHeatmap(scale: number): MemoryHeatmapUnit[] {
  const defs: { id: MemoryHeatmapUnit['id']; memoryName: string; aic: boolean }[] = [
    { id: 'l1', memoryName: 'L1', aic: false },
    { id: 'ub', memoryName: 'UB', aic: false },
    { id: 'l0a', memoryName: 'L0A', aic: true },
    { id: 'l0b', memoryName: 'L0B', aic: true },
    { id: 'l0c', memoryName: 'L0C', aic: true },
  ];
  const columns = 8;
  const rows = 4;
  const cellSize = 128;
  const baseAddress = 4096;
  const totalBytes = columns * rows * cellSize;
  return defs.map((def, unitIdx) => ({
    id: def.id,
    views: [0, 1].map((viewIdx) => {
      const blocks: MemoryHeatmapBlock[] = Array.from({ length: columns * rows }, (_, index) => {
        const accessCount =
          (index * 7 + viewIdx * 11 + unitIdx * 5 + scale * 3) % 9 === 0
            ? 0
            : 1 + ((index * 13 + viewIdx * 7 + unitIdx * 3 + scale) % 24);
        const intensity =
          accessCount === 0
            ? 0
            : round4((((accessCount * 5 + scale) % 17) + 4) / 20);
        return {
          index,
          state: accessCount > 0 ? 'withData' : 'withoutData',
          intensity: Math.min(1, intensity),
          accessCount,
        };
      });
      const usedBlocks = blocks.filter((b) => b.state === 'withData').length;
      const usedBytes = usedBlocks * cellSize;
      return {
        coreId: viewIdx,
        coreTypeId: def.aic ? 1 : 2,
        ownerName: `${def.aic ? 'AIC' : 'AIV'}${viewIdx}`,
        memoryName: def.memoryName,
        columns,
        rows,
        cellSize,
        baseAddress: baseAddress + unitIdx * totalBytes,
        blocks,
        totalBytes,
        usedBytes,
        freeBytes: totalBytes - usedBytes,
      };
    }),
  }));
}

function buildSpeedOfLight(scale: number, unitFactor: number): SpeedOfLightModel {
  const base = Math.min(0.95, 0.42 + scale * 0.025) * clampUtil(unitFactor + 0.3);
  return {
    bars: [
      { id: 'cube', ratio: round4(clampUtil(base + 0.08)) },
      { id: 'vector', ratio: round4(clampUtil(base - 0.04)) },
      { id: 'memory', ratio: round4(clampUtil(base + 0.02)) },
    ],
  };
}

function buildHardwareDetails(): ReportViewModel['hardwareDetails'] {
  return {
    sections: [
      {
        id: 'soc',
        title: 'SoC',
        fields: [
          { key: 'Chip', value: 'Synthetic Stress NPU' },
          { key: 'Product', value: 'stress-simulator' },
          { key: 'AIC Cores', value: '4' },
          { key: 'AIV Cores', value: '8' },
        ],
      },
      {
        id: 'memory',
        title: 'Memory',
        fields: [
          { key: 'GM Capacity', value: '64 GB' },
          { key: 'GM Peak BW', value: '1600 GB/s' },
          { key: 'L2 Cache', value: '192 MB' },
          { key: 'UB Size', value: '192 KB' },
        ],
      },
      {
        id: 'clock',
        title: 'Clock',
        fields: [
          { key: 'Current Freq', value: '1800 MHz' },
          { key: 'Rated Freq', value: '1900 MHz' },
        ],
      },
    ],
  };
}

function buildPerformanceHints(): PerformanceHintItem[] {
  return [
    {
      message: 'Consider increasing L0A reuse to reduce MTE1 traffic.',
      typeName: 'Memory',
      sourceLineId: '18',
      origin: 'sourceLine',
    },
    {
      message: 'SIMD vector dependency stalls appear in the inner loop.',
      typeName: 'Vector',
      pc: '0x0000000000001204',
      origin: 'instruction',
    },
    {
      message: 'Kernel launch overhead is lower than the configured threshold.',
      typeName: 'Launch',
      origin: 'kernel',
    },
    {
      message: 'Tile K size should stay aligned with the L1 bank layout.',
      typeName: 'Layout',
      sourceLineId: '24',
      origin: 'sourceLine',
    },
  ];
}

function hasDependencies(model: SwimlaneModel): boolean {
  let found = false;
  const walk = (threads: readonly SwimThread[]) => {
    for (const thread of threads) {
      if (found) return;
      for (const event of thread.events) {
        const deps = event.dependencies;
        if (deps && (deps.predecessors.length > 0 || deps.successors.length > 0)) {
          found = true;
          return;
        }
      }
      if (thread.children?.length) walk(thread.children);
    }
  };
  for (const process of model.processes) walk(process.threads);
  return found;
}

export function buildStressReportFixture(model: SwimlaneModel): StressReportFixture {
  const units = collectUnits(model);
  const spanUs = Math.max(0, Math.round((model.maxTime - model.minTime) / 1000));
  const durationUs = spanUs > 0 ? spanUs : 1;
  const overheadUs = Math.round(durationUs * 0.13);
  const communicationUs = Math.round(durationUs * 0.22);
  const computeUs = Math.max(0, durationUs - overheadUs - communicationUs);
  const blockCount = Math.max(1, units.length);
  const cardCount = Math.max(1, new Set(units.map((u) => u.card.id)).size);
  const scale = blockCount + Math.min(cardCount, 8);
  const scaleFactor = 0.7 + scale * 0.02;
  const unitFactor = units.length > 0
    ? units.reduce((sum, u) => sum + clampUtil(u.unit.utilization ?? 0.66), 0) / units.length
    : clampUtil(0.5 + scale * 0.02);

  const aicFlops = round4(Math.min(512 * 0.92, 220 * scaleFactor + 90));
  const aivFlops = round4(Math.min(384 * 0.92, 150 * scaleFactor + 70));
  const gmReadBw = round4(Math.min(1600 * 0.92, 620 * scaleFactor + 150));
  const gmWriteBw = round4(gmReadBw * 0.8);

  const summary: SummaryMetrics = {
    opName: 'stress_synthetic',
    opType: 'stress',
    taskDurationUs: durationUs,
    currentFreq: 1800 + scale * 5,
    ratedFreq: 1900 + scale * 4,
    pid: 'synthetic-stress',
    blockDim: blockCount,
    mixBlockDim: blockCount * 2,
    durationBreakdown: {
      overheadUs,
      computeUs,
      communicationUs,
      overlapUs: Math.round(durationUs * 0.05),
    },
    coreCount: Math.max(1, blockCount),
    aicFlops,
    aivFlops,
    aicFlopsTheoretical: 512,
    aivFlopsTheoretical: 384,
    gmBwTheoreticalGBs: 1600,
    gmReadBw,
    gmWriteBw,
    gmBwUsageRate: round4((gmReadBw / 1600) * 100),
    parallelUtilization: round4(clampUtil(0.58 + scale * 0.02)),
    parallelBalance: round4(clampUtil(0.54 + scale * 0.018)),
  };

  const { computeTables, memoryTables, csvTexts } = buildCsvTables(blockCount, unitFactor, {
    aicFlops,
    aivFlops,
    gmReadBw,
    gmWriteBw,
  });
  const operatorRows: ReportOperatorRow[] = units.length > 0
    ? units.map(({ card, core, unit, pipes }) => ({
        opName: `${card.name}/${core.name}/${unit.name}`,
        opType: unit.name,
        taskDurationUs: durationUs,
        blockDim: blockCount,
        mixBlockDim: blockCount * 2,
        demangledName: `stress_compute_${unit.name.toLowerCase()}`,
        gridSize: pipes.length,
        blockSize: pipes.reduce((sum, p) => sum + p.events.length, 0),
      }))
    : [
        {
          opName: 'stress_synthetic',
          opType: 'stress',
          taskDurationUs: durationUs,
          blockDim: 1,
        },
      ];

  const report: ReportViewModel = {
    profile: 'compute',
    summary,
    pipeOccupancy: buildPipeOccupancy(units, durationUs),
    overviewSeries: buildOverviewSeries(model, scale),
    operatorRows,
    computeTables,
    memoryTables,
    csvTexts,
    bandwidthCards: buildBandwidthCards(summary),
    computeCard: buildComputeCard(summary),
    roofline: buildRoofline(scale),
    speedOfLight: buildSpeedOfLight(scale, unitFactor),
    hardwareDetails: buildHardwareDetails(),
    memoryTopology: buildMemoryTopology(scale),
    memoryHeatmap: { units: buildMemoryHeatmap(scale) },
    performanceHints: buildPerformanceHints(),
    summaryCategories: buildSummaryCategories(computeTables, memoryTables),
  };

  const capabilities: ReportCapability[] = [
    'roofline',
    'memoryDiagram',
    'memoryHeatmap',
    'hardwareDetails',
    'performanceHints',
  ];
  if (hasDependencies(model)) capabilities.splice(1, 0, 'dependencies');

  return { report, capabilities };
}
