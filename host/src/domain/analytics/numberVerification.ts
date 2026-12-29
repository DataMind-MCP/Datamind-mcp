/**
 * Cross-check the figures in an LLM summary against the tool data.
 *
 * Prompt instructions ("only use numbers from the data") are not enough on
 * their own, so every figure in the summary is matched against the numbers
 * actually returned by the tools. Unsupported figures are flagged in place
 * (default) or stripped, and listed for logging/evaluation.
 *
 * What counts as a figure: 42, 1,250, 12.5, $980, 87%, 3.2k / 1.5m / 2bn.
 * Ignored: ISO dates and times, 4-digit years (1900-2100), list markers
 * ("1."), and digits inside identifiers (CUST-0013, Q3, v2).
 */

export interface SummaryFigure {
  /** The figure exactly as written, including currency and suffix. */
  readonly text: string;
  readonly start: number;
  readonly end: number;
  /** Numeric value (suffix applied, percent sign not applied: "87%" -> 87). */
  readonly value: number;
  readonly isPercent: boolean;
  /** Half a unit of the last written digit: "12.5k" -> 50. */
  readonly roundingTolerance: number;
}

export interface NumberVerificationOptions {
  /** 'flag' appends " [unverified]" after each unsupported figure; 'strip' replaces it. Default 'flag'. */
  readonly mode?: 'flag' | 'strip';
  /** Accepted relative difference, for rounded figures ("about 12,400"). Default 0.5%. */
  readonly relativeTolerance?: number;
}

export interface NumberVerificationResult {
  /** The summary with unsupported figures flagged or stripped. */
  readonly summary: string;
  readonly checkedFigures: number;
  readonly unsupportedFigures: readonly string[];
  readonly allSupported: boolean;
}

export const UNVERIFIED_FLAG = ' [unverified]';
export const STRIPPED_FIGURE = '[unverified figure]';

// Identifier joiners: '-' and the Unicode hyphens U+2010 / U+2011 (some models
// write "CUST‑0259" with a non-breaking hyphen). En and em dashes are
// punctuation ("–$998.75"), so a figure after them is still checked.
const FIGURE_RE =
  /(?<![\w.,\-\u2010\u2011])([$€£]\s?)?(\d+(?:,\d{3})*(?:\.\d+)?)(\s?%|(?:bn|k|m|b)(?![a-z]))?(?![\w\-\u2010\u2011]|[.,]\d)/gi;
/** Spans that contain digits but are not figures; blanked out before scanning. */
const EXCLUDED_SPANS: readonly RegExp[] = [
  /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?(?![\w-])/gi,
  /\b\d{1,2}:\d{2}(?::\d{2})?\b/g,
  /^(\s*)\d{1,2}[.)](?=\s)/gm,
];
const SUFFIX_MULTIPLIER: Readonly<Record<string, number>> = { k: 1e3, m: 1e6, b: 1e9, bn: 1e9 };

const blank = (text: string, pattern: RegExp): string => text.replace(pattern, (match) => ' '.repeat(match.length));

/** Find every checkable figure in `text`, in order. */
export function extractFigures(text: string): SummaryFigure[] {
  const scannable = EXCLUDED_SPANS.reduce(blank, text);
  const figures: SummaryFigure[] = [];
  for (const match of scannable.matchAll(FIGURE_RE)) {
    const [whole, currency, digits = '', rawSuffix] = match;
    const suffix = rawSuffix?.trim().toLowerCase() ?? '';
    const isPercent = suffix === '%';
    const isYear = !currency && !suffix && /^\d{4}$/.test(digits) && Number(digits) >= 1900 && Number(digits) <= 2100;
    if (isYear) continue;

    const multiplier = SUFFIX_MULTIPLIER[suffix] ?? 1;
    const plain = digits.replace(/,/g, '');
    const decimals = plain.split('.')[1]?.length ?? 0;
    const start = match.index ?? 0;
    figures.push({
      text: text.slice(start, start + whole.length).trimEnd(),
      start,
      end: start + whole.trimEnd().length,
      value: Number(plain) * multiplier,
      isPercent,
      roundingTolerance: 0.5 * 10 ** -decimals * multiplier,
    });
  }
  return figures;
}

/**
 * Every number found in tool outputs: numeric fields, array lengths (row
 * counts) and figures written inside strings (for example thresholds quoted
 * in domain-context text). Bounded, cycle-safe.
 */
export function collectNumericValues(value: unknown, limit = 10_000): number[] {
  const out: number[] = [];
  const seen = new WeakSet<object>();
  const walk = (node: unknown, depth: number): void => {
    if (out.length >= limit || depth > 20) return;
    if (typeof node === 'number') {
      if (Number.isFinite(node)) out.push(node);
      return;
    }
    if (typeof node === 'string') {
      for (const figure of extractFigures(node.slice(0, 4_000))) out.push(figure.value);
      return;
    }
    if (node === null || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    if (Array.isArray(node)) {
      out.push(node.length);
      for (const item of node) walk(item, depth + 1);
      return;
    }
    for (const child of Object.values(node)) walk(child, depth + 1);
  };
  walk(value, 0);
  return out;
}

/**
 * Figures a summary may legitimately DERIVE from one tool result, with fixed
 * and narrow rules (so an invented number does not pass by chance):
 *
 * - rows (arrays of objects), per numeric column: sum, mean, min, max, max - min;
 *   per text/boolean column: how many rows have each value, and that count's
 *   share of the rows (as a ratio and a percentage);
 * - breakdowns (objects whose values are all numbers, e.g. by_status): their
 *   total, each value's share of the total, and the sum and difference of any
 *   two values in the same breakdown.
 *
 * Arbitrary pairs of unrelated numbers are never combined. Call once per tool
 * output: values from different results are not mixed.
 */
export function collectDerivedValues(value: unknown, limit = 5_000): number[] {
  const out: number[] = [];
  const push = (n: number): void => {
    if (Number.isFinite(n) && out.length < limit) out.push(n);
  };
  const share = (part: number, whole: number): void => {
    if (whole > 0) {
      push(part / whole);
      push((100 * part) / whole);
    }
  };
  const seen = new WeakSet<object>();

  const walk = (node: unknown, depth: number): void => {
    if (node === null || typeof node !== 'object' || depth > 20 || seen.has(node) || out.length >= limit) return;
    seen.add(node);

    if (Array.isArray(node)) {
      const rows = node.filter(
        (item): item is Record<string, unknown> => typeof item === 'object' && item !== null && !Array.isArray(item),
      );
      for (const field of new Set(rows.flatMap((row) => Object.keys(row)))) {
        const cells = rows.map((row) => row[field]);
        const numbers = cells.filter((cell): cell is number => typeof cell === 'number' && Number.isFinite(cell));
        if (numbers.length > 0) {
          const sum = numbers.reduce((total, n) => total + n, 0);
          const min = Math.min(...numbers);
          const max = Math.max(...numbers);
          push(sum);
          push(sum / numbers.length);
          push(min);
          push(max);
          push(max - min);
        }
        const counts = new Map<string, number>();
        for (const cell of cells) {
          if (typeof cell === 'string' || typeof cell === 'boolean') counts.set(String(cell), (counts.get(String(cell)) ?? 0) + 1);
        }
        for (const count of counts.values()) {
          push(count);
          share(count, rows.length);
        }
      }
      for (const item of node) walk(item, depth + 1);
      return;
    }

    const children = Object.values(node);
    if (children.length >= 2 && children.every((child) => typeof child === 'number' && Number.isFinite(child))) {
      const parts = children as number[];
      const total = parts.reduce((sum, n) => sum + n, 0);
      push(total);
      for (const [i, a] of parts.entries()) {
        share(a, total);
        for (const b of parts.slice(i + 1)) {
          push(a + b);
          push(Math.abs(a - b));
        }
      }
    }
    for (const child of children) walk(child, depth + 1);
  };

  walk(value, 0);
  return out;
}

function isSupported(figure: SummaryFigure, values: readonly number[], relativeTolerance: number): boolean {
  const tolerance = Math.max(figure.roundingTolerance, relativeTolerance * Math.abs(figure.value));
  return values.some((raw) => {
    const value = Math.abs(raw);
    if (Math.abs(value - figure.value) <= tolerance) return true;
    // "87%" is supported by a probability or ratio of 0.87.
    return figure.isPercent && Math.abs(value * 100 - figure.value) <= tolerance;
  });
}

/**
 * Check every figure in `summary` against `numericValues` (see
 * collectNumericValues). Pure and deterministic.
 */
export function verifySummaryNumbersAgainstData(
  summary: string,
  numericValues: readonly number[],
  options: NumberVerificationOptions = {},
): NumberVerificationResult {
  const mode = options.mode ?? 'flag';
  const relativeTolerance = options.relativeTolerance ?? 0.005;
  const values = numericValues.filter(Number.isFinite);
  const figures = extractFigures(summary);
  const unsupported = figures.filter((figure) => !isSupported(figure, values, relativeTolerance));

  // Rewrite from the end so earlier offsets stay valid.
  let rewritten = summary;
  for (const figure of [...unsupported].reverse()) {
    const replacement = mode === 'strip' ? STRIPPED_FIGURE : `${figure.text}${UNVERIFIED_FLAG}`;
    rewritten = rewritten.slice(0, figure.start) + replacement + rewritten.slice(figure.end);
  }

  return {
    summary: rewritten,
    checkedFigures: figures.length,
    unsupportedFigures: unsupported.map((figure) => figure.text),
    allSupported: unsupported.length === 0,
  };
}
