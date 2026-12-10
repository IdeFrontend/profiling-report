/**
 * Resolve vendored viewer / wasm / sudu paths next to the built plugin.
 * Host is esbuild-bundled to `lib/index.js`, so `import.meta.url` is that file.
 */
import { existsSync, readFileSync } from 'node:fs'
import { access, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

function findPluginRoot(): string {
  const here = dirname(fileURLToPath(import.meta.url))
  for (const candidate of [join(here, '..'), join(here, '../..'), here]) {
    const pkg = join(candidate, 'package.json')
    if (!existsSync(pkg)) continue
    try {
      const name = (JSON.parse(readFileSync(pkg, 'utf8')) as { name?: string }).name
      if (name === 'dsh-profiling-report') return candidate
    } catch {
      // keep looking
    }
  }
  return join(here, '..')
}

export const PLUGIN_ROOT = findPluginRoot()
export const VENDOR_VIEWER_DIR = join(PLUGIN_ROOT, 'vendor/viewer')
export const VENDOR_ASSETS_DIR = join(PLUGIN_ROOT, 'vendor/assets')

const ASSET_MAP: Record<string, { dir: string; file: string; type: string }> = {
  'viewer.js': { dir: VENDOR_VIEWER_DIR, file: 'viewer.js', type: 'text/javascript; charset=utf-8' },
  'viewer.css': { dir: VENDOR_VIEWER_DIR, file: 'viewer.css', type: 'text/css; charset=utf-8' },
  'sql-wasm.wasm': {
    dir: VENDOR_ASSETS_DIR,
    file: 'sql-wasm.wasm',
    type: 'application/wasm',
  },
  'sudu-worker.js': {
    dir: VENDOR_ASSETS_DIR,
    file: 'sudu-worker.js',
    type: 'text/javascript; charset=utf-8',
  },
}

export function assetNames(): string[] {
  return Object.keys(ASSET_MAP)
}

export async function readStaticAsset(name: string): Promise<{ body: Buffer; type: string } | null> {
  const entry = ASSET_MAP[name]
  if (!entry) return null
  const path = join(entry.dir, entry.file)
  try {
    await access(path)
  } catch {
    return null
  }
  const body = await readFile(path)
  return { body, type: entry.type }
}
