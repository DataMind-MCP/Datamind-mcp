import { describe, expect, it } from 'vitest';
import {
  MISSING,
  formatCount,
  formatDate,
  formatDuration,
  formatMoney,
  formatMonth,
  formatNumber,
  formatPercent,
  formatProbability,
  formatTimestamp,
} from './format';

describe('number formatting', () => {
  it.each([
    [1234, '1,234'],
    [1234.567, '1,234.57'],
    [0, '0'],
    [-12.5, '-12.5'],
  ])('formatNumber(%s) = %s', (value, expected) => {
    expect(formatNumber(value)).toBe(expected);
  });

  it('compacts only large values', () => {
    expect(formatNumber(2000, { compact: true })).toBe('2,000');
    expect(formatNumber(24_892, { compact: true })).toBe('24.9K');
  });

  it('money, counts, percent and probability', () => {
    expect(formatMoney(1234.5)).toBe('$1,234.50');
    expect(formatMoney(150_000, { compact: true })).toBe('$150K');
    expect(formatCount(1621.4)).toBe('1,621');
    expect(formatPercent(0.1408)).toBe('14.1%');
    expect(formatPercent(0.14, 0)).toBe('14%');
    expect(formatProbability(0.2991)).toBe('0.299');
    expect(formatProbability(0.1808, 4)).toBe('0.1808');
  });

  it.each([null, undefined, Number.NaN, Number.POSITIVE_INFINITY])(
    'renders %s as the missing marker, never as 0',
    (value) => {
      expect(formatNumber(value)).toBe(MISSING);
      expect(formatMoney(value)).toBe(MISSING);
      expect(formatPercent(value)).toBe(MISSING);
      expect(formatProbability(value)).toBe(MISSING);
      expect(formatCount(value)).toBe(MISSING);
    },
  );
});

describe('date and time formatting', () => {
  it('formats calendar dates without a time-zone shift', () => {
    expect(formatDate('2026-12-23')).toBe('23 Dec 2026');
    expect(formatDate('2025-01-01')).toBe('1 Jan 2025');
    expect(formatDate('23/12/2026')).toBe(MISSING);
    expect(formatDate(null)).toBe(MISSING);
  });

  it('formats months', () => {
    expect(formatMonth('2026-12')).toBe('Dec 2026');
    expect(formatMonth('2026-01', { short: true })).toBe('Jan');
    expect(formatMonth('2026')).toBe(MISSING);
  });

  it('formats timestamps in labelled UTC, whatever the offset of the input', () => {
    expect(formatTimestamp('2026-12-22T14:03:00Z')).toBe('22 Dec 2026, 14:03 UTC');
    expect(formatTimestamp('2026-12-22T19:03:07+05:00', { seconds: true })).toBe(
      '22 Dec 2026, 14:03:07 UTC',
    );
    expect(formatTimestamp('not a time')).toBe(MISSING);
  });

  it.each([
    [63, '63 ms'],
    [1420, '1.42 s'],
    [125_000, '2 min 05 s'],
    [-1, MISSING],
  ])('formatDuration(%s) = %s', (ms, expected) => {
    expect(formatDuration(ms)).toBe(expected);
  });
});
