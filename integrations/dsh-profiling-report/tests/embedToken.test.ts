import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ensureEmbedToken } from '../src/client/embedToken.ts'

test('ensureEmbedToken mints once and reuses the token across calls', () => {
  let calls = 0
  const mint = (): string => `token-${++calls}`
  const ref: { current: string | undefined } = { current: undefined }

  assert.equal(ensureEmbedToken(ref, mint), 'token-1')
  // Every extra call models a re-render: the mount token must not change.
  assert.equal(ensureEmbedToken(ref, mint), 'token-1')
  assert.equal(ensureEmbedToken(ref, mint), 'token-1')
  assert.equal(calls, 1)
  assert.equal(ref.current, 'token-1')
})

test('ensureEmbedToken keeps an already stored token', () => {
  let calls = 0
  const mint = (): string => `token-${++calls}`
  const ref: { current: string | undefined } = { current: 'preset' }

  assert.equal(ensureEmbedToken(ref, mint), 'preset')
  assert.equal(calls, 0)
})
