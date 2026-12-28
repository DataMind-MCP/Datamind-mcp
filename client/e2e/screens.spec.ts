import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { recordConsole } from './helpers';
import {
  account,
  HOST_MODE,
  LIVE,
  openFromSidebar,
  recordForeignRequests,
  signIn,
  signOut,
  type Role,
} from './live';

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

// P6-18 adds 1024 px (the sidebar breakpoint) to the Stage 4 widths.
const WIDTHS = [375, 768, 1024, 1280] as const;

/** Full-page screenshot at 1280 px for the side-by-side review against the Stitch screen.png files. */
async function shot(page: Page, role: Role, name: string) {
  if (role !== 'ADMIN') return;
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: `test-results/screens/${HOST_MODE}-${name}.png`, fullPage: true });
}

/** axe WCAG 2.2 AA and no horizontal overflow at every width in WIDTHS. */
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

/** Requirement 9.2: every drawn chart has a "Show data table" alternative with rows. */
async function expectChartTables(page: Page, name: string) {
  // ChartFrame: the section whose own (aria-hidden) chart box holds the SVG.
  const frames = page.locator('section:has(> div[aria-hidden="true"] svg.recharts-surface)');
  const count = await frames.count();
  expect(count, `${name}: charts drawn`).toBeGreaterThan(0);
  for (let i = 0; i < count; i += 1) {
    const frame = frames.nth(i);
    const toggle = frame.getByRole('button', { name: 'Show data table' });
    await expect(toggle, `${name}: chart ${String(i + 1)} has a table alternative`).toHaveCount(1);
    await toggle.click();
    await expect(frame.getByRole('table').first()).toBeVisible();
    expect(await frame.getByRole('table').first().getByRole('row').count()).toBeGreaterThan(1);
    await frame.getByRole('button', { name: 'Hide data table' }).click();
  }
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

  if (HOST_MODE === 'demo') {
    // No question in demo mode: a run would store a session of demo answers in the Host database.
    await expectDemoLabel(page);
    await checkLayouts(page, 'workspace');
    return { question: null };
  }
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
  await shot(page, role, 'workspace');
  return { question };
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
  // Live means a live database connection to the synthetic (D8) dataset: both labels show.
  for (const label of HOST_MODE === 'demo'
    ? ['Demo data']
    : ['Live database connection', 'Synthetic dataset']) {
    await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
  }
  if (HOST_MODE === 'live')
    await expect(page.getByText('Live data', { exact: true })).toHaveCount(0);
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
  await expectChartTables(page, 'overview');
  await checkLayouts(page, 'overview');
  await shot(page, role, 'overview');
}

interface CustomerItem {
  readonly customerId: string;
  readonly companyName: string;
  readonly contactEmail: string;
  readonly churnRiskSource: 'model' | 'rule';
  readonly churnProbability: number | null;
}

async function customers(page: Page, role: Role, bodies: Map<string, unknown>) {
  bodies.delete('/customers');
  await openFromSidebar(page, 'Customer Analytics', 'Customer Analytics');
  await expect.poll(() => bodies.has('/customers')).toBe(true);
  const list = (bodies.get('/customers') as Envelope<{ items: CustomerItem[]; total: number }>)
    .data;
  const table = page.getByRole('table', { name: 'Customers' });
  const first = list.items[0];
  if (!first) throw new Error('the Host returned no customers');
  await expect(table.getByText(first.customerId, { exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Customers pages' })).toContainText(
    `of ${fmt.format(list.total)}`,
  );
  // Emails are masked; each row shows its own churn source.
  expect(await table.textContent()).not.toMatch(/[^\s@*][^\s@*]+@[^\s@]+\.[a-z]+/);
  for (const item of list.items.slice(0, 10)) {
    const row = table.getByRole('row').filter({ hasText: item.customerId });
    if (item.churnRiskSource === 'rule') {
      await expect(row.getByText('Rule_V1 band')).toBeVisible();
      expect(item.churnProbability).toBeNull();
    } else if (role === 'VIEWER') {
      await expect(row.getByText('Hidden for your role')).toBeVisible();
      expect(item.churnProbability).toBeNull();
    } else if (item.churnProbability !== null) {
      await expect(row.getByText(item.churnProbability.toFixed(3), { exact: true })).toBeVisible();
    }
  }
  // Server-side search.
  const needle = first.companyName.split(' ')[0] ?? first.companyName;
  const searched = page.waitForResponse(
    (r) => r.url().includes('/api/v1/customers?') && r.url().includes('search='),
  );
  await page.getByLabel('Search customers').fill(needle);
  expect((await searched).status()).toBe(200);
  await expect(table.getByRole('row').nth(1)).toContainText(needle);
  // Clearing the search shows the first page again (from the query cache, no new request).
  await page.getByLabel('Search customers').fill('');
  await expect(table.getByRole('row')).toHaveCount(list.items.length + 1);
  await expect(table.getByText(first.customerId, { exact: true })).toBeVisible();

  // Detail panel; activity for analysts only.
  await table.getByRole('button').filter({ hasText: first.companyName }).first().click();
  const panel = page.getByRole('complementary', { name: 'Customer detail' });
  await expect(panel.getByRole('heading', { name: first.companyName })).toBeVisible();
  if (role === 'VIEWER') {
    await expect(panel.getByText('Not available for your role')).toBeVisible();
    expect([...bodies.keys()].some((k) => k.endsWith('/activity'))).toBe(false);
  } else {
    await expect(panel.getByRole('heading', { name: 'Recent activity' })).toBeVisible();
    await expect(
      panel.getByRole('list', { name: 'Recent events' }).or(panel.getByText('No activity events')),
    ).toBeVisible();
  }

  // Masked CSV of the displayed page.
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const file = await download;
  const path = await file.path();
  const csv = (await import('node:fs')).readFileSync(path, 'utf-8').replace('\uFEFF', '');
  const lines = csv.trim().split('\r\n');
  expect(lines[0]).toContain('Customer ID,Company,Contact,Email');
  // One CSV line per row on screen (the export never fetches more).
  expect(lines.length - 1).toBe((await table.getByRole('row').count()) - 1);
  expect(lines.length - 1).toBe(list.items.length);
  expect(csv).not.toMatch(/,[^,\s@*][^,\s@*]+@/);
  await checkLayouts(page, 'customers');
  await shot(page, role, 'customers');
}

async function churn(page: Page, role: Role, bodies: Map<string, unknown>) {
  bodies.delete('/churn/overview');
  await openFromSidebar(page, 'Churn Prediction', 'Churn Prediction');
  await expect.poll(() => bodies.has('/churn/overview')).toBe(true);
  const data = (
    bodies.get('/churn/overview') as Envelope<{
      distribution: { low: number; medium: number; high: number };
      sourceCounts: { model: number; rule: number };
      topAtRisk: { customerId: string }[] | null;
    }>
  ).data;
  const bands = page.getByRole('region', { name: 'Risk bands' });
  const total = data.distribution.low + data.distribution.medium + data.distribution.high;
  await expect(bands.getByText(fmt.format(total), { exact: true })).toBeVisible();
  await expect(bands.getByText(fmt.format(data.distribution.high), { exact: true })).toBeVisible();
  const perf = page.getByRole('region', { name: 'Model performance' });
  if (HOST_MODE === 'demo') {
    await expect(perf.getByText('No churn model is active')).toBeVisible();
  } else {
    // Development scoring coverage stays at the 50 stored predictions (no batch is run).
    expect(data.sourceCounts.model).toBe(50);
    for (const value of ['0.379', '0.906', '0.500', '78.95%', '36.59%']) {
      await expect(perf.getByText(value, { exact: true })).toBeVisible();
    }
    await expect(
      perf.getByText(/Holdout set of 240 customers; trained on 958 with 5-fold/),
    ).toBeVisible();
    await expect(perf.getByText(/Evaluated on synthetic data/)).toBeVisible();
    const features = page.getByRole('region', { name: 'Feature importance' });
    await expect(features.getByRole('listitem').first()).toContainText('days_to_renewal');
  }
  await expect(page.getByText(/XGBoost|Retrain Model|Run Churn Scan/)).toHaveCount(0);
  const ranked = page.getByRole('region', { name: 'Customers at highest risk' });
  if (role === 'VIEWER') {
    expect(data.topAtRisk).toBeNull();
    await expect(ranked.getByText('Not available for your role')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Score customers' })).toHaveCount(0);
  } else {
    const top = data.topAtRisk ?? [];
    await expect(
      ranked.getByRole('table', { name: 'Ranked customers' }).getByRole('row'),
    ).toHaveCount(top.length + 1);
    const first = top[0];
    if (first && HOST_MODE === 'live') {
      const panel = page.getByRole('region', { name: 'Score customers' });
      await panel.getByLabel('Customer ids').fill(`${first.customerId}, CUST-999999`);
      const scored = page.waitForResponse((r) => r.url().endsWith('/api/v1/churn/predict'));
      await panel.getByRole('button', { name: 'Score' }).click();
      expect((await scored).status()).toBe(200);
      const table = panel.getByRole('table', { name: 'Predictions' });
      await expect(table.getByText(first.customerId)).toBeVisible();
      await expect(panel.getByText(/Not found or already churned: CUST-999999/)).toBeVisible();
    }
  }
  await expectDemoLabel(page);
  await expectChartTables(page, 'churn');
  await checkLayouts(page, 'churn');
  await shot(page, role, 'churn');
}

async function settings(page: Page, role: Role, bodies: Map<string, unknown>) {
  await openFromSidebar(page, 'Settings', 'Settings');
  await expect(
    page.getByRole('region', { name: 'Your account' }).getByText(account(role).email),
  ).toBeVisible();
  const caps = page.getByRole('region', { name: 'Analytics configuration' });
  await expect(caps.getByText('local-rule')).toBeVisible();
  await expect(
    page.getByText(/Save Changes|Notification Preferences|Claude 3\.5|SOC2/),
  ).toHaveCount(0);
  if (role !== 'ADMIN') {
    await expect(page.getByRole('region', { name: 'User administration' })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'AI providers' })).toHaveCount(0);
    expect([...bodies.keys()].some((k) => k.startsWith('/admin') || k === '/system/status')).toBe(
      false,
    );
    await checkLayouts(page, 'settings');
    return;
  }
  const status = page.getByRole('region', { name: 'Service connectivity' });
  await expect(status.getByText('MCP server')).toBeVisible();
  const card = page.getByRole('region', { name: 'User administration' });
  const row = (email: string) => card.getByRole('row').filter({ hasText: email });
  await expect(row(account('ADMIN').email).getByText('Your own account')).toBeVisible();
  await expect(row(account('ADMIN').email).getByRole('button')).toHaveCount(0);
  await expect(card.getByText(/User changes are not yet stored in the audit table/)).toBeVisible();
  // AI providers (REST 1.1.0): opening the screen reads the list only, never a provider.
  const providers = page.getByRole('region', { name: 'AI providers' });
  await expect(providers.getByRole('region', { name: 'Active provider' })).toBeVisible();
  await expect.poll(() => bodies.has('/admin/ai-providers')).toBe(true);
  expect(
    [...bodies.keys()].filter((k) => k.startsWith('/admin/ai-providers/')),
    'no provider call on open',
  ).toEqual([]);
  await checkLayouts(page, 'settings');
  await shot(page, role, 'settings');
  if (HOST_MODE === 'demo') return;

  // Create: an existing email is refused by the Host (409); nothing is written.
  await card.getByRole('button', { name: 'Create user' }).click();
  const dialog = page.getByRole('dialog', { name: 'Create user' });
  await dialog.getByLabel('Email').fill(account('VIEWER').email);
  await dialog.getByLabel('Initial password', { exact: true }).fill('not-used-pass-1');
  const created = page.waitForResponse(
    (r) => r.url().endsWith('/api/v1/admin/users') && r.request().method() === 'POST',
  );
  await dialog.getByRole('button', { name: 'Create user' }).click();
  expect((await created).status()).toBe(409);
  await expect(dialog.getByRole('alert')).toHaveText('A user with this email already exists.');
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // Reversible changes on the VIEWER seed account: role there and back, deactivate and reactivate.
  const viewer = account('VIEWER').email;
  for (const target of ['DATA_ANALYST', 'VIEWER'] as const) {
    await row(viewer)
      .getByRole('button', { name: /Change role/ })
      .click();
    const roleDialog = page.getByRole('alertdialog');
    await roleDialog.getByLabel('New role').selectOption(target);
    const changed = page.waitForResponse((r) => r.url().endsWith('/role'));
    await roleDialog.getByRole('button', { name: 'Change role' }).click();
    expect((await changed).status()).toBe(200);
    await expect(
      row(viewer).getByText(target === 'VIEWER' ? 'Viewer' : 'Data analyst', { exact: true }),
    ).toBeVisible();
  }
  await row(viewer)
    .getByRole('button', { name: /Deactivate/ })
    .click();
  const off = page.waitForResponse((r) => r.url().endsWith('/deactivate'));
  await page.getByRole('alertdialog').getByRole('button', { name: 'Deactivate' }).click();
  expect((await off).status()).toBe(200);
  await expect(row(viewer).getByText('Deactivated')).toBeVisible();
  await row(viewer)
    .getByRole('button', { name: /Reactivate/ })
    .click();
  const on = page.waitForResponse((r) => r.url().endsWith('/reactivate'));
  await page.getByRole('alertdialog').getByRole('button', { name: 'Reactivate' }).click();
  expect((await on).status()).toBe(200);
  await expect(row(viewer).getByText('Active', { exact: true })).toBeVisible();
}

/** ADMIN only: the Data sources screen from the real `GET /system/status`; other roles have no entry. */
async function dataSources(page: Page, role: Role, bodies: Map<string, unknown>) {
  const nav = page.getByRole('navigation', { name: 'Main' });
  if (role !== 'ADMIN') {
    await expect(nav.getByRole('link', { name: 'Data Sources' })).toHaveCount(0);
    return;
  }
  // The page shares the status query with Overview, so the latest response is the one shown
  // (a fresh cache entry is not fetched again on open).
  await openFromSidebar(page, 'Data Sources', 'Data sources');
  await expect.poll(() => bodies.has('/system/status')).toBe(true);
  const { components } = (
    bodies.get('/system/status') as Envelope<{
      components: Record<'hostDatabase' | 'businessPostgres' | 'mongodb', { status: string }>;
    }>
  ).data;
  const label = (status: string) =>
    status === 'up' ? 'Connected' : status === 'down' ? 'Not reachable' : 'State not reported';
  for (const [name, status] of [
    ['Host PostgreSQL', components.hostDatabase.status],
    ['Business PostgreSQL', components.businessPostgres.status],
    ['MongoDB', components.mongodb.status],
  ] as const) {
    const region = page.getByRole('region', { name });
    // The badge is the Host's state for that store; the times are the Host's own checks
    // (P9-01: "Checked at" and "Last successful check" rows).
    await expect(region.getByText(label(status), { exact: true })).toBeVisible();
    await expect(region.getByText('Checked at', { exact: true })).toBeVisible();
    await expect(region.getByText('Last successful check', { exact: true })).toBeVisible();
  }
  // External Data Sources Extension: the list, the add action and the operator's egress policy.
  const external = page.getByRole('region', { name: 'External data sources' });
  await expect(external.getByRole('button', { name: 'Add source' })).toBeVisible();
  await expect(external.getByRole('table', { name: 'External source list' })).toBeVisible();
  await expect(
    external.getByText(/^Egress policy \(set by the operator, read-only here\)/),
  ).toBeVisible();
  await checkLayouts(page, 'data-sources');
  await shot(page, role, 'data-sources');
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
  await shot(page, 'ADMIN', 'traces');

  await openFromSidebar(page, 'Query History', 'Query History');
  const table = page.getByRole('table', { name: 'Your query sessions' });
  const row = table.getByRole('row').filter({ hasText: question });
  await expect(row).toHaveCount(1);
  await expect(row.getByText('Completed')).toBeVisible();
  await checkLayouts(page, 'history');
  await shot(page, 'ADMIN', 'history');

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
    if (role === 'ADMIN') {
      await page.goto('/login');
      await expect(page.getByRole('heading', { name: 'Sign in to your workspace' })).toBeVisible();
      await shot(page, role, 'login');
    }
    await signIn(page, role);
    await overview(page, role, bodies);
    const { question } = await workspace(page, role);
    if (question) await historyAndTraces(page, question);
    await customers(page, role, bodies);
    await churn(page, role, bodies);
    await dataSources(page, role, bodies);
    await settings(page, role, bodies);
    // Same origin only; no storage; no console output.
    expect(foreign).toEqual([]);
    const storage = await page.evaluate(() => localStorage.length + sessionStorage.length);
    expect(storage).toBe(0);
    expect(logs.filter((line) => !line.includes('Failed to load resource'))).toEqual([]);
    // The walk ends with sign-out: the Host revokes the session and the screens are closed again.
    await signOut(page);
    await page.goto('/customers');
    await expect(page.getByRole('heading', { name: 'Sign in to your workspace' })).toBeVisible();
  });
}
