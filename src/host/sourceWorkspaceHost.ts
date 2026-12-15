import type {
  PickSourceWorkspace,
  SourceWorkspaceFile,
} from '../adapters';

/** Mirrors the CLI reader's per-file cap so both paths fill the same files. */
const MAX_PICKED_FILE_BYTES = 256 * 1024;

/** CLI reader parity: `node_modules` and dot entries never carry source text,
 *  including a dot-prefixed basename such as a root `.config.asc`. */
function skippedSegment(segment: string): boolean {
  return segment === 'node_modules' || segment.startsWith('.');
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'AbortError'
  );
}

/**
 * Host picker for a source workspace (directory). One `showDirectoryPicker`
 * call; only files whose basename the library requested are read.
 */
export const pickSourceWorkspace: PickSourceWorkspace = async (request) => {
  const picker = window.showDirectoryPicker;
  if (typeof picker !== 'function') {
    throw new Error('window.showDirectoryPicker is not available in this browser');
  }

  let root: FileSystemDirectoryHandle;
  try {
    root = await picker.call(window, { mode: 'read' });
  } catch (error) {
    if (isAbortError(error)) return null;
    throw error;
  }

  if (skippedSegment(root.name)) return { files: [] };

  const wanted = new Set(request.map((entry) => entry.basename.toLowerCase()));
  const files: SourceWorkspaceFile[] = [];

  async function walk(dir: FileSystemDirectoryHandle, prefix: string): Promise<void> {
    for await (const [name, handle] of dir.entries()) {
      if (skippedSegment(name)) continue;
      const path = `${prefix}/${name}`;
      if (handle.kind === 'directory') {
        await walk(handle as FileSystemDirectoryHandle, path);
        continue;
      }
      if (!wanted.has(name.toLowerCase())) continue;
      const file = await (handle as FileSystemFileHandle).getFile();
      if (file.size > MAX_PICKED_FILE_BYTES) continue;
      files.push({ path, text: await file.text() });
    }
  }

  try {
    await walk(root, root.name);
    return { files };
  } catch {
    return null;
  }
};
