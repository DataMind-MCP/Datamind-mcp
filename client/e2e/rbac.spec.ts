import { expect, test } from '@playwright/test';
import { recordConsole } from './helpers';
import { LIVE, recordForeignRequests, signIn, type Role } from './live';

/**
 * P7-02 frontend part: the role x route matrix against the REAL Host (opt-in, like auth.spec.ts).
 * Sidebar entries per role, every route by direct URL (a full page load, so the session is restored from
 * the HttpOnly refresh cookie), the admin-only Settings sections, and that the access token is never
 * stored in the browser. The Host and Python matrix is host/tools/evaluation/rbacMatrix.ts.
 */
test.skip(!LIVE, 'live Host checks are opt-in (E2E_LIVE_HOST=1)');
test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

const COMMON_ENTRIES = [
  'Overview',
  'AI Analytics',
  'Customer Analytics',
  'Churn Prediction',
  'Execution Traces',
  'Query History',
];
/** Sidebar entries per role: Data Sources is ADMIN only. */
const sidebarFor = (role: Role): readonly string[] =>
  role === 'ADMIN'
    ? [...COMMON_ENTRIES, 'Data Sources', 'Settings']
    : [...COMMON_ENTRIES, 'Settings'];
const ROUTES: readonly { path: string; heading: string; adminOnly?: boolean }[] = [
  { path: '/', heading: 'Overview' },
  { path: '/workspace', heading: 'AI Analytics Workspace' },
  { path: '/customers', heading: 'Customer Analytics' },
  { path: '/churn', heading: 'Churn Prediction' },
  { path: '/traces', heading: 'Execution Traces' },
  { path: '/history', heading: 'Query History' },
  { path: '/settings', heading: 'Settings' },
  { path: '/data-sources', heading: 'Data sources', adminOnly: true },
];

for (const role of ['ADMIN', 'DATA_ANALYST', 'VIEWER'] as const) {
  test(`${role}: sidebar, every route by direct URL, Settings sections and token storage`, async ({
    page,
  }) => {
    const consoleErrors = recordConsole(page);
    const foreign = recordForeignRequests(page);
    const failedApi: string[] = [];
    let refresh401 = 0; // a first load without a cookie legitimately gets 401 from the session restore
    page.on('response', (r) => {
      const url = new URL(r.url());
      if (!url.pathname.startsWith('/api/') || r.status() < 400) return;
      if (url.pathname.endsWith('/auth/refresh') && r.status() === 401) refresh401 += 1;
      else failedApi.push(`${r.request().method()} ${url.pathname} ${r.status()}`);
    });
    const accessToken = await signIn(page, role);

    // Sidebar: exactly the entries this role may use.
    const nav = page.getByRole('navigation').first();
    for (const label of sidebarFor(role))
      await expect(nav.getByRole('link', { name: label, exact: true })).toBeVisible();
    if (role !== 'ADMIN')
      await expect(nav.getByRole('link', { name: 'Data Sources', exact: true })).toHaveCount(0);

    // The access token lives in memory only; the refresh cookie is HttpOnly.
    const storage = await page.evaluate(() => ({
      local: JSON.stringify(Object.entries(localStorage)),
      session: JSON.stringify(Object.entries(sessionStorage)),
      cookie: document.cookie,
    }));
    expect(storage.local + storage.session + storage.cookie).not.toContain(accessToken);
    expect(storage.cookie).not.toMatch(/dm_rt/);

    // Every route by direct URL: allowed routes render their screen, the forbidden one the forbidden state.
    for (const route of ROUTES) {
      await page.goto(route.path);
      await page.waitForLoadState('networkidle').catch(() => undefined);
      const forbidden = route.adminOnly === true && role !== 'ADMIN';
      if (forbidden) {
        await expect(page.getByText('Not available for your role')).toBeVisible();
      } else {
        await expect(
          page.getByRole('heading', { level: 1, name: route.heading, exact: true }),
        ).toBeVisible();
        await expect(
          page.getByText(/This could not be loaded|cannot be reached|Something went wrong/),
        ).toHaveCount(0);
      }
    }

    // Settings: administration sections only for ADMIN.
    await page.goto('/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    const adminSections = ['User administration', 'AI providers'];
    for (const title of adminSections) {
      const section = page.getByText(title, { exact: false });
      if (role === 'ADMIN') await expect(section.first()).toBeVisible();
      else await expect(section).toHaveCount(0);
    }
    expect(foreign, 'no request may leave the page origin').toEqual([]);
    expect(failedApi, 'no essential API request may fail').toEqual([]);
    // The browser logs one console line per expected refresh 401; every other console error fails the test.
    const unexpected = consoleErrors.filter((line) => !line.includes('status of 401'));
    const logged401 = consoleErrors.length - unexpected.length;
    expect(logged401, 'only the expected refresh 401 lines').toBeLessThanOrEqual(refresh401);
    expect(unexpected, 'no console errors').toEqual([]);
  });
}
