/**
 * Display formatting for numbers, money, percentages, dates, timestamps and
 * durations. One locale (en-US) and one time zone (UTC, labelled) so every
 * screen and every test shows the same text; the Host's business dates are
 * UTC as-of dates. Missing values render as an em dash, never as 0.
 * DESIGN.md: numbers use tabular figures (the `tabular` utility, applied by
 * the components that render them).
 */
export const MISSING = '—';
const LOCALE = 'en-US';

type Maybe<T> = T | null | undefined;

const isNumber = (value: Maybe<number>): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const integer = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat(LOCALE, {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const compact = new Intl.NumberFormat(LOCALE, { notation: 'compact', maximumFractionDigits: 1 });
const usd = new Intl.NumberFormat(LOCALE, {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
});
const usdCompact = new Intl.NumberFormat(LOCALE, {
  style: 'currency',
  currency: 'USD',
  notation: 'compact',
  maximumFractionDigits: 1,
});

/** 1234 → "1,234"; 1234.567 → "1,234.57". */
export function formatNumber(
  value: Maybe<number>,
  options: { readonly compact?: boolean } = {},
): string {
  if (!isNumber(value)) return MISSING;
  if (options.compact && Math.abs(value) >= 10_000) return compact.format(value);
  return Number.isInteger(value) ? integer.format(value) : decimal.format(value);
}

/** Counts (integers): 1234 → "1,234". */
export function formatCount(value: Maybe<number>): string {
  return isNumber(value) ? integer.format(Math.round(value)) : MISSING;
}

/** USD: 1234.5 → "$1,234.50"; compact 150000 → "$150K". */
export function formatMoney(
  value: Maybe<number>,
  options: { readonly compact?: boolean } = {},
): string {
  if (!isNumber(value)) return MISSING;
  return options.compact && Math.abs(value) >= 10_000
    ? usdCompact.format(value)
    : usd.format(value);
}

/** A share 0..1 as a percentage: 0.1408 → "14.1%" (digits default 1). */
export function formatPercent(value: Maybe<number>, digits = 1): string {
  if (!isNumber(value)) return MISSING;
  return `${(value * 100).toFixed(digits)}%`;
}

/** A probability 0..1 with fixed decimals: 0.2991 → "0.299" (digits default 3). */
export function formatProbability(value: Maybe<number>, digits = 3): string {
  return isNumber(value) ? value.toFixed(digits) : MISSING;
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH = /^(\d{4})-(\d{2})$/;
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;
const monthName = (month: number) => MONTHS.at(month - 1) ?? '';

/** ISO date "2026-12-23" → "23 Dec 2026" (no time zone shift: it is a calendar date). */
export function formatDate(value: Maybe<string>): string {
  const match = value ? DATE.exec(value) : null;
  if (!match) return MISSING;
  const [, y, m, d] = match;
  return `${Number(d)} ${monthName(Number(m))} ${y ?? ''}`;
}

/** ISO month "2026-12" → "Dec 2026"; short → "Dec". */
export function formatMonth(
  value: Maybe<string>,
  options: { readonly short?: boolean } = {},
): string {
  const match = value ? MONTH.exec(value) : null;
  if (!match) return MISSING;
  const [, y, m] = match;
  return options.short ? monthName(Number(m)) : `${monthName(Number(m))} ${y ?? ''}`;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** ISO timestamp → "23 Dec 2026, 14:03 UTC" (seconds optional). Invalid → em dash. */
export function formatTimestamp(
  value: Maybe<string>,
  options: { readonly seconds?: boolean } = {},
): string {
  if (!value) return MISSING;
  const time = Date.parse(value);
  if (Number.isNaN(time)) return MISSING;
  const d = new Date(time);
  const clock = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}${options.seconds ? `:${pad(d.getUTCSeconds())}` : ''}`;
  return `${d.getUTCDate()} ${monthName(d.getUTCMonth() + 1)} ${d.getUTCFullYear()}, ${clock} UTC`;
}

/** Milliseconds → "63 ms", "1.42 s", "2 min 05 s". */
export function formatDuration(ms: Maybe<number>): string {
  if (!isNumber(ms) || ms < 0) return MISSING;
  if (ms < 1_000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1_000).toFixed(2)} s`;
  const seconds = Math.round(ms / 1_000);
  return `${Math.floor(seconds / 60)} min ${pad(seconds % 60)} s`;
}
