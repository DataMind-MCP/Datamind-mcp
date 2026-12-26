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

  // A short letter tag keeps the question unique per run; a long digit run would be
  // masked by the Host as a card number (unit tests cover matching masked titles).
  const tag = Math.random()
    .toString(36)
    .replace(/[^a-z]/g, '')
    .slice(0, 6);
  const question = `Which customers have the highest monthly spend? (e2e ${role.toLowerCase()} ${tag})`;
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

const fmt = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** Bodies of the Host JSON responses this page received, by path (to compare with what is shown). */
function captureResponses(page: Page): Map<string, unknown> {
  const bodies = new Map<string, unknown>();
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (!url.pathname.startsWith('/api/v1/') || response.status() !== 200) return;
    if (!(response.headers()['content-type'] ?? '').includes('application/json')) return;
    void response
      .json()
      .then((body: unknown) => {
        bodies.set(url.pathname.replace('/api/v1', ''), body);
      })
      .catch(() => undefined);
  });
  return bodies;
}

interface Envelope<T> {
  readonly data: T;
}

async function overview(page: Page, role: Role, bodies: Map<string, unknown>) {
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  const kpis = page.getByRole('region', { name: 'Key figures' });
  await expect(kpis.getByText('Total customers', { exact: true })).toBeVisible();
  await expect.poll(() => bodies.has('/analytics/overview')).toBe(true);
  const data = (
    bodies.get('/analytics/overview') as Envelope<{
      dataMode: string;
      customers: { total: number; active: number; atRisk: number };
      churn: { sourceCounts: { model: number; rule: number } };
    }>
  ).data;
  // The figures on screen are the Host's numbers.
  await expect(kpis.getByText(fmt.format(data.customers.total), { exact: true })).toBeVisible();
  await expect(kpis.getByText(fmt.format(data.customers.active), { exact: true })).toBeVisible();
  await expect(kpis.getByText(fmt.format(data.customers.atRisk), { exact: true })).toBeVisible();
  await expect(
    page.getByText(`${fmt.format(data.churn.sourceCounts.rule)} by Rule_V1`, { exact: false }),
  ).toBeVisible();
  expect(data.dataMode).toBe(HOST_MODE);
  await expect(
    page.getByText(HOST_MODE === 'demo' ? 'Demo data' : 'Live data', { exact: true }).first(),
  ).toBeVisible();
  // Charts are drawn (SVG) from the response.
  await expect(
    page.getByRole('region', { name: 'Revenue' }).locator('svg.recharts-surface'),
  ).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Churn risk distribution' }).locator('svg.recharts-surface'),
  ).toBeVisible();
  const model = page.getByRole('region', { name: 'Churn model' });
  if (HOST_MODE === 'demo') {
    await expect(model.getByText('No churn model is active')).toBeVisible();
  } else {
    await expect(model.getByText('churn-rf-ds-6f4f387c9517-v1')).toBeVisible();
    await expect(model.getByText('Synthetic data')).toBeVisible();
    await expect(model.getByText('0.379')).toBeVisible();
  }
  if (role === 'ADMIN') {
    await expect(
      page.getByRole('region', { name: 'System status' }).getByText('MCP server'),
    ).toBeVisible();
  } else {
    await expect(page.getByRole('region', { name: 'System status' })).toHaveCount(0);
    expect(bodies.has('/system/status')).toBe(false);
  }
  await expectDemoLabel(page);
  await checkLayouts(page, 'overview');
}

/** Session ids created by the earlier roles in this run (to prove owner-only access). */
const othersSessions: string[] = [];

async function historyAndTraces(page: Page, question: string) {
  // From the answer card to its stored trace.
  const card = page.getByRole('article', { name: 'AI Analyst Response' }).last();
  await card.getByRole('link', { name: /View execution trace/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Execution Traces' })).toBeVisible();
  const sessionId = new URL(page.url()).pathname.split('/').at(-1) ?? '';
  expect(sessionId).toMatch(/^[0-9a-f-]{36}$/);
  await expect(page.getByText(question, { exact: true })).toBeVisible();
  const timeline = page.getByRole('list', { name: 'Execution trace timeline' });
  await expect(timeline.getByText('Question accepted')).toBeVisible();
  await expect(timeline.getByText('MCP tool call: get_customer_metrics').first()).toBeVisible();
  await expect(timeline.getByText('Answer sent')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Session summary' })).toContainText('completed');
  await checkLayouts(page, 'traces');

  await openFromSidebar(page, 'Query History', 'Query History');
  const table = page.getByRole('table', { name: 'Your query sessions' });
  const row = table.getByRole('row').filter({ hasText: question });
  await expect(row).toHaveCount(1);
  await expect(row.getByText('Completed')).toBeVisible();
  await checkLayouts(page, 'history');

  // Owner only: a session of another user is "not found" for every role (Host 404).
  for (const other of othersSessions) {
    const detail = page.waitForResponse((r) => r.url().endsWith(`/analytics/sessions/${other}`));
    await page.evaluate((path) => {
      window.history.pushState({}, '', path);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, `/traces/${other}`);
    expect((await detail).status()).toBe(404);
    await expect(page.getByText('Session not found')).toBeVisible();
  }
  othersSessions.push(sessionId);
}

for (const role of ['DATA_ANALYST', 'VIEWER', 'ADMIN'] as const) {
  test(`${role}: every screen with real Host data (${HOST_MODE} mode)`, async ({ page }) => {
    const logs = recordConsole(page);
    const foreign = recordForeignRequests(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    const bodies = captureResponses(page);
    await signIn(page, role);
    await overview(page, role, bodies);
    const { question } = await workspace(page, role);
    await historyAndTraces(page, question);
    // Same origin only; no storage; no console output.
    expect(foreign).toEqual([]);
    const storage = await page.evaluate(() => localStorage.length + sessionStorage.length);
    expect(storage).toBe(0);
    expect(logs.filter((line) => !line.includes('Failed to load resource'))).toEqual([]);
  });
}
