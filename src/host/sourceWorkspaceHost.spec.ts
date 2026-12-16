import { afterEach, describe, expect, it, vi } from 'vitest';
import { pickSourceWorkspace } from './sourceWorkspaceHost';

type FakeNode =
  | { kind: 'file'; name: string; size?: number; text: () => Promise<string> }
  | { kind: 'directory'; name: string; children: Record<string, FakeNode> };

function makeHandle(node: FakeNode): unknown {
  if (node.kind === 'file') {
    const file = {
      size: node.size ?? 0,
      text: node.text,
    };
    return {
      kind: 'file',
      name: node.name,
      getFile: async () => file,
    };
  }
  return {
    kind: 'directory',
    name: node.name,
    entries: async function* () {
      for (const [name, child] of Object.entries(node.children)) {
        yield [name, makeHandle(child)] as const;
      }
    },
  };
}

function directory(
  name: string,
  children: Record<string, FakeNode>,
): FileSystemDirectoryHandle {
  return makeHandle({ kind: 'directory', name, children }) as FileSystemDirectoryHandle;
}

function file(
  name: string,
  text: () => Promise<string>,
  size?: number,
): FakeNode {
  return { kind: 'file', name, size, text };
}

function setDirectoryPicker(picker: unknown): void {
  Object.defineProperty(window, 'showDirectoryPicker', {
    configurable: true,
    writable: true,
    value: picker,
  });
}

afterEach(() => {
  delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker;
});

describe('pickSourceWorkspace host', () => {
  it('walks nested directories and returns root-prefixed relative paths', async () => {
    const wanted = vi.fn(async () => 'int kernel() {}\n');
    const unwanted = vi.fn(async () => 'nope\n');
    const root = directory('ws', {
      src: {
        kind: 'directory',
        name: 'src',
        children: {
          nested: {
            kind: 'directory',
            name: 'nested',
            children: { 'kernel.asc': file('kernel.asc', wanted) },
          },
          'other.asc': file('other.asc', unwanted),
        },
      },
    });
    const picker = vi.fn(async () => root);
    setDirectoryPicker(picker);

    await expect(
      pickSourceWorkspace([{ fileName: '/sdk/kernel.asc', basename: 'kernel.asc' }]),
    ).resolves.toEqual({
      files: [{ path: 'ws/src/nested/kernel.asc', text: 'int kernel() {}\n' }],
    });
    expect(picker).toHaveBeenCalledWith({ mode: 'read' });
    expect(wanted).toHaveBeenCalledTimes(1);
    expect(unwanted).not.toHaveBeenCalled();
  });

  it('skips node_modules, dot paths and files over the size cap', async () => {
    const read = vi.fn(async () => 'int kernel() {}\n');
    const root = directory('ws', {
      node_modules: {
        kind: 'directory',
        name: 'node_modules',
        children: {
          pkg: {
            kind: 'directory',
            name: 'pkg',
            children: { 'kernel.asc': file('kernel.asc', read) },
          },
        },
      },
      '.git': {
        kind: 'directory',
        name: '.git',
        children: { 'kernel.asc': file('kernel.asc', read) },
      },
      '.config.asc': file('.config.asc', read),
      build: {
        kind: 'directory',
        name: 'build',
        children: {
          'kernel.asc': file('kernel.asc', read, 256 * 1024 + 1),
        },
      },
      src: {
        kind: 'directory',
        name: 'src',
        children: { 'kernel.asc': file('kernel.asc', read) },
      },
    });
    setDirectoryPicker(vi.fn(async () => root));

    await expect(
      pickSourceWorkspace([
        { fileName: '/sdk/.config.asc', basename: '.config.asc' },
        { fileName: '/sdk/kernel.asc', basename: 'kernel.asc' },
      ]),
    ).resolves.toEqual({
      files: [{ path: 'ws/src/kernel.asc', text: 'int kernel() {}\n' }],
    });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('reads a basename that differs only by case', async () => {
    const read = vi.fn(async () => 'int Kernel() {}\n');
    const root = directory('ws', {
      src: {
        kind: 'directory',
        name: 'src',
        children: { 'Kernel.asc': file('Kernel.asc', read) },
      },
    });
    setDirectoryPicker(vi.fn(async () => root));

    await expect(
      pickSourceWorkspace([{ fileName: '/sdk/kernel.asc', basename: 'kernel.asc' }]),
    ).resolves.toEqual({
      files: [{ path: 'ws/src/Kernel.asc', text: 'int Kernel() {}\n' }],
    });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('returns null when the directory picker is aborted', async () => {
    const abort = new DOMException('cancelled', 'AbortError');
    setDirectoryPicker(vi.fn(async () => Promise.reject(abort)));

    await expect(
      pickSourceWorkspace([{ fileName: '/sdk/kernel.asc', basename: 'kernel.asc' }]),
    ).resolves.toBeNull();
  });

  it('rethrows non-cancel picker errors', async () => {
    const denied = new DOMException('denied', 'SecurityError');
    setDirectoryPicker(vi.fn(async () => Promise.reject(denied)));

    await expect(
      pickSourceWorkspace([{ fileName: '/sdk/kernel.asc', basename: 'kernel.asc' }]),
    ).rejects.toBe(denied);
  });

  it('throws a clear error when showDirectoryPicker is unavailable', async () => {
    delete (window as { showDirectoryPicker?: unknown }).showDirectoryPicker;

    await expect(
      pickSourceWorkspace([{ fileName: '/sdk/kernel.asc', basename: 'kernel.asc' }]),
    ).rejects.toThrow('window.showDirectoryPicker is not available in this browser');
  });

  it('returns null when reading a picked file fails', async () => {
    const root = directory('ws', {
      src: {
        kind: 'directory',
        name: 'src',
        children: {
          'kernel.asc': file('kernel.asc', async () => {
            throw new Error('read failed');
          }),
        },
      },
    });
    setDirectoryPicker(vi.fn(async () => root));

    await expect(
      pickSourceWorkspace([{ fileName: '/sdk/kernel.asc', basename: 'kernel.asc' }]),
    ).resolves.toBeNull();
  });
});
