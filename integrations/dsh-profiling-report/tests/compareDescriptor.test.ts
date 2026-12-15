import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  COMPARE_DESCRIPTOR_EXTENSION,
  compareDescriptorPath,
  parseCompareDescriptor,
  serializeCompareDescriptor,
} from '../src/shared/compareDescriptor.ts'

test('parses absolute report paths and keeps the operator', () => {
  const descriptor = parseCompareDescriptor(JSON.stringify({
    v: 1,
    current: 'C:/work/data/a.rep',
    baseline: 'C:/work/data/b.rep',
    operator: 'exp_kernel',
  }))
  assert.deepEqual(descriptor, {
    current: 'C:/work/data/a.rep',
    baseline: 'C:/work/data/b.rep',
    operator: 'exp_kernel',
  })
})

test('resolves relative report paths against the descriptor directory', () => {
  const descriptor = parseCompareDescriptor(JSON.stringify({
    current: 'a.rep',
    baseline: 'baselines/b.rep',
  }), 'C:/work/compare/run.npu-rep-compare.json')
  assert.deepEqual(descriptor, {
    current: 'C:/work/compare/a.rep',
    baseline: 'C:/work/compare/baselines/b.rep',
    operator: undefined,
  })
})

test('rejects malformed or incomplete descriptors', () => {
  assert.equal(parseCompareDescriptor('{'), null)
  assert.equal(parseCompareDescriptor(JSON.stringify({ current: 'a.rep' })), null)
  assert.equal(parseCompareDescriptor(JSON.stringify({ current: '', baseline: 'b.rep' })), null)
  assert.equal(parseCompareDescriptor(JSON.stringify(['a', 'b'])), null)
})

test('serializes a versioned descriptor readable by the parser', () => {
  const text = serializeCompareDescriptor({
    current: 'C:/work/a.rep',
    baseline: 'C:/work/b.rep',
    operator: 'matmul',
  })
  assert.match(text, /"v": 1/)
  assert.deepEqual(parseCompareDescriptor(text), {
    current: 'C:/work/a.rep',
    baseline: 'C:/work/b.rep',
    operator: 'matmul',
  })
})

test('descriptor path is hidden, deterministic, and carries the compare suffix', () => {
  const first = compareDescriptorPath('C:/work/data/a.rep', 'C:/work/data/b.rep', 'matmul')
  const second = compareDescriptorPath('C:/work/data/a.rep', 'C:/work/data/b.rep', 'matmul')
  const other = compareDescriptorPath('C:/work/data/a.rep', 'C:/work/data/b.rep', 'relu')
  assert.equal(first, second)
  assert.notEqual(first, other)
  assert.ok(first.includes('/.dsh/compare/'))
  assert.ok(first.endsWith(`.${COMPARE_DESCRIPTOR_EXTENSION}`))
})
