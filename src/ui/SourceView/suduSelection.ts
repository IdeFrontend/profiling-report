/**
 * Selected text from a Sudu EditorView.
 *
 * ponytail: @sudu-ide/code-review 0.0.134-ascendc8 stubs setExternalContextMenuProvider,
 * executeMenuAction, and EditorViewController.getSelection. Runtime positions use
 * 0-based `$line1` / `$charPos`; `findSuduEditor` finds the editor that owns
 * `$model.$selection`, and `getText()` (lines joined with `\n`) is sliced. Ceiling:
 * the same UTF-16 code units Sudu stores. Upgrade path: a public selection API on
 * EditorView.
 */
export function selectedTextFromSudu(editor: object | null): string | null {
  if (!editor) return null;
  const ed = editor as {
    getText?: () => string;
    $editor0?: {
      $model?: {
        $selection?: {
          $startPos?: SuduPos;
          $endPos?: SuduPos;
        };
      };
    };
  };
  const sel = ed.$editor0?.$model?.$selection;
  const start = readPos(sel?.$startPos);
  const end = readPos(sel?.$endPos);
  if (!start || !end) return null;
  if (start.line === end.line && start.char === end.char) return null;
  const text = ed.getText?.();
  if (typeof text !== 'string') return null;
  const lines = text.split('\n');
  const left = posBefore(start, end) ? start : end;
  const right = left === start ? end : start;
  // Sudu selectLine on the last line ends at (lineCount, 0): exclusive end of
  // the document. Same shape as (line+1, 0) on an earlier line — that line's
  // text plus a trailing newline. A non-zero char past the last line is not.
  const eof = right.line === lines.length && right.char === 0;
  if (left.line < 0 || left.line >= lines.length) return null;
  if (right.line > lines.length || (right.line === lines.length && !eof)) return null;
  const first = lines[left.line];
  if (first == null) return null;
  if (left.line === right.line) return first.slice(left.char, right.char);
  const parts = [first.slice(left.char)];
  const limit = eof ? lines.length - (lines[lines.length - 1] === '' ? 1 : 0) : right.line;
  for (let i = left.line + 1; i < limit; i++) parts.push(lines[i] ?? '');
  parts.push(eof ? '' : (lines[right.line] ?? '').slice(0, right.char));
  return parts.join('\n');
}

/**
 * The editor node under `root` that owns `$model`, i.e. the `$editorN` value
 * `selectedTextFromSudu` expects as `$editor0`. Sudu keeps its shared editor at
 * `$w4.$rootView0.$editorN`, where `editorN` is a field name of a different
 * TeaVM class in 0.0.134-ascendc8. A library field rename breaks a pinned
 * index, so walk for the object that owns the model instead.
 */
export function findSuduEditor(
  root: object | null,
  maxDepth = 4,
  maxNodes = 2000,
): object | null {
  const seen = new Set<unknown>();
  const queue: Array<{ node: unknown; depth: number }> = [{ node: root, depth: 0 }];
  let visited = 0;
  while (queue.length > 0 && visited < maxNodes) {
    const { node, depth } = queue.shift()!;
    if (node == null || typeof node !== 'object' || seen.has(node)) continue;
    seen.add(node);
    visited += 1;
    const model = (node as { $model?: { $selection?: object } }).$model;
    if (model?.$selection) return node;
    if (depth >= maxDepth) continue;
    for (const key of Object.keys(node)) {
      try {
        queue.push({ node: (node as Record<string, unknown>)[key], depth: depth + 1 });
      } catch {
        // A TeaVM getter may throw; it cannot hide the model either way.
      }
    }
  }
  return null;
}

/** Sudu runtime positions use `$line1`/`$charPos`; older dumps use `$line`/`$char`. */
interface SuduPos {
  $line?: number;
  $line1?: number;
  $char?: number;
  $charPos?: number;
}

function readPos(pos: SuduPos | undefined): { line: number; char: number } | null {
  if (!pos) return null;
  const line = pos.$line ?? pos.$line1;
  const char = pos.$char ?? pos.$charPos;
  if (
    line == null ||
    char == null ||
    !Number.isFinite(line) ||
    !Number.isFinite(char) ||
    line < 0 ||
    char < 0
  ) return null;
  return { line, char };
}

function posBefore(
  a: { line: number; char: number },
  b: { line: number; char: number },
): boolean {
  return a.line < b.line || (a.line === b.line && a.char < b.char);
}
