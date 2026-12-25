export interface Color {
  r: number;
  g: number;
  b: number;
  a: number;
}

export interface NodeTree {
  className: string;
  children: NodeTree[];
}

export interface SynthesizeOptions {
  html?: string;
  css?: string;
  nodeId?: string;
  assetsDir?: string;
  loadAsset?: (path: string) => string | null;
  layoutWidth?: number | null;
  layoutHeight?: number | null;
  dsl?: unknown;
}

export const ARCHIVE_PNG_SVG_ALIASES: Record<string, {
  archivePath: string;
  layoutWidth: number;
  layoutHeight: number;
}>;

export const KNOWN_XML_NAMESPACES: Set<string>;
export const SVG_ALLOWED_TAGS: Set<string>;
export const SVG_ALLOWED_ATTRS: Set<string>;
export function isAllowedSvgTag(name: string): boolean;
export function isAllowedSvgAttr(name: string): boolean;

export const PNG_EXCEPTION_HASHES: Set<string>;
export const TRACE_FALLBACK_PNG_HASHES: Set<string>;

export function parseColor(raw: unknown): Color | null;
export function parseCssRules(css: string): Map<string, Record<string, string>>;
export function extractNodeTree(html: string, nodeId: string): { tree?: NodeTree; error?: string };
export function synthesizeSvg(options?: SynthesizeOptions): Promise<{ svg: string | null; reason: string | null }>;
export function tracePngToSvg(pngData: Buffer | Uint8Array): Promise<{
  svg: string;
  width: number;
  height: number;
  pathCount: number;
}>;
export function vectorizeEmbeddedRasterImages(svg: string): Promise<{
  svg: string;
  pathCount: number;
} | null>;
export function prepareArchiveNodeSvg(options: {
  screenSrc: string;
  nodeId: string;
  pngData?: Buffer | Uint8Array | null;
  layoutWidth?: number | null;
  layoutHeight?: number | null;
}): Promise<{
  svg: string | null;
  reason: string | null;
  traced?: boolean;
  pngHash?: string;
  traceReason?: string;
  pathCount?: number;
  width?: number;
  height?: number;
}>;
export function aliasArchiveSvg(options: {
  archiveDir: string;
  pngData: Buffer | Uint8Array;
}): { svg: string; reason: null } | null;
