import assert from 'node:assert/strict'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { PathNotAllowedError } from '../src/shared/pathAllowlist.ts'
import { ReportTooLargeError, readReportBytes } from '../src/shared/readReportBytes.ts'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = join(here, '../../..')
const fixture = join(repoRoot, 'data/gelu.npu-rep')

describe('readReportBytes', () => {
  it('reads an allowlisted .npu-rep', async () => {
    const result = await readReportBytes({
      input: fixture,
      roots: [repoRoot],
    })
    assert.equal(result.path, await realpath(fixture))
    assert.ok(result.size > 0)
    assert.equal(result.bytes.byteLength, result.size)
  })

  it('rejects paths outside roots', async () => {
    await assert.rejects(
      () => readReportBytes({
        input: '/tmp/nope.npu-rep',
        cwd: repoRoot,
        roots: [repoRoot],
      }),
      (error: unknown) => error instanceof PathNotAllowedError,
    )
  })

  it('rejects symlinks that escape the allowed roots', async (t) => {
    const base = await mkdtemp(join(tmpdir(), 'dpr-read-link-'))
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
      () => readReportBytes({ input, roots: [workspace] }),
      (error: unknown) => error instanceof PathNotAllowedError,
    )
  })

  it('rejects oversized files', async () => {
    await assert.rejects(
      () => readReportBytes({
        input: fixture,
        roots: [repoRoot],
        maxBytes: 1,
      }),
      (error: unknown) => error instanceof ReportTooLargeError,
    )
  })
})
