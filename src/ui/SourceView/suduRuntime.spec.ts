import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSuduWorkerPool, loadSuduApi, resetSuduRuntimeForTests } from './suduRuntime';

const state = vi.hoisted(() => ({
  failImport: false,
  failPool: 0,
  poolCalls: 0,
}));

// A throwing factory mirrors a failed dynamic import; the retry must re-run it.
vi.mock('@sudu-ide/code-review', () => {
  if (state.failImport) throw new Error('sudu import failed');
  return {
    newWorkerPool: vi.fn(async () => {
      state.poolCalls += 1;
      if (state.failPool > 0) {
        state.failPool -= 1;
        throw new Error('sudu pool failed');
      }
      return { getNumThreads: () => 3 };
    }),
  };
});

describe('suduRuntime', () => {
  beforeEach(() => {
    // Drop the mocked-module instance so the throwing factory runs again.
    vi.resetModules();
    resetSuduRuntimeForTests();
    state.failImport = false;
    state.failPool = 0;
    state.poolCalls = 0;
  });

  it('PR-SOURCE-042: a failed API import retries with a cache-busted URL', async () => {
    const api = { newWorkerPool: vi.fn() };
    const importer = vi
      .fn()
      .mockRejectedValueOnce(new Error('first import failed'))
      .mockRejectedValueOnce(new Error('second import failed'))
      .mockResolvedValueOnce(api);

    await expect(loadSuduApi(importer)).rejects.toThrow('first import failed');
    await expect(loadSuduApi(importer)).rejects.toThrow('second import failed');
    const loaded = await loadSuduApi(importer);
    expect(loaded.newWorkerPool).toBe(api.newWorkerPool);

    const urls = importer.mock.calls.map(([url]) => url as string);
    expect(urls[1]).not.toBe(urls[0]);
    expect(urls[1]).toContain('?r=2');
    expect(urls[2]).toContain('?r=3');
    // A resolved API stays cached.
    expect(await loadSuduApi(importer)).toBe(loaded);
    expect(importer).toHaveBeenCalledTimes(3);
  });

  it('PR-SOURCE-042: a failed pool build is not cached; the next boot retries', async () => {
    state.failPool = 1;
    const failed = await getSuduWorkerPool('/sudu/worker.js').catch((error: unknown) => error);
    expect(failed).toBeInstanceOf(Error);
    expect(state.poolCalls).toBe(1);

    const pool = await getSuduWorkerPool('/sudu/worker.js');
    expect(pool.getNumThreads()).toBe(3);
    expect(state.poolCalls).toBe(2);
    // A resolved pool stays cached.
    expect(await getSuduWorkerPool('/sudu/worker.js')).toBe(pool);
    expect(state.poolCalls).toBe(2);
  });
});
