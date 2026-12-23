import { describe, expect, it } from 'vitest'
import { DICTS, formatMessage, NS } from '../../src/client/i18n.ts'

describe('formatMessage', () => {
  it('returns the template unchanged when no params are supplied', () => {
    expect(formatMessage('plain text')).toBe('plain text')
    expect(formatMessage('{n} bytes')).toBe('{n} bytes')
  })

  it('replaces a known string placeholder', () => {
    expect(formatMessage('{count} bytes', { count: '42' })).toBe('42 bytes')
  })

  it('replaces numeric values with their string form', () => {
    expect(formatMessage('{n} bytes', { n: 1234 })).toBe('1234 bytes')
    expect(formatMessage('{a}/{b}', { a: 1, b: 0 })).toBe('1/0')
  })

  it('leaves unknown placeholders untouched', () => {
    expect(formatMessage('{n} / {missing}', { n: 7 })).toBe('7 / {missing}')
    expect(formatMessage('{n}', { other: 'x' })).toBe('{n}')
  })
})

describe('dictionaries', () => {
  it('exposes the plugin namespace', () => {
    expect(NS).toBe('dsh-profiling-report')
  })

  it('keeps en, zh and ru keys in parity', () => {
    const en = Object.keys(DICTS.en).sort()
    expect(Object.keys(DICTS.zh).sort()).toEqual(en)
    expect(Object.keys(DICTS.ru).sort()).toEqual(en)
  })
})
