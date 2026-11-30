/**
 * Resolve `npu-rep-html.mjs`:
 *   NPU_REP_HTML → packaged vendor/ → ~/.cache (or %LOCALAPPDATA%) → GitCode download.
 * `releases/latest` may omit the asset, so we scan release pages when downloading.
 */
import { createWriteStream, readFileSync } from 'node:fs'
import { access, mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'

const RELEASES_API =
  'https://api.gitcode.com/api/v5/repos/opdevtools/plugin_release/releases'
const ASSET_NAME = 'npu-rep-html.mjs'
const PACKAGE_NAME = 'dsh-profiling-report'
const SHEBANG = '#!/usr/bin/env node'
/** Last-known tag that published the asset when the API list is empty. */
const FALLBACK_TAG = '1.5.5'

/**
 * Directory that contains this package's `package.json`.
 * Works from the bundled `lib/index.js` and from `tsx` loading `src/shared/`.
 */
export function packageRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url))
  for (let i = 0; i < 8; i += 1) {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: string }
      if (pkg.name === PACKAGE_NAME) return dir
    } catch {
      /* keep walking */
    }
    const parent = dirname(dir)
    if (parent === dir) break
    dir = parent
  }
  return join(dirname(fileURLToPath(import.meta.url)), '..')
}

export function vendorScriptPath(root = packageRoot()): string {
  return join(root, 'vendor', ASSET_NAME)
}

export interface ResolveCliResult {
  scriptPath: string
  tag: string | null
  source: 'env' | 'vendor' | 'cache' | 'download'
}

/** Linux/macOS: ~/.cache/npu-rep-html; Windows: %LOCALAPPDATA%/npu-rep-html. */
export function cacheRoot(): string {
  if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA?.trim()
    if (local) return join(local, 'npu-rep-html')
  }
  return join(homedir(), '.cache', 'npu-rep-html')
}

function downloadUrl(tag: string): string {
  return `https://gitcode.com/opdevtools/plugin_release/releases/download/${tag}/${ASSET_NAME}`
}

async function isUsableScript(path: string): Promise<boolean> {
  try {
    const info = await stat(path)
    if (!info.isFile() || info.size === 0) return false
    const fh = await open(path, 'r')
    try {
      const buf = Buffer.alloc(64)
      const { bytesRead } = await fh.read(buf, 0, 64, 0)
      const first = buf.subarray(0, bytesRead).toString('utf8').split(/\r?\n/, 1)[0] ?? ''
      return first === SHEBANG
    } finally {
      await fh.close()
    }
  } catch {
    return false
  }
}

interface ReleaseAsset {
  name?: string
  browser_download_url?: string
}

interface ReleasePayload {
  tag_name?: string
  assets?: ReleaseAsset[]
}

function semverParts(tag: string): number[] | null {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(tag)
  if (!m) return null
  return [Number(m[1]), Number(m[2]), Number(m[3])]
}

function newerTag(a: string, b: string): string {
  const pa = semverParts(a)
  const pb = semverParts(b)
  if (!pa) return b
  if (!pb) return a
  for (let i = 0; i < 3; i += 1) {
    if (pa[i]! !== pb[i]!) return pa[i]! > pb[i]! ? a : b
  }
  return a
}

/**
 * Newest usable cached script under the cache root (no network).
 * Tag directories are compared by semver when possible.
 */
export async function findCachedScript(
  root = cacheRoot(),
): Promise<{ scriptPath: string; tag: string } | null> {
  let names: string[]
  try {
    names = await readdir(root)
  } catch {
    return null
  }
  let best: { scriptPath: string; tag: string } | null = null
  for (const tag of names) {
    const scriptPath = join(root, tag, ASSET_NAME)
    if (!(await isUsableScript(scriptPath))) continue
    if (!best || newerTag(tag, best.tag) === tag) {
      best = { scriptPath, tag }
    }
  }
  return best
}

/** Newest release (by semver) that lists `npu-rep-html.mjs`. */
async function fetchReleaseWithAsset(): Promise<{ tag: string; url: string }> {
  let best: { tag: string; url: string } | null = null
  for (let page = 1; page <= 5; page += 1) {
    const res = await fetch(`${RELEASES_API}?per_page=20&page=${page}`)
    if (!res.ok) {
      throw new Error(`GitCode releases failed: HTTP ${res.status}`)
    }
    const body = (await res.json()) as ReleasePayload[]
    if (!Array.isArray(body) || body.length === 0) break
    for (const release of body) {
      const tag = release.tag_name
      if (!tag) continue
      const asset = (release.assets ?? []).find((a) => a.name === ASSET_NAME)
      if (!asset) continue
      const url = asset.browser_download_url || downloadUrl(tag)
      best = best ? { tag: newerTag(best.tag, tag), url: newerTag(best.tag, tag) === tag ? url : best.url } : { tag, url }
    }
  }
  if (best) return best
  return { tag: FALLBACK_TAG, url: downloadUrl(FALLBACK_TAG) }
}

async function downloadScript(url: string, dest: string): Promise<void> {
  await mkdir(join(dest, '..'), { recursive: true })
  const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`
  try {
    const res = await fetch(url, { redirect: 'follow' })
    if (!res.ok || !res.body) {
      throw new Error(`npu-rep-html download failed: HTTP ${res.status}`)
    }
    await pipeline(Readable.fromWeb(res.body as never), createWriteStream(tmp))
    if (!(await isUsableScript(tmp))) {
      throw new Error('npu-rep-html download failed: invalid shebang or empty file')
    }
    await rename(tmp, dest)
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined)
    throw error
  }
}

/**
 * Resolve the CLI script path. Throws when `NPU_REP_HTML` is set but missing,
 * or when download / cache validation fails.
 */
export async function resolveNpuRepHtmlCli(): Promise<ResolveCliResult> {
  const fromEnv = process.env.NPU_REP_HTML?.trim()
  if (fromEnv) {
    try {
      await access(fromEnv)
    } catch {
      throw new Error(`NPU_REP_HTML is set but not a readable file: ${fromEnv}`)
    }
    if (!(await isUsableScript(fromEnv))) {
      throw new Error(`NPU_REP_HTML is not a usable npu-rep-html.mjs: ${fromEnv}`)
    }
    return { scriptPath: fromEnv, tag: null, source: 'env' }
  }

  const vendor = vendorScriptPath()
  if (await isUsableScript(vendor)) {
    return { scriptPath: vendor, tag: null, source: 'vendor' }
  }

  // Offline-first: any usable cache hit before touching GitCode.
  const cachedHit = await findCachedScript()
  if (cachedHit) {
    return { scriptPath: cachedHit.scriptPath, tag: cachedHit.tag, source: 'cache' }
  }

  const { tag, url } = await fetchReleaseWithAsset()
  const cached = join(cacheRoot(), tag, ASSET_NAME)
  if (await isUsableScript(cached)) {
    return { scriptPath: cached, tag, source: 'cache' }
  }
  await mkdir(join(cacheRoot(), tag), { recursive: true })
  await downloadScript(url, cached)
  return { scriptPath: cached, tag, source: 'download' }
}
