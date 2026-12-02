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

  it('leaves empty text alone', () => {
    expect(highlightAsm('')).toEqual([]);
    expect(highlightAsm('   ')).toEqual([{ text: '   ', kind: 'plain' }]);
  });
});

describe('asmRuns (#299)', () => {
  it('marks the query without losing token kinds, even across a modifier', () => {
    const runs = asmRuns('LDG.E R4, [R6]', 'dg.e');
    expect(runs.map((r) => [r.kind, r.text, r.match])).toEqual([
      ['mnemonic', 'L', false],
      ['mnemonic', 'DG', true],
      ['type', '.E', true],
      ['plain', ' ', false],
      ['register', 'R4', false],
      ['punct', ',', false],
      ['plain', ' ', false],
      ['punct', '[', false],
      ['register', 'R6', false],
      ['punct', ']', false],
    ]);
  });

  it('keeps every token unmarked when the query is empty', () => {
    expect(asmRuns('FFMA R8, R4, R10, R8').every((r) => r.match === false)).toBe(true);
    expect(asmRuns('FFMA R8', '   ').every((r) => r.match === false)).toBe(true);
  });
});
