import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  cacheRoot,
  findCachedScript,
  packageRoot,
  resolveNpuRepHtmlCli,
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

test('findCachedScript picks newest semver tag without network', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dpr-cache-'))
  await mkdir(join(root, '1.5.5'), { recursive: true })
  await mkdir(join(root, '1.6.0'), { recursive: true })
  await mkdir(join(root, '1.4.0'), { recursive: true })
  await writeFile(join(root, '1.5.5', 'npu-rep-html.mjs'), '#!/usr/bin/env node\n', 'utf8')
  await writeFile(join(root, '1.6.0', 'npu-rep-html.mjs'), '#!/usr/bin/env node\n', 'utf8')
  await writeFile(join(root, '1.4.0', 'npu-rep-html.mjs'), 'not-a-shebang\n', 'utf8')
  const hit = await findCachedScript(root)
  assert.ok(hit)
  assert.equal(hit.tag, '1.6.0')
  assert.equal(hit.scriptPath, join(root, '1.6.0', 'npu-rep-html.mjs'))
})

test('cacheRoot uses ~/.cache on non-Windows', async () => {
  const { homedir } = await import('node:os')
  if (process.platform === 'win32') {
    assert.match(cacheRoot(), /npu-rep-html/)
    return
  }
  assert.equal(cacheRoot(), join(homedir(), '.cache', 'npu-rep-html'))
})
