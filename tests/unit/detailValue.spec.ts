import { describe, expect, it } from 'vitest';
import { DETAIL_VALUE_MAX_DECIMALS, formatDetailValue } from '../../src/domain/detailValue';

describe('formatDetailValue', () => {
  it('passes non-finite and non-numeric values through untouched', () => {
    expect(DETAIL_VALUE_MAX_DECIMALS).toBe(4);
    expect(formatDetailValue('abc')).toBe('abc');
    expect(formatDetailValue('')).toBe('');
    expect(formatDetailValue('NaN')).toBe('NaN');
    expect(formatDetailValue('Infinity')).toBe('Infinity');
    expect(formatDetailValue('-Infinity')).toBe('-Infinity');
  });

  it('keeps integer strings and short decimal tails unchanged', () => {
    expect(formatDetailValue('2')).toBe('2');
    expect(formatDetailValue('2.0')).toBe('2.0');
    expect(formatDetailValue('0.77')).toBe('0.77');
    expect(formatDetailValue('1616.3750')).toBe('1616.3750');
  });

  it('rounds long tails to at most 4 decimals', () => {
    expect(formatDetailValue('0.9796212499999999')).toBe('0.9796');
    expect(formatDetailValue('1.23456')).toBe('1.2346');
    expect(formatDetailValue('-1.23456')).toBe('-1.2346');
  });

  it('rounds sub-1 long tails when the result stays non-zero', () => {
    expect(formatDetailValue('0.123456')).toBe('0.1235');
    expect(formatDetailValue('0.99999')).toBe('1');
  });

  it('keeps five significant digits for tiny sub-1 magnitudes', () => {
    expect(formatDetailValue('0.000012345')).toBe('0.000012345');
    expect(formatDetailValue('0.00001234567')).toBe('0.000012346');
  });

  it('keeps five significant digits for negative tiny values', () => {
    expect(formatDetailValue('-0.000012345')).toBe('-0.000012345');
  });
});
