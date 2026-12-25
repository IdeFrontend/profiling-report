import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const pluginRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const script = join(pluginRoot, 'scripts/verify-skill-dropin.mjs')
const USAGE = 'Usage: node scripts/verify-skill-dropin.mjs [--skill <dir>]'

const VALID_SKILL = [
  '---',
  'name: npu-rep-html',
  'description: >',
  '  Test skill.',
  '---',
  '',
  'Use `npu-rep-html.mjs` to convert reports.',
  '',
].join('\n')

function runScript(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd: pluginRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => { stdout += chunk })
    child.stderr.on('data', (chunk: string) => { stderr += chunk })
    child.on('error', reject)
    child.on('close', (code) => resolve({ code: code ?? 1, stdout, stderr }))
  })
}

async function tempSkill(
  t: { after(fn: () => unknown): void },
  body: string,
): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dpr-skill-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await writeFile(join(dir, 'SKILL.md'), body, 'utf8')
  return dir
}

test('verify-skill-dropin passes with the packaged skill by default', async () => {
  const result = await runScript([])
  assert.equal(result.code, 0, result.stderr)
  assert.match(result.stdout, /verify-skill-dropin: ok/)
  assert.equal(result.stderr, '')
})

test('verify-skill-dropin accepts --skill <dir>', async (t) => {
  const dir = await tempSkill(t, VALID_SKILL)
  const result = await runScript(['--skill', dir])
  assert.equal(result.code, 0, result.stderr)
  assert.match(result.stdout, /verify-skill-dropin: ok/)
  assert.equal(result.stderr, '')
})

test('verify-skill-dropin rejects unknown flags with usage', async () => {
  const result = await runScript(['--bogus'])
  assert.equal(result.code, 1)
  assert.match(result.stderr, /unknown flag: --bogus/)
  assert.ok(result.stderr.includes(USAGE))
})

test('verify-skill-dropin rejects --skill without a value with usage', async () => {
  const result = await runScript(['--skill'])
  assert.equal(result.code, 1)
  assert.match(result.stderr, /missing value for --skill/)
  assert.ok(result.stderr.includes(USAGE))
})

test('verify-skill-dropin rejects extra arguments with usage', async (t) => {
  const dir = await tempSkill(t, VALID_SKILL)
  const result = await runScript(['--skill', dir, 'extra'])
  assert.equal(result.code, 1)
  assert.match(result.stderr, /unexpected extra arguments: extra/)
  assert.ok(result.stderr.includes(USAGE))
})

test('verify-skill-dropin fails a skill missing its name', async (t) => {
  const dir = await tempSkill(t, [
    '---',
    'description: >',
    '  Test skill.',
    '---',
    '',
    'Use `npu-rep-html.mjs` to convert reports.',
    '',
  ].join('\n'))
  const result = await runScript(['--skill', dir])
  assert.equal(result.code, 1)
  assert.match(result.stderr, /missing name: npu-rep-html/)
  assert.doesNotMatch(result.stdout, /verify-skill-dropin: ok/)
})

test('verify-skill-dropin fails a skill missing CLI instructions', async (t) => {
  const dir = await tempSkill(t, [
    '---',
    'name: npu-rep-html',
    'description: >',
    '  Test skill.',
    '---',
    '',
    'Run the converter manually.',
    '',
  ].join('\n'))
  const result = await runScript(['--skill', dir])
  assert.equal(result.code, 1)
  assert.match(result.stderr, /missing CLI instructions/)
  assert.doesNotMatch(result.stdout, /verify-skill-dropin: ok/)
})
