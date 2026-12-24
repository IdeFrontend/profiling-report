import type {
  SourceCorrelationModel,
  SourceFileMismatch,
  SourceFileModel,
  SourceLineMetrics,
} from '../../domain/types';
import { detectSourceMismatch } from './sourceReference';

/** Prefix used when compute adapt has correlation embeds but no source text in the pack. */
export const MISSING_SOURCE_EMBED_PREFIX = '// missing source embed:';

export function isMissingSourceEmbed(text: string): boolean {
  // A real file may quote the marker in its first line (a comment or string).
  // Only the generated placeholder is marker-only: every following line blank.
  return (
    text.startsWith(MISSING_SOURCE_EMBED_PREFIX) &&
    text.replace(/^[^\n]*/, '').trim() === ''
  );
}

/**
 * Text search paints over for the generated placeholder: its banner line is
 * chrome, never a match. A real file that quotes the marker keeps every line.
 */
export function withoutMissingSourceBanner(text: string): string {
  return isMissingSourceEmbed(text) ? text.replace(/^[^\n]*/, '') : text;
}

/**
 * Placeholder text aligned to `lineCount` so the metrics table and Sudu stay
 * in sync until a host fills the real document.
 */
export function missingSourceEmbedText(path: string, lineCount: number): string {
  const n = Math.max(1, lineCount);
  const lines = Array.from({ length: n }, (_, i) =>
    i === 0 ? `${MISSING_SOURCE_EMBED_PREFIX}${path}` : '',
  );
  return `${lines.join('\n')}\n`;
}

export type ResolveSourceFileRequest = {
  /** Symbolizer `FileName` as stored (often an absolute build path). */
  fileName: string;
  /** Basename used for pack matching, e.g. `gather_2d.asc`. */
  basename: string;
};

/**
 * Optional host hook: resolve Ascend C (or other) source text from disk / workspace.
 * Return `null` to keep the missing-embed placeholder. Thrown errors are treated as miss.
 */
export type ResolveSourceFile = (
  request: ResolveSourceFileRequest,
) => Promise<string | null>;

export function fileNeedsSourceResolve(file: SourceFileModel): boolean {
  if (isMissingSourceEmbed(file.text)) return true;
  return !!file.sparse && (file.referenceLines?.size ?? 0) > 0;
}

/** One text file a host picked from a source workspace. */
export type SourceWorkspaceFile = {
  /** Path inside the picked workspace, using `/` separators. */
  path: string;
  text: string;
};

/** Files returned by a host workspace picker. */
export type SourceWorkspacePick = {
  files: SourceWorkspaceFile[];
};

/**
 * Optional host hook: let the operator pick a source workspace (directory).
 * Requests cover every source file with a path, packed text included. Return
 * `null` when the operator cancels.
 */
export type PickSourceWorkspace = (
  request: ResolveSourceFileRequest[],
) => Promise<SourceWorkspacePick | null>;

/** One key per file: `\` folded to `/`, so both separators dedupe alike. */
export function slashPath(path: string): string {
  return path.replace(/\\/g, '/');
}

function trailingSegments(path: string): string[] {
  return slashPath(path)
    .split('/')
    .filter((segment) => segment !== '' && segment !== '.');
}

function commonTrailingSegments(a: string[], b: string[]): number {
  let count = 0;
  while (
    count < a.length &&
    count < b.length &&
    a[a.length - 1 - count] === b[b.length - 1 - count]
  ) {
    count += 1;
  }
  return count;
}

/** True when one segment list is a suffix of the other. */
function isPathSuffix(a: string[], b: string[]): boolean {
  const short = a.length <= b.length ? a : b;
  const long = a.length <= b.length ? b : a;
  return short.every((segment, i) => segment === long[long.length - short.length + i]);
}

/** Last path segment, using `/` or `\` separators. */
export function sourceBasename(path: string): string {
  return trailingSegments(path).at(-1) ?? slashPath(path);
}

/**
 * Resolver for a workspace the operator picked. Match order: exact path, then
 * the longest suffix shared by path segments, then `request.basename`.
 * Two distinct candidates at a tier are a miss. Each tier runs case-sensitively
 * first, so a folded hit never beats a stronger tier.
 */
export function workspaceSourceResolver(pick: SourceWorkspacePick): ResolveSourceFile {
  const files = pick.files
    .map((file) => ({
      path: slashPath(file.path),
      segments: trailingSegments(file.path),
      basename: trailingSegments(file.path).at(-1) ?? '',
      text: file.text,
    }))
    .filter((file) => file.text !== '');

  const matchTier = (
    request: ResolveSourceFileRequest,
    foldCase: boolean,
    tier: 'exact' | 'suffix' | 'basename',
  ): string | null => {
    const normalize = (value: string) => (foldCase ? value.toLowerCase() : value);

    if (tier === 'exact') {
      const fileName = normalize(slashPath(request.fileName));
      const exact = files.filter((file) => normalize(file.path) === fileName);
      return exact.length === 1 ? exact[0].text : null;
    }

    const requestSegments = trailingSegments(request.fileName).map(normalize);
    if (tier === 'suffix') {
      const suffix = files
        .filter((file) => isPathSuffix(file.segments.map(normalize), requestSegments))
        .map((file) => ({
          text: file.text,
          score: commonTrailingSegments(file.segments.map(normalize), requestSegments),
        }))
        .filter((file) => file.score > 0);
      if (suffix.length === 0) return null;
      const best = Math.max(...suffix.map((file) => file.score));
      const top = suffix.filter((file) => file.score === best);
      return top.length === 1 ? top[0].text : null;
    }

    const basename = normalize(request.basename);
    const byBasename = files.filter((file) => normalize(file.basename) === basename);
    return byBasename.length === 1 ? byBasename[0].text : null;
  };

  return async (request) => {
    for (const tier of ['exact', 'suffix', 'basename'] as const) {
      const hit = matchTier(request, false, tier) ?? matchTier(request, true, tier);
      if (hit != null) return hit;
    }
    return null;
  };
}

/** True when `model` holds at least one placeholder file and is not mock data. */
export function modelNeedsSourceResolve(
  model: SourceCorrelationModel | null | undefined,
): boolean {
  if (!model || model.mock) return false;
  return model.files.some(fileNeedsSourceResolve);
}

/** Deduped picker requests for every file with a path, packed text included. */
export function sourceResolveRequests(
  model: SourceCorrelationModel,
): ResolveSourceFileRequest[] {
  const seen = new Set<string>();
  const requests: ResolveSourceFileRequest[] = [];
  for (const file of model.files) {
    if (file.path === '') continue;
    const key = slashPath(file.path);
    if (seen.has(key)) continue;
    seen.add(key);
    requests.push({ fileName: file.path, basename: sourceBasename(file.path) });
  }
  return requests;
}

/**
 * Replace placeholder text and resize `lines` to the new document length.
 * Stall / metric values on overlapping line numbers are preserved (adapt keeps
 * them even when the pack lacked source text).
 */
export function applyResolvedSourceText(
  file: SourceFileModel,
  text: string,
): SourceFileModel {
  const lineCount = Math.max(1, text.split(/\r\n|\r|\n/).length);
  const prevByLine = new Map(file.lines.map((row) => [row.line, row]));
  const zeroValues = (): Record<string, number | string | null> => {
    const values: Record<string, number | string | null> = {};
    for (const col of file.metricsColumns) {
      if (col.kind === 'text') values[col.id] = '';
      else values[col.id] = 0;
    }
    return values;
  };
  const lines: SourceLineMetrics[] = Array.from({ length: lineCount }, (_, i) => {
    const line = i + 1;
    const prev = prevByLine.get(line);
    if (prev) {
      return {
        line,
        values: { ...prev.values },
        ...(prev.stallBreakdown ? { stallBreakdown: [...prev.stallBreakdown] } : {}),
        ...(prev.vfCallBreakdown ? { vfCallBreakdown: [...prev.vfCallBreakdown] } : {}),
      };
    }
    return { line, values: zeroValues() };
  });
  // Dense `lines` define the extent — drop sparse emulate `lineCount` so the
  // metrics table does not keep the placeholder max line after host resolve.
  // Real text means a full document: stop collapsing to reported lines.
  return { ...file, text, lines, lineCount: undefined, sparse: false };
}

/**
 * Call `resolve` for each missing source file. Unchanged model reference when
 * nothing was filled (so callers can skip Vue writes).
 */
export async function resolveMissingSourceFiles(
  model: SourceCorrelationModel,
  resolve: ResolveSourceFile,
): Promise<SourceCorrelationModel> {
  if (model.mock) return model;
  let changed = false;
  const files: SourceFileModel[] = [];
  const mismatches = new Map<string, SourceFileMismatch>(
    (model.sourceMismatches ?? []).map((mismatch) => [mismatch.fileId, mismatch]),
  );
  for (const file of model.files) {
    if (!fileNeedsSourceResolve(file)) {
      files.push(file);
      continue;
    }
    let text: string | null = null;
    try {
      text = await resolve({
        fileName: file.path,
        basename: sourceBasename(file.path),
      });
    } catch {
      text = null;
    }
    if (text == null || text === '') {
      files.push(file);
      continue;
    }
    changed = true;
    const mismatch = detectSourceMismatch(file, text);
    if (mismatch) mismatches.set(mismatch.fileId, mismatch);
    else mismatches.delete(file.id);
    files.push(applyResolvedSourceText(file, text));
  }
  if (!changed) return model;
  const { sourceMismatches: _previous, ...rest } = model;
  return {
    ...rest,
    files,
    ...(mismatches.size > 0 ? { sourceMismatches: [...mismatches.values()] } : {}),
  };
}
