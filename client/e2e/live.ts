import { expect, type Page } from '@playwright/test';

/**
 * Shared helpers for the opt-in live suites (`auth.spec.ts`, `screens.spec.ts`)
 * that run against the REAL Host through `vite preview` and its same-origin
 * `/api` proxy. Passwords come from E2E_*_PASSWORD (never committed or printed).
 */
export const LIVE = process.env.E2E_LIVE_HOST === '1';
/** `live` or `demo`: which Host mode the suite expects (E2E_HOST_MODE, default live). */
export const HOST_MODE: 'live' | 'demo' = process.env.E2E_HOST_MODE === 'demo' ? 'demo' : 'live';

export type Role = 'ADMIN' | 'DATA_ANALYST' | 'VIEWER';

export interface Account {
  readonly email: string;
  readonly password: string | undefined;
  readonly label: string;
}

export function account(role: Role): Account {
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

export const ORIGIN = 'http://localhost:4173';
export const REFRESH_URL = `${ORIGIN}/api/v1/auth/refresh`;

/** Signs in through the form; returns the access token from the login response (test harness only). */
export async function signIn(page: Page, role: Role): Promise<string> {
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

/** Records every request URL that leaves the page origin (must stay empty). */
export function recordForeignRequests(page: Page): string[] {
  const foreign: string[] = [];
  page.on('request', (request) => {
    if (!request.url().startsWith(`${ORIGIN}/`) && !request.url().startsWith('blob:')) {
      foreign.push(request.url());
    }
  });
  return foreign;
}

/** Navigates with the sidebar (client-side, so the in-memory session survives). */
export async function openFromSidebar(page: Page, label: string, heading: string): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Main' })
    .first()
    .getByRole('link', { name: label })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
}
