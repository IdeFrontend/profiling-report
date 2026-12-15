import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { PathNotAllowedError } from '../src/shared/pathAllowlist.ts'
import { generateHtmlReport } from '../src/shared/generateHtml.ts'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..')
const fixture = join(repoRoot, 'data/gelu.npu-rep')

test('generateHtmlReport converts through the NPU_REP_HTML pin', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dpr-html-'))
  const fakeCli = join(dir, 'npu-rep-html.mjs')
  await writeFile(
    fakeCli,
    [
      '#!/usr/bin/env node',
      "import { writeFileSync } from 'node:fs'",
      'const args = process.argv.slice(2)',
      "if (!args.includes('--en')) process.exit(2)",
      "const out = args[args.indexOf('-o') + 1]",
      "writeFileSync(out, '<!doctype html><script>window.__NPU_REP_B64__ = \"\"</script>')",
      '',
    ].join('\n'),
  )
  const out = join(dir, 'gelu.html')
  const prev = process.env.NPU_REP_HTML
  process.env.NPU_REP_HTML = fakeCli
  try {
    const result = await generateHtmlReport({
      input: fixture,
      output: out,
      locale: 'en',
    })
    assert.equal(result.htmlPath, out)
    assert.equal(result.source, 'env')
    assert.equal(result.scriptPath, fakeCli)
    const html = await readFile(out, 'utf8')
    assert.match(html, /__NPU_REP_B64__/)
    assert.match(html, /<script/i)
  } finally {
    if (prev === undefined) delete process.env.NPU_REP_HTML
    else process.env.NPU_REP_HTML = prev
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

test('generateHtmlReport spawns a relative NPU_REP_HTML from another cwd', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dpr-html-rel-'))
  const fakeCli = join(dir, 'npu-rep-html.mjs')
  await writeFile(
    fakeCli,
    [
      '#!/usr/bin/env node',
      "import { writeFileSync } from 'node:fs'",
      'const args = process.argv.slice(2)',
      "writeFileSync(args[args.indexOf('-o') + 1], '<!doctype html><script>window.__NPU_REP_B64__ = \"\"</script>')",
      '',
    ].join('\n'),
  )
  const reportDir = await mkdtemp(join(tmpdir(), 'dpr-html-cwd-'))
  const input = join(reportDir, 'report.npu-rep')
  await writeFile(input, 'not-a-real-archive')
  const out = join(reportDir, 'report.html')
  const previous = process.env.NPU_REP_HTML
  // The override is relative to the host process cwd, while the child runs in
  // the report directory; resolution must hand spawn an absolute path.
  process.env.NPU_REP_HTML = relative(process.cwd(), fakeCli)
  try {
    const result = await generateHtmlReport({ input, output: out, locale: 'en', cwd: reportDir })
    assert.equal(result.scriptPath, resolve(fakeCli))
    assert.match(await readFile(out, 'utf8'), /__NPU_REP_B64__/)
  } finally {
    if (previous === undefined) delete process.env.NPU_REP_HTML
    else process.env.NPU_REP_HTML = previous
  }
})
