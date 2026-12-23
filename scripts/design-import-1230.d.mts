export interface ExternalUrlChange {
  path: string;
  url: string;
  action: 'rewritten' | 'dropped';
  target?: string;
}

export function normalizeEntryPath(entry: string): string;
export function unescapeHtml(text: string): string;
export function detectAssetExtension(data: Buffer | Uint8Array): string | null;
export function imageDimensions(data: Buffer | Uint8Array): [number, number] | null;
export function sharedAssetName(data: Buffer | Uint8Array | string, ext: string): string;
export function neutralizeSvgExternalUrls(svg: string): string;
export function minifyHtmlBetweenTags(html: string): string;
export function chooseAsset(options: {
  requestedExt?: string | null;
  png?: unknown;
  svg?: unknown;
}): { kind: string; candidate: unknown; pngDropped: boolean; pngKept: boolean } | null;
export function findJsonExternalUrls(value: unknown, basePath?: string): { path: string; url: string }[];
export function cleanJsonExternalUrls<T>(
  value: T,
  resolveLocal: (name: string, url: string) => string | null,
): { value: T; changes: ExternalUrlChange[] };
export function applyHtmlFixes(html: string, options: {
  fonts: Map<string, Buffer>;
  missingFonts: Set<string>;
  sharedFonts: Map<string, Buffer>;
  resolveRemote?: (name: string, url: string) => string | null;
  changes?: unknown[];
}): string;
export function assertSafeRoots(options: {
  outRoot: string;
  tempRoot: string;
  root?: string;
  home?: string;
}): { outRoot: string; tempRoot: string };
