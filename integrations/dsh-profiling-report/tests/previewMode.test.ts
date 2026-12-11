import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { DEFAULT_PREVIEW_MODE, resolvePreviewMode } from '../src/shared/previewMode.ts'

describe('previewMode', () => {
  it('defaults to native', () => {
    assert.equal(DEFAULT_PREVIEW_MODE, 'native')
    assert.equal(resolvePreviewMode(null), 'native')
  })

  it('honors explicit override', () => {
    assert.equal(resolvePreviewMode('iframe'), 'iframe')
    assert.equal(resolvePreviewMode('native'), 'native')
  })
})
