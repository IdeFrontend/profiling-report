/**
 * Line alignment for the 源码对比 (source diff) surface.
 *
 * Mirrors `AlignedDiffMapping` in `@sudu-ide/code-review`: each changed hunk
 * occupies max(lenL, lenR) view rows, and the shorter side gets filler rows so
 * both columns stay on one line grid. Pure data — no Vue, no Sudu import.
 */

export type DiffRowKind = '' | 'same' | 'changed' | 'onlyLeft' | 'onlyRight'

export interface DiffRow {
  kind: DiffRowKind
  /** 1-based source line in the left text; null on a filler row. */
  leftLine: number | null
  /** 1-based source line in the right text; null on a filler row. */
  rightLine: number | null
  leftText: string
  rightText: string
}

/** Cells above this LCS table size fall back to the cheap hunk rule. */
const LCS_CELL_LIMIT = 4_000_000

/** Split editor text into lines; a trailing newline does not add a phantom row. */
export function splitSourceLines(text: string): string[] {
  if (text === '') return []
  const lines = text.split(/\r?\n/)
  if (lines[lines.length - 1] === '') lines.pop()
  return lines
}

/**
 * Sudu `SplitText` flushes one extra empty line when the text already ends in a
 * newline. Drop that newline so the canvas row count matches `splitSourceLines`.
 */
export function textForSideDiff(text: string): string {
  return text.replace(/\r?\n$/, '')
}

/** Indices (into `rows`) of every row with the given kind. */
export function diffRowsByKind(rows: DiffRow[], kind: DiffRowKind): number[] {
  const out: number[] = []
  for (let i = 0; i < rows.length; i += 1) {
    if (rows[i].kind === kind) out.push(i)
  }
  return out
}

/**
 * One aligned block from the library's `oseewd_DiffRange` (0-based line indices).
 * Sudu `$type`: 0 equal, 1 delete, 2 insert, 3 edit. Optional for hand-built tests.
 */
export interface DiffRangeLike {
  $fromL: number
  $lenL: number
  $fromR: number
  $lenR: number
  $type?: number
}

/** Edition when Sudu says so, or both sides are non-empty (tests that omit `$type`). */
function isEditionRange(range: DiffRangeLike): boolean {
  if (range.$type === 3) return true
  if (range.$type != null) return false
  return range.$lenL > 0 && range.$lenR > 0
}

/**
 * Shared row kind for one diff range cell, so range rows and blanked
 * placeholder rows cannot drift apart.
 */
export function kindForRangeCell(
  range: DiffRangeLike,
  hasLeft: boolean,
  hasRight: boolean,
  leftText: string,
  rightText: string,
): DiffRowKind {
  // Edition: Sudu paints every cell of the range yellow, including a paired line
  // whose text matches. Reporting it as 'same' left that metrics row untinted
  // while its code line carried the band.
  if (isEditionRange(range)) return 'changed'
  if (hasLeft && hasRight) return leftText === rightText ? 'same' : 'changed'
  return hasLeft ? 'onlyLeft' : 'onlyRight'
}

/**
 * Build rows from the library's own ranges, so the metrics plane, the tints and
 * row clicks share the canvas' alignment. Returns null when the ranges do not
 * partition both texts (stale or partial diff) and the LCS fallback must run.
 */
export function rowsFromRanges(
  ranges: readonly DiffRangeLike[],
  left: string[],
  right: string[],
): DiffRow[] | null {
  let spanLeft = 0
  let spanRight = 0
  for (const range of ranges) {
    if (
      range.$lenL < 0 ||
      range.$lenR < 0 ||
      range.$fromL < 0 ||
      range.$fromR < 0 ||
      range.$fromL > spanLeft ||
      range.$fromR > spanRight ||
      (range.$lenL > 0 && range.$fromL !== spanLeft) ||
      (range.$lenR > 0 && range.$fromR !== spanRight) ||
      range.$fromL + range.$lenL > left.length ||
      range.$fromR + range.$lenR > right.length
    ) {
      return null
    }
    spanLeft += range.$lenL
    spanRight += range.$lenR
  }
  if (spanLeft !== left.length || spanRight !== right.length) return null

  const rows: DiffRow[] = []
  for (const range of ranges) {
    const count = Math.max(range.$lenL, range.$lenR)
    for (let k = 0; k < count; k += 1) {
      const hasLeft = k < range.$lenL
      const hasRight = k < range.$lenR
      const leftIndex = range.$fromL + k
      const rightIndex = range.$fromR + k
      const leftText = hasLeft ? left[leftIndex] ?? '' : ''
      const rightText = hasRight ? right[rightIndex] ?? '' : ''
      rows.push({
        kind: kindForRangeCell(range, hasLeft, hasRight, leftText, rightText),
        leftLine: hasLeft ? leftIndex + 1 : null,
        rightLine: hasRight ? rightIndex + 1 : null,
        leftText,
        rightText,
      })
    }
  }
  return rows
}

/**
 * Rows from a diff model's finished ranges, or null before the worker diff lands.
 * shortcut: reads the vendored bundle's private `$`-prefixed fields
 * (`JsTextDiffModel.$javaModel0.$diffModel0.$ranges`); a library upgrade that
 * renames them returns null and `alignSourceLines` takes over.
 */
export function diffRowsFromModel(model: unknown, left: string[], right: string[]): DiffRow[] | null {
  const data = (
    model as { $javaModel0?: { $diffModel0?: { $ranges?: { data?: unknown } } } } | null
  )?.$javaModel0?.$diffModel0?.$ranges?.data
  if (!Array.isArray(data)) return null
  return rowsFromRanges(data as DiffRangeLike[], left, right)
}

type LineDiffLike = { $elementTypes?: unknown } | null | undefined

type DiffInfoLike = {
  $lineDiffsL?: { data?: LineDiffLike[] }
  $lineDiffsR?: { data?: LineDiffLike[] }
}

function lineDiffsOf(diff: DiffInfoLike | null | undefined): void {
  if (!diff) return
  for (const side of [diff.$lineDiffsL?.data, diff.$lineDiffsR?.data]) {
    if (!Array.isArray(side)) continue
    for (const line of side) {
      if (line) line.$elementTypes = null
    }
  }
}

/**
 * Drop Sudu's per-token element overlays so SideDiff paints only line bands.
 * Same private DiffInfo path as `diffRowsFromModel`; a rename is a no-op.
 */
export function flattenDiffElementTypes(model: unknown): void {
  lineDiffsOf(
    (
      model as {
        $javaModel0?: { $diffModel0?: DiffInfoLike }
      } | null
    )?.$javaModel0?.$diffModel0,
  )
}

/**
 * Clear word overlays on every DiffInfo Sudu installs.
 * `getLinesInfo` resolves once, on the line-only diff. The post-lex token diff
 * assigns `$diffModel0` again, and `setDiffModel` does that before views paint.
 * ponytail: setter on `$javaModel0.$diffModel0`. In-place `$lineDiffs*` edits
 * (sync-edit) are not seen; a rename makes this a one-shot flatten.
 * `onReplace` runs after each assignment so callers can rebuild rows from the
 * new DiffInfo. It must only read the model, otherwise the setter re-enters.
 */
export function bindFlattenDiffOverlays(model: unknown, onReplace?: () => void): void {
  const java = (
    model as { $javaModel0?: { $diffModel0?: DiffInfoLike } } | null
  )?.$javaModel0
  if (!java) return
  const existing = Object.getOwnPropertyDescriptor(java, '$diffModel0')
  if (existing?.get) {
    flattenDiffElementTypes(model)
    return
  }
  let current: DiffInfoLike | null | undefined = java.$diffModel0
  try {
    Object.defineProperty(java, '$diffModel0', {
      configurable: true,
      enumerable: true,
      get() {
        return current
      },
      set(next: DiffInfoLike | null | undefined) {
        current = next
        lineDiffsOf(next)
        onReplace?.()
      },
    })
  } catch {
    // A non-configurable field still drops overlays on the DiffInfo already installed.
  }
  lineDiffsOf(current)
}

export function alignSourceLines(left: string[], right: string[]): DiffRow[] {
  if (left.length * right.length > LCS_CELL_LIMIT) return alignWithoutLcs(left, right)

  const lcs = lcsSuffixTable(left, right)
  const rows: DiffRow[] = []
  const pendingLeft: number[] = []
  const pendingRight: number[] = []

  const flush = (): void => {
    const count = Math.max(pendingLeft.length, pendingRight.length)
    for (let k = 0; k < count; k += 1) {
      const hasLeft = k < pendingLeft.length
      const hasRight = k < pendingRight.length
      rows.push({
        kind: hasLeft && hasRight ? 'changed' : hasLeft ? 'onlyLeft' : 'onlyRight',
        leftLine: hasLeft ? pendingLeft[k] + 1 : null,
        rightLine: hasRight ? pendingRight[k] + 1 : null,
        leftText: hasLeft ? left[pendingLeft[k]] : '',
        rightText: hasRight ? right[pendingRight[k]] : '',
      })
    }
    pendingLeft.length = 0
    pendingRight.length = 0
  }

  let li = 0
  let ri = 0
  while (li < left.length && ri < right.length) {
    if (left[li] === right[ri]) {
      flush()
      rows.push({
        kind: 'same',
        leftLine: li + 1,
        rightLine: ri + 1,
        leftText: left[li],
        rightText: right[ri],
      })
      li += 1
      ri += 1
      continue
    }
    const stride = right.length + 1
    if (lcs[(li + 1) * stride + ri] >= lcs[li * stride + ri + 1]) {
      pendingLeft.push(li)
      li += 1
    } else {
      pendingRight.push(ri)
      ri += 1
    }
  }
  while (li < left.length) pendingLeft.push(li++);
  while (ri < right.length) pendingRight.push(ri++);
  flush()
  return rows
}

/** dp[i][j] = LCS length of left[i..] and right[j..]. */
function lcsSuffixTable(left: string[], right: string[]): Uint32Array {
  const stride = right.length + 1
  const dp = new Uint32Array((left.length + 1) * stride)
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      dp[i * stride + j] =
        left[i] === right[j]
          ? dp[(i + 1) * stride + j + 1] + 1
          : Math.max(dp[(i + 1) * stride + j], dp[i * stride + j + 1])
    }
  }
  return dp
}

/**
 * shortcut: inputs above LCS_CELL_LIMIT skip LCS — prefix/suffix matches plus one
 * big middle hunk. Upgrade path: Myers diff with a linear-space divide-and-conquer
 * bisect when diffs of multi-megabyte files need tighter hunks.
 */
function alignWithoutLcs(left: string[], right: string[]): DiffRow[] {
  const rows: DiffRow[] = []
  const maxPrefix = Math.min(left.length, right.length)
  let prefix = 0
  while (prefix < maxPrefix && left[prefix] === right[prefix]) prefix += 1

  let suffix = 0
  while (
    suffix < maxPrefix - prefix &&
    left[left.length - 1 - suffix] === right[right.length - 1 - suffix]
  ) {
    suffix += 1
  }

  for (let i = 0; i < prefix; i += 1) {
    rows.push({ kind: 'same', leftLine: i + 1, rightLine: i + 1, leftText: left[i], rightText: left[i] })
  }

  const leftEnd = left.length - suffix
  const rightEnd = right.length - suffix
  const leftCount = leftEnd - prefix
  const rightCount = rightEnd - prefix
  const middle = Math.max(leftCount, rightCount)
  for (let k = 0; k < middle; k += 1) {
    const hasLeft = k < leftCount
    const hasRight = k < rightCount
    const leftIndex = prefix + k
    const rightIndex = prefix + k
    rows.push({
      kind: hasLeft && hasRight ? 'changed' : hasLeft ? 'onlyLeft' : 'onlyRight',
      leftLine: hasLeft ? leftIndex + 1 : null,
      rightLine: hasRight ? rightIndex + 1 : null,
      leftText: hasLeft ? left[leftIndex] : '',
      rightText: hasRight ? right[rightIndex] : '',
    })
  }

  for (let i = 0; i < suffix; i += 1) {
    const leftIndex = leftEnd + i
    const rightIndex = rightEnd + i
    rows.push({
      kind: 'same',
      leftLine: leftIndex + 1,
      rightLine: rightIndex + 1,
      leftText: left[leftIndex],
      rightText: right[rightIndex],
    })
  }
  return rows
}
