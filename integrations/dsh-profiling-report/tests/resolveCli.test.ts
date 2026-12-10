import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { test } from 'node:test'
import {
  cacheRoot,
  FALLBACK_TAG,
  KNOWN_SHA256,
  listCachedScripts,
  packageRoot,
  resolveCachedScript,
  resolveNpuRepHtmlCli,
  semverParts,
  sha256Hex,
  verifyScriptHash,
  vendorScriptPath,
} from '../src/shared/resolveCli.ts'

test('NPU_REP_HTML pin wins when the file is a usable script', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dpr-cli-'))
  const script = join(dir, 'npu-rep-html.mjs')
  await writeFile(script, '#!/usr/bin/env node\nexport {}\n', 'utf8')
  const prev = process.env.NPU_REP_HTML
  process.env.NPU_REP_HTML = script
  try {
    const resolved = await resolveNpuRepHtmlCli()
    assert.equal(resolved.source, 'env')
    assert.equal(resolved.scriptPath, script)
    assert.equal(resolved.tag, null)
  } finally {
    if (prev === undefined) delete process.env.NPU_REP_HTML
    else process.env.NPU_REP_HTML = prev
  }
})

test('NPU_REP_HTML missing file throws', async () => {
  const prev = process.env.NPU_REP_HTML
  process.env.NPU_REP_HTML = join(tmpdir(), 'no-such-npu-rep-html.mjs')
  try {
    await assert.rejects(() => resolveNpuRepHtmlCli(), /NPU_REP_HTML is set but not a readable file/)
  } finally {
    if (prev === undefined) delete process.env.NPU_REP_HTML
    else process.env.NPU_REP_HTML = prev
  }
})

test('packaged vendor wins when env is unset', async () => {
  const prev = process.env.NPU_REP_HTML
  delete process.env.NPU_REP_HTML
  try {
    const vendor = vendorScriptPath(packageRoot())
    const resolved = await resolveNpuRepHtmlCli()
    assert.equal(resolved.source, 'vendor')
    assert.equal(resolved.scriptPath, vendor)
    assert.equal(resolved.tag, null)
  } finally {
    if (prev !== undefined) process.env.NPU_REP_HTML = prev
  }
})

test('listCachedScripts lists usable semver tags newest first', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dpr-cache-'))
  await mkdir(join(root, '1.5.5'), { recursive: true })
  await mkdir(join(root, '1.6.0'), { recursive: true })
  await mkdir(join(root, '1.4.0'), { recursive: true })
  await writeFile(join(root, '1.5.5', 'npu-rep-html.mjs'), '#!/usr/bin/env node\n', 'utf8')
  await writeFile(join(root, '1.6.0', 'npu-rep-html.mjs'), '#!/usr/bin/env node\n', 'utf8')
  await writeFile(join(root, '1.4.0', 'npu-rep-html.mjs'), 'not-a-shebang\n', 'utf8')
  const hits = await listCachedScripts(root)
  assert.deepEqual(
    hits.map((hit) => hit.tag),
    ['1.6.0', '1.5.5'],
  )
  assert.equal(hits[0]?.scriptPath, join(root, '1.6.0', 'npu-rep-html.mjs'))
  assert.equal(hits[1]?.scriptPath, join(root, '1.5.5', 'npu-rep-html.mjs'))
})

test('listCachedScripts ignores non-semver tag directories', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dpr-cache-'))
  await mkdir(join(root, 'not-a-tag'), { recursive: true })
  await writeFile(join(root, 'not-a-tag', 'npu-rep-html.mjs'), '#!/usr/bin/env node\n', 'utf8')
  assert.deepEqual(await listCachedScripts(root), [])
})

test('sha256Hex matches a known vector', () => {
  assert.equal(
    sha256Hex(Buffer.from('hello')),
    '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
  )
})

test('every pinned tag is strict semver with a sha256 hex digest', () => {
  assert.ok(Object.keys(KNOWN_SHA256).length > 0)
  for (const [tag, hash] of Object.entries(KNOWN_SHA256)) {
    assert.match(tag, /^\d+\.\d+\.\d+$/, `tag ${tag} must be strict MAJOR.MINOR.PATCH`)
    assert.match(hash, /^[0-9a-f]{64}$/)
  }
  assert.match(KNOWN_SHA256[FALLBACK_TAG] ?? '', /^[0-9a-f]{64}$/, 'FALLBACK_TAG must be pinned')
})

test('semverParts accepts only strict release tags', () => {
  assert.deepEqual(semverParts('1.5.5'), [1, 5, 5])
  assert.equal(semverParts('1.5.5-rc1'), null)
  assert.equal(semverParts('v1.5.5'), null)
  assert.equal(semverParts('1.5'), null)
  assert.equal(semverParts('1.5.5/../evil'), null)
})

test('verifyScriptHash accepts a file matching the pin', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dpr-hash-'))
  const file = join(dir, 'npu-rep-html.mjs')
  const content = '#!/usr/bin/env node\nexport {}\n'
  await writeFile(file, content, 'utf8')
  await verifyScriptHash(file, '1.2.3', { '1.2.3': sha256Hex(Buffer.from(content)) })
})

test('verifyScriptHash rejects a download that does not match the pinned hash', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dpr-hash-'))
  const file = join(dir, 'npu-rep-html.mjs')
  await writeFile(file, '#!/usr/bin/env node\ntampered\n', 'utf8')
  await assert.rejects(() => verifyScriptHash(file, '1.5.5'), /checksum mismatch/)
})

test('verifyScriptHash fails closed for unpinned tags and points at NPU_REP_HTML', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dpr-hash-'))
  const file = join(dir, 'npu-rep-html.mjs')
  await writeFile(file, '#!/usr/bin/env node\n', 'utf8')
  await assert.rejects(
    () => verifyScriptHash(file, '9.9.9'),
    (error: unknown) => error instanceof Error
      && /No pinned SHA-256/.test(error.message)
      && error.message.includes('NPU_REP_HTML'),
  )
})

test('cacheRoot uses ~/.cache on non-Windows', async () => {
  const { homedir } = await import('node:os')
  if (process.platform === 'win32') {
    assert.match(cacheRoot(), /npu-rep-html/)
    return
  }
  assert.equal(cacheRoot(), join(homedir(), '.cache', 'npu-rep-html'))
})

test('resolveCachedScript rejects and deletes an unpinned cache entry', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dpr-cache-pin-'))
  const planted = join(root, '9.9.9', 'npu-rep-html.mjs')
  await mkdir(join(root, '9.9.9'), { recursive: true })
  await writeFile(planted, '#!/usr/bin/env node\nconsole.log(1)\n', 'utf8')

  const hit = await resolveCachedScript(root)
  assert.equal(hit, null)
  // The planted entry must be gone, not silently kept for the next run.
  await assert.rejects(() => access(planted))
})

test('resolveCachedScript verifies the sha256 pin on a cache hit', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dpr-cache-pin-'))
  const body = '#!/usr/bin/env node\nexport {}\n'
  const known = { '1.0.0': sha256Hex(new TextEncoder().encode(body)) }
  const pinned = join(root, '1.0.0', 'npu-rep-html.mjs')
  await mkdir(join(root, '1.0.0'), { recursive: true })
  await writeFile(pinned, body, 'utf8')

  const hit = await resolveCachedScript(root, known)
  assert.deepEqual(hit, { scriptPath: pinned, tag: '1.0.0' })

  // Corrupt the cached bytes: the entry must be rejected and deleted.
  await writeFile(pinned, '#!/usr/bin/env node\nconsole.log("tampered")\n', 'utf8')
  assert.equal(await resolveCachedScript(root, known), null)
  await assert.rejects(() => access(pinned))
})

test('resolveCachedScript falls back to an older pinned entry when the newest fails the pin', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dpr-cache-pin-'))
  const body = '#!/usr/bin/env node\nexport {}\n'
  const known = { '1.0.0': sha256Hex(new TextEncoder().encode(body)) }
  const pinned = join(root, '1.0.0', 'npu-rep-html.mjs')
  const planted = join(root, '9.9.9', 'npu-rep-html.mjs')
  await mkdir(join(root, '1.0.0'), { recursive: true })
  await mkdir(join(root, '9.9.9'), { recursive: true })
  await writeFile(pinned, body, 'utf8')
  await writeFile(planted, '#!/usr/bin/env node\nconsole.log("planted")\n', 'utf8')

  // The newer, unpinned entry must not mask the older pinned one.
  const hit = await resolveCachedScript(root, known)
  assert.deepEqual(hit, { scriptPath: pinned, tag: '1.0.0' })
  await assert.rejects(() => access(planted))
  // The valid entry must survive the scan.
  await access(pinned)
})

test('NPU_REP_HTML resolves a relative override against the host cwd', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dpr-cli-rel-'))
  const script = join(dir, 'npu-rep-html.mjs')
  await writeFile(script, '#!/usr/bin/env node\nexport {}\n', 'utf8')
  const previous = process.env.NPU_REP_HTML
  process.env.NPU_REP_HTML = relative(process.cwd(), script)
  try {
    const resolved = await resolveNpuRepHtmlCli()
    assert.equal(resolved.source, 'env')
    // The child is spawned with the report directory as cwd, so an absolute
    // path is what keeps it resolvable.
    assert.equal(resolved.scriptPath, resolve(script))
  } finally {
    if (previous === undefined) delete process.env.NPU_REP_HTML
    else process.env.NPU_REP_HTML = previous
  }
})
