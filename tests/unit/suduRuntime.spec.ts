import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getSuduWorkerPool,
  loadSuduApi,
  resetSuduRuntimeForTests,
  resolveSuduApiBaseUrl,
} from '../../src/ui/SourceView/suduRuntime';

vi.mock('@sudu-ide/code-review', () => {
  const newWorkerPool = vi.fn(async () => ({ getNumThreads: () => 3 }));
  return {
    newWorkerPool,
    newEditor: vi.fn(),
    newTextModel: vi.fn(),
  };
});

describe('suduRuntime cache', () => {
  afterEach(() => {
    resetSuduRuntimeForTests();
    vi.clearAllMocks();
  });

  it('getSuduWorkerPool returns the same promise for the same URL', async () => {
    const api = await loadSuduApi();
    const a = getSuduWorkerPool('/sudu/worker.js', 3);
    const b = getSuduWorkerPool('/sudu/worker.js', 3);
    expect(a).toBe(b);
    await a;
    expect(api.newWorkerPool).toHaveBeenCalledTimes(1);
    expect(api.newWorkerPool).toHaveBeenCalledWith('/sudu/worker.js', 3);
  });

  it('different URLs get different pools', async () => {
    const api = await loadSuduApi();
    await getSuduWorkerPool('/a.js', 3);
    await getSuduWorkerPool('/b.js', 3);
    expect(api.newWorkerPool).toHaveBeenCalledTimes(2);
  });

  it('resolves blob and invalid module URLs against document.baseURI', () => {
    const expected = 'http://localhost/node_modules/@sudu-ide/code-review/src/codereview.js';
    expect(resolveSuduApiBaseUrl('blob:http://localhost/uuid', 'http://localhost/app/')).toBe(
      expected,
    );
    expect(resolveSuduApiBaseUrl('not a url', 'http://localhost/app/')).toBe(expected);
  });

  it('does not throw when both the module URL and baseURI are blob URLs', () => {
    expect(resolveSuduApiBaseUrl('blob:http://localhost/module', 'blob:http://localhost/doc')).toBe(
      'blob:http://localhost/doc',
    );
  });

  it('preserves valid module URL resolution', () => {
    expect(
      resolveSuduApiBaseUrl('https://example.test/src/ui/SourceView/suduRuntime.ts'),
    ).toBe('https://example.test/node_modules/@sudu-ide/code-review/src/codereview.js');
  });

});
