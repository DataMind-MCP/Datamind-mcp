import { describe, expect, it } from 'vitest';
import tokensCss from './tokens.css?raw';

/** Reads `--dm-color-*: #rrggbb` declarations from one selector block of tokens.css. */
function colours(selectorStart: string): Map<string, string> {
  const start = tokensCss.indexOf(selectorStart);
  if (start < 0) throw new Error(`block not found: ${selectorStart}`);
  const block = tokensCss.slice(start, tokensCss.indexOf('}', start));
  const map = new Map<string, string>();
  for (const match of block.matchAll(/--dm-color-([a-z-]+):\s*(#[0-9a-f]{6});/g)) {
    const [, name, hex] = match;
    if (name !== undefined && hex !== undefined) map.set(name, hex);
  }
  return map;
}

// WCAG 2.x relative luminance and contrast ratio.
function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const BACKGROUNDS = ['canvas', 'surface', 'surface-muted'];
const RULES: [fg: string, bgs: string[], min: number][] = [
  ['fg', BACKGROUNDS, 4.5],
  ['fg-muted', BACKGROUNDS, 4.5],
  ['primary', ['canvas', 'surface'], 4.5],
  ['on-primary', ['primary', 'primary-hover'], 4.5],
  ['line-strong', ['canvas', 'surface'], 3],
  ['focus', BACKGROUNDS, 3],
  ...(['success', 'warning', 'danger', 'info'] as const).map((s): [string, string[], number] => [
    s,
    [`${s}-surface`, 'surface'],
    4.5,
  ]),
];

describe.each([
  ['light', ':root,'],
  ['dark', "[data-theme='dark']"],
])('%s theme tokens', (_theme, selector) => {
  const palette = colours(selector);

  it('defines the same colour tokens as the light theme', () => {
    expect([...palette.keys()].sort()).toEqual([...colours(':root,').keys()].sort());
  });

  const cases = RULES.flatMap(([fg, bgs, min]) => bgs.map((bg) => ({ fg, bg, min })));
  it.each(cases)('$fg on $bg has contrast >= $min', ({ fg, bg, min }) => {
    const a = palette.get(fg);
    const b = palette.get(bg);
    expect(a, fg).toBeDefined();
    expect(b, bg).toBeDefined();
    expect(contrast(a ?? '', b ?? '')).toBeGreaterThanOrEqual(min);
  });
});
