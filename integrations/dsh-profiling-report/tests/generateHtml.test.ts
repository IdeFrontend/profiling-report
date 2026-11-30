import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { PathNotAllowedError } from '../src/shared/pathAllowlist.ts'
import { generateHtmlReport } from '../src/shared/generateHtml.ts'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..')
const fixture = join(repoRoot, 'data/gelu.npu-rep')

test('generateHtmlReport writes interactive HTML for gelu.npu-rep', async (t) => {
  // Needs network the first time unless NPU_REP_HTML / cache is already warm.
  const dir = await mkdtemp(join(tmpdir(), 'dpr-html-'))
  const out = join(dir, 'gelu.html')
  try {
    const result = await generateHtmlReport({
      input: fixture,
      output: out,
      locale: 'en',
    })
    assert.equal(result.htmlPath, out)
    const html = await import('node:fs/promises').then((fs) => fs.readFile(out, 'utf8'))
    assert.match(html, /__NPU_REP_B64__/)
    assert.match(html, /<script/i)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/GitCode|download|ENOTFOUND|ECONN|fetch failed/i.test(message)) {
      t.skip(`network/GitCode unavailable: ${message}`)
      return
    }
    throw error
  }
})

test('generateHtmlReport rejects missing input', async () => {
  await assert.rejects(
    () => generateHtmlReport({ input: join(tmpdir(), 'missing.npu-rep') }),
    /input \.npu-rep not found/,
  )
})

test('generateHtmlReport allowlists output when trustInput is false', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dpr-html-'))
  const fake = join(dir, 'x.npu-rep')
  await writeFile(fake, 'not-a-real-archive')
  await assert.rejects(
    () => generateHtmlReport({
      input: fake,
      output: join(tmpdir(), 'escape.html'),
      trustInput: false,
      roots: [dir],
    }),
    (error: unknown) => error instanceof PathNotAllowedError,
  )
})

test('generateHtmlReport rejects bad locale', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dpr-html-'))
  const fake = join(dir, 'x.npu-rep')
  await writeFile(fake, 'not-a-real-archive')
  await assert.rejects(
    () => generateHtmlReport({ input: fake, locale: 'de' }),
    /locale must be en or zh/,
  )
})
