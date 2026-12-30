import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { apply, type InjectedScope, type LiveSession } from '../src/host/index.ts'
import {
  ASSET_ROUTE,
  BASE64_TOO_LARGE_CODE,
  BYTES_ROUTE,
  HTML_ROUTE,
  MAX_JSON_ENVELOPE_BYTES,
  PUBLISH_ROUTE,
} from '../src/shared/routes.ts'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../../..')
const fixture = join(repoRoot, 'data/result.npu-rep')
const BYTES_PATH = `/${BYTES_ROUTE}`
const HTML_PATH = `/${HTML_ROUTE}`
const ASSET_PATH = `/${ASSET_ROUTE}`

interface TestTool {
  name: string
  execute(args: Record<string, unknown>, exec: unknown): Promise<unknown>
}

interface TestRoute {
  path: string
  fetch(request: Request): Response | Promise<Response>
}

interface BootOptions {
  /** Live sessions the host resolves by id, as `ctx.sessions.get()` does. */
  sessions?: Map<string, LiveSession>
  /** Effective directory overrides, as `ctx.workingDirectory.get()` does. */
  workingDirectories?: Map<string, string>
}

function bootPlugin(options: BootOptions = {}): { tools: Map<string, TestTool>; routes: Map<string, TestRoute> } {
  const tools = new Map<string, TestTool>()
  const routes = new Map<string, TestRoute>()
  const sessions = options.sessions ?? new Map<string, LiveSession>()
  const workingDirectories = options.workingDirectories ?? new Map<string, string>()
  const sessionsService = { get: (id: string) => sessions.get(id) }
  const workingDirectoryService = {
    get: (session: LiveSession) => {
      const id = typeof session.header?.id === 'string' ? session.header.id : ''
      return id ? workingDirectories.get(id) : undefined
    },
  }
  const scope: InjectedScope = {
    sessions: sessionsService,
    workingDirectory: workingDirectoryService,
    inject: (_deps, callback) => callback(scope),
  }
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
    inject: (_deps, callback) => callback(scope),
  })
  return { tools, routes }
}

function execFor(id: string, cwd: string): unknown {
  return { agent: { session: { header: { id, cwd } } } }
}

async function postRoute(
  routes: Map<string, TestRoute>,
  path: string,
  body: Record<string, unknown>,
): Promise<Response> {
  const route = routes.get(path)
  assert.ok(route, `${path} route is registered`)
  return route.fetch(new Request(`http://host${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }))
}

async function postBytes(routes: Map<string, TestRoute>, body: Record<string, unknown>): Promise<Response> {
  return postRoute(routes, BYTES_PATH, body)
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

test('preview /bytes reads a report from the live session working directory', async (t) => {
  const base = await tempDir(t)
  const workspace = join(base, 'workspace')
  const otherWorkspace = join(base, 'other-workspace')
  const reports = join(base, 'reports')
  await mkdir(workspace)
  await mkdir(otherWorkspace)
  await mkdir(reports)
  const inside = join(workspace, 'inside.npu-rep')
  const otherOwn = join(otherWorkspace, 'own.npu-rep')
  const outside = join(reports, 'outside.npu-rep')
  await writeFile(inside, 'INSIDE')
  await writeFile(otherOwn, 'OTHER')
  await writeFile(outside, 'OUTSIDE')

  const { routes } = bootPlugin({
    sessions: new Map([
      ['session-live', { header: { id: 'session-live', cwd: workspace } }],
      ['session-other', { header: { id: 'session-other', cwd: otherWorkspace } }],
    ]),
  })

  // No tool execution and no env roots: the live session workspace is enough.
  const absolute = await postBytes(routes, { input: inside, sessionId: 'session-live' })
  assert.equal(absolute.status, 200)
  assert.equal(await absolute.text(), 'INSIDE')

  // A relative Files path resolves against the same live workspace.
  const relative = await postBytes(routes, { input: 'inside.npu-rep', sessionId: 'session-live' })
  assert.equal(relative.status, 200)

  // A second live session resolves only its own workspace: the request's
  // session id selects one host-resolved directory and does not grant another
  // live session's workspace.
  const otherOwnRead = await postBytes(routes, { input: 'own.npu-rep', sessionId: 'session-other' })
  assert.equal(otherOwnRead.status, 200)
  assert.equal(await otherOwnRead.text(), 'OTHER')
  const otherReadsLive = await postBytes(routes, { input: inside, sessionId: 'session-other' })
  assert.equal(otherReadsLive.status, 403)

  // An id that names no live session adds no roots of its own.
  const unknownSession = await postBytes(routes, { input: inside, sessionId: 'session-unknown' })
  assert.equal(unknownSession.status, 403)

  // A body-supplied cwd/roots still cannot widen the allowlist.
  const forged = await postBytes(routes, {
    input: outside,
    sessionId: 'session-live',
    cwd: reports,
    roots: [reports],
  })
  assert.equal(forged.status, 403)
})

test('preview /bytes prefers the effective live directory over the session header', async (t) => {
  const base = await tempDir(t)
  const original = join(base, 'original')
  const changed = join(base, 'changed')
  const elsewhere = join(base, 'elsewhere')
  await mkdir(original)
  await mkdir(changed)
  await mkdir(elsewhere)
  const report = join(changed, 'run.npu-rep')
  const staleReport = join(original, 'old.npu-rep')
  const acceptedReport = join(elsewhere, 'accepted.npu-rep')
  await writeFile(report, 'REPORT-BYTES')
  await writeFile(staleReport, 'STALE-BYTES')
  await writeFile(acceptedReport, 'ACCEPTED-BYTES')

  const { tools, routes } = bootPlugin({
    sessions: new Map([['session-changed', { header: { id: 'session-changed', cwd: original } }]]),
    workingDirectories: new Map([['session-changed', changed]]),
  })

  // Tools run in the session learn its durable header cwd `original`, which is
  // stale once the live working directory has moved to `changed`.
  const open = tools.get('npu_rep_open')
  assert.ok(open)
  await open.execute({ path: report }, execFor('session-changed', original))
  // Inputs the tools accepted outside the workspace stay readable.
  await open.execute({ path: 'accepted.npu-rep', cwd: elsewhere }, execFor('session-changed', original))

  const res = await postBytes(routes, { input: report, sessionId: 'session-changed' })
  assert.equal(res.status, 200)
  assert.equal(await res.text(), 'REPORT-BYTES')

  const accepted = await postBytes(routes, { input: acceptedReport, sessionId: 'session-changed' })
  assert.equal(accepted.status, 200)
  assert.equal(await accepted.text(), 'ACCEPTED-BYTES')

  // The effective directory replaces the learned durable header cwd instead of
  // leaving it as a second root: a report under the stale header directory is
  // denied even after the tools learned it.
  const stale = await postBytes(routes, { input: staleReport, sessionId: 'session-changed' })
  assert.equal(stale.status, 403)
  const body = await stale.json() as { error?: { code?: string } }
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

test('stage resolves the session path and produces unambiguous operator and label tokens', async (t) => {
  const workspace = await tempDir(t)
  await writeFile(join(workspace, 'My__Report_.npu-rep'), 'REPORT')
  const { tools } = bootPlugin()
  const stage = tools.get('npu_rep_stage')
  assert.ok(stage)
  const result = await stage.execute(
    { input: 'My__Report_.npu-rep', label: '_After__Tune_' },
    execFor('stage-relative', workspace),
  ) as { stagedPath: string; operator: string; label: string }
  assert.equal(result.operator, 'my_report')
  assert.equal(result.label, 'after_tune')
  assert.match(result.stagedPath, /-my_report__after_tune\.npu-rep$/)
  assert.equal(await readFile(result.stagedPath, 'utf8'), 'REPORT')
})

test('publishing resolves relative paths against the host session and requires route roots', async (t) => {
  const workspace = await tempDir(t)
  await writeFile(join(workspace, 'baseline.npu-rep'), 'REPORT')
  const stubCli = join(workspace, 'stub-cli.mjs')
  await writeFile(stubCli, [
    '#!/usr/bin/env node',
    "import { writeFileSync } from 'node:fs'",
    'const args = process.argv.slice(2)',
    "writeFileSync(args[args.indexOf('-o') + 1], args[0])",
  ].join('\n'))
  const previous = process.env.NPU_REP_HTML
  process.env.NPU_REP_HTML = stubCli
  try {
    const { tools, routes } = bootPlugin()
    const publish = tools.get('npu_rep_report')
    assert.ok(publish)
    const exec = execFor('publish-relative', workspace)
    const { reports } = await publish.execute({ baseline: 'baseline.npu-rep' }, exec) as {
      reports: Array<{ id: string; htmlPath: string }>
    }
    assert.equal(reports[0]?.htmlPath, join(workspace, 'baseline.html'))
    const route = `/${PUBLISH_ROUTE}`
    const allowed = await postRoute(routes, route, { baseline: 'baseline.npu-rep', sessionId: 'publish-relative' })
    assert.equal(allowed.status, 200)
    assert.equal((await allowed.json()).reports[0].id, reports[0]?.id)
    const unknown = await postRoute(routes, route, { baseline: 'baseline.npu-rep', sessionId: 'unknown-publish-session' })
    assert.equal(unknown.status, 403)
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

test('html route converts a live-session report through the vendored CLI', async (t) => {
  const base = await tempDir(t)
  const workspace = join(base, 'workspace')
  await mkdir(workspace)
  await copyFile(fixture, join(workspace, 'result.npu-rep'))
  const previous = process.env.NPU_REP_HTML
  delete process.env.NPU_REP_HTML
  try {
    const { routes } = bootPlugin({
      sessions: new Map([
        ['session-html-route', { header: { id: 'session-html-route', cwd: workspace } }],
      ]),
    })
    const res = await postRoute(routes, HTML_PATH, {
      input: 'result.npu-rep',
      output: 'result.html',
      locale: 'en',
      sessionId: 'session-html-route',
    })
    assert.equal(res.status, 200)
    const body = await res.json() as {
      ok?: boolean
      source?: string
      inputPath?: string
      htmlPath?: string
      html?: string
    }
    assert.equal(body.ok, true)
    assert.equal(body.source, 'vendor')
    assert.equal(body.inputPath, resolve(workspace, 'result.npu-rep'))
    assert.equal(body.htmlPath, resolve(workspace, 'result.html'))
    assert.match(body.html ?? '', /__NPU_REP_B64__/)
    assert.match(body.html ?? '', /<script/i)
  } finally {
    if (previous === undefined) delete process.env.NPU_REP_HTML
    else process.env.NPU_REP_HTML = previous
  }
})

test('html route rejects a report outside the session workspace', async (t) => {
  const base = await tempDir(t)
  const workspace = join(base, 'workspace')
  await mkdir(workspace)
  const outside = join(base, 'outside.npu-rep')
  await copyFile(fixture, outside)
  const previous = process.env.NPU_REP_HTML
  delete process.env.NPU_REP_HTML
  try {
    const { routes } = bootPlugin({
      sessions: new Map([
        ['session-html-denied', { header: { id: 'session-html-denied', cwd: workspace } }],
      ]),
    })
    const res = await postRoute(routes, HTML_PATH, {
      input: outside,
      output: join(workspace, 'result.html'),
      locale: 'en',
      sessionId: 'session-html-denied',
    })
    assert.equal(res.status, 403)
    const body = await res.json() as { error?: { code?: string } }
    assert.equal(body.error?.code, 'dsh-profiling-report/path-not-allowed')
  } finally {
    if (previous === undefined) delete process.env.NPU_REP_HTML
    else process.env.NPU_REP_HTML = previous
  }
})

test('asset route serves vendored viewer.js and rejects unknown names', async () => {
  const { routes } = bootPlugin()
  const res = await postRoute(routes, ASSET_PATH, { name: 'viewer.js' })
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type') ?? '', /javascript/)
  assert.equal(res.headers.get('cache-control'), 'no-store')
  assert.equal(res.headers.get('x-npu-rep-asset'), 'viewer.js')
  const expected = await readFile(
    join(repoRoot, 'integrations/dsh-profiling-report/vendor/viewer/viewer.js'),
  )
  assert.ok(Buffer.from(await res.arrayBuffer()).equals(expected))

  const bad = await postRoute(routes, ASSET_PATH, { name: '../package.json' })
  assert.equal(bad.status, 400)
  const body = await bad.json() as { error?: { code?: string } }
  assert.equal(body.error?.code, 'dsh-profiling-report/bad-asset')
})

test('bytes route transports a real report as octet-stream and base64', async (t) => {
  const base = await tempDir(t)
  const workspace = join(base, 'workspace')
  await mkdir(workspace)
  await copyFile(fixture, join(workspace, 'result.npu-rep'))
  const expected = await readFile(fixture)
  const { routes } = bootPlugin({
    sessions: new Map([
      ['session-bytes-real', { header: { id: 'session-bytes-real', cwd: workspace } }],
    ]),
  })

  const binary = await postBytes(routes, {
    input: 'result.npu-rep',
    sessionId: 'session-bytes-real',
  })
  assert.equal(binary.status, 200)
  assert.equal(binary.headers.get('content-type'), 'application/octet-stream')
  assert.equal(binary.headers.get('content-length'), String(expected.byteLength))
  assert.equal(
    binary.headers.get('x-npu-rep-path'),
    encodeURIComponent(resolve(workspace, 'result.npu-rep')),
  )
  assert.equal(binary.headers.get('x-npu-rep-name'), encodeURIComponent('result.npu-rep'))
  assert.ok(Buffer.from(await binary.arrayBuffer()).equals(expected))

  const encoded = await postBytes(routes, {
    input: 'result.npu-rep',
    sessionId: 'session-bytes-real',
    format: 'base64',
  })
  assert.equal(encoded.status, 200)
  const body = await encoded.json() as {
    ok?: boolean
    size?: number
    encoding?: string
    data?: string
  }
  assert.equal(body.ok, true)
  assert.equal(body.size, expected.byteLength)
  assert.equal(body.encoding, 'base64')
  assert.ok(Buffer.from(body.data ?? '', 'base64').equals(expected))
})

test('npu_rep_html converts a real report through the vendored CLI to a temp output', async (t) => {
  const base = await tempDir(t)
  const output = join(base, 'result.html')
  const previous = process.env.NPU_REP_HTML
  delete process.env.NPU_REP_HTML
  try {
    const { tools } = bootPlugin()
    const htmlTool = tools.get('npu_rep_html')
    assert.ok(htmlTool)
    const result = await htmlTool.execute(
      { input: fixture, output, locale: 'en' },
      execFor('session-html-vendor', base),
    ) as { htmlPath: string; inputPath: string; source: string; tag: string }
    assert.equal(result.source, 'vendor')
    assert.equal(result.tag, '')
    assert.equal(result.htmlPath, output)
    assert.equal(result.inputPath, fixture)
    const html = await readFile(output, 'utf8')
    assert.match(html, /__NPU_REP_B64__/)
    assert.match(html, /<script/i)
  } finally {
    if (previous === undefined) delete process.env.NPU_REP_HTML
    else process.env.NPU_REP_HTML = previous
  }
})
