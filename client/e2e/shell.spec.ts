import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

/**
 * Shell checks against the production build served by `vite preview` (production
 * CSP). Pages behind the login need a running Host; see e2e/auth.spec.ts.
 */

test('serves the production CSP and security headers', async ({ page }) => {
  const response = await page.goto('/');
  const headers = response?.headers() ?? {};
  const csp = headers['content-security-policy'] ?? '';
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("require-trusted-types-for 'script'");
  expect(csp).toContain("connect-src 'self';");
  expect(csp).not.toContain('unsafe-inline');
  expect(headers['x-content-type-options']).toBe('nosniff');
});

test('is dark only and loads no third-party resource', async ({ page }) => {
  const external: string[] = [];
  page.on('request', (request) => {
    if (!request.url().startsWith('http://localhost:4173/')) external.push(request.url());
  });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const background = await page.evaluate(
    () => getComputedStyle(document.documentElement).backgroundColor,
  );
  expect(background).toBe('rgb(11, 13, 18)');
  expect(external).toEqual([]);
});

test('self-hosts Inter and JetBrains Mono (same-origin woff2 files)', async ({ page }) => {
  const fonts: string[] = [];
  page.on('response', (response) => {
    if (response.url().endsWith('.woff2') && response.ok()) fonts.push(response.url());
  });
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  // The first screen is now Login, which has no monospace text, so the browser
  // would not fetch the mono face on its own: ask for both faces explicitly
  // (still under the production CSP, which only allows font-src 'self').
  await page.evaluate(async () => {
    await document.fonts.load('14px "Inter Variable"');
    await document.fonts.load('13px "JetBrains Mono Variable"');
  });
  const loaded = await page.evaluate(() => ({
    inter: document.fonts.check('14px "Inter Variable"'),
    mono: document.fonts.check('13px "JetBrains Mono Variable"'),
    family: getComputedStyle(document.body).fontFamily,
  }));
  expect(loaded.family.startsWith('"Inter Variable"')).toBe(true);
  expect(loaded.inter).toBe(true);
  expect(loaded.mono).toBe(true);
  expect(fonts.length).toBeGreaterThan(0);
  for (const url of fonts) expect(url.startsWith('http://localhost:4173/assets/')).toBe(true);
});

test('has no axe-core WCAG 2.2 AA violations on the first screen', async ({ page }) => {
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations).toEqual([]);
});
