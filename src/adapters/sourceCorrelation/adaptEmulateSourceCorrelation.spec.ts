import { describe, expect, it } from 'vitest';
import { adaptEmulate, adaptSourceCorrelation } from '../index';
import {
  adaptEmulateSourceCorrelation,
  hasEmulateSourcePack,
} from './adaptEmulateSourceCorrelation';
import { MISSING_SOURCE_EMBED_PREFIX } from './resolveSourceFile';

const enc = (text: string) => new TextEncoder().encode(text);

function emulateManifest(): string {
  return JSON.stringify({ profile: 'emulate', schemaVersion: 1 });
}

function minimalTraceUs(): string {
  return JSON.stringify({
    displayTimeUnit: 'us',
    traceEvents: [
      { name: 'op', cat: 'pipe', ph: 'X', ts: 0, dur: 10, pid: 0, tid: 0 },
    ],
  });
}

/** Full ELF-ish mini pack: instructions + debug + files + lines + metrics. */
function fullElfPayloads(): Record<string, Uint8Array> {
  return {
    'SourceInstructions.csv': enc(
      [
        'SourceInstrSection,SourceInstrAddr,SourceInstrEncoding,SourceInstrText,DebugInfoId',
        '0,0,aabb,"ADD.X x0, x1",1',
        '0,4,ccdd,"MUL.Y x2, x3",2',
        '0,8,eeff,NOP,',
      ].join('\n'),
    ),
    'DebugInfo.csv': enc(
      [
        'DebugInfoId,SourceLineId,SourceFileId,DebugInfoLineNum',
        '1,10,7,3',
        '2,11,7,5',
      ].join('\n'),
    ),
    'SourceFiles.csv': enc(
      ['SourceFileId,SourceFilePath', '7,/sdk/kernel.asc'].join('\n'),
    ),
    'SourceLines.csv': enc(
      [
        'SourceLineId,SourceLine',
        '10,void kernel() {',
        '11,  mul();',
      ].join('\n'),
    ),
    'AsmMetrics.csv': enc(
      [
        'PC,InstrName,FileId,LineNum,ExecutionCount,TickCount,RelTime,WarpOccupancy,VectorUtilization',
        '0,"ADD.X x0, x1",7,3,10,100,0.5,0.25,80',
        '4,"MUL.Y x2, x3",7,5,0,,,0,',
        '8,NOP,,,,,,,',
      ].join('\n'),
    ),
    'SourceLineMetrics.csv': enc(
      [
        'FileId,LineNum,ExecutionCount,TickCount,RelTime,WarpOccupancy,VectorUtilization',
        '7,3,10,100,0.5,0.25,80',
        '7,5,0,,,0,',
      ].join('\n'),
    ),
  };
}

describe('adaptEmulateSourceCorrelation', () => {
  it('PR-SRC-012: full ELF CSVs yield mock:false model with maps and MVP metrics', () => {
    const model = adaptEmulateSourceCorrelation(fullElfPayloads());
    expect(model).not.toBeNull();
    expect(model!.mock).toBe(false);
    expect(model!.assembly.lines).toHaveLength(3);
    expect(model!.assembly.lines[0]!.values.address).toBe('00000000 00000000');
    expect(model!.assembly.lines[1]!.values.address).toBe('00000000 00000004');
    expect(model!.assembly.lines[0]!.values.assembly).toBe('ADD.X x0, x1');
    expect(model!.assembly.lines[0]!.values.executionCount).toBe(10);
    expect(model!.assembly.lines[0]!.values.tickCount).toBe(100);
    expect(model!.assembly.lines[0]!.values.relTime).toBe(0.5);
    expect(model!.assembly.lines[0]!.values.warpOccupancy).toBe(0.25);
    expect(model!.assembly.lines[0]!.values.vectorUtilization).toBe(0.8);

    // NULL vs 0: unexecuted MUL keeps ExecutionCount 0; missing TickCount → null
    expect(model!.assembly.lines[1]!.values.executionCount).toBe(0);
    expect(model!.assembly.lines[1]!.values.tickCount).toBeNull();
    expect(model!.assembly.lines[2]!.values.executionCount).toBeNull();

    expect(model!.files).toHaveLength(1);
    expect(model!.files[0]!.id).toBe('7');
    expect(model!.files[0]!.path).toBe('/sdk/kernel.asc');
    expect(model!.files[0]!.text).toContain('void kernel() {');
    expect(model!.files[0]!.text).toContain('mul();');
    expect(model!.files[0]!.sourceToAsm?.get(3)).toEqual([1]);
    expect(model!.files[0]!.sourceToAsm?.get(5)).toEqual([2]);
    expect(model!.files[0]!.sparse).toBe(true);
    expect(model!.files[0]!.lineCount).toBe(5);
    expect(model!.asmToSource.get(1)).toEqual({ fileId: '7', line: 3 });
    expect(model!.asmToSource.get(3)).toBeUndefined(); // unmapped NOP
    expect(model!.navigateBy).toEqual([
      'executionCount',
      'tickCount',
      'relTime',
      'warpOccupancy',
      'vectorUtilization',
    ]);
    expect(model!.assembly.metricsColumns.map((c) => [c.id, c.kind])).toEqual([
      ['address', 'text'],
      ['assembly', 'text'],
      ['executionCount', 'countBar'],
      ['tickCount', 'countBar'],
      ['relTime', 'bar'],
      ['warpOccupancy', 'bar'],
      ['vectorUtilization', 'bar'],
    ]);
  });

  it('PR-SRC-012: VectorUtilization 0–100 scales by 100, including 1 and fractions', () => {
    const model = adaptEmulateSourceCorrelation({
      'AsmMetrics.csv': enc(
        [
          'PC,InstrName,VectorUtilization',
          '0,A,1',
          '4,B,0.4',
          '8,C,0',
          '12,D,100',
        ].join('\n'),
      ),
    });
    expect(model).not.toBeNull();
    expect(model!.assembly.lines.map((l) => l.values.vectorUtilization)).toEqual([
      0.01, 0.004, 0, 1,
    ]);
  });

  it('PR-SRC-013: assembly-only (AsmMetrics, no SourceFiles) lights the tab', () => {
    const payloads = {
      'AsmMetrics.csv': enc(
        [
          'PC,InstrName,ExecutionCount,TickCount,RelTime,WarpOccupancy,VectorUtilization',
          '16,"MOV x0, x1",2,20,0.1,0.5,50',
          // 64-bit report PC — high word must not be hardcoded zeros
          `${0x7f7b00001234},"LDR x8, [x9]",1,1,0.01,0.1,10`,
        ].join('\n'),
      ),
    };
    expect(hasEmulateSourcePack(payloads)).toBe(true);
    const model = adaptEmulateSourceCorrelation(payloads)!;
    expect(model.mock).toBe(false);
    expect(model.files).toEqual([]);
    expect(model.assembly.lines).toHaveLength(2);
    expect(model.assembly.lines[0]!.values.assembly).toBe('MOV x0, x1');
    expect(model.assembly.lines[0]!.values.address).toBe('00000000 00000010');
    expect(model.assembly.lines[1]!.values.address).toBe('00007f7b 00001234');
    expect(model.asmToSource.size).toBe(0);
  });

  it('PR-SRC-014: missing SourceLines uses missing-embed placeholder; keeps metrics', () => {
    const payloads = {
      'SourceInstructions.csv': enc(
        [
          'SourceInstrSection,SourceInstrAddr,SourceInstrText,DebugInfoId',
          '0,0,ADD,1',
        ].join('\n'),
      ),
      'DebugInfo.csv': enc(
        'DebugInfoId,SourceLineId,SourceFileId,DebugInfoLineNum\n1,,7,2\n',
      ),
      'SourceFiles.csv': enc('SourceFileId,SourceFilePath\n7,/missing/kernel.asc\n'),
      'AsmMetrics.csv': enc(
        'PC,InstrName,ExecutionCount,TickCount,RelTime,WarpOccupancy,VectorUtilization\n0,ADD,3,30,0.2,0.1,10\n',
      ),
      'SourceLineMetrics.csv': enc(
        'FileId,LineNum,ExecutionCount,TickCount,RelTime,WarpOccupancy,VectorUtilization\n7,2,3,30,0.2,0.1,10\n',
      ),
    };
    const model = adaptEmulateSourceCorrelation(payloads)!;
    expect(model.files[0]!.text.startsWith(MISSING_SOURCE_EMBED_PREFIX)).toBe(true);
    expect(model.files[0]!.lineCount).toBe(2);
    expect(model.files[0]!.sparse).toBe(true);
    expect(model.files[0]!.lines.find((l) => l.line === 2)?.values.executionCount).toBe(3);
    expect(model.files[0]!.sourceToAsm?.get(2)).toEqual([1]);
  });

  it('PR-SRC-015: IPCAsmMetrics / hints alone do not light the gate', () => {
    expect(
      hasEmulateSourcePack({
        'IPCAsmMetrics.csv': enc('ExecInstrId,ScalarIPC\n1,1.0\n'),
      }),
    ).toBe(false);
    expect(
      hasEmulateSourcePack({
        'SourceLineHints.csv': enc('HintId,HintTypeId,HintMsgId,SourceLineId\n1,1,1,1\n'),
      }),
    ).toBe(false);
    expect(adaptEmulateSourceCorrelation({})).toBeNull();
  });

  it('PR-SRC-016: adaptSourceCorrelation dispatches emulate ELF pack', () => {
    const model = adaptSourceCorrelation(fullElfPayloads());
    expect(model?.mock).toBe(false);
    expect(model?.assembly.lines.length).toBe(3);
  });

  it('PR-SRC-017 / PR-ASIM-013: adaptEmulate attaches sourceTab when ELF present', () => {
    const report = adaptEmulate({
      'manifest.json': enc(emulateManifest()),
      'PipeTrace.json': enc(minimalTraceUs()),
      ...fullElfPayloads(),
    });
    expect(report.reportModel.sourceCorrelation?.mock).toBe(false);
    expect(report.capabilities).toContain('sourceTab');
  });

  it('PR-ASIM-014: adaptEmulate without ELF omits sourceTab (IPC-only)', () => {
    const report = adaptEmulate({
      'manifest.json': enc(emulateManifest()),
      'PipeTrace.json': enc(minimalTraceUs()),
      'IPCAsmMetrics.csv': enc('ExecInstrId,ScalarIPC\n1,1.0\n'),
    });
    expect(report.reportModel.sourceCorrelation).toBeUndefined();
    expect(report.capabilities).not.toContain('sourceTab');
  });

  /** Current producer layout: SourceLines carries (file, line, id, text) for the whole file. */
  function locatedSourcePayloads(): Record<string, Uint8Array> {
    return {
      'SourceFiles.csv': enc(['SourceFileId,SourceFilePath', '7,/sdk/kernel.asc'].join('\n')),
      'SourceLines.csv': enc(
        [
          'SourceFileId,SourceLineNum,SourceLineId,SourceLine',
          '7,1,10,"int main() {"',
          '7,2,11,"  return 0;"',
          '7,3,12,}',
        ].join('\n'),
      ),
      'SourceInstructions.csv': enc(
        [
          'SourceInstrSection,SourceInstrAddr,SourceInstrEncoding,SourceInstrText,DebugInfoId',
          '0,0,aabb,"MOV x0, x1",1',
          '0,4,ccdd,RET,2',
        ].join('\n'),
      ),
      'AsmMetrics.csv': enc(
        [
          'PC,InstrName,FileId,LineNum,ExecutionCount,TickCount,RelTime,WarpOccupancy,VectorUtilization',
          '0,"MOV x0, x1",7,2,4,40,0.4,0.5,50',
          '4,RET,7,3,0,,,,0',
        ].join('\n'),
      ),
      'SourceLineMetrics.csv': enc(
        [
          'DebugInfoId,FileId,LineId,LineNum,ExecutionCount,TickCount,RelTime,WarpOccupancy,VectorUtilization',
          '1,7,11,2,4,40,0.4,0.5,50',
        ].join('\n'),
      ),
    };
  }

  it('PR-SRC-019: located SourceLines become the full file text (dense, not collapsed)', () => {
    const model = adaptEmulateSourceCorrelation(locatedSourcePayloads())!;
    expect(model.files).toHaveLength(1);
    const file = model.files[0]!;
    expect(file.sparse).toBe(false);
    expect(file.lineCount).toBe(3);
    expect(file.text).toBe('int main() {\n  return 0;\n}\n');
    // Only metric / mapped lines carry rows; the table fills the rest blank.
    expect(file.lines.map((l) => l.line)).toEqual([2, 3]);
    expect(file.lines.find((l) => l.line === 2)?.values.executionCount).toBe(4);
    expect(file.lines.find((l) => l.line === 3)?.values.executionCount).toBeNull();
    // No DebugInfo.csv: AsmMetrics FileId/LineNum maps the instructions.
    expect(file.sourceToAsm?.get(2)).toEqual([1]);
    expect(file.sourceToAsm?.get(3)).toEqual([2]);
  });

  it('PR-SRC-019b: SourceLineMetrics maps instructions when DebugInfo is absent', () => {
    const payloads = locatedSourcePayloads();
    delete payloads['AsmMetrics.csv'];
    payloads['SourceInstructions.csv'] = enc(
      [
        'SourceInstrSection,SourceInstrAddr,SourceInstrEncoding,SourceInstrText,DebugInfoId',
        '0,0,aabb,"MOV x0, x1",1',
      ].join('\n'),
    );
    payloads['SourceLineMetrics.csv'] = enc(
      [
        'DebugInfoId,FileId,LineId,LineNum,ExecutionCount,TickCount,RelTime,WarpOccupancy,VectorUtilization',
        '1,7,11,2,4,40,0.4,0.5,50',
      ].join('\n'),
    );
    const model = adaptEmulateSourceCorrelation(payloads)!;
    expect(model.files[0]!.sourceToAsm?.get(2)).toEqual([1]);
    expect(model.asmToSource.get(1)).toEqual({ fileId: '7', line: 2 });
  });

  it('PR-SRC-019c: partial located SourceLines keep the collapsed sparse view', () => {
    const payloads = locatedSourcePayloads();
    payloads['SourceLines.csv'] = enc(
      [
        'SourceFileId,SourceLineNum,SourceLineId,SourceLine',
        '7,1,10,"int main() {"',
        '7,3,12,}',
      ].join('\n'),
    );
    const file = adaptEmulateSourceCorrelation(payloads)!.files[0]!;
    expect(file.sparse).toBe(true);
    expect(file.text).toBe('int main() {\n\n}\n');
  });

  it('PR-SRC-020: attaches Cross-Instruction Bank Conflicts when any value is non-null', () => {
    const model = adaptEmulateSourceCorrelation({
      'AsmMetrics.csv': enc(
        [
          'PC,InstrName,ExecutionCount,UBCrossInstructionBankConflicts',
          '0,ADD,10,3',
          '4,MUL,0,0',
          '8,NOP,,',
        ].join('\n'),
      ),
      'SourceLineMetrics.csv': enc(
        [
          'FileId,LineNum,ExecutionCount,UBCrossInstructionBankConflicts',
          '7,1,10,3',
        ].join('\n'),
      ),
      'SourceFiles.csv': enc('SourceFileId,SourceFilePath\n7,/sdk/kernel.asc\n'),
      'SourceInstructions.csv': enc(
        [
          'SourceInstrSection,SourceInstrAddr,SourceInstrText,DebugInfoId',
          '0,0,ADD,1',
          '0,4,MUL,2',
          '0,8,NOP,',
        ].join('\n'),
      ),
      'DebugInfo.csv': enc(
        [
          'DebugInfoId,SourceLineId,SourceFileId,DebugInfoLineNum',
          '1,,7,1',
          '2,,7,2',
        ].join('\n'),
      ),
    })!;
    expect(model.assembly.metricsColumns.map((c) => c.id)).toContain(
      'ubCrossInstructionBankConflicts',
    );
    expect(model.files[0]!.metricsColumns.map((c) => c.id)).toContain(
      'ubCrossInstructionBankConflicts',
    );
    const crossCol = model.assembly.metricsColumns.find(
      (c) => c.id === 'ubCrossInstructionBankConflicts',
    );
    expect(crossCol?.label).toBe('Cross-Instruction Bank Conflicts');
    expect(crossCol?.kind).toBe('countBar');
    expect(model.navigateBy).toContain('ubCrossInstructionBankConflicts');
    expect(model.assembly.lines[0]!.values.ubCrossInstructionBankConflicts).toBe(3);
    expect(model.assembly.lines[1]!.values.ubCrossInstructionBankConflicts).toBe(0);
    expect(model.assembly.lines[2]!.values.ubCrossInstructionBankConflicts).toBeNull();
    expect(model.files[0]!.lines.find((l) => l.line === 1)?.values.ubCrossInstructionBankConflicts).toBe(
      3,
    );
  });

  it('PR-SRC-020: attaches column from SourceLineMetrics when AsmMetrics omits the header', () => {
    const model = adaptEmulateSourceCorrelation({
      'AsmMetrics.csv': enc(
        [
          'PC,InstrName,ExecutionCount',
          '0,ADD,10',
          '4,MUL,0',
        ].join('\n'),
      ),
      'SourceLineMetrics.csv': enc(
        [
          'FileId,LineNum,ExecutionCount,UBCrossInstructionBankConflicts',
          '7,1,10,3',
        ].join('\n'),
      ),
      'SourceFiles.csv': enc('SourceFileId,SourceFilePath\n7,/sdk/kernel.asc\n'),
      'SourceInstructions.csv': enc(
        [
          'SourceInstrSection,SourceInstrAddr,SourceInstrText,DebugInfoId',
          '0,0,ADD,1',
          '0,4,MUL,2',
        ].join('\n'),
      ),
      'DebugInfo.csv': enc(
        [
          'DebugInfoId,SourceLineId,SourceFileId,DebugInfoLineNum',
          '1,,7,1',
          '2,,7,2',
        ].join('\n'),
      ),
    })!;
    expect(model.assembly.metricsColumns.map((c) => c.id)).toContain(
      'ubCrossInstructionBankConflicts',
    );
    expect(model.files[0]!.metricsColumns.map((c) => c.id)).toContain(
      'ubCrossInstructionBankConflicts',
    );
    expect(model.navigateBy).toContain('ubCrossInstructionBankConflicts');
    expect(model.files[0]!.lines.find((l) => l.line === 1)?.values.ubCrossInstructionBankConflicts).toBe(
      3,
    );
    expect(model.assembly.lines[0]!.values.ubCrossInstructionBankConflicts).toBeNull();
    expect(model.assembly.lines[1]!.values.ubCrossInstructionBankConflicts).toBeNull();
  });

  it('PR-SRC-020: omits Cross-Instruction Bank Conflicts when header is absent', () => {
    const model = adaptEmulateSourceCorrelation(fullElfPayloads())!;
    expect(model.assembly.metricsColumns.map((c) => c.id)).not.toContain(
      'ubCrossInstructionBankConflicts',
    );
    expect(model.navigateBy).not.toContain('ubCrossInstructionBankConflicts');
  });

  it('PR-SRC-020: omits Cross-Instruction Bank Conflicts when header present but all values null', () => {
    const payloads = fullElfPayloads();
    payloads['AsmMetrics.csv'] = enc(
      [
        'PC,InstrName,FileId,LineNum,ExecutionCount,TickCount,RelTime,WarpOccupancy,VectorUtilization,UBCrossInstructionBankConflicts',
        '0,"ADD.X x0, x1",7,3,10,100,0.5,0.25,80,',
        '4,"MUL.Y x2, x3",7,5,0,,,0,,',
        '8,NOP,,,,,,,,',
      ].join('\n'),
    );
    payloads['SourceLineMetrics.csv'] = enc(
      [
        'FileId,LineNum,ExecutionCount,TickCount,RelTime,WarpOccupancy,VectorUtilization,UBCrossInstructionBankConflicts',
        '7,3,10,100,0.5,0.25,80,',
        '7,5,0,,,0,,',
      ].join('\n'),
    );
    const model = adaptEmulateSourceCorrelation(payloads)!;
    expect(model.assembly.metricsColumns.map((c) => c.id)).not.toContain(
      'ubCrossInstructionBankConflicts',
    );
    expect(model.navigateBy).not.toContain('ubCrossInstructionBankConflicts');
    for (const line of model.assembly.lines) {
      expect(line.values.ubCrossInstructionBankConflicts).toBeNull();
    }
  });

  it('PR-SRC-021: attaches SIMD Stall Sampling from StallsJson with reason breakdown', () => {
    const stallsJson = (obj: Record<string, number>) =>
      `"${JSON.stringify(obj).replace(/"/g, '""')}"`;
    const model = adaptEmulateSourceCorrelation({
      'AsmMetrics.csv': enc(
        ['PC,InstrName,ExecutionCount', '100,ADD,10', '104,MUL,0', '108,NOP,'].join('\n'),
      ),
      'SIMDStallsByAddr.csv': enc(
        [
          'SourceInstrAddr,StallsJson',
          `100,${stallsJson({ Memory: 40, Execution: 10 })}`,
          '104,{}',
        ].join('\n'),
      ),
      'SIMDStallReasonTypes.csv': enc(
        'StallReasonId,StallReasonName\n6,Memory\n1,Execution\n',
      ),
    })!;
    expect(model.assembly.metricsColumns.map((c) => [c.id, c.kind])).toContainEqual([
      'simdStallSampling',
      'stackBar',
    ]);
    expect(model.navigateBy).toContain('simdStallSampling');
    const hot = model.assembly.lines[0]!;
    expect(hot.values.simdStallSampling).toBe(50);
    expect(hot.stallBreakdown?.map((r) => r.metric)).toEqual(['Execution', 'Memory']);
    expect(hot.stallBreakdown?.find((r) => r.metric === 'Memory')?.value).toBe(40);
    expect(model.assembly.lines[1]!.values.simdStallSampling).toBeNull();
    expect(model.assembly.lines[2]!.values.simdStallSampling).toBeNull();
  });

  it('PR-SRC-021: aggregates SIMDSamplingStats when StallsJson is empty', () => {
    const model = adaptEmulateSourceCorrelation({
      'AsmMetrics.csv': enc(['PC,InstrName,ExecutionCount', '200,ADD,1', '204,MUL,1'].join('\n')),
      'ExecutedInstructions.csv': enc(
        [
          'ExecInstrId,SourceInstrAddr,ExecInstrName',
          '1,200,ADD',
          '2,200,ADD',
          '3,204,MUL',
        ].join('\n'),
      ),
      'SIMDSamplingStats.csv': enc(
        [
          'ExecInstrId,StallReasonId,StallCount',
          '1,6,3',
          '2,6,7',
          '3,1,5',
        ].join('\n'),
      ),
      'SIMDStallReasonTypes.csv': enc(
        'StallReasonId,StallReasonName\n6,Memory\n1,Execution\n',
      ),
      'SIMDStallsByAddr.csv': enc(
        'SourceInstrAddr,StallsJson\n200,{}\n204,{}\n',
      ),
    })!;
    expect(model.assembly.metricsColumns.map((c) => c.id)).toContain('simdStallSampling');
    expect(model.assembly.lines[0]!.values.simdStallSampling).toBe(10);
    expect(model.assembly.lines[0]!.stallBreakdown?.[0]).toMatchObject({
      metric: 'Memory',
      value: 10,
    });
    expect(model.assembly.lines[1]!.values.simdStallSampling).toBe(5);
    expect(model.assembly.lines[1]!.stallBreakdown?.[0]?.metric).toBe('Execution');
  });

  it('PR-SRC-021: omits SIMD Stall Sampling when tables are absent', () => {
    const model = adaptEmulateSourceCorrelation(fullElfPayloads())!;
    expect(model.assembly.metricsColumns.map((c) => c.id)).not.toContain('simdStallSampling');
    expect(model.navigateBy).not.toContain('simdStallSampling');
  });

  it('PR-SRC-021: omits SIMD Stall Sampling when stall PCs are outside the rendered listing', () => {
    const stallsJson = (obj: Record<string, number>) =>
      `"${JSON.stringify(obj).replace(/"/g, '""')}"`;
    const model = adaptEmulateSourceCorrelation({
      'AsmMetrics.csv': enc(['PC,InstrName,ExecutionCount', '100,ADD,1'].join('\n')),
      'SIMDStallsByAddr.csv': enc(
        ['SourceInstrAddr,StallsJson', `999999,${stallsJson({ Memory: 9 })}`].join('\n'),
      ),
    })!;
    expect(model.assembly.metricsColumns.map((c) => c.id)).not.toContain('simdStallSampling');
    expect(model.navigateBy).not.toContain('simdStallSampling');
    expect(model.assembly.lines.every((l) => l.values.simdStallSampling == null)).toBe(true);
  });

  it('PR-SRC-021: Source pane fills from SIMDStallsByLine', () => {
    const payloads = fullElfPayloads();
    const stallsJson = (obj: Record<string, number>) =>
      `"${JSON.stringify(obj).replace(/"/g, '""')}"`;
    payloads['SIMDStallsByLine.csv'] = enc(
      [
        'SourceFileId,DebugInfoLineNum,StallsJson',
        `7,3,${stallsJson({ Memory: 12, Sync: 3 })}`,
      ].join('\n'),
    );
    const model = adaptEmulateSourceCorrelation(payloads)!;
    expect(model.files[0]!.metricsColumns.map((c) => c.id)).toContain('simdStallSampling');
    const line = model.files[0]!.lines.find((l) => l.line === 3)!;
    expect(line.values.simdStallSampling).toBe(15);
    expect(line.stallBreakdown?.map((r) => r.metric)).toEqual(['Memory', 'Sync']);
  });

  it('PR-SRC-021: StallsJson overrides stats and AsmMetrics; stats beat AsmMetrics; AsmMetrics fills the rest', () => {
    const stallsJson = (obj: Record<string, number>) =>
      `"${JSON.stringify(obj).replace(/"/g, '""')}"`;
    const model = adaptEmulateSourceCorrelation({
      'AsmMetrics.csv': enc(
        [
          'PC,InstrName,ExecutionCount,SIMDStallsJson',
          `100,ADD,1,${stallsJson({ Memory: 99 })}`,
          `104,MUL,1,${stallsJson({ Sync: 4 })}`,
          `108,NOP,1,${stallsJson({ InstrFetch: 7 })}`,
        ].join('\n'),
      ),
      'ExecutedInstructions.csv': enc(
        ['ExecInstrId,SourceInstrAddr,ExecInstrName', '1,100,ADD', '2,108,NOP'].join('\n'),
      ),
      'SIMDSamplingStats.csv': enc(
        ['ExecInstrId,StallReasonId,StallCount', '1,6,9', '2,1,3'].join('\n'),
      ),
      'SIMDStallReasonTypes.csv': enc('StallReasonId,StallReasonName\n6,Memory\n1,Execution\n'),
      'SIMDStallsByAddr.csv': enc(
        ['SourceInstrAddr,StallsJson', `100,${stallsJson({ Execution: 1 })}`].join('\n'),
      ),
    })!;
    const overridden = model.assembly.lines[0]!;
    expect(overridden.values.simdStallSampling).toBe(1);
    expect(overridden.stallBreakdown).toEqual([
      expect.objectContaining({ metric: 'Execution', value: 1, percent: 100 }),
    ]);
    const filled = model.assembly.lines[1]!;
    expect(filled.values.simdStallSampling).toBe(4);
    expect(filled.stallBreakdown?.[0]).toMatchObject({ metric: 'Sync', value: 4 });
    const statsOverAsm = model.assembly.lines[2]!;
    expect(statsOverAsm.values.simdStallSampling).toBe(3);
    expect(statsOverAsm.stallBreakdown).toEqual([
      expect.objectContaining({ metric: 'Execution', value: 3, percent: 100 }),
    ]);
  });

  it('PR-SRC-021: all-zero StallsJson blanks lower sources; {} falls through', () => {
    const stallsJson = (obj: Record<string, number>) =>
      `"${JSON.stringify(obj).replace(/"/g, '""')}"`;
    const model = adaptEmulateSourceCorrelation({
      'AsmMetrics.csv': enc(
        [
          'PC,InstrName,ExecutionCount,SIMDStallsJson',
          `100,ADD,1,${stallsJson({ Sync: 4 })}`,
          '104,MUL,1,',
        ].join('\n'),
      ),
      'ExecutedInstructions.csv': enc(
        ['ExecInstrId,SourceInstrAddr,ExecInstrName', '1,100,ADD', '2,104,MUL'].join('\n'),
      ),
      'SIMDSamplingStats.csv': enc(
        ['ExecInstrId,StallReasonId,StallCount', '1,6,9', '2,6,2'].join('\n'),
      ),
      'SIMDStallReasonTypes.csv': enc('StallReasonId,StallReasonName\n6,Memory\n'),
      'SIMDStallsByAddr.csv': enc(
        ['SourceInstrAddr,StallsJson', `100,${stallsJson({ Memory: 0 })}`, '104,{}'].join('\n'),
      ),
    })!;
    expect(model.assembly.lines[0]!.values.simdStallSampling).toBeNull();
    expect(model.assembly.lines[0]!.stallBreakdown).toBeUndefined();
    expect(model.assembly.lines[1]!.values.simdStallSampling).toBe(2);
    expect(model.assembly.lines[1]!.stallBreakdown?.[0]).toMatchObject({ metric: 'Memory', value: 2 });
  });

  it('PR-SRC-021: all-zero SIMDStallsByLine blanks SourceLineMetrics', () => {
    const payloads = fullElfPayloads();
    const stallsJson = (obj: Record<string, number>) =>
      `"${JSON.stringify(obj).replace(/"/g, '""')}"`;
    payloads['SourceLineMetrics.csv'] = enc(
      [
        'FileId,LineNum,ExecutionCount,TickCount,RelTime,WarpOccupancy,VectorUtilization,SIMDStallsJson',
        `7,3,10,100,0.5,0.25,80,${stallsJson({ Memory: 9 })}`,
        `7,5,0,,,0,,${stallsJson({ Sync: 2 })}`,
      ].join('\n'),
    );
    payloads['SIMDStallsByLine.csv'] = enc(
      [
        'SourceFileId,DebugInfoLineNum,StallsJson',
        `7,3,${stallsJson({ Memory: 0 })}`,
      ].join('\n'),
    );
    const model = adaptEmulateSourceCorrelation(payloads)!;
    const line3 = model.files[0]!.lines.find((l) => l.line === 3)!;
    expect(line3.values.simdStallSampling).toBeNull();
    expect(line3.stallBreakdown).toBeUndefined();
    const line5 = model.files[0]!.lines.find((l) => l.line === 5)!;
    expect(line5.values.simdStallSampling).toBe(2);
    expect(line5.stallBreakdown?.[0]).toMatchObject({ metric: 'Sync', value: 2 });
  });

  it('PR-SRC-021: SIMDStallsByLine wins; SourceLineMetrics fills lines it omits', () => {
    const payloads = fullElfPayloads();
    const stallsJson = (obj: Record<string, number>) =>
      `"${JSON.stringify(obj).replace(/"/g, '""')}"`;
    payloads['SourceLineMetrics.csv'] = enc(
      [
        'FileId,LineNum,ExecutionCount,TickCount,RelTime,WarpOccupancy,VectorUtilization,SIMDStallsJson',
        `7,3,10,100,0.5,0.25,80,${stallsJson({ Memory: 9 })}`,
        `7,5,0,,,0,,${stallsJson({ Sync: 2 })}`,
      ].join('\n'),
    );
    payloads['SIMDStallsByLine.csv'] = enc(
      [
        'SourceFileId,DebugInfoLineNum,StallsJson',
        `7,3,${stallsJson({ Execution: 1 })}`,
      ].join('\n'),
    );
    const model = adaptEmulateSourceCorrelation(payloads)!;
    const line3 = model.files[0]!.lines.find((l) => l.line === 3)!;
    expect(line3.values.simdStallSampling).toBe(1);
    expect(line3.stallBreakdown?.[0]).toMatchObject({ metric: 'Execution', value: 1 });
    const line5 = model.files[0]!.lines.find((l) => l.line === 5)!;
    expect(line5.values.simdStallSampling).toBe(2);
    expect(line5.stallBreakdown?.[0]).toMatchObject({ metric: 'Sync', value: 2 });
  });

  const synthView = [
    'CoreId,CoreTypeId,SynthId,SynthName,SynthParentId,SynthParentName,SynthLevel,SynthValue',
    '1,2,1,retired,,,1,40',
    '1,2,2,frontend_bound,,,1,30',
    '1,2,3,backend_vec_bound,,,1,20',
    '1,2,4,backend_asu_bound,,,1,10',
    '1,2,5,child,2,frontend_bound,2,5',
    '1,1,9,retired,,,1,999',
    '2,2,1,retired,,,1,60',
  ].join('\n');

  it('PR-SRC-026: VFCALL column on VF-class source lines only', () => {
    const payloads = fullElfPayloads();
    payloads['VfPMUSynthViewPerSubcore.csv'] = enc(synthView);
    payloads['ExecutedInstructions.csv'] = enc(
      [
        'ExecInstrId,SourceInstrAddr,ExecInstrVfClass,ExecInstrVfSimtClass',
        '1,0,0,3',
        '2,4,0,0',
      ].join('\n'),
    );
    const model = adaptEmulateSourceCorrelation(payloads)!;
    const file = model.files[0]!;
    expect(file.metricsColumns.at(-1)).toMatchObject({
      id: 'vfCall',
      label: 'VFCALL',
      kind: 'stackBar',
    });
    expect(model.assembly.metricsColumns.some((c) => c.id === 'vfCall')).toBe(false);
    expect(model.navigateBy).toContain('vfCall');
    // Two AIV cores average retired 40 and 60 → 50; L1 sum 50+30+20+10 = 110.
    const line3 = file.lines.find((l) => l.line === 3)!;
    expect(line3.values.vfCall).toBe(110);
    expect(line3.vfCallBreakdown?.map((r) => [r.metric, r.value])).toEqual([
      ['retired', 50],
      ['frontend_bound', 30],
      ['backend_vec_bound', 20],
      ['backend_asu_bound', 10],
    ]);
    expect(line3.stallBreakdown).toBeUndefined();
    const line5 = file.lines.find((l) => l.line === 5)!;
    expect(line5.values.vfCall).toBeUndefined();
    expect(line5.vfCallBreakdown).toBeUndefined();
  });

  it('PR-SRC-026: per-line VFCALL counts replace the shared mix', () => {
    const payloads = fullElfPayloads();
    payloads['VfPMUSynthViewPerSubcore.csv'] = enc(synthView);
    payloads['ExecutedInstructions.csv'] = enc(
      [
        'ExecInstrId,SourceInstrAddr,ExecInstrVfClass,ExecInstrVfSimtClass',
        '1,0,1,0',
        '2,4,2,0',
      ].join('\n'),
    );
    payloads['SourceLineMetrics.csv'] = enc(
      [
        'FileId,LineNum,ExecutionCount,TickCount,RelTime,WarpOccupancy,VectorUtilization,VfCallRetired,VfCallFrontendBound,VfCallBackendVecBound,VfCallBackendAsuBound',
        '7,3,10,100,0.5,0.25,80,9,40,6,2',
        '7,5,0,,,0,,,,,',
      ].join('\n'),
    );
    const file = adaptEmulateSourceCorrelation(payloads)!.files[0]!;
    const line3 = file.lines.find((l) => l.line === 3)!;
    expect(line3.values.vfCall).toBe(57);
    expect(line3.vfCallBreakdown?.map((r) => [r.metric, r.value])).toEqual([
      ['frontend_bound', 40],
      ['retired', 9],
      ['backend_vec_bound', 6],
      ['backend_asu_bound', 2],
    ]);
    // Columns are present, so a VF-class line with empty VfCall cells stays blank (DATA-69).
    const line5 = file.lines.find((l) => l.line === 5)!;
    expect(line5.values.vfCall).toBeUndefined();
    expect(line5.vfCallBreakdown).toBeUndefined();
  });

  it('PR-SRC-026: omits VFCALL without synth rows or without a VF-class instruction', () => {
    const classOnly = fullElfPayloads();
    classOnly['ExecutedInstructions.csv'] = enc(
      'ExecInstrId,SourceInstrAddr,ExecInstrVfClass,ExecInstrVfSimtClass\n1,0,2,0\n',
    );
    expect(
      adaptEmulateSourceCorrelation(classOnly)!.files[0]!.metricsColumns.some((c) => c.id === 'vfCall'),
    ).toBe(false);

    const synthOnly = fullElfPayloads();
    synthOnly['VfPMUSynthViewPerSubcore.csv'] = enc(synthView);
    synthOnly['ExecutedInstructions.csv'] = enc(
      'ExecInstrId,SourceInstrAddr,ExecInstrVfClass,ExecInstrVfSimtClass\n1,0,0,0\n',
    );
    expect(
      adaptEmulateSourceCorrelation(synthOnly)!.files[0]!.metricsColumns.some((c) => c.id === 'vfCall'),
    ).toBe(false);
  });

  it('PR-SRC-026: non-Vector view falls through to Types + Values', () => {
    const payloads = fullElfPayloads();
    payloads['VfPMUSynthViewPerSubcore.csv'] = enc(
      [
        'CoreId,CoreTypeId,SynthId,SynthName,SynthParentId,SynthLevel,SynthValue',
        '1,1,1,retired,,1,999',
      ].join('\n'),
    );
    payloads['VfPMUSynthTypes.csv'] = enc(
      ['SynthId,SynthName,SynthParentId,SynthLevel', '1,retired,,1', '2,frontend_bound,,1'].join('\n'),
    );
    payloads['VfPMUSynthValuesPerSubcore.csv'] = enc(
      ['CoreId,CoreTypeId,SynthId,SynthValue', '1,3,1,70', '1,3,2,30'].join('\n'),
    );
    payloads['ExecutedInstructions.csv'] = enc(
      'ExecInstrId,SourceInstrAddr,ExecInstrVfClass,ExecInstrVfSimtClass\n1,0,1,0\n',
    );
    const line3 = adaptEmulateSourceCorrelation(payloads)!.files[0]!.lines.find((l) => l.line === 3)!;
    expect(line3.values.vfCall).toBe(100);
    expect(line3.vfCallBreakdown?.map((r) => r.metric)).toEqual(['retired', 'frontend_bound']);
  });

  it('PR-SRC-026: producer syn_c L1 names map to the short labels', () => {
    const payloads = fullElfPayloads();
    payloads['VfPMUSynthViewPerSubcore.csv'] = enc(
      [
        'CoreId,CoreTypeId,SynthId,SynthName,SynthParentId,SynthParentName,SynthLevel,SynthValue',
        '1,2,1,syn_c_retired,,,1,0.4',
        '1,2,2,syn_c_frontend_bound,,,1,0.3',
        '1,2,3,syn_c_backend_vec_bound,,,1,0.2',
        '1,2,4,syn_c_backend_asu_bound,,,1,0.1',
        '1,2,5,syn_c_backend_vec_bound_pct,,,0,40',
        '2,2,1,syn_c_retired,,,1,0.6',
      ].join('\n'),
    );
    payloads['ExecutedInstructions.csv'] = enc(
      [
        'ExecInstrId,SourceInstrAddr,ExecInstrVfClass,ExecInstrVfSimtClass',
        '1,0,1,0',
        '2,4,2,0',
      ].join('\n'),
    );
    payloads['SourceLineMetrics.csv'] = enc(
      [
        'FileId,LineNum,ExecutionCount,TickCount,RelTime,WarpOccupancy,VectorUtilization,VfCallRetired,VfCallFrontendBound,VfCallBackendVecBound,VfCallBackendAsuBound',
        '7,3,10,100,0.5,0.25,80,0.0003,0.0002,0.00025,0',
        '7,5,0,,,0,,,,,',
      ].join('\n'),
    );
    const file = adaptEmulateSourceCorrelation(payloads)!.files[0]!;
    const line3 = file.lines.find((l) => l.line === 3)!;
    expect(line3.values.vfCall).toBeCloseTo(0.00075);
    expect(line3.vfCallBreakdown?.map((r) => r.metric)).toEqual([
      'retired',
      'backend_vec_bound',
      'frontend_bound',
    ]);
    expect(line3.vfCallBreakdown?.map((r) => r.value)).toEqual([0.0003, 0.00025, 0.0002]);
    // Columns are present, so the VF-class line with empty cells stays blank (DATA-69).
    const line5 = file.lines.find((l) => l.line === 5)!;
    expect(line5.values.vfCall).toBeUndefined();
    expect(line5.vfCallBreakdown).toBeUndefined();
  });

  it('PR-SRC-026: integer VfCall columns leave NULL SIMT lines blank (DATA-71)', () => {
    const payloads = fullElfPayloads();
    payloads['VfPMUSynthViewPerSubcore.csv'] = enc(
      [
        'CoreId,CoreTypeId,SynthId,SynthName,SynthParentId,SynthParentName,SynthLevel,SynthValue',
        '1,2,1,syn_c_retired,,,1,0.46',
        '1,2,2,syn_c_frontend_bound,,,1,0.34',
        '1,2,3,syn_c_backend_vec_bound,,,1,0.19',
        '1,2,4,syn_c_backend_asu_bound,,,1,0',
      ].join('\n'),
    );
    payloads['ExecutedInstructions.csv'] = enc(
      [
        'ExecInstrId,SourceInstrAddr,ExecInstrVfClass,ExecInstrVfSimtClass',
        '1,0,2,2',
        '2,4,1,4',
      ].join('\n'),
    );
    payloads['SourceLineMetrics.csv'] = enc(
      [
        'FileId,LineNum,ExecutionCount,TickCount,RelTime,WarpOccupancy,VectorUtilization,VfCallRetired,VfCallFrontendBound,VfCallBackendVecBound,VfCallBackendAsuBound',
        '7,3,10,100,0.5,0.25,80,,,,',
        '7,5,4,40,0.2,0.25,80,1,0,0,0',
      ].join('\n'),
    );
    const file = adaptEmulateSourceCorrelation(payloads)!.files[0]!;
    const line3 = file.lines.find((l) => l.line === 3)!;
    expect(line3.values.vfCall).toBeUndefined();
    expect(line3.vfCallBreakdown).toBeUndefined();
    const line5 = file.lines.find((l) => l.line === 5)!;
    expect(line5.values.vfCall).toBe(1);
    expect(line5.vfCallBreakdown?.map((r) => [r.metric, r.value])).toEqual([['retired', 1]]);
  });

  it('PR-SRC-026: exported VFCALL counts stay on the call line (DATA-72 / DATA-73)', () => {
    const payloads = fullElfPayloads();
    payloads['VfPMUSynthViewPerSubcore.csv'] = enc(synthView);
    payloads['ExecutedInstructions.csv'] = enc(
      [
        'ExecInstrId,SourceInstrAddr,ExecInstrVfClass,ExecInstrVfSimtClass',
        '1,0,0,0',
        '2,4,1,0',
      ].join('\n'),
    );
    payloads['SourceLineMetrics.csv'] = enc(
      [
        'FileId,LineNum,ExecutionCount,TickCount,RelTime,WarpOccupancy,VectorUtilization,VfCallRetired,VfCallFrontendBound,VfCallBackendVecBound,VfCallBackendAsuBound',
        '7,3,10,100,0.5,0.25,80,2068,1538,864,0',
        '7,5,0,,,0,0,0,0,0',
      ].join('\n'),
    );
    const file = adaptEmulateSourceCorrelation(payloads)!.files[0]!;
    const line3 = file.lines.find((l) => l.line === 3)!;
    expect(line3.values.vfCall).toBe(4470);
    expect(line3.vfCallBreakdown?.map((r) => [r.metric, r.value])).toEqual([
      ['retired', 2068],
      ['frontend_bound', 1538],
      ['backend_vec_bound', 864],
    ]);
    const line5 = file.lines.find((l) => l.line === 5)!;
    expect(line5.values.vfCall).toBeUndefined();
    expect(line5.vfCallBreakdown).toBeUndefined();
  });

  it('PR-SRC-026: a level-2 child is not a VFCALL segment', () => {
    const payloads = fullElfPayloads();
    payloads['VfPMUSynthViewPerSubcore.csv'] = enc(
      [
        'CoreId,CoreTypeId,SynthId,SynthName,SynthParentId,SynthParentName,SynthLevel,SynthValue',
        '1,2,1,retired,,,1,40',
        '1,2,2,retired,99,missing,2,999',
        '1,2,3,frontend_bound,4,backend,2,70',
        '1,2,4,backend_vec_bound,3,frontend,2,80',
      ].join('\n'),
    );
    payloads['ExecutedInstructions.csv'] = enc(
      'ExecInstrId,SourceInstrAddr,ExecInstrVfClass,ExecInstrVfSimtClass\n1,0,1,0\n',
    );
    const line3 = adaptEmulateSourceCorrelation(payloads)!.files[0]!.lines.find((l) => l.line === 3)!;
    expect(line3.values.vfCall).toBe(40);
    expect(line3.vfCallBreakdown?.map((r) => [r.metric, r.value])).toEqual([['retired', 40]]);
  });
});
