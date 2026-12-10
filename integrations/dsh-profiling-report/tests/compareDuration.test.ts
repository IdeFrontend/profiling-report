import assert from 'node:assert/strict'
import { test } from 'node:test'
import { durationSummaryText } from '../src/client/compareDuration.ts'

test('renders baseline → current with the tone arrow for a decrease', () => {
  assert.equal(
    durationSummaryText({
      current: { taskDurationUs: 4.79 },
      baseline: { taskDurationUs: 50.94 },
      taskDuration: { magnitude: 46.15, tone: 'decrease' },
    }),
    '50.94 µs → 4.79 µs ↓ 46.15 µs',
  )
})

test('renders baseline → current with the tone arrow for an increase', () => {
  assert.equal(
    durationSummaryText({
      current: { taskDurationUs: 50.94 },
      baseline: { taskDurationUs: 4.79 },
      taskDuration: { magnitude: 46.15, tone: 'increase' },
    }),
    '4.79 µs → 50.94 µs ↑ 46.15 µs',
  )
})

test('keeps the magnitude unit when the tone is neutral', () => {
  assert.equal(
    durationSummaryText({
      current: { taskDurationUs: 4.79 },
      baseline: { taskDurationUs: 4.79 },
      taskDuration: { magnitude: 0, tone: 'neutral' },
    }),
    '4.79 µs → 4.79 µs 0.00 µs',
  )
})

test('omits the delta when the summary has none', () => {
  assert.equal(
    durationSummaryText({
      current: { taskDurationUs: 4.79 },
      baseline: { taskDurationUs: 50.94 },
    }),
    '50.94 µs → 4.79 µs',
  )
  assert.equal(
    durationSummaryText({
      current: { taskDurationUs: 4.79 },
      baseline: { taskDurationUs: 50.94 },
      taskDuration: { tone: 'decrease' },
    }),
    '50.94 µs → 4.79 µs',
  )
})

test('requires both durations', () => {
  assert.equal(durationSummaryText(null), undefined)
  assert.equal(durationSummaryText({ current: { taskDurationUs: 4.79 } }), undefined)
  assert.equal(durationSummaryText({ baseline: { taskDurationUs: 50.94 } }), undefined)
})
