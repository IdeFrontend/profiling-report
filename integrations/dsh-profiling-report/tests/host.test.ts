import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { apply } from '../src/host/index.ts'
import { BASE64_TOO_LARGE_CODE, MAX_JSON_ENVELOPE_BYTES } from '../src/shared/routes.ts'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..')
const fixture = join(repoRoot, 'data/result.npu-rep')
const BYTES_PATH = '/api/dsh-profiling-report/bytes'

interface TestTool {
  name: string
  execute(args: Record<string, unknown>, exec: unknown): Promise<unknown>
}

interface TestRoute {
  path: string
  fetch(request: Request): Response | Promise<Response>
}

function bootPlugin(): { tools: Map<string, TestTool>; routes: Map<string, TestRoute> } {
  const tools = new Map<string, TestTool>()
  const routes = new Map<string, TestRoute>()
  apply({
    tools: {
      register: (definition: unknown) => {
        const tool = definition as TestTool
        tools.set(tool.name, tool)
      },
    },
    connection: {
      fetch: {
        register: (route: TestRoute) => { routes.set(route.path, route) },
      },
    },
    effect: (effect: () => unknown) => effect(),
  })
  return { tools, routes }
}

function execFor(id: string, cwd: string): unknown {
  return { agent: { session: { header: { id, cwd } } } }
}

async function postBytes(routes: Map<string, TestRoute>, body: Record<string, unknown>): Promise<Response> {
  const route = routes.get(BYTES_PATH)
  assert.ok(route, 'bytes route is registered')
  return route.fetch(new Request('http://host/bytes', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }))
}

async function tempDir(t: { after(fn: () => unknown): void }): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'dpr-host-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('preview /bytes reads an absolute report a tool accepted outside the workspace', async (t) => {
  const base = await tempDir(t)
  const workspace = join(base, 'workspace')
  const reports = join(base, 'reports')
  await mkdir(workspace)
  await mkdir(reports)
  const report = join(reports, 'run.npu-rep')
  await writeFile(report, 'REPORT-BYTES')

  const { tools, routes } = bootPlugin()
  const exec = execFor('session-tool-root', workspace)
  const tool = tools.get('npu_rep_open')
  assert.ok(tool)
  await tool.execute({ path: report }, exec)

  const res = await postBytes(routes, { input: report, sessionId: 'session-tool-root' })
  assert.equal(res.status, 200)
  assert.equal(await res.text(), 'REPORT-BYTES')

  // The learned root is per session: another session still cannot read it.
  const other = await postBytes(routes, { input: report, sessionId: 'session-without-tools' })
  assert.equal(other.status, 403)
})

test('preview /bytes reads a report npu_rep_open resolved through an explicit cwd', async (t) => {
  const base = await tempDir(t)
  const workspace = join(base, 'workspace')
  const elsewhere = join(base, 'elsewhere')
  await mkdir(workspace)
  await mkdir(elsewhere)
  const report = join(elsewhere, 'run.npu-rep')
  await writeFile(report, 'REPORT-BYTES')

  const { tools, routes } = bootPlugin()
  const exec = execFor('session-relative-open', workspace)
  const tool = tools.get('npu_rep_open')
  assert.ok(tool)
  // A relative path plus an explicit cwd outside the session workspace: the
  // tool accepts it, so the preview must be able to read the resolved path.
  const result = await tool.execute({ path: 'run.npu-rep', cwd: elsewhere }, exec) as { path: string }

  const res = await postBytes(routes, { input: result.path, sessionId: 'session-relative-open' })
  assert.equal(res.status, 200)
  assert.equal(await res.text(), 'REPORT-BYTES')

  // The learned root is still per session.
  const other = await postBytes(routes, { input: result.path, sessionId: 'session-without-open' })
  assert.equal(other.status, 403)
})

test('preview /bytes still rejects a path no tool accepted in that session', async (t) => {
  const base = await tempDir(t)
  const workspace = join(base, 'workspace')
  const reports = join(base, 'reports')
  await mkdir(workspace)
  await mkdir(reports)
  const report = join(reports, 'run.npu-rep')
  await writeFile(report, 'REPORT-BYTES')

  const { routes } = bootPlugin()
  const res = await postBytes(routes, { input: report, sessionId: 'session-no-tool-call' })
  assert.equal(res.status, 403)
  const body = await res.json() as { error?: { code?: string } }
  assert.equal(body.error?.code, 'dsh-profiling-report/path-not-allowed')
})

test('preview /bytes reads the descriptor and reports from an absolute compare', async (t) => {
  const base = await tempDir(t)
  const workspace = join(base, 'workspace')
  const reports = join(base, 'reports')
  await mkdir(workspace)
  await mkdir(reports)
  const current = join(reports, 'current.npu-rep')
  const baseline = join(reports, 'baseline.npu-rep')
  await copyFile(fixture, current)
  await copyFile(fixture, baseline)

  const { tools, routes } = bootPlugin()
  const compare = tools.get('npu_rep_compare')
  assert.ok(compare)
  const result = await compare.execute(
    { current, baseline },
    execFor('session-compare-root', workspace),
  ) as { descriptorPath: string; currentPath: string; baselinePath: string }

  for (const filePath of [result.descriptorPath, result.currentPath, result.baselinePath]) {
    const res = await postBytes(routes, { input: filePath, sessionId: 'session-compare-root' })
    assert.equal(res.status, 200, `reads ${filePath}`)
  }
})

test('npu_rep_compare resolves a baseline operator label to its id in the descriptor', async (t) => {
  const base = await tempDir(t)
  const workspace = join(base, 'workspace')
  await mkdir(workspace)
  const current = join(base, 'current.npu-rep')
  const baseline = join(base, 'multi-op.npu-rep')
  await copyFile(fixture, current)
  await copyFile(join(repoRoot, 'data/example.npu.rep'), baseline)

  const { tools } = bootPlugin()
  const compare = tools.get('npu_rep_compare')
  assert.ok(compare)
  const result = await compare.execute(
    { current, baseline, operator: 'add_custom (op2)' },
    execFor('session-compare-operator', workspace),
  ) as {
    descriptorPath: string
    summary: { operator?: string }
  }

  const descriptor = JSON.parse(await readFile(result.descriptorPath, 'utf8')) as {
    operator?: string
  }
  assert.equal(descriptor.operator, 'op2.npu.rep')
  assert.equal(result.summary.operator, 'op2.npu.rep')

  await assert.rejects(
    compare.execute(
      { current, baseline, operator: 'gamma_op' },
      execFor('session-compare-operator', workspace),
    ),
    /unknown baseline operator "gamma_op"/,
  )
})

test('preview /bytes reads reports npu_rep_compare resolved through an explicit cwd', async (t) => {
  const base = await tempDir(t)
  const workspace = join(base, 'workspace')
  const elsewhere = join(base, 'elsewhere')
  await mkdir(workspace)
  await mkdir(elsewhere)
  await copyFile(fixture, join(elsewhere, 'current.npu-rep'))
  await copyFile(fixture, join(elsewhere, 'baseline.npu-rep'))

  const { tools, routes } = bootPlugin()
  const compare = tools.get('npu_rep_compare')
  assert.ok(compare)
  // Relative paths plus an explicit cwd outside the session workspace: the
  // descriptor and both reports must stay readable by the preview route.
  const result = await compare.execute(
    { current: 'current.npu-rep', baseline: 'baseline.npu-rep', cwd: elsewhere },
    execFor('session-relative-compare', workspace),
  ) as { descriptorPath: string; currentPath: string; baselinePath: string }

  for (const filePath of [result.descriptorPath, result.currentPath, result.baselinePath]) {
    const res = await postBytes(routes, { input: filePath, sessionId: 'session-relative-compare' })
    assert.equal(res.status, 200, `reads ${filePath}`)
  }

  // The learned roots are per session: a report-dir root does not leak across.
  const other = await postBytes(routes, {
    input: result.currentPath,
    sessionId: 'session-without-compare',
  })
  assert.equal(other.status, 403)
})

test('npu_rep_html resolves a workspace-relative input against the session cwd', async (t) => {
  const base = await tempDir(t)
  const workspace = join(base, 'workspace')
  await mkdir(workspace)
  const report = join(workspace, 'report.npu-rep')
  await writeFile(report, 'REPORT')
  const stubCli = join(base, 'stub-cli.mjs')
  await writeFile(stubCli, [
    '#!/usr/bin/env node',
    "import { writeFileSync } from 'node:fs'",
    'const args = process.argv.slice(2)',
    "writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify({ input: args[0], cwd: process.cwd() }))",
    '',
  ].join('\n'))

  const previous = process.env.NPU_REP_HTML
  process.env.NPU_REP_HTML = stubCli
  try {
    const { tools } = bootPlugin()
    const htmlTool = tools.get('npu_rep_html')
    assert.ok(htmlTool)
    const result = await htmlTool.execute(
      { input: 'report.npu-rep' },
      execFor('session-html-cwd', workspace),
    ) as { htmlPath: string; inputPath: string }

    assert.equal(result.inputPath, resolve(workspace, 'report.npu-rep'))
    const record = JSON.parse(await readFile(result.htmlPath, 'utf8')) as {
      input: string
      cwd: string
    }
    assert.equal(record.input, result.inputPath)
    assert.equal(record.cwd, resolve(workspace))
  } finally {
    if (previous === undefined) delete process.env.NPU_REP_HTML
    else process.env.NPU_REP_HTML = previous
  }
})

test('preview /bytes refuses a base64 envelope above the JSON cap', async (t) => {
  const base = await tempDir(t)
  const report = join(base, 'big.npu-rep')
  await writeFile(report, Buffer.alloc(MAX_JSON_ENVELOPE_BYTES + 1))
  const previous = process.env.DSH_PROFILING_REPORT_ROOTS
  process.env.DSH_PROFILING_REPORT_ROOTS = base
  try {
    const { routes } = bootPlugin()
    const res = await postBytes(routes, { input: report, format: 'base64' })
    assert.equal(res.status, 413)
    const body = await res.json() as {
      ok?: boolean
      error?: { code?: string; message?: string; size?: number; limit?: number }
    }
    assert.equal(body.ok, false)
    assert.equal(body.error?.code, BASE64_TOO_LARGE_CODE)
    assert.equal(body.error?.size, MAX_JSON_ENVELOPE_BYTES + 1)
    assert.equal(body.error?.limit, MAX_JSON_ENVELOPE_BYTES)
  } finally {
    if (previous === undefined) delete process.env.DSH_PROFILING_REPORT_ROOTS
    else process.env.DSH_PROFILING_REPORT_ROOTS = previous
  }
})

test('preview /bytes serves a report exactly at the base64 cap', async (t) => {
  const base = await tempDir(t)
  const report = join(base, 'cap.npu-rep')
  await writeFile(report, Buffer.alloc(MAX_JSON_ENVELOPE_BYTES))
  const previous = process.env.DSH_PROFILING_REPORT_ROOTS
  process.env.DSH_PROFILING_REPORT_ROOTS = base
  try {
    const { routes } = bootPlugin()
    const res = await postBytes(routes, { input: report, format: 'base64' })
    assert.equal(res.status, 200)
    const body = await res.json() as {
      ok?: boolean
      size?: number
      encoding?: string
      data?: string
    }
    assert.equal(body.ok, true)
    assert.equal(body.size, MAX_JSON_ENVELOPE_BYTES)
    assert.equal(body.encoding, 'base64')
    assert.equal(Buffer.from(body.data ?? '', 'base64').byteLength, MAX_JSON_ENVELOPE_BYTES)
  } finally {
    if (previous === undefined) delete process.env.DSH_PROFILING_REPORT_ROOTS
    else process.env.DSH_PROFILING_REPORT_ROOTS = previous
  }
})
