/**
 * Process-lifetime Sudu runtime cache.
 *
 * WorkerPool has no dispose/terminate in @sudu-ide/code-review — recreating a
 * pool on every Source tab mount leaks OS threads. Cache by workerUrl + thread
 * count and only dispose EditorView / ITextModel at the pane level.
 */

export type SuduApi = typeof import('@sudu-ide/code-review');
export type SuduWorkerPool = Awaited<ReturnType<SuduApi['newWorkerPool']>>;

type PoolKey = string;

const pools = new Map<PoolKey, Promise<SuduWorkerPool>>();
let apiPromise: Promise<SuduApi> | null = null;
let apiAttempt = 0;

export const DEFAULT_SUDU_THREADS = 3;

/** Sudu language id for Ascend C (Languages.ASCEND_C). */
export const ASCEND_C_LANG = 'ascend-c';

/**
 * TeaVM bundle URL. A browser caches a failed module resolution, so a plain
 * re-import never reaches the network. The retry appends `?r=<attempt>` to this
 * same URL so Chrome fetches the chunk again.
 */
// Built at runtime so Vite cannot statically resolve the module and inline it.
const SUDU_API_REL_PATH = [
  '..',
  '..',
  '..',
  'node_modules',
  '@sudu-ide',
  'code-review',
  'src',
  'codereview.js',
].join('/');
// shortcut: the cache-busted URL resolves against import.meta.url, so it retries only
// where node_modules is served (dev); a built lib cannot refetch it, so publish the bundle
// as a public asset to upgrade.
function suduApiUrlFromBase(base: string | undefined): string | undefined {
  if (!base) return undefined;
  try {
    return new URL(SUDU_API_REL_PATH, base).href;
  } catch {
    return undefined;
  }
}

export function resolveSuduApiBaseUrl(
  moduleUrl: string | undefined = import.meta.url,
  baseURI?: string,
): string {
  const fromModule = suduApiUrlFromBase(moduleUrl);
  if (fromModule) return fromModule;
  // DSH injects the viewer as a blob script, so import.meta.url is a blob: URL.
  // Blob HTML iframes also make document.baseURI a blob: URL, which cannot
  // resolve a relative path. The first Sudu import is bundled, so module init
  // must not throw when no hierarchical base exists.
  const fallback = baseURI ?? globalThis.document?.baseURI;
  return suduApiUrlFromBase(fallback) ?? fallback ?? moduleUrl ?? '';
}

const SUDU_API_BASE_URL = resolveSuduApiBaseUrl();

export type SuduApiImporter = (url: string, attempt: number) => Promise<SuduApi>;

export function suduApiImportUrl(attempt: number): string {
  if (attempt <= 1) return SUDU_API_BASE_URL;
  const separator = SUDU_API_BASE_URL.includes('?') ? '&' : '?';
  return `${SUDU_API_BASE_URL}${separator}r=${attempt}`;
}

const importSuduApi: SuduApiImporter = (url, attempt) =>
  attempt <= 1
    ? import('@sudu-ide/code-review')
    : import(/* @vite-ignore */ url);

/**
 * Resolve Sudu API. TeaVM installs factories on `globalThis`/`self`; Vite can
 * also serve a stale prebundle that omits newer named exports — merge both so upgrades work after
 * `rm -rf node_modules/.vite`.
 */
export function loadSuduApi(importer: SuduApiImporter = importSuduApi): Promise<SuduApi> {
  if (!apiPromise) {
    apiAttempt += 1;
    const pending = importer(suduApiImportUrl(apiAttempt), apiAttempt).then((mod) => {
      const g = globalThis as typeof globalThis & Partial<SuduApi>;
      return new Proxy(mod, {
        get(target, prop, receiver) {
          const fromMod = Reflect.get(target, prop, receiver);
          if (fromMod != null) return fromMod;
          if (typeof prop === 'string' && prop in g) {
            return (g as Record<string, unknown>)[prop];
          }
          return fromMod;
        },
      }) as SuduApi;
    });
    apiPromise = pending;
    // A rejected import must not stick: clear the slot so the next boot retries.
    void pending.catch(() => {
      if (apiPromise === pending) apiPromise = null;
    });
  }
  return apiPromise;
}

export function getSuduWorkerPool(
  workerUrl: string,
  numThreads = DEFAULT_SUDU_THREADS,
): Promise<SuduWorkerPool> {
  const key = `${workerUrl}::${numThreads}`;
  let p = pools.get(key);
  if (!p) {
    // Same retry rule as the API import: a failed pool build is not cached.
    const pending = loadSuduApi().then((api) => api.newWorkerPool(workerUrl, numThreads));
    pools.set(key, pending);
    void pending.catch(() => {
      if (pools.get(key) === pending) pools.delete(key);
    });
    p = pending;
  }
  return p;
}

/** Test helper — clears module caches (does not terminate live workers). */
export function resetSuduRuntimeForTests(): void {
  pools.clear();
  apiPromise = null;
  apiAttempt = 0;
}
