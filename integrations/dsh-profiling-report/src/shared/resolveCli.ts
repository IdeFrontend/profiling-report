/**
 * Resolve `npu-rep-html.mjs`:
 *   NPU_REP_HTML → packaged vendor/ → ~/.cache (or %LOCALAPPDATA%) → GitCode download.
 * `releases/latest` may omit the asset, so we scan release pages when downloading.
 */
import { createHash } from 'node:crypto'
import { createWriteStream, readFileSync } from 'node:fs'
import { access, mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'

const RELEASES_API =
  'https://api.gitcode.com/api/v5/repos/opdevtools/plugin_release/releases'
const ASSET_NAME = 'npu-rep-html.mjs'
const PACKAGE_NAME = 'dsh-profiling-report'
const SHEBANG = '#!/usr/bin/env node'
/** Last-known tag that published the asset when the API list is empty. */
export const FALLBACK_TAG = '1.5.5'

/**
 * SHA-256 of the GitCode release asset per tag. A downloaded script is
 * executed, so an unpinned tag is rejected (fail closed): set `NPU_REP_HTML`
 * to a trusted local copy instead of trusting an unverified download.
 */
export const KNOWN_SHA256: Record<string, string> = {
  '1.5.5': '445393ad818f9412efa8944382c8b8b6402464143469bdd2b2317b32000583fe',
}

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

export function sha256Hex(buffer: Uint8Array): string {
  return createHash('sha256').update(buffer).digest('hex')
}

/**
 * Reject a script whose hash does not match the pin for `tag`, and reject
 * unknown tags outright: an unpinned download is never trusted or executed.
 */
export async function verifyScriptHash(
  path: string,
  tag: string,
  known: Record<string, string> = KNOWN_SHA256,
): Promise<void> {
  const expected = known[tag]
  if (!expected) {
    throw new Error(
      `No pinned SHA-256 for npu-rep-html tag ${tag}; refusing to run an unverified download. ` +
        'Set NPU_REP_HTML to a trusted local npu-rep-html.mjs or pin the tag hash in resolveCli.ts.',
    )
  }
  const actual = sha256Hex(await readFile(path))
  if (actual !== expected) {
    throw new Error(`npu-rep-html ${tag} checksum mismatch: expected ${expected}, got ${actual}`)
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

/**
 * Strict `MAJOR.MINOR.PATCH` release tag. Tags become cache directory names,
 * so anything else (pre-release suffixes, path separators) is rejected.
 */
export function semverParts(tag: string): number[] | null {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(tag)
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
 * Usable cached scripts under the cache root, newest tag first (no network).
 * Only strict semver tag directories are considered.
 */
export async function listCachedScripts(
  root = cacheRoot(),
): Promise<Array<{ scriptPath: string; tag: string }>> {
  let names: string[]
  try {
    names = await readdir(root)
  } catch {
    return []
  }
  const hits: Array<{ scriptPath: string; tag: string }> = []
  for (const tag of names) {
    if (!semverParts(tag)) continue
    const scriptPath = join(root, tag, ASSET_NAME)
    if (!(await isUsableScript(scriptPath))) continue
    hits.push({ scriptPath, tag })
  }
  return hits.sort((a, b) => {
    if (a.tag === b.tag) return 0
    return newerTag(a.tag, b.tag) === a.tag ? -1 : 1
  })
}

/**
 * Newest cache entry whose bytes pass the sha256 pin. Every usable entry is
 * tried newest-first, so a valid older pinned entry still resolves when the
 * newest one is unpinned, planted, or corrupted. An entry that fails the pin
 * is deleted so it never resolves.
 */
export async function resolveCachedScript(
  root = cacheRoot(),
  known: Record<string, string> = KNOWN_SHA256,
): Promise<{ scriptPath: string; tag: string } | null> {
  for (const candidate of await listCachedScripts(root)) {
    try {
      await verifyScriptHash(candidate.scriptPath, candidate.tag, known)
      return candidate
    } catch {
      await rm(join(root, candidate.tag), { recursive: true, force: true }).catch(() => undefined)
    }
  }
  return null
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
      // Tags become cache directory names: strict semver only.
      if (!tag || !semverParts(tag)) continue
      const asset = (release.assets ?? []).find((a) => a.name === ASSET_NAME)
      if (!asset) continue
      const url = asset.browser_download_url || downloadUrl(tag)
      best = best ? { tag: newerTag(best.tag, tag), url: newerTag(best.tag, tag) === tag ? url : best.url } : { tag, url }
    }
  }
  if (best) return best
  return { tag: FALLBACK_TAG, url: downloadUrl(FALLBACK_TAG) }
}

async function downloadScript(url: string, dest: string, tag: string): Promise<void> {
  await mkdir(join(dest, '..'), { recursive: true })
  const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`
  try {
    const res = await fetch(url, { redirect: 'follow' })
    if (!res.ok || !res.body) {
      throw new Error(`npu-rep-html download failed: HTTP ${res.status}`)
    }
    await pipeline(Readable.fromWeb(res.body as never), createWriteStream(tmp))
    await verifyScriptHash(tmp, tag)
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
    // Validate against the process cwd, then hand the child an absolute path:
    // generateHtml runs it with `cwd` set to the report directory, so a
    // relative override would resolve there and fail with ENOENT.
    const scriptPath = resolve(fromEnv)
    try {
      await access(scriptPath)
    } catch {
      throw new Error(`NPU_REP_HTML is set but not a readable file: ${scriptPath}`)
    }
    if (!(await isUsableScript(scriptPath))) {
      throw new Error(`NPU_REP_HTML is not a usable npu-rep-html.mjs: ${scriptPath}`)
    }
    return { scriptPath, tag: null, source: 'env' }
  }

  const vendor = vendorScriptPath()
  if (await isUsableScript(vendor)) {
    return { scriptPath: vendor, tag: null, source: 'vendor' }
  }

  // Offline-first: any usable cache hit before touching GitCode.
  // Cache hits must pass the same sha256 pin as fresh downloads, so a
  // manually planted or corrupted cache entry never executes.
  const cachedHit = await resolveCachedScript()
  if (cachedHit) {
    return { scriptPath: cachedHit.scriptPath, tag: cachedHit.tag, source: 'cache' }
  }

  const { tag, url } = await fetchReleaseWithAsset()
  const cached = join(cacheRoot(), tag, ASSET_NAME)
  if (await isUsableScript(cached)) {
    try {
      await verifyScriptHash(cached, tag)
      return { scriptPath: cached, tag, source: 'cache' }
    } catch {
      await rm(cached, { force: true }).catch(() => undefined)
    }
  }
  await mkdir(join(cacheRoot(), tag), { recursive: true })
  await downloadScript(url, cached, tag)
  return { scriptPath: cached, tag, source: 'download' }
}
