import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { watchArchives } from '../src/host/watch.ts'

test('retries a failed conversion and publishes again after a restart', { timeout: 5000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'dpr-watch-'))
  const archive = join(root, 'capture.npu-rep')
  await writeFile(archive, 'capture')
  const stop: Array<() => void> = []
  // The production watcher unrefs its timer so it cannot keep a host alive.
  const keepAlive = setTimeout(() => {}, 5000)
  let attempts = 0

  function start() {
    return new Promise<void>((done) => {
      stop.push(watchArchives({
        roots: { list: async () => [root] },
        intervalMs: 10,
        async publish(path) {
          assert.equal(path, archive)
          attempts += 1
          if (attempts === 1) throw new Error('temporary converter failure')
          done()
        },
      }))
    })
  }

  try {
    await start()
    assert.equal(attempts, 2)
    stop[0]?.()
    await start()
    assert.equal(attempts, 3)
  } finally {
    stop.forEach((dispose) => dispose())
    clearTimeout(keepAlive)
    await rm(root, { recursive: true, force: true })
  }
})
