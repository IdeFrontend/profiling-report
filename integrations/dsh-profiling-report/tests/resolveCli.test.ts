import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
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
