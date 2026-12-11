import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  PathNotAllowedError,
  isInsideRoot,
  resolveAllowedPath,
  routeRootsFor,
} from '../src/shared/pathAllowlist.ts'

const here = dirname(fileURLToPath(import.meta.url))
const pluginRoot = join(here, '..')

const isPathNotAllowed = (error: unknown): boolean => error instanceof PathNotAllowedError

describe('pathAllowlist', () => {
  it('accepts paths under cwd', async () => {
    const abs = await resolveAllowedPath({
      input: 'vendor/npu-rep-html.mjs',
      cwd: pluginRoot,
    })
    assert.equal(abs, await realpath(join(pluginRoot, 'vendor/npu-rep-html.mjs')))
  })

  it('accepts absolute paths under an extra root', async () => {
    const target = join(pluginRoot, 'package.json')
    const abs = await resolveAllowedPath({
      input: target,
      roots: [pluginRoot],
    })
    assert.equal(abs, await realpath(target))
  })

  it('rejects traversal segments', async () => {
    await assert.rejects(
      () => resolveAllowedPath({ input: '../secret', cwd: pluginRoot }),
      isPathNotAllowed,
    )
  })

  it('rejects absolute paths outside roots', async () => {
    await assert.rejects(
      () => resolveAllowedPath({
        input: '/tmp/outside.npu-rep',
        cwd: pluginRoot,
        roots: [pluginRoot],
      }),
      isPathNotAllowed,
    )
  })

  it('rejects an absolute input outside roots even when its own directory looks like a root', async (t) => {
    const base = await mkdtemp(join(tmpdir(), 'dpr-outside-'))
    t.after(() => rm(base, { recursive: true, force: true }))
    const workspace = join(base, 'workspace')
    await mkdir(workspace)
    const secret = join(base, 'secret.txt')
    await writeFile(secret, 'secret')
    // dirname(secret) is `base`; preview routes must not adopt it as a root.
    await assert.rejects(
      () => resolveAllowedPath({ input: secret, cwd: workspace, roots: [workspace] }),
      isPathNotAllowed,
    )
  })

  it('rejects a symlink inside an allowed root that points outside', async (t) => {
    const base = await mkdtemp(join(tmpdir(), 'dpr-symlink-'))
    t.after(() => rm(base, { recursive: true, force: true }))
    const workspace = join(base, 'workspace')
    const outside = join(base, 'outside')
    await mkdir(workspace)
    await mkdir(outside)
    const secret = join(outside, 'secret.npu-rep')
    await writeFile(secret, 'secret')
    const link = join(workspace, 'linked')
    let input = secret
    try {
      await symlink(secret, `${link}.npu-rep`, 'file')
      input = `${link}.npu-rep`
    } catch {
      // Windows file symlinks need privileges; a directory junction does not.
      try {
        await symlink(outside, link, 'junction')
        input = join(link, 'secret.npu-rep')
      } catch (error) {
        t.skip(`symlinks unavailable: ${error instanceof Error ? error.message : String(error)}`)
        return
      }
    }
    await assert.rejects(
      () => resolveAllowedPath({ input, roots: [workspace] }),
      isPathNotAllowed,
    )
  })

  it('isInsideRoot treats root itself as inside', () => {
    assert.equal(isInsideRoot(pluginRoot, pluginRoot), true)
    assert.equal(isInsideRoot(join(pluginRoot, 'src'), pluginRoot), true)
  })

  it('isInsideRoot accepts dot-prefixed children but not the parent directory', () => {
    assert.equal(isInsideRoot(join(pluginRoot, '..hidden.rep'), pluginRoot), true)
    assert.equal(isInsideRoot(join(pluginRoot, '..foo', 'report.npu-rep'), pluginRoot), true)
    assert.equal(isInsideRoot(dirname(pluginRoot), pluginRoot), false)
    assert.equal(isInsideRoot(join(dirname(pluginRoot), '..'), pluginRoot), false)
  })

  it('accepts dot-prefixed report names inside cwd', async () => {
    const abs = await resolveAllowedPath({ input: '..hidden.rep', cwd: pluginRoot })
    assert.equal(abs, join(await realpath(pluginRoot), '..hidden.rep'))
  })

  it('accepts traversal segments that normalize inside cwd', async () => {
    const abs = await resolveAllowedPath({ input: 'src/../vendor/npu-rep-html.mjs', cwd: pluginRoot })
    assert.equal(abs, await realpath(join(pluginRoot, 'vendor/npu-rep-html.mjs')))
  })

  it('rejects traversal that leaves the root', async () => {
    await assert.rejects(
      () => resolveAllowedPath({ input: 'src/../../secret', cwd: pluginRoot }),
      isPathNotAllowed,
    )
    await assert.rejects(
      () => resolveAllowedPath({ input: '..', cwd: join(pluginRoot, 'src') }),
      isPathNotAllowed,
    )
    await assert.rejects(
      () => resolveAllowedPath({ input: join(pluginRoot, '..'), roots: [pluginRoot] }),
      isPathNotAllowed,
    )
  })

  it('resolves workspace-relative paths under an explicit root', async () => {
    const abs = await resolveAllowedPath({
      input: 'vendor/npu-rep-html.mjs',
      roots: [pluginRoot],
    })
    assert.equal(abs, await realpath(join(pluginRoot, 'vendor/npu-rep-html.mjs')))
  })

  it('requires cwd or roots', async () => {
    await assert.rejects(
      () => resolveAllowedPath({ input: '/abs/only' }),
      isPathNotAllowed,
    )
  })
})

describe('routeRootsFor', () => {
  it('uses env roots plus the workspace and tool roots learned for the session', () => {
    const sessions = new Map([['session-1', {
      cwd: '/learned/workspace',
      extraRoots: new Set(['/data/reports', '/mnt/ci']),
    }]])
    assert.deepEqual(
      routeRootsFor('session-1', ['/env/one', '', ' /env/two '], sessions),
      ['/env/one', '/env/two', '/learned/workspace', '/data/reports', '/mnt/ci'],
    )
  })

  it('keeps learned tool roots even without a recorded workspace', () => {
    const sessions = new Map([['session-1', { cwd: '', extraRoots: new Set(['/data/reports']) }]])
    assert.deepEqual(routeRootsFor('session-1', [], sessions), ['/data/reports'])
  })

  it('ignores sessions without learned roots', () => {
    const sessions = new Map([['session-1', {
      cwd: '/learned/workspace',
      extraRoots: new Set(['/data/reports']),
    }]])
    assert.deepEqual(routeRootsFor('unknown', ['/env/one'], sessions), ['/env/one'])
    assert.deepEqual(routeRootsFor(undefined, [], sessions), [])
  })
})
