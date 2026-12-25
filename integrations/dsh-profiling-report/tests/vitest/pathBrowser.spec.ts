import { describe, expect, it } from 'vitest'
import { basename, dirname, isAbsolutePath, join } from '../../src/client/pathBrowser.ts'

describe('isAbsolutePath', () => {
  it('accepts POSIX and Windows drive absolute paths', () => {
    expect(isAbsolutePath('/work/report.npu-rep')).toBe(true)
    expect(isAbsolutePath('  /work/report.npu-rep  ')).toBe(true)
    expect(isAbsolutePath('C:/work/report.npu-rep')).toBe(true)
    expect(isAbsolutePath('C:\\work\\report.npu-rep')).toBe(true)
    expect(isAbsolutePath('d:\\work\\report.npu-rep')).toBe(true)
  })

  it('rejects relative and drive-relative paths', () => {
    expect(isAbsolutePath('report.npu-rep')).toBe(false)
    expect(isAbsolutePath('./report.npu-rep')).toBe(false)
    expect(isAbsolutePath('C:report.npu-rep')).toBe(false)
    expect(isAbsolutePath('')).toBe(false)
  })
})

describe('dirname', () => {
  it('returns POSIX parent directories and roots', () => {
    expect(dirname('/work/data/report.npu-rep')).toBe('/work/data')
    expect(dirname('/report.npu-rep')).toBe('/')
    expect(dirname('work/report.npu-rep')).toBe('work')
    expect(dirname('report.npu-rep')).toBe('.')
  })

  it('normalizes Windows separators', () => {
    expect(dirname('C:\\work\\data\\report.npu-rep')).toBe('C:/work/data')
    expect(dirname('C:/work/report.npu-rep')).toBe('C:/work')
  })
})

describe('basename', () => {
  it('returns the final segment for POSIX and Windows paths', () => {
    expect(basename('/work/data/report.npu-rep')).toBe('report.npu-rep')
    expect(basename('C:\\work\\data\\report.npu-rep')).toBe('report.npu-rep')
    expect(basename('report.npu-rep')).toBe('report.npu-rep')
  })

  it('returns an empty name for a trailing separator', () => {
    expect(basename('/work/data/')).toBe('')
    expect(basename('C:\\work\\')).toBe('')
  })
})

describe('join', () => {
  it('joins POSIX parts with slash and skips empty parts', () => {
    expect(join('/work/data/', 'baselines', '', 'a.rep')).toBe('/work/data/baselines/a.rep')
    expect(join('/work/data', '')).toBe('/work/data')
  })

  it('uses a backslash when the base only uses backslashes', () => {
    expect(join('C:\\work\\data\\', 'baselines', 'a.rep')).toBe('C:\\work\\data\\baselines\\a.rep')
  })

  it('uses a slash when the base mixes separators or ends with a slash', () => {
    expect(join('C:/work\\data/', 'a.rep')).toBe('C:/work\\data/a.rep')
  })
})
