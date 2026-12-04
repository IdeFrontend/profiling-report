import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  PathNotAllowedError,
  isInsideRoot,
  resolveAllowedPath,
} from '../src/shared/pathAllowlist.ts'

const here = dirname(fileURLToPath(import.meta.url))
const pluginRoot = join(here, '..')

describe('pathAllowlist', () => {
  it('accepts paths under cwd', () => {
    const abs = resolveAllowedPath({
      input: 'vendor/npu-rep-html.mjs',
      cwd: pluginRoot,
    })
    assert.equal(abs, join(pluginRoot, 'vendor/npu-rep-html.mjs'))
  })

  it('accepts absolute paths under an extra root', () => {
    const target = join(pluginRoot, 'package.json')
    const abs = resolveAllowedPath({
      input: target,
      roots: [pluginRoot],
    })
    assert.equal(abs, target)
  })

  it('rejects traversal segments', () => {
    assert.throws(
      () => resolveAllowedPath({ input: '../secret', cwd: pluginRoot }),
      (error: unknown) => error instanceof PathNotAllowedError,
    )
  })

  it('rejects absolute paths outside roots', () => {
    assert.throws(
      () => resolveAllowedPath({
        input: '/tmp/outside.npu-rep',
        cwd: pluginRoot,
        roots: [pluginRoot],
      }),
      (error: unknown) => error instanceof PathNotAllowedError,
    )
  })

  it('isInsideRoot treats root itself as inside', () => {
    assert.equal(isInsideRoot(pluginRoot, pluginRoot), true)
    assert.equal(isInsideRoot(join(pluginRoot, 'src'), pluginRoot), true)
  })

  it('resolves workspace-relative paths under an explicit root', () => {
    const abs = resolveAllowedPath({
      input: 'vendor/npu-rep-html.mjs',
      roots: [pluginRoot],
    })
    assert.equal(abs, join(pluginRoot, 'vendor/npu-rep-html.mjs'))
  })

  it('requires cwd or roots', () => {
    assert.throws(
      () => resolveAllowedPath({ input: '/abs/only' }),
      (error: unknown) => error instanceof PathNotAllowedError,
    )
  })
})
