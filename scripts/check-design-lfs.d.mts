export const LFS_POINTER_PREFIX: string;
export function lfsGlobsFromAttributes(text: string): string[];
export function pathMatchesLfsGlob(filePath: string, glob: string): boolean;
export function isLfsPointerBytes(buf: Buffer): boolean;
export function parseLsFilesStage(buf: Buffer | string): { sha: string; path: string }[];
export function parseCatFileBatch(buf: Buffer): { sha: string; content: Buffer }[];
export function nonLfsDesignPaths(
  entries: { sha: string; path: string }[],
  globs: string[],
  blobsBySha: Map<string, Buffer>,
): string[];
export function checkDesignSourceLfs(root: string): string[];
