export interface HtmlRef {
  ref: string;
  kind: string;
}

export interface VerifyScreenResult {
  screen: string;
  refs: number;
  missing: number;
  external: number;
  errors: string[];
  elements: number | null;
  shotDims: string | null;
  browserRan: boolean;
}

export interface VerifyStaticResult {
  batchRoot: string;
  screens: string[];
  results: Map<string, VerifyScreenResult>;
  globalErrors: string[];
  rebuiltFiles: string[];
  sharedDupGroups: number;
  sharedHashMismatch: number;
}

export function unescapeHtml(text: string): string;
export function checkHtmlWellFormed(html: string): string | null;
export function extractHtmlRefs(html: string): HtmlRef[];
export function extractJsonSrcRefs(value: unknown, out?: HtmlRef[], key?: string): HtmlRef[];
export function findActiveHtmlContent(html: string): string[];
export function findExternalUrls(text: string, options?: { cssComments?: boolean; lineComments?: boolean }): string[];
export function isAllowedBrowserFileUrl(batchRoot: string, url: string): boolean;
export function minimumRenderedElementCount(screen: string): number;
export function pngDimensions(buf: Buffer): { width: number; height: number } | null;
export function verifyBatchStatic(requestedRoot: string): VerifyStaticResult;
