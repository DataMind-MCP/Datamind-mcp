import { describe, expect, it } from 'vitest';
import tokensCss from './tokens.css?raw';

/** Reads `--dm-color-*: #rrggbb` declarations from tokens.css (dark only). */
function colours(): Map<string, string> {
  const map = new Map<string, string>();
  for (const match of tokensCss.matchAll(/--dm-color-([a-z0-9-]+):\s*(#[0-9a-f]{6});/g)) {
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

const palette = colours();
const BACKGROUNDS = ['canvas', 'nav', 'surface', 'surface-raised'];
const RULES: [fg: string, bgs: string[], min: number][] = [
  // Text (WCAG 1.4.3, normal text 4.5:1).
  ['fg', BACKGROUNDS, 4.5],
  ['fg-muted', BACKGROUNDS, 4.5],
  ['primary', BACKGROUNDS, 4.5],
  ['ai-text', [...BACKGROUNDS, 'ai-surface'], 4.5],
  ['on-primary', ['primary-solid', 'primary-solid-hover'], 4.5],
  ...(['success', 'warning', 'danger', 'info'] as const).map((s): [string, string[], number] => [
    s,
    [`${s}-surface`, 'surface', 'canvas'],
    4.5,
  ]),
  // UI components and focus indicators (WCAG 1.4.11, 3:1).
  ['line-strong', BACKGROUNDS, 3],
  ['focus', BACKGROUNDS, 3],
  ['accent', BACKGROUNDS, 3],
  // Chart series against the card they are drawn on (graphical objects, 3:1).
  ...([1, 2, 3, 4, 5] as const).map((n): [string, string[], number] => [
    `chart-${n}`,
    ['surface'],
    3,
  ]),
];

describe('design tokens (dark only)', () => {
  it('uses the DESIGN.md prose palette for the structural colours', () => {
    expect(palette.get('canvas')).toBe('#0b0d12');
    expect(palette.get('nav')).toBe('#111520');
    expect(palette.get('surface')).toBe('#161b26');
    expect(palette.get('line')).toBe('#232a3b');
    expect(palette.get('fg')).toBe('#f3f4f6');
    expect(palette.get('fg-muted')).toBe('#94a3b8');
    expect(palette.get('accent')).toBe('#3b82f6');
    expect(palette.get('ai')).toBe('#8b5cf6');
    expect([1, 2, 3, 4, 5].map((n) => palette.get(`chart-${n}`))).toEqual([
      '#3b82f6',
      '#8b5cf6',
      '#10b981',
      '#f59e0b',
      '#f43f5e',
    ]);
  });

  it('defines one theme only (no light palette, no data-theme switch)', () => {
    expect(tokensCss).not.toMatch(/data-theme|prefers-color-scheme|color-scheme:\s*light/);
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
