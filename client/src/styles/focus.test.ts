import { describe, expect, it } from 'vitest';

/**
 * P6-18 regression guard for visible focus (WCAG 2.4.7). In Tailwind 4,
 * `focus:outline-none` sets `--tw-outline-style: none`, which also cancels a
 * `focus-visible:outline-2` on the same element and the global `:focus-visible`
 * outline in index.css. Only the two programmatic focus targets that are not
 * controls may drop the outline: <main> (focused after navigation) and the
 * dialog panel (focused only when it has no control).
 */
const sources = import.meta.glob<string>(['../**/*.tsx', '!../**/*.test.tsx'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

const ALLOWED: ReadonlyMap<string, number> = new Map([
  ['../app/AppShell.tsx', 1],
  ['../components/ui/Dialog.tsx', 1],
]);

describe('visible keyboard focus', () => {
  it('reads the component sources', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(40);
  });

  it('no control removes its focus outline', () => {
    const offenders = Object.entries(sources).flatMap(([file, text]) => {
      const count = text.split('focus:outline-none').length - 1;
      return count > (ALLOWED.get(file) ?? 0) ? [`${file} (${String(count)})`] : [];
    });
    expect(offenders).toEqual([]);
  });

  it('inputs that style their focus draw the 2 px focus-token outline', () => {
    const missing = Object.entries(sources).flatMap(([file, text]) =>
      [...text.matchAll(/className="([^"]*focus:border-accent[^"]*)"/g)]
        .filter(([, classes = '']) => !classes.includes('focus-visible:outline-focus'))
        .map(() => file),
    );
    expect(missing).toEqual([]);
  });
});
