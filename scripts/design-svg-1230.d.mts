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
}

export const ARCHIVE_PNG_SVG_ALIASES: Record<string, {
  archivePath: string;
  layoutWidth: number;
  layoutHeight: number;
}>;

export const SOURCE_MISMATCH_NODE_IDS: Set<string>;

export function parseColor(raw: unknown): Color | null;
export function parseCssRules(css: string): Map<string, Record<string, string>>;
export function extractNodeTree(html: string, nodeId: string): { tree?: NodeTree; error?: string };
export function synthesizeSvg(options?: SynthesizeOptions): { svg: string | null; reason: string | null };
export function prepareArchiveNodeSvg(options: {
  screenSrc: string;
  nodeId: string;
  layoutWidth?: number | null;
  layoutHeight?: number | null;
}): { svg: string | null; reason: string | null };
export function aliasArchiveSvg(options: {
  archiveDir: string;
  pngData: Buffer | Uint8Array;
}): { svg: string; reason: null } | null;
