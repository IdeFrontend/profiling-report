export interface ExternalUrlChange {
  path: string;
  url: string;
  action: 'rewritten' | 'dropped';
  target?: string;
}

export interface HtmlFixChange {
  url: string;
  action: 'rewritten' | 'dropped';
  target?: string;
}

export interface AssetCandidateInput {
  data: Buffer | Uint8Array;
  filename?: string;
  priority?: number;
  width?: number | null;
  height?: number | null;
}

export interface AssetCandidate {
  data: Buffer;
  ext: string;
  filename?: string;
  priority: number;
  width: number | null;
  height: number | null;
}

export interface ChosenAsset {
  kind: 'svg' | 'png';
  candidate: AssetCandidate;
  pngDropped: boolean;
  pngKept: boolean;
}

export type CleanedJson<T> = T extends (infer U)[]
  ? CleanedJson<U>[]
  : T extends object
    ? { [K in keyof T]?: CleanedJson<T[K]> }
    : T;

export const DEFAULT_ZIP: string;

export const ZIP_LIMITS: {
  maxArchiveBytes: number;
  maxEntries: number;
  maxEntryBytes: number;
  maxTotalBytes: number;
  maxCompressionRatio: number;
  maxFilenameBytes: number;
  maxCentralDirectoryBytes: number;
};

export function listArchiveEntries(zipPath: string): Array<{
  name: string;
  file_size: number;
  compress_size: number;
}>;
export function normalizeEntryPath(entry: string): string;
export function decodeHtmlEntities(text: string): string;
export function unescapeHtml(text: string): string;
export function findHtmlCommentEnd(text: string, start: number): number;
export function findXmlTagEnd(text: string, start: number): number;
export function findXmlDeclarationEnd(text: string, start: number): number;
export function isUnsafeXmlDeclaration(declaration: string): boolean;
export function escapeHtmlAttribute(value: string): string;
export function htmlLocalName(name: string): string;
export function decodeForScan(value: string): string;
export function extractCssUrls(css: string): string[];
export function normalizeUrlForScan(value: string): string;
export function isActiveUrlValue(value: string): boolean;
export function findActiveUrlInText(value: string): string | null;
export function stripCssComments(css: string): string;
export function normalizeCssForScan(css: string): string;
export function isDisallowedUrlValue(value: string, options?: { allowDataImage?: boolean }): boolean;
export function hasSvgScriptElement(svg: string): boolean;
export function detectAssetExtension(data: Buffer | Uint8Array): string | null;
export function imageDimensions(data: Buffer | Uint8Array): [number, number] | null;
export function sharedAssetName(data: Buffer | Uint8Array | string, ext: string): string;
export function findEmbeddedRasterSvg(svg: string): '<image>' | '<feImage>' | 'data:image' | 'malformed style closing tag' | null;
export function vectorizeSharedAssets(root: string): Promise<{
  vectorized: number;
  renamed: number;
  rewritten: number;
}>;
export function designIndexCounts(root: string): { total: number; screens: Map<string, number> };
export function updateDesignIndex1230(root: string, indexPath: string, ops?: {
  readFileSync?: typeof import('node:fs').readFileSync;
  writeFileSync?: typeof import('node:fs').writeFileSync;
}): {
  total: number;
  screens: Map<string, number>;
  changed: boolean;
};
export function neutralizeSvgExternalUrls(svg: string): string;
export function minifyHtmlBetweenTags(html: string): string;
export function findExternalUrls(text: string, options?: { cssComments?: boolean; lineComments?: boolean }): string[];
export function transformExternalUrls(text: string, replacer: (url: string, raw: string) => string | null, options?: { cssComments?: boolean; lineComments?: boolean }): string;
export function parseSrcset(value: string): string[];
export function parseTagAttributes(html: string, start: number): {
  attrs: Array<{
    name: string;
    rawValue: string | null;
    quote: string;
    start: number;
    valueStart: number;
    valueEnd: number;
    end: number;
  }>;
  end: number;
  selfClosing: boolean;
};
export function isScreenDirName(name: string): boolean;
export function chooseAsset(options: {
  requestedExt?: string | null;
  png?: AssetCandidateInput | null;
  svg?: AssetCandidateInput | null;
}): ChosenAsset | null;
export function isCssValueKey(key: string): boolean;
export function getCssValueRanges(key: string, value: string): Array<{ start: number; end: number }>;
export function isJsonResourceKey(key: string): boolean;
export function isJsonTextKey(key: string): boolean;
export function findJsonStringExternalUrls(value: string, key?: string, options?: { cssComments?: boolean }): string[];
export function findJsonExternalUrls(value: unknown, basePath?: string): { path: string; url: string }[];
export function cleanJsonExternalUrls<T>(
  value: T,
  resolveLocal: (name: string, url: string) => string | null,
): { value: CleanedJson<T>; changes: ExternalUrlChange[] };
export function applyHtmlFixes(html: string, options: {
  fonts: Map<string, Buffer>;
  missingFonts: Set<string>;
  sharedFonts: Map<string, Buffer>;
  resolveRemote?: (name: string, url: string) => string | null;
  changes?: HtmlFixChange[];
}): string;
export function assertSafeRoots(options: {
  outRoot: string;
  tempRoot: string;
  root?: string;
  home?: string;
  batchBase?: string;
  tempBase?: string;
}): { outRoot: string; tempRoot: string };
export function commitOutput(stagingRoot: string, outRoot: string, options?: {
  indexPath?: string | null;
  ops?: {
    renameSync?: typeof import('node:fs').renameSync;
    cpSync?: typeof import('node:fs').cpSync;
    rmSync?: typeof import('node:fs').rmSync;
    existsSync?: typeof import('node:fs').existsSync;
    readFileSync?: typeof import('node:fs').readFileSync;
    writeFileSync?: typeof import('node:fs').writeFileSync;
    backupRoot?: string;
  };
}): void;
export function installOutput(stagingRoot: string, outRoot: string, ops?: {
  renameSync?: typeof import('node:fs').renameSync;
  cpSync?: typeof import('node:fs').cpSync;
  rmSync?: typeof import('node:fs').rmSync;
  existsSync?: typeof import('node:fs').existsSync;
  backupRoot?: string;
}, onInstalled?: (() => void) | null): void;
export function mergeDesignOverlays(html: unknown, options: { dsl?: unknown; octoJson?: unknown }): {
  html: string;
  stats: {
    textEmitted: number;
    textSkippedDuplicate: number;
    textSkippedInvalid: number;
    tintApplied: number;
    tintSkipped: number;
    tintReasons: Record<string, number>;
    tintTargets: string[];
  };
};
