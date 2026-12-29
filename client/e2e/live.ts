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

/** Signs out with the header button and checks the Host revoked the session (login -> logout walk). */
export async function signOut(page: Page): Promise<void> {
  const logout = page.waitForResponse((r) => r.url().endsWith('/api/v1/auth/logout'));
  await page.getByRole('button', { name: 'Sign out' }).click();
  expect((await logout).status()).toBe(200);
  await expect(page.getByText('You have signed out.')).toBeVisible();
  expect(new URL(page.url()).pathname).toBe('/login');
}

export interface FocusStop {
  readonly tag: string;
  readonly name: string;
  readonly outlineStyle: string;
  readonly outlineWidth: number;
  readonly visible: boolean;
}

/** The focused element: its accessible-ish name, its outline and whether it is on screen. */
export async function focusStop(page: Page): Promise<FocusStop | null> {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!(el instanceof HTMLElement) || el === document.body) return null;
    const style = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    const label = el.getAttribute('aria-label') ?? el.textContent;
    return {
      tag: el.tagName.toLowerCase(),
      name: label.replace(/\s+/g, ' ').trim().slice(0, 60),
      outlineStyle: style.outlineStyle,
      outlineWidth: Number.parseFloat(style.outlineWidth),
      visible: box.width > 0 && box.height > 0,
    };
  });
}

/** WCAG 2.4.7: the keyboard focus draws the 2 px focus outline and is on screen. */
export function expectVisibleFocus(
  stop: FocusStop | null,
  where: string,
): asserts stop is FocusStop {
  expect(stop, `${where}: nothing focused`).not.toBeNull();
  if (!stop) throw new Error('unreachable');
  expect(
    { style: stop.outlineStyle !== 'none', width: stop.outlineWidth >= 2, visible: stop.visible },
    `${where}: focus on ${stop.tag} "${stop.name}" is not visible`,
  ).toEqual({ style: true, width: true, visible: true });
}

/**
 * Presses Tab up to `max` times from the current focus; every stop must show
 * the focus outline. Returns the stops (tag and name) in order.
 */
export async function tabThrough(page: Page, max: number, where: string): Promise<FocusStop[]> {
  const stops: FocusStop[] = [];
  for (let i = 0; i < max; i += 1) {
    await page.keyboard.press('Tab');
    const stop = await focusStop(page);
    if (!stop) break;
    expectVisibleFocus(stop, `${where} (Tab ${String(i + 1)})`);
    stops.push(stop);
  }
  return stops;
}

/** Moves focus back to the start of the document (as after a page load). */
export async function resetFocus(page: Page): Promise<void> {
  await page.evaluate(() => {
    // Focusing <body> moves the sequential-navigation start point to the top.
    document.body.setAttribute('tabindex', '-1');
    document.body.focus();
    document.body.removeAttribute('tabindex');
    window.scrollTo(0, 0);
  });
}

/** The id of the focused element (e.g. `main` after a client-side navigation). */
export const focusedId = (page: Page) => page.evaluate(() => document.activeElement?.id ?? '');

/** Navigates with the sidebar (client-side, so the in-memory session survives). */
export async function openFromSidebar(page: Page, label: string, heading: string): Promise<void> {
  await page
    .getByRole('navigation', { name: 'Main' })
    .first()
    .getByRole('link', { name: label })
    .click();
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
}
