import { describe, expect, it } from 'vitest';
import { asmRuns, highlightAsm } from './asmHighlight';

const kinds = (text: string) =>
  highlightAsm(text).map((tok) => [tok.kind, tok.text] as const);

describe('highlightAsm (#299)', () => {
  it('splits an Ascend line into name, type suffix, registers and immediates', () => {
    expect(kinds('ADD.s64  X29, X29, X15')).toEqual([
      ['mnemonic', 'ADD'],
      ['type', '.s64'],
      ['plain', '  '],
      ['register', 'X29'],
      ['punct', ','],
      ['plain', ' '],
      ['register', 'X29'],
      ['punct', ','],
      ['plain', ' '],
      ['register', 'X15'],
    ]);
    expect(kinds('MOVK  X0, #0, #3')).toEqual([
      ['mnemonic', 'MOVK'],
      ['plain', '  '],
      ['register', 'X0'],
      ['punct', ','],
      ['plain', ' '],
      ['number', '#0'],
      ['punct', ','],
      ['plain', ' '],
      ['number', '#3'],
    ]);
  });

  it('handles multi-part SASS modifiers and bracketed memory operands', () => {
    expect(kinds('LDG.E.64 R40, [R42.64]')).toEqual([
      ['mnemonic', 'LDG'],
      ['type', '.E.64'],
      ['plain', ' '],
      ['register', 'R40'],
      ['punct', ','],
      ['plain', ' '],
      ['punct', '['],
      ['register', 'R42.64'],
      ['punct', ']'],
    ]);
    expect(kinds('ISETP.GE.U32.AND P0, PT, R32, UR4, PT')[1]).toEqual([
      'type',
      '.GE.U32.AND',
    ]);
  });

  it('treats a SASS guard as a type modifier and a bare symbol as an operand', () => {
    expect(kinds('@!P0 MOV X0, PARA_BASE')).toEqual([
      ['type', '@!P0'],
      ['plain', ' '],
      ['mnemonic', 'MOV'],
      ['plain', ' '],
      ['register', 'X0'],
      ['punct', ','],
      ['plain', ' '],
      ['operand', 'PARA_BASE'],
    ]);
    expect(kinds('BRA.U `(.L_exit)')).toEqual([
      ['mnemonic', 'BRA'],
      ['type', '.U'],
      ['plain', ' '],
      ['punct', '`('],
      ['operand', '.L_exit'],
      ['punct', ')'],
    ]);
  });

  it('paints a bare negation as punctuation and keeps the operand kind', () => {
    expect(kinds('FFMA R8, R4, !PT, R8')).toEqual([
      ['mnemonic', 'FFMA'],
      ['plain', ' '],
      ['register', 'R8'],
      ['punct', ','],
      ['plain', ' '],
      ['register', 'R4'],
      ['punct', ','],
      ['plain', ' '],
      ['punct', '!'],
      ['register', 'PT'],
      ['punct', ','],
      ['plain', ' '],
      ['register', 'R8'],
    ]);
  });

  it('handles barrier registers and signed or absolute operands', () => {
    // Barrier / scoreboard registers are registers, not symbols.
    expect(kinds('BAR.SYNC B0')).toEqual([
      ['mnemonic', 'BAR'],
      ['type', '.SYNC'],
      ['plain', ' '],
      ['register', 'B0'],
    ]);
    // A sign paints as punctuation, the operand keeps its kind.
    expect(kinds('IADD3 R1, R2, -R3, RZ')).toContainEqual(['punct', '-']);
    expect(kinds('IADD3 R1, R2, -R3, RZ')).toContainEqual(['register', 'R3']);
    // Absolute operands: `|…|` borders paint as punctuation, the register keeps its kind.
    const abs = kinds('FADD R1, |R2|, R3');
    expect(abs.map(([, text]) => text).join('')).toBe('FADD R1, |R2|, R3');
    expect(abs.filter(([kind]) => kind === 'register').map(([, text]) => text)).toEqual([
      'R1',
      'R2',
      'R3',
    ]);
    expect(abs.filter(([kind, text]) => kind === 'punct' && text.includes('|'))).toHaveLength(2);
  });

  it('splits an offset address into the register, the plus, and the immediate', () => {
    expect(kinds('LDG.E R4, [R2+0x8]')).toEqual([
      ['mnemonic', 'LDG'],
      ['type', '.E'],
      ['plain', ' '],
      ['register', 'R4'],
      ['punct', ','],
      ['plain', ' '],
      ['punct', '['],
      ['register', 'R2'],
      ['punct', '+'],
      ['number', '0x8'],
      ['punct', ']'],
    ]);
    const indexed = kinds('LDG.E R4, [R2+UR4]');
    expect(indexed.map(([, text]) => text).join('')).toBe('LDG.E R4, [R2+UR4]');
    expect(indexed).toContainEqual(['register', 'R2']);
    expect(indexed).toContainEqual(['register', 'UR4']);
    expect(indexed).toContainEqual(['punct', '+']);
    const ascend = kinds('LDP.b32 X10, [X0+8]');
    expect(ascend.map(([, text]) => text).join('')).toBe('LDP.b32 X10, [X0+8]');
    expect(ascend).toContainEqual(['register', 'X0']);
    expect(ascend).toContainEqual(['number', '8']);
    // nvdisasm prints a branch target as `<label+0xOFF>`; the offset is an immediate.
    const branch = kinds('BRANCH 248, !P0 <entry+0x148>');
    expect(branch.map(([, text]) => text).join('')).toBe('BRANCH 248, !P0 <entry+0x148>');
    expect(branch).toContainEqual(['punct', '<']);
    expect(branch).toContainEqual(['operand', 'entry']);
    expect(branch).toContainEqual(['punct', '+']);
    expect(branch).toContainEqual(['number', '0x148']);
    expect(branch).toContainEqual(['punct', '>']);
  });

  it('keeps half-register and reuse suffixes on the register', () => {
    expect(kinds('MOV R4.H0, R4.reuse')).toEqual([
      ['mnemonic', 'MOV'],
      ['plain', ' '],
      ['register', 'R4.H0'],
      ['punct', ','],
      ['plain', ' '],
      ['register', 'R4.reuse'],
    ]);
  });

  it('paints scalar registers and a trailing nvdisasm guard', () => {
    expect(kinds('MOV R6, S10')).toEqual([
      ['mnemonic', 'MOV'],
      ['plain', ' '],
      ['register', 'R6'],
      ['punct', ','],
      ['plain', ' '],
      ['register', 'S10'],
    ]);

    // Real pack form: the guard is printed at the end of the line, not the start.
    const line = 'LDG.NC.NACN.u8 R32, [S32] ws:0 rs:2 wait:0b0000000 stall:0 @P0';
    const tokens = kinds(line);
    expect(tokens.map(([, text]) => text).join('')).toBe(line);
    expect(tokens).toContainEqual(['register', 'R32']);
    expect(tokens).toContainEqual(['register', 'S32']);
    expect(tokens).toContainEqual(['punct', '[']);
    expect(tokens.at(-2)).toEqual(['plain', ' ']);
    expect(tokens.at(-1)).toEqual(['type', '@P0']);
  });

  it('leaves empty text alone', () => {
    expect(highlightAsm('')).toEqual([]);
    expect(highlightAsm('   ')).toEqual([{ text: '   ', kind: 'plain' }]);
  });
});

describe('asmRuns (#299)', () => {
  it('marks the query across a modifier and keeps the unmarked token kinds', () => {
    const text = 'LDG.E R4, [R6]';
    const runs = asmRuns(text, 'dg.e');
    // Lossless: the runs rebuild the cell text exactly.
    expect(runs.map((r) => r.text).join('')).toBe(text);
    // One hit run even though the query spans the name and its modifier.
    expect(runs.filter((r) => r.match).map((r) => r.text)).toEqual(['DG.E']);
    expect(runs.filter((r) => !r.match).map((r) => r.text).join('')).toBe('L R4, [R6]');
    expect(runs.find((r) => r.text === 'R4')?.kind).toBe('register');
    expect(runs.find((r) => r.text === 'L')?.kind).toBe('mnemonic');
  });

  it('keeps every token unmarked when the query is empty', () => {
    expect(asmRuns('FFMA R8, R4, R10, R8').every((r) => r.match === false)).toBe(true);
    expect(asmRuns('FFMA R8', '   ').every((r) => r.match === false)).toBe(true);
  });
});
