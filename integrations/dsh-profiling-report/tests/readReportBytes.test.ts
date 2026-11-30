import assert from 'node:assert/strict'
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
    assert.equal(result.path, fixture)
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
