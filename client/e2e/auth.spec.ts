import {
  expect,
  test,
  type APIRequestContext,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import type { z } from 'zod';
import { capabilitiesDataSchema, meDataSchema } from '../src/api/schemas/auth';
import {
  adminUserListDataSchema,
  churnOverviewDataSchema,
  customerActivityDataSchema,
  customerDetailDataSchema,
  customerListDataSchema,
  modelMetricsDataSchema,
  overviewDataSchema,
  systemStatusDataSchema,
} from '../src/api/schemas/dashboard';
import { errorEnvelopeSchema, successEnvelope } from '../src/api/schemas/envelope';
import {
  sessionDetailDataSchema,
  sessionListDataSchema,
  sessionTraceDataSchema,
} from '../src/api/schemas/sessions';
import { recordConsole } from './helpers';

/**
 * Live checks against the REAL Host (no mocks), through `vite preview` and its
 * same-origin `/api` proxy (HOST_PROXY_TARGET). Opt-in: set E2E_LIVE_HOST=1 and
 * the seed passwords E2E_ADMIN_PASSWORD, E2E_ANALYST_PASSWORD and
 * E2E_VIEWER_PASSWORD (never committed, never printed). Each role signs in once
 * (three logins; the Host allows five per 15 minutes per IP).
 */
const LIVE = process.env.E2E_LIVE_HOST === '1';
test.skip(!LIVE, 'live Host checks are opt-in (E2E_LIVE_HOST=1)');
test.describe.configure({ mode: 'serial' });

type Role = 'ADMIN' | 'DATA_ANALYST' | 'VIEWER';
interface Account {
  readonly email: string;
  readonly password: string | undefined;
  readonly label: string;
}

function account(role: Role): Account {
  switch (role) {
    case 'ADMIN':
      return {
        email: 'admin@datamind.com',
        password: process.env.E2E_ADMIN_PASSWORD,
        label: 'Admin',
      };
    case 'DATA_ANALYST':
      return {
        email: 'analyst@datamind.com',
        password: process.env.E2E_ANALYST_PASSWORD,
        label: 'Data analyst',
      };
    case 'VIEWER':
      return {
        email: 'viewer@datamind.com',
        password: process.env.E2E_VIEWER_PASSWORD,
        label: 'Viewer',
      };
  }
}

const ORIGIN = 'http://localhost:4173';
const REFRESH_URL = `${ORIGIN}/api/v1/auth/refresh`;

/** Signs in through the form; returns the access token from the login response (test harness only). */
async function signIn(page: Page, role: Role): Promise<string> {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Sign in to your workspace' })).toBeVisible();
  const { email, password } = account(role);
  if (!password) throw new Error(`the E2E password for ${role} is not set`);
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  const loginResponse = page.waitForResponse((r) => r.url().endsWith('/api/v1/auth/login'));
  await page.getByRole('button', { name: /Sign in to Workspace/ }).click();
  const response = await loginResponse;
  expect(response.status()).toBe(200);
  const body = (await response.json()) as { data: { accessToken: string } };
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  return body.data.accessToken;
}

async function expectTokenNotStored(page: Page, token: string) {
  const state = await page.evaluate(() => ({
    cookie: document.cookie,
    url: location.href,
    localLength: localStorage.length,
    sessionLength: sessionStorage.length,
  }));
  // Web storage is empty, so the token cannot be in it.
  expect(state.localLength).toBe(0);
  expect(state.sessionLength).toBe(0);
  for (const place of [state.cookie, state.url]) expect(place).not.toContain(token);
  // The refresh cookie is HttpOnly: invisible to JavaScript.
  expect(state.cookie).not.toContain('dm_rt');
}

async function refreshCookie(context: BrowserContext) {
  return (await context.cookies(REFRESH_URL)).find((c) => c.name === 'dm_rt');
}

async function expectHttpOnlyCookie(context: BrowserContext) {
  const cookie = await refreshCookie(context);
  expect(cookie, 'dm_rt cookie').toBeDefined();
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.path).toBe('/api/v1/auth');
  expect(cookie?.sameSite).toBe('Lax');
  // Scoped to the auth routes only: not sent to data endpoints.
  const dataCookies = await context.cookies(`${ORIGIN}/api/v1/customers`);
  expect(dataCookies.find((c) => c.name === 'dm_rt')).toBeUndefined();
}

async function getJson(request: APIRequestContext, token: string, path: string) {
  const response = await request.get(`${ORIGIN}/api/v1${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return { status: response.status(), body: (await response.json()) as unknown };
}

/** Real Host response parsed with the client's strict schema. */
async function expectValid(
  request: APIRequestContext,
  token: string,
  path: string,
  schema: z.ZodType,
) {
  const { status, body } = await getJson(request, token, path);
  expect(status, path).toBe(200);
  const parsed = successEnvelope(schema).safeParse(body);
  expect(parsed.error?.issues ?? [], path).toEqual([]);
  return parsed.data?.data;
}

async function expectForbidden(request: APIRequestContext, token: string, path: string) {
  const { status, body } = await getJson(request, token, path);
  expect(status, path).toBe(403);
  const parsed = errorEnvelopeSchema.safeParse(body);
  expect(parsed.success).toBe(true);
  expect(parsed.data?.error.code).toBe('FORBIDDEN_ROLE');
}

async function validateContract(request: APIRequestContext, token: string, role: Role) {
  await expectValid(request, token, '/auth/me', meDataSchema);
  await expectValid(request, token, '/analytics/capabilities', capabilitiesDataSchema);
  await expectValid(request, token, '/analytics/overview', overviewDataSchema);
  const list = (await expectValid(
    request,
    token,
    '/customers?pageSize=5',
    customerListDataSchema,
  )) as {
    items: { customerId: string; contactEmail: string }[];
  };
  for (const item of list.items) expect(item.contactEmail).toMatch(/^[^\s@]\*\*\*@/);
  const first = list.items[0]?.customerId;
  if (first) await expectValid(request, token, `/customers/${first}`, customerDetailDataSchema);
  await expectValid(request, token, '/churn/overview', churnOverviewDataSchema);
  await expectValid(request, token, '/churn/model-metrics', modelMetricsDataSchema);
  const sessions = (await expectValid(
    request,
    token,
    '/analytics/sessions',
    sessionListDataSchema,
  )) as {
    items: { id: string }[];
  };
  const session = sessions.items[0]?.id;
  if (session) {
    await expectValid(request, token, `/analytics/sessions/${session}`, sessionDetailDataSchema);
    await expectValid(
      request,
      token,
      `/analytics/sessions/${session}/trace`,
      sessionTraceDataSchema,
    );
  }
  if (role === 'VIEWER') {
    if (first) await expectForbidden(request, token, `/customers/${first}/activity`);
  } else if (first) {
    await expectValid(request, token, `/customers/${first}/activity`, customerActivityDataSchema);
  }
  if (role === 'ADMIN') {
    await expectValid(request, token, '/system/status', systemStatusDataSchema);
    await expectValid(request, token, '/admin/users', adminUserListDataSchema);
  } else {
    await expectForbidden(request, token, '/system/status');
    await expectForbidden(request, token, '/admin/users');
  }
}

function countRefreshes(page: Page): () => number {
  let count = 0;
  page.on('request', (request) => {
    if (request.url() === REFRESH_URL) count += 1;
  });
  return () => count;
}

test('ADMIN: sign-in, memory-only token, HttpOnly cookie, contract, restore, concurrent tabs, sign-out', async ({
  page,
  context,
}) => {
  const logs = recordConsole(page);
  const token = await signIn(page, 'ADMIN');
  await expect(
    page.getByRole('banner').first().getByText(account('ADMIN').label, { exact: true }),
  ).toBeVisible();
  await expectTokenNotStored(page, token);
  await expectHttpOnlyCookie(context);
  await validateContract(page.request, token, 'ADMIN');

  // Reload: the token is gone with the page; one refresh from the HttpOnly cookie restores the session.
  const refreshes = countRefreshes(page);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  expect(refreshes()).toBe(1);

  // Three tabs restore at the same moment: one refresh per tab; the Host's grace window keeps all signed in.
  const tabs = [page, await context.newPage(), await context.newPage()];
  const counters = tabs.slice(1).map(countRefreshes);
  await Promise.all(tabs.slice(1).map((tab) => tab.goto('/churn')));
  for (const tab of tabs.slice(1)) {
    await expect(tab.getByRole('heading', { level: 1, name: 'Churn Prediction' })).toBeVisible();
  }
  for (const counter of counters) expect(counter()).toBe(1);
  for (const tab of tabs.slice(1)) await tab.close();

  // Sign out: the Host revokes the refresh token and clears the cookie.
  const logout = page.waitForResponse((r) => r.url().endsWith('/api/v1/auth/logout'));
  await page.getByRole('button', { name: 'Sign out' }).click();
  expect((await logout).status()).toBe(200);
  await expect(page.getByText('You have signed out.')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/login');
  expect(await refreshCookie(context)).toBeUndefined();
  await page.goto('/customers');
  await expect(page.getByRole('heading', { name: 'Sign in to your workspace' })).toBeVisible();
  expect(logs.filter((line) => !line.includes('Failed to load resource'))).toEqual([]);
});

test('DATA_ANALYST: sign-in, contract and role limits, then a failed refresh lands on Login', async ({
  page,
  context,
}) => {
  const token = await signIn(page, 'DATA_ANALYST');
  await expect(
    page.getByRole('banner').first().getByText(account('DATA_ANALYST').label, { exact: true }),
  ).toBeVisible();
  await expectTokenNotStored(page, token);
  await expectHttpOnlyCookie(context);
  await validateContract(page.request, token, 'DATA_ANALYST');

  // Replace the refresh cookie with an unknown value: the restore fails -> safe signed-out state.
  const cookie = await refreshCookie(context);
  if (!cookie) throw new Error('no dm_rt cookie');
  await context.addCookies([{ ...cookie, value: 'not-a-valid-refresh-token-value' }]);
  await page.goto('/history');
  await expect(page.getByRole('heading', { name: 'Sign in to your workspace' })).toBeVisible();
  expect(new URL(page.url()).search).toBe('?returnTo=%2Fhistory');
  await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
});

test('VIEWER: sign-in, contract and role limits, then replaying a rotated cookie is detected as reuse', async ({
  page,
  context,
}) => {
  const token = await signIn(page, 'VIEWER');
  await expect(
    page.getByRole('banner').first().getByText(account('VIEWER').label, { exact: true }),
  ).toBeVisible();
  await expectTokenNotStored(page, token);
  await expectHttpOnlyCookie(context);
  await validateContract(page.request, token, 'VIEWER');

  const old = await refreshCookie(context);
  if (!old) throw new Error('no dm_rt cookie');
  await page.reload(); // rotates the refresh token
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  expect((await refreshCookie(context))?.value).not.toBe(old.value);
  // Past the 5-second grace window, the rotated token is a replay.
  await page.waitForTimeout(6_000);
  await context.addCookies([old]);
  await page.reload();
  await expect(
    page.getByText(
      'For your security, every session of this account was signed out. Sign in again.',
    ),
  ).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/login');
});
