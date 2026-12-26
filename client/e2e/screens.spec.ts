import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { recordConsole } from './helpers';
import { HOST_MODE, LIVE, openFromSidebar, recordForeignRequests, signIn, type Role } from './live';

/**
 * Every Stage 4 screen against the REAL Host (no mocks), opt-in like
 * auth.spec.ts. One sign-in per role (the Host allows five per 15 minutes per
 * IP); each role then walks the screens with client-side navigation, so the
 * in-memory session is kept. E2E_HOST_MODE=demo runs the same walk against a
 * Host started with DEMO_FALLBACK_MODE=true and expects the demo labels.
 */
test.skip(!LIVE, 'live Host checks are opt-in (E2E_LIVE_HOST=1)');
test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

const WIDTHS = [375, 768, 1280] as const;

/** axe WCAG 2.2 AA and no horizontal overflow at the three Stage 4 widths. */
async function checkLayouts(page: Page, name: string) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(() => {
      const extra = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      if (extra <= 0) return { extra, offenders: [] as string[] };
      // Deepest elements that stick out on the right (to name the cause in the failure).
      const limit = document.documentElement.clientWidth;
      const offenders = [...document.body.querySelectorAll('*')]
        .filter((el) => el.getBoundingClientRect().right > limit + 1)
        .filter((el) => ![...el.children].some((c) => c.getBoundingClientRect().right > limit + 1))
        .slice(0, 5)
        .map(
          (el) => `${el.tagName.toLowerCase()}.${(el.getAttribute('class') ?? '').slice(0, 60)}`,
        );
      return { extra, offenders };
    });
    expect(overflow, `${name} at ${String(width)} px overflows`).toEqual({
      extra: overflow.extra > 0 ? 0 : overflow.extra,
      offenders: [],
    });
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations, `${name} at ${String(width)} px`).toEqual([]);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
}

async function expectDemoLabel(page: Page) {
  if (HOST_MODE === 'demo') {
    await expect(page.getByRole('note').filter({ hasText: 'Demo data' }).first()).toBeVisible();
  } else {
    await expect(page.getByRole('note').filter({ hasText: 'Demo data' })).toHaveCount(0);
  }
}

async function workspace(page: Page, role: Role) {
  await openFromSidebar(page, 'AI Analytics', 'AI Analytics Workspace');
  const tools = page.getByRole('region', { name: 'Tools for your role' });
  await expect(tools.getByText('get_customer_metrics')).toBeVisible();
  if (role === 'VIEWER') await expect(tools.getByText('predict_churn')).toHaveCount(0);
  else await expect(tools.getByText('predict_churn')).toBeVisible();

  const question = `Which customers have the highest monthly spend? (e2e ${role} ${String(Date.now())})`;
  const query = page.waitForResponse((r) => r.url().endsWith('/api/v1/analytics/query'));
  await page.getByLabel('Your question').fill(question);
  await page.getByLabel('Your question').press('Enter');
  const response = await query;
  expect(response.headers()['content-type']).toContain('text/event-stream');
  const card = page.getByRole('article', { name: 'AI Analyst Response' }).last();
  await expect(card.getByText(/Completed in .* MCP tool call/)).toBeVisible({ timeout: 90_000 });
  await expect(card.getByText('Executive summary')).toBeVisible();
  await expect(
    card.getByRole('list', { name: 'Tool calls' }).getByText('get_customer_metrics').first(),
  ).toBeVisible();
  await expectDemoLabel(page);
  await checkLayouts(page, 'workspace');
  // The answer is linked to its Host session (exact title match in the session list).
  await expect(card.getByRole('link', { name: /View execution trace/ })).toBeVisible({
    timeout: 15_000,
  });
  return { card, question };
}

for (const role of ['ADMIN', 'DATA_ANALYST', 'VIEWER'] as const) {
  test(`${role}: every screen with real Host data (${HOST_MODE} mode)`, async ({ page }) => {
    const logs = recordConsole(page);
    const foreign = recordForeignRequests(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await signIn(page, role);
    await workspace(page, role);
    // Same origin only; no storage; no console output.
    expect(foreign).toEqual([]);
    const storage = await page.evaluate(() => localStorage.length + sessionStorage.length);
    expect(storage).toBe(0);
    expect(logs.filter((line) => !line.includes('Failed to load resource'))).toEqual([]);
  });
}
