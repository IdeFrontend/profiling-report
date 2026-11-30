import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { assetNames, readStaticAsset } from '../src/host/staticAssets.ts'

describe('staticAssets', () => {
  it('lists expected vendored names', () => {
    assert.deepEqual(assetNames().sort(), [
      'sql-wasm.wasm',
      'sudu-worker.js',
      'viewer.css',
      'viewer.js',
    ])
  })

  it('reads viewer.js and viewer.css', async () => {
    const js = await readStaticAsset('viewer.js')
    const css = await readStaticAsset('viewer.css')
    assert.ok(js && js.body.byteLength > 1000)
    assert.ok(css && css.body.byteLength > 100)
    assert.match(js.type, /javascript/)
    assert.match(css.type, /css/)
  })

  it('reads wasm and sudu worker when vendored', async () => {
    const wasm = await readStaticAsset('sql-wasm.wasm')
    const sudu = await readStaticAsset('sudu-worker.js')
    assert.ok(wasm && wasm.body.byteLength > 1000)
    assert.ok(sudu && sudu.body.byteLength > 1000)
  })
})
