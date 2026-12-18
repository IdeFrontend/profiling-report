import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hostLocaleOf, subscribeHostLocale, type HostLocaleSource } from '../src/client/hostLocale.ts'

test('hostLocaleOf reads the DSH 0.2.2 getLocale snapshot active locale', () => {
  assert.equal(hostLocaleOf({ getLocale: () => ({ active: 'zh', revision: 1 }) }), 'zh')
  assert.equal(hostLocaleOf({ getLocale: () => ({ active: ' zh-CN ' }) }), 'zh-CN')
})

test('hostLocaleOf falls back to getSnapshot and the legacy locale field', () => {
  assert.equal(
    hostLocaleOf({ getLocale: () => ({ active: '' }), getSnapshot: () => ({ active: 'ru' }) }),
    'ru',
  )
  assert.equal(hostLocaleOf({ getSnapshot: () => ({ active: 'zh' }) }), 'zh')
  assert.equal(hostLocaleOf({ locale: 'zh' }), 'zh')
  assert.equal(hostLocaleOf({ locale: () => ' en ' }), 'en')
  assert.equal(hostLocaleOf({ getLocale: () => undefined, locale: 'en' }), 'en')
  assert.equal(hostLocaleOf({}), undefined)
  assert.equal(hostLocaleOf(undefined), undefined)
})

test('slot locale subscription refreshes when the host locale switches', () => {
  let active = 'en'
  const listeners = new Set<() => void>()
  const locale: HostLocaleSource = {
    getLocale: () => ({ active }),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
  }
  const seen: Array<string | undefined> = []
  const unsubscribe = subscribeHostLocale(locale, (value) => { seen.push(value) })
  active = 'zh'
  for (const listener of listeners) listener()
  active = 'en'
  for (const listener of listeners) listener()
  assert.deepEqual(seen, ['en', 'zh', 'en'])

  unsubscribe()
  active = 'zh'
  for (const listener of listeners) listener()
  assert.deepEqual(seen, ['en', 'zh', 'en'])
})

test('slot locale subscription supports a legacy service without subscribe', () => {
  const seen: Array<string | undefined> = []
  const unsubscribe = subscribeHostLocale({ locale: 'zh' }, (value) => { seen.push(value) })
  assert.deepEqual(seen, ['zh'])
  unsubscribe()
})
