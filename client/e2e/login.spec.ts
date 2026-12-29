import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { recordConsole } from './helpers';
import { expectVisibleFocus, focusStop, LIVE, resetFocus, tabThrough } from './live';

/**
 * Login screen in the production build. Offline there is no Host behind the
 * proxy (the restore refresh fails with a proxy error); with E2E_LIVE_HOST=1
 * the real Host answers it. Signing in against the real Host is covered by
 * e2e/auth.spec.ts.
 */

test('a protected path without a session lands on Login with a safe return path', async ({
  page,
}) => {
  const logs = recordConsole(page);
  await page.goto('/customers');
  await expect(page.getByRole('heading', { name: 'Sign in to your workspace' })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/login');
  expect(new URL(page.url()).search).toBe('?returnTo=%2Fcustomers');
  const unreachable = page.getByRole('status').filter({ hasText: 'could not be reached' });
  if (LIVE) {
    // With the real Host behind the proxy the restore refresh is a plain 401
    // (no cookie): Login shows no connection notice.
    await expect(page.getByRole('button', { name: /Sign in to Workspace/ })).toBeEnabled();
    await expect(unreachable).toHaveCount(0);
  } else {
    await expect(unreachable).toBeVisible();
  }
  const storage = await page.evaluate(() => localStorage.length + sessionStorage.length);
  expect(storage).toBe(0);
  // The proxy error is a 5xx from the dev proxy; the app itself logs nothing.
  expect(logs.filter((line) => !line.includes('Failed to load resource'))).toEqual([]);
});

for (const width of [375, 768, 1024, 1280]) {
  test(`Login fits a ${width} px viewport and has no axe violations`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/login');
    await expect(page.getByRole('button', { name: /Sign in to Workspace/ })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations).toEqual([]);
  });
}

test('the password toggle and client-side validation work without a request', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/auth/login')) requests.push(request.url());
  });
  await page.goto('/login');
  await page.getByLabel('Work email').fill('not-an-email');
  const password = page.getByLabel('Password', { exact: true });
  await password.fill('short');
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: /Sign in to Workspace/ }).click();
  await expect(page.getByText('Enter your work email address.')).toBeVisible();
  expect(requests).toEqual([]);
});

test('Login works by keyboard only, with a visible focus outline on every stop', async ({
  page,
}) => {
  await page.goto('/login');
  await expect(page.getByRole('button', { name: /Sign in to Workspace/ })).toBeVisible();
  await resetFocus(page);
  const stops = await tabThrough(page, 8, 'Login');
  const names = stops.map((s) => s.name);
  // Email, password, the show-password toggle and the submit button, in that order.
  const email = stops.findIndex((s) => s.tag === 'input');
  expect(email).toBeGreaterThanOrEqual(0);
  expect(names.indexOf('Show password')).toBeGreaterThan(email);
  expect(names.findIndex((n) => n.includes('Sign in to Workspace'))).toBeGreaterThan(
    names.indexOf('Show password'),
  );
  // Enter in the form submits it; validation messages are announced without a request.
  await page.getByLabel('Work email').focus();
  expectVisibleFocus(await focusStop(page), 'email field');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Enter your work email address.')).toBeVisible();
});
