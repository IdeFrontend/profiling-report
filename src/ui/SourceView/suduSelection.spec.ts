import { describe, expect, it } from 'vitest';
import { findSuduEditor, selectedTextFromSudu } from './suduSelection';

function editor(text: string, start: [number, number], end: [number, number]) {
  return {
    getText: () => text,
    $editor0: {
      $model: {
        $selection: {
          $startPos: { $line: start[0], $charPos: start[1] },
          $endPos: { $line: end[0], $charPos: end[1] },
        },
      },
    },
  };
}

describe('selectedTextFromSudu', () => {
  const text = 'alpha\nbeta\ngamma';

  it('returns null for a caret with no range', () => {
    expect(selectedTextFromSudu(editor(text, [1, 2], [1, 2]))).toBeNull();
    expect(selectedTextFromSudu(null)).toBeNull();
    expect(selectedTextFromSudu({})).toBeNull();
  });

  it('reads runtime positions that use $line1 and $charPos', () => {
    const runtime = {
      getText: () => 'alpha\nbeta',
      $editor0: {
        $model: {
          $selection: {
            $startPos: { $line1: 0, $charPos: 1 },
            $endPos: { $line1: 1, $charPos: 2 },
          },
        },
      },
    };
    expect(selectedTextFromSudu(runtime)).toBe('lpha\nbe');
  });

  it('returns null for non-numeric runtime positions', () => {
    const broken = {
      getText: () => 'alpha',
      $editor0: {
        $model: {
          $selection: {
            $startPos: { $line1: '0', $charPos: 0 },
            $endPos: { $line1: 0, $charPos: 2 },
          },
        },
      },
    };
    expect(selectedTextFromSudu(broken)).toBeNull();
  });

  it('returns null for NaN runtime positions', () => {
    const nan = {
      getText: () => 'alpha\nbeta',
      $editor0: {
        $model: {
          $selection: {
            $startPos: { $line1: Number.NaN, $charPos: 0 },
            $endPos: { $line1: 1, $charPos: 2 },
          },
        },
      },
    };
    expect(selectedTextFromSudu(nan)).toBeNull();
  });

  it('slices one line and a reversed range', () => {
    expect(selectedTextFromSudu(editor(text, [0, 1], [0, 4]))).toBe('lph');
    expect(selectedTextFromSudu(editor(text, [0, 4], [0, 1]))).toBe('lph');
  });

  it('joins a multi-line range with newlines', () => {
    expect(selectedTextFromSudu(editor(text, [0, 3], [2, 2]))).toBe('ha\nbeta\nga');
  });

  it('treats (lineCount, 0) as the exclusive end of the last line', () => {
    expect(selectedTextFromSudu(editor(text, [2, 0], [3, 0]))).toBe('gamma\n');
    expect(selectedTextFromSudu(editor(text, [3, 0], [2, 0]))).toBe('gamma\n');
    expect(selectedTextFromSudu(editor(text, [1, 2], [3, 0]))).toBe('ta\ngamma\n');
    expect(selectedTextFromSudu(editor(text, [0, 0], [1, 0]))).toBe('alpha\n');
    expect(selectedTextFromSudu(editor(text, [0, 3], [2, 2]))).toBe('ha\nbeta\nga');
    expect(selectedTextFromSudu(editor(text, [1, 2], [1, 2]))).toBeNull();
    expect(selectedTextFromSudu(editor(text, [2, 0], [4, 0]))).toBeNull();
    expect(selectedTextFromSudu(editor(text, [2, 0], [3, 1]))).toBeNull();
  });
});

describe('findSuduEditor', () => {
  // A SideDiff has no `$editor0`: `$w4.$rootView0.$editorN` itself owns `$model`.
  const node = (line: number, char: number) => ({
    $model: {
      $selection: {
        $startPos: { $line: 0, $charPos: 0 },
        $endPos: { $line: line, $charPos: char },
      },
    },
  });

  it('finds the shared editor whatever $editorN index Sudu picked', () => {
    const low = node(0, 3);
    const high = node(0, 3);
    expect(findSuduEditor({ $w4: { $rootView0: { $editor3: low } } })).toBe(low);
    expect(findSuduEditor({ $w4: { $rootView0: { $editor5: high } } })).toBe(high);
  });

  it('feeds selectedTextFromSudu with the walked editor', () => {
    const text = 'alpha\nbeta';
    const ed = node(1, 4);
    const root = findSuduEditor({ $w4: { $rootView0: { $editor6: ed } } });
    expect(selectedTextFromSudu({ getText: () => text, $editor0: root })).toBe('alpha\nbeta');
  });

  it('returns null without a model, past maxDepth and on cycles', () => {
    expect(findSuduEditor({ $w4: { $rootView0: {} } })).toBeNull();
    expect(findSuduEditor(null)).toBeNull();
    const ed = node(0, 1);
    expect(findSuduEditor({ a: { b: { c: { d: { e: ed } } } } })).toBeNull();
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(findSuduEditor(cyclic)).toBeNull();
  });
});
