import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { recordConsole } from './helpers';
import {
  account,
  expectVisibleFocus,
  focusedId,
  focusStop,
  HOST_MODE,
  LIVE,
  openFromSidebar,
  ORIGIN,
  recordForeignRequests,
  resetFocus,
  signIn,
  signOut,
  tabThrough,
  type Role,
} from './live';

/**
 * P6-18 acceptance against the REAL Host (no mocks; opt-in, live mode only).
 * Each role signs in once and signs out at the end:
 * - keyboard only: skip link, sidebar to every screen, focus moved to <main>,
 *   a visible focus outline on every Tab stop, the drawer (768 px) and dialog
 *   focus traps with focus returned to the opener;
 * - AI workspace: several frames in tool order, the trace of the linked
 *   session, cancellation (Host records the run as aborted), a connection lost
 *   before the response and in the middle of the real stream, and retry;
 * - Customer Analytics: server pages, a server filter, and the masked CSV of
 *   exactly the visible rows;
 * - ADMIN mutations on the own account are refused by the Host (422 SELF_*),
 *   and refused for the other roles (403).
 *
 * Fault injection uses Playwright routing on the real request only: an aborted
 * request, or the Host's own response cut before its `result` frame.
 *
 * Two opt-in runs use real faults, never a faked frame:
 * - E2E_OUTAGE=1: ADMIN asks once with the analytics service up and writes
 *   `test-results/outage-ready`; the operator stops the Python MCP server and
 *   writes `test-results/outage-stopped`; the next question gets 503
 *   MCP_UNAVAILABLE before any stream byte.
 * - E2E_TOOL_TIMEOUT=1 with the Host on MCP_TIMEOUT_MS=100: the real
 *   get_customer_metrics call times out inside the stream.
 */
test.skip(!LIVE || HOST_MODE !== 'live', 'live Host acceptance is opt-in (live mode)');
test.describe.configure({ mode: 'serial' });
test.setTimeout(600_000);

const OUTAGE = process.env.E2E_OUTAGE === '1';
const TOOL_TIMEOUT = process.env.E2E_TOOL_TIMEOUT === '1';
const OUTAGE_MARKER = 'test-results/outage-ready';
/** Written by the operator as soon as the Python MCP server is stopped. */
const OUTAGE_STOPPED = 'test-results/outage-stopped';
const QUERY_URL = '**/api/v1/analytics/query';
const MCP_TOOLS = [
  'get_customer_metrics',
  'search_activity_logs',
  'predict_churn',
  'retrieve_domain_context',
] as const;

interface Envelope<T> {
  readonly data: T;
}

const tag = () =>
  Math.random()
    .toString(36)
    .replace(/[^a-z]/g, '')
    .slice(0, 6);

// ---------------------------------------------------------------------------
// Keyboard
// ---------------------------------------------------------------------------

/** Tab from the top: the skip link comes first, is visible, and Enter moves focus to <main>. */
async function skipLink(page: Page) {
  await resetFocus(page);
  await page.keyboard.press('Tab');
  const stop = await focusStop(page);
  expectVisibleFocus(stop, 'skip link');
  expect(stop.name).toBe('Skip to main content');
  await page.keyboard.press('Enter');
  await expect.poll(() => focusedId(page)).toBe('main');
  // The next Tab goes into the page content, past the sidebar and the header.
  await page.keyboard.press('Tab');
  const inMain = await page.evaluate(
    () => document.getElementById('main')?.contains(document.activeElement) ?? false,
  );
  expect(inMain).toBe(true);
}

/** Sidebar by keyboard only: Tab to the link, Enter; the heading shows and focus is on <main>. */
async function keyboardTo(page: Page, label: string, heading: string) {
  await resetFocus(page);
  let reached = false;
  for (let i = 0; i < 12 && !reached; i += 1) {
    await page.keyboard.press('Tab');
    const stop = await focusStop(page);
    expectVisibleFocus(stop, `Tab to ${label}`);
    reached = stop.tag === 'a' && stop.name === label;
  }
  expect(reached, `${label} reached with Tab`).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  await expect.poll(() => focusedId(page)).toBe('main');
}

const SCREENS = [
  ['AI Analytics', 'AI Analytics Workspace'],
  ['Customer Analytics', 'Customer Analytics'],
  ['Churn Prediction', 'Churn Prediction'],
  ['Execution Traces', 'Execution Traces'],
  ['Query History', 'Query History'],
  ['Settings', 'Settings'],
  ['Overview', 'Overview'],
] as const;

/** Every screen by keyboard; on each, the first 30 Tab stops show the focus outline. */
async function keyboardWalk(page: Page) {
  await skipLink(page);
  const counts: [string, number][] = [];
  for (const [label, heading] of SCREENS) {
    await keyboardTo(page, label, heading);
    // Let the page data arrive so the walk covers the real controls.
    await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 });
    // Controls on screen in <main> (Settings has none for DATA_ANALYST and VIEWER).
    const controls = await page.evaluate(
      () =>
        [
          ...(document
            .getElementById('main')
            ?.querySelectorAll<HTMLElement>(
              'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])',
            ) ?? []),
        ].filter((el) => el.getClientRects().length > 0).length,
    );
    const stops = await tabThrough(page, 30, heading);
    counts.push([heading, stops.length]);
    // Every control is reached (up to the 30 checked), and focus never leaves <main> unseen.
    expect(stops.length, `${heading}: Tab stops`).toBeGreaterThanOrEqual(Math.min(30, controls));
  }
  return counts;
}

const inside = (page: Page, selector: string) =>
  page.evaluate(
    (s) => document.querySelector(s)?.contains(document.activeElement) ?? false,
    selector,
  );

/** 768 px: the drawer traps Tab, Escape closes it and focus returns to the menu button. */
async function drawerTrap(page: Page) {
  await page.setViewportSize({ width: 768, height: 900 });
  await resetFocus(page);
  await page.keyboard.press('Tab'); // skip link
  await page.keyboard.press('Tab');
  const menu = await focusStop(page);
  expectVisibleFocus(menu, 'menu button');
  expect(menu.name).toBe('Open navigation');
  await page.keyboard.press('Enter');
  const drawer = page.getByRole('dialog', { name: 'Navigation' });
  await expect(drawer).toBeVisible();
  expect(await inside(page, '#nav-drawer')).toBe(true);
  const count = await drawer.locator('a[href], button:not([disabled])').count();
  // One full round of Tab stays inside and comes back to the first control.
  const first = await focusStop(page);
  const stops = await tabThrough(page, count, 'drawer');
  expect(await inside(page, '#nav-drawer')).toBe(true);
  expect(stops.at(-1)?.name).toBe(first?.name);
  await page.keyboard.press('Shift+Tab');
  expect(await inside(page, '#nav-drawer')).toBe(true);
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  const back = await focusStop(page);
  expectVisibleFocus(back, 'focus after Escape');
  expect(back.name).toBe('Open navigation');
  // A link chosen in the drawer closes it, opens the screen and focuses <main>.
  await page.keyboard.press('Enter');
  await expect(drawer).toBeVisible();
  let reached = false;
  for (let i = 0; i < count && !reached; i += 1) {
    await page.keyboard.press('Tab');
    reached = (await focusStop(page))?.name === 'Query History';
  }
  expect(reached).toBe(true);
  await page.keyboard.press('Enter');
  await expect(drawer).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Query History' })).toBeVisible();
  await expect.poll(() => focusedId(page)).toBe('main');
  await page.setViewportSize({ width: 1280, height: 900 });
}

/** A modal dialog opened by keyboard keeps Tab inside; Escape returns focus to its opener. */
async function dialogTrap(page: Page, opener: ReturnType<Page['getByRole']>, name: RegExp) {
  await opener.focus();
  const openerName = (await focusStop(page))?.name;
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name }).or(page.getByRole('alertdialog', { name }));
  await expect(dialog).toBeVisible();
  const selector = '[aria-modal="true"]';
  expect(await inside(page, selector)).toBe(true);
  const count = await dialog
    .locator('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled])')
    .count();
  await tabThrough(page, count + 1, `dialog ${String(name)}`);
  expect(await inside(page, selector)).toBe(true);
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Shift+Tab');
  expect(await inside(page, selector)).toBe(true);
  // The rest of the page is inert while the dialog is open.
  expect(await page.evaluate(() => document.getElementById('root')?.hasAttribute('inert'))).toBe(
    true,
  );
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  const back = await focusStop(page);
  expectVisibleFocus(back, 'focus after the dialog');
  expect(back.name).toBe(openerName);
}

// ---------------------------------------------------------------------------
// AI workspace
// ---------------------------------------------------------------------------

interface TraceEvent {
  readonly seq: number;
  readonly type: 'progress' | 'tool' | 'completed' | 'error';
  readonly stage?: string;
  readonly step?: number;
  readonly tool?: string;
  readonly status?: string | number;
  readonly code?: string;
}

/**
 * The frames of a run as the Host stored them (`progress`, `tool`, terminal
 * marker; P6-06). Chromium does not keep the body of a streamed fetch for the
 * test runner, so the frame sequence is checked here; the card shows the same
 * calls as they arrive.
 */
async function storedFrames(page: Page, token: string, sessionId: string) {
  const response = await page.request.get(
    `${ORIGIN}/api/v1/analytics/sessions/${sessionId}/trace`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  expect(response.status()).toBe(200);
  return ((await response.json()) as Envelope<{ events: TraceEvent[] }>).data.events;
}

async function ask(page: Page, question: string) {
  const input = page.getByLabel('Your question');
  await input.fill(question);
  await input.press('Enter');
}

const lastCard = (page: Page) => page.getByRole('article', { name: 'AI Analyst Response' }).last();

async function sessionsOf(page: Page, token: string) {
  const response = await page.request.get(`${ORIGIN}/api/v1/analytics/sessions?limit=20`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(response.status()).toBe(200);
  return (
    (await response.json()) as Envelope<{
      items: { id: string; question: string; status: string }[];
    }>
  ).data.items;
}

/** A question that needs several tools: frames arrive in order and the card and trace match them. */
async function streamingOrder(page: Page, role: Role, token: string) {
  await openFromSidebar(page, 'AI Analytics', 'AI Analytics Workspace');
  // No trend word ("reduced", "declining"): since dc32068 local-rule explains
  // that activity trends are not in the data instead of calling tools.
  const question = `Which customers show low activity and churn risk? (p618 ${role.toLowerCase()} ${tag()})`;
  const responsePromise = page.waitForResponse((r) => r.url().endsWith('/api/v1/analytics/query'));
  await ask(page, question);
  const response = await responsePromise;
  expect(response.headers()['content-type']).toContain('text/event-stream');
  const card = lastCard(page);
  await expect(card.getByText(/Completed in .* MCP tool call/)).toBeVisible({ timeout: 90_000 });
  // The card lists the calls in arrival order.
  const items = await card
    .getByRole('list', { name: 'Tool calls' })
    .getByRole('listitem')
    .allTextContents();
  const shownSteps = items.map((text) => Number(/Step (\d+)/.exec(text)?.[1]));
  const shownTools = items.map((text) => MCP_TOOLS.find((name) => text.includes(name)));

  // Linked to its Host session by title.
  await card.getByRole('link', { name: /View execution trace/ }).click({ timeout: 15_000 });
  await expect(page.getByRole('heading', { level: 1, name: 'Execution Traces' })).toBeVisible();
  await expect(page.getByText(question, { exact: true })).toBeVisible();
  const sessionId = new URL(page.url()).pathname.split('/').at(-1) ?? '';

  const events = await storedFrames(page, token, sessionId);
  expect(events.map((e) => e.seq)).toEqual(events.map((_, n) => n + 1));
  expect(events[0]).toMatchObject({ type: 'progress', stage: 'started' });
  expect(events.at(-1)?.type).toBe('completed');
  expect(events.filter((e) => e.type === 'progress').length).toBeGreaterThanOrEqual(3);
  const tools = events.filter((e) => e.type === 'tool');
  for (const [n, frame] of tools.entries()) {
    expect(frame.status).toBe('success');
    if (n > 0) expect(frame.step ?? 0).toBeGreaterThanOrEqual(tools[n - 1]?.step ?? 0);
  }
  const names = tools.map((e) => e.tool);
  if (role === 'VIEWER') {
    // Tools outside the VIEWER set are never called, whatever the question asks.
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      expect(['get_customer_metrics', 'retrieve_domain_context']).toContain(name);
    }
  } else {
    // Ids first (step 1), then the tools that need them (later steps).
    expect(tools[0]).toMatchObject({ step: 1, tool: 'get_customer_metrics' });
    expect(names).toEqual(expect.arrayContaining(['search_activity_logs', 'predict_churn']));
    expect(tools.slice(1).every((e) => (e.step ?? 0) >= 2)).toBe(true);
  }
  // Card, stored frames and the trace timeline agree on the calls and their order.
  expect(shownSteps).toEqual(tools.map((e) => e.step));
  expect(shownTools).toEqual(names);
  const timeline = page.getByRole('list', { name: 'Execution trace timeline' });
  await expect(timeline.getByText('Answer sent')).toBeVisible();
  const stored = (await timeline.getByText(/^MCP tool call: /).allTextContents()).map((s) =>
    s.replace('MCP tool call: ', '').trim(),
  );
  expect(stored).toEqual(names);
  return { frames: events.length, tools: names };
}

/** Cancel while the Host runs: the card says so and the Host stores the session as aborted. */
async function cancellation(page: Page, role: Role, token: string) {
  await openFromSidebar(page, 'AI Analytics', 'AI Analytics Workspace');
  // A multi-tool question (no trend word, see streamingOrder), so the run is still going.
  const question = `Which customers show low activity and churn risk? (p618 cancel ${role.toLowerCase()} ${tag()})`;
  const sent = page.waitForRequest((r) => r.url().endsWith('/api/v1/analytics/query'));
  await ask(page, question);
  await sent;
  await page
    .getByRole('form', { name: 'Ask a question' })
    .getByRole('button', { name: 'Cancel' })
    .click();
  const card = lastCard(page);
  await expect(card.getByText(/Cancelled after/)).toBeVisible();
  await expect(card.getByText(/You cancelled this question/)).toBeVisible();
  await expect(card.getByRole('button', { name: 'Ask again' })).toBeVisible();
  await expect
    .poll(
      async () => (await sessionsOf(page, token)).find((s) => s.question === question)?.status,
      {
        timeout: 15_000,
      },
    )
    .toBe('aborted');
  await openFromSidebar(page, 'Query History', 'Query History');
  const row = page
    .getByRole('table', { name: 'Your query sessions' })
    .getByRole('row')
    .filter({ hasText: question });
  await expect(row.getByText('Aborted')).toBeVisible();
}

/** The connection drops before any response: safe message, Try again, then a full answer. */
async function droppedBeforeResponse(page: Page, role: Role) {
  await openFromSidebar(page, 'AI Analytics', 'AI Analytics Workspace');
  await page.route(QUERY_URL, (route) => route.abort('internetdisconnected'));
  const question = `Which customers have the highest monthly spend? (p618 offline ${role.toLowerCase()} ${tag()})`;
  await ask(page, question);
  const failed = lastCard(page);
  await expect(failed.getByText('The question could not be answered')).toBeVisible();
  await expect(failed.getByText(/DataMind MCP cannot be reached/)).toBeVisible();
  await page.unroute(QUERY_URL);
  await failed.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('article', { name: 'AI Analyst Response' })).toHaveCount(2);
  await expect(lastCard(page).getByText(/Completed in .* MCP tool call/)).toBeVisible({
    timeout: 90_000,
  });
}

/** The real stream is cut before its result frame: the frames seen stay, the turn fails safely. */
async function droppedMidStream(page: Page, role: Role) {
  await openFromSidebar(page, 'AI Analytics', 'AI Analytics Workspace');
  let cutAt = -1;
  await page.route(QUERY_URL, async (route) => {
    const real = await route.fetch();
    const body = await real.text();
    cutAt = body.indexOf('event: result');
    await route.fulfill({ response: real, body: cutAt > 0 ? body.slice(0, cutAt) : body });
  });
  const question = `Which customers have the highest monthly spend? (p618 cut ${role.toLowerCase()} ${tag()})`;
  await ask(page, question);
  const card = lastCard(page);
  await expect(
    card.getByText(/connection was interrupted before the answer was complete/),
  ).toBeVisible({
    timeout: 90_000,
  });
  expect(cutAt).toBeGreaterThan(0);
  await expect(card.getByText(/Failed after/)).toBeVisible();
  // The tool frames that did arrive are still listed (no answer text was invented).
  await expect(
    card.getByRole('list', { name: 'Tool calls' }).getByText('get_customer_metrics'),
  ).toBeVisible();
  await expect(card.getByText('Executive summary')).toHaveCount(0);
  await page.unroute(QUERY_URL);
  await expect(card.getByRole('button', { name: 'Try again' })).toBeVisible();
  // VIEWER may ask 5 questions a minute (RATE_LIMIT_USER_VIEWER_MAX); one retry was shown above.
  if (role === 'VIEWER') return;
  await card.getByRole('button', { name: 'Try again' }).click();
  await expect(lastCard(page).getByText(/Completed in .* MCP tool call/)).toBeVisible({
    timeout: 90_000,
  });
}

// ---------------------------------------------------------------------------
// Customers: pages, filter, CSV
// ---------------------------------------------------------------------------

interface CustomerItem {
  readonly customerId: string;
  readonly churnRisk: string;
  readonly churnRiskSource: 'model' | 'rule';
  readonly churnProbability: number | null;
}
interface CustomerList {
  readonly items: CustomerItem[];
  readonly page: number;
  readonly total: number;
}

const CSV_HEADER = [
  'Customer ID',
  'Company',
  'Contact',
  'Email',
  'Segment',
  'Subscription',
  'Total spending (USD)',
  'Last activity (UTC)',
  'Churn probability',
  'Risk level',
  'Risk source',
];

/** RFC 4180 lines into fields (quoted fields may hold commas and doubled quotes). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charAt(i);
    if (quoted) {
      if (c === '"' && text.charAt(i + 1) === '"') {
        field += '"';
        i += 1;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\r' && text.charAt(i + 1) === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += 1;
    } else field += c;
  }
  if (field || row.length > 0) rows.push([...row, field]);
  return rows;
}

const customersResponse = (page: Page, test: (url: URL) => boolean) =>
  page.waitForResponse((r) => {
    const url = new URL(r.url());
    return url.pathname === '/api/v1/customers' && r.status() === 200 && test(url);
  });

/** Every customer list the page received, by query string (the first page may come from the cache). */
function captureCustomerLists(page: Page): Map<string, CustomerList> {
  const lists = new Map<string, CustomerList>();
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.pathname !== '/api/v1/customers' || response.status() !== 200) return;
    void response
      .json()
      .then((body: unknown) => {
        lists.set(url.search, (body as Envelope<CustomerList>).data);
      })
      .catch(() => undefined);
  });
  return lists;
}

async function customersPagesFilterCsv(page: Page, role: Role, lists: Map<string, CustomerList>) {
  await openFromSidebar(page, 'Customer Analytics', 'Customer Analytics');
  const firstKey = () =>
    [...lists.keys()].find((k) => {
      const q = new URLSearchParams(k);
      return q.get('page') === '1' && !q.has('churnRisk') && !q.has('search');
    });
  await expect.poll(firstKey).toBeDefined();
  const one = lists.get(firstKey() ?? '');
  if (!one) throw new Error('no first page');
  await expect(
    page.getByRole('table', { name: 'Customers' }).getByText(one.items[0]?.customerId ?? '-', {
      exact: true,
    }),
  ).toBeVisible();
  const table = page.getByRole('table', { name: 'Customers' });
  const pages = page.getByRole('navigation', { name: 'Customers pages' });

  // Server pages: page 2 is a different, disjoint set of customers.
  const secondPage = customersResponse(page, (u) => u.searchParams.get('page') === '2');
  await pages.getByRole('button', { name: 'Next' }).click();
  const two = ((await (await secondPage).json()) as Envelope<CustomerList>).data;
  expect(two.page).toBe(2);
  expect(two.total).toBe(one.total);
  const ids = new Set(one.items.map((c) => c.customerId));
  expect(two.items.some((c) => ids.has(c.customerId))).toBe(false);
  await expect(table.getByText(two.items[0]?.customerId ?? '-', { exact: true })).toBeVisible();
  await pages.getByRole('button', { name: 'Previous' }).click();
  await expect(table.getByText(one.items[0]?.customerId ?? '-', { exact: true })).toBeVisible();

  // A server filter (High risk) starts again at page 1 and only returns high-risk customers.
  const filtered = customersResponse(page, (u) => u.searchParams.get('churnRisk') === 'high');
  await page.getByLabel('Risk level').selectOption('high');
  const high = ((await (await filtered).json()) as Envelope<CustomerList>).data;
  expect(high.page).toBe(1);
  expect(high.items.length).toBeGreaterThan(0);
  expect(high.items.every((c) => c.churnRisk === 'high')).toBe(true);
  await expect(table.getByText(high.items[0]?.customerId ?? '-', { exact: true })).toBeVisible();
  await expect(table.getByRole('row')).toHaveCount(high.items.length + 1);

  // CSV: exactly the visible, filtered rows; masked; only the table's columns.
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^customers-page-1-.*-live\.csv$/);
  const path = await file.path();
  const text = (await import('node:fs')).readFileSync(path, 'utf-8').replace('\uFEFF', '');
  const [header, ...rows] = parseCsv(text);
  expect(header).toEqual(CSV_HEADER);
  expect(rows.map((r) => r[0])).toEqual(high.items.map((c) => c.customerId));
  for (const [i, r] of rows.entries()) {
    const item = high.items.at(i);
    if (!item) throw new Error('row without customer');
    expect(r).toHaveLength(CSV_HEADER.length);
    expect(r[3]).toMatch(/^([^\s@]\*\*\*@[^\s@]+\.[^\s@]+|—)$/);
    expect(r[9]).toBe('High');
    if (item.churnRiskSource === 'rule') {
      // Rule_V1 has no probability, so none is exported.
      expect(r[8]).toBe('Rule_V1 band');
      expect(r[10]).toBe('Rule_V1');
    } else if (role === 'VIEWER') {
      expect(r[8]).toBe('Hidden for your role');
      expect(item.churnProbability).toBeNull();
    } else {
      expect(Number(r[8])).toBe(item.churnProbability);
    }
    // No text cell can start a spreadsheet formula.
    for (const cell of r.slice(1, 6)) expect(cell).not.toMatch(/^[=+\-@\t\r]/);
  }
  return { total: one.total, high: high.items.length };
}

// ---------------------------------------------------------------------------
// Admin protection
// ---------------------------------------------------------------------------

async function ownAccountMutations(page: Page, role: Role, token: string) {
  const headers = { Authorization: `Bearer ${token}` };
  const me = await page.request.get(`${ORIGIN}/api/v1/auth/me`, { headers });
  const id = ((await me.json()) as Envelope<{ user: { id: string } }>).data.user.id;
  const attempts = [
    [`/admin/users/${id}/role`, { role: 'VIEWER' }, 'SELF_ROLE_CHANGE'],
    [`/admin/users/${id}/deactivate`, {}, 'SELF_DEACTIVATION'],
  ] as const;
  for (const [path, data, code] of attempts) {
    const response = await page.request.post(`${ORIGIN}/api/v1${path}`, { headers, data });
    const body = (await response.json()) as {
      success: boolean;
      error: { code: string; details?: { issues?: { code: string }[] } };
    };
    expect(body.success).toBe(false);
    if (role === 'ADMIN') {
      expect(response.status(), path).toBe(422);
      expect(body.error.details?.issues?.[0]?.code).toBe(code);
    } else {
      expect(response.status(), path).toBe(403);
      expect(body.error.code).toBe('FORBIDDEN_ROLE');
    }
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

for (const role of ['DATA_ANALYST', 'VIEWER', 'ADMIN'] as const) {
  test(`${role}: keyboard, streaming faults, pages, CSV and own-account protection`, async ({
    page,
  }) => {
    test.skip(OUTAGE || TOOL_TIMEOUT, 'fault run: only the fault checks');
    const logs = recordConsole(page);
    const foreign = recordForeignRequests(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    const lists = captureCustomerLists(page);
    const token = await signIn(page, role);

    const tabStops = await keyboardWalk(page);
    await drawerTrap(page);

    const stream = await streamingOrder(page, role, token);
    await cancellation(page, role, token);
    await droppedBeforeResponse(page, role);
    await droppedMidStream(page, role);

    const customers = await customersPagesFilterCsv(page, role, lists);
    await ownAccountMutations(page, role, token);

    if (role === 'ADMIN') {
      await openFromSidebar(page, 'Settings', 'Settings');
      const card = page.getByRole('region', { name: 'User administration' });
      await expect(card.getByRole('table')).toBeVisible();
      await dialogTrap(page, card.getByRole('button', { name: 'Create user' }), /Create user/);
      const viewerRow = card.getByRole('row').filter({ hasText: account('VIEWER').email });
      await dialogTrap(page, viewerRow.getByRole('button', { name: /Change role/ }), /role/i);
    }

    expect(foreign).toEqual([]);
    expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
    // Failed requests here are the injected ones (aborted query) and the expected 403/422.
    expect(logs.filter((line) => !line.includes('Failed to load resource'))).toEqual([]);
    await signOut(page);
    process.stdout.write(
      `P6-18 ${role}: tab stops ${JSON.stringify(tabStops)}; frames ${String(stream.frames)}; tools ${stream.tools.join(' > ')}; customers ${String(customers.total)}, high-risk page ${String(customers.high)}\n`,
    );
  });
}

test('ADMIN: the analytics service stops; questions are refused safely (503)', async ({ page }) => {
  test.skip(!OUTAGE, 'set E2E_OUTAGE=1 and stop the Python MCP server when asked');
  const logs = recordConsole(page);
  const token = await signIn(page, 'ADMIN');
  await openFromSidebar(page, 'AI Analytics', 'AI Analytics Workspace');
  await ask(page, `Which customers have the highest monthly spend? (p618 before ${tag()})`);
  await expect(lastCard(page).getByText(/Completed in .* MCP tool call/)).toBeVisible({
    timeout: 90_000,
  });
  expect(await mcpStatus(page, token)).toBe('up');
  if (!existsSync('test-results')) mkdirSync('test-results');
  writeFileSync(OUTAGE_MARKER, 'stop the MCP server now');
  await expect
    .poll(() => existsSync(OUTAGE_STOPPED), { timeout: 30_000, intervals: [100] })
    .toBe(true);
  // The Host drops its MCP session (and its health and tool caches) when the
  // connection closes, so the next question is refused before any byte is
  // streamed: 503 MCP_UNAVAILABLE as JSON, never a silent switch to demo data.
  await expect
    .poll(() => mcpStatus(page, token), { timeout: 20_000, intervals: [500] })
    .toBe('down');
  const refused = page.waitForResponse((r) => r.url().endsWith('/api/v1/analytics/query'));
  await ask(page, `Which customers have the highest monthly spend? (p618 down ${tag()})`);
  const response = await refused;
  expect(response.status()).toBe(503);
  expect(response.headers()['content-type']).toContain('application/json');
  expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
    'MCP_UNAVAILABLE',
  );
  const card = lastCard(page);
  await expect(card.getByText('The question could not be answered')).toBeVisible();
  await expect(card.getByText(/analytics service is unavailable right now/)).toBeVisible();
  await expect(card.getByText(/raw|stack|ECONNREFUSED|localhost/i)).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Try again' })).toBeVisible();
  expect(logs.filter((line) => !line.includes('Failed to load resource'))).toEqual([]);
  await signOut(page);
});

test('ADMIN: a real tool call that fails (timeout) inside the stream', async ({ page }) => {
  test.skip(!TOOL_TIMEOUT, 'set E2E_TOOL_TIMEOUT=1 with the Host on MCP_TIMEOUT_MS=100');
  const logs = recordConsole(page);
  const token = await signIn(page, 'ADMIN');
  await openFromSidebar(page, 'AI Analytics', 'AI Analytics Workspace');
  // get_customer_metrics takes 200-900 ms on the development data, so with a
  // 100 ms per-call budget the Host's real call times out (no injected fault).
  // The status call opens the Host's MCP session (the health ping has its own
  // 2 s budget); tool discovery is then quick, but a run whose discovery itself
  // ran out of time is asked again (at most three questions).
  expect(await mcpStatus(page, token)).toBe('up');
  let events: TraceEvent[] = [];
  let card = lastCard(page);
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const question = `Which customers have the highest monthly spend? (p618 timeout ${tag()})`;
    const responsePromise = page.waitForResponse((r) =>
      r.url().endsWith('/api/v1/analytics/query'),
    );
    await ask(page, question);
    expect((await responsePromise).headers()['content-type']).toContain('text/event-stream');
    card = lastCard(page);
    await expect(card.getByText(/Completed in|Failed after/)).toBeVisible({ timeout: 90_000 });
    let sessionId = '';
    await expect
      .poll(async () => {
        const session = (await sessionsOf(page, token)).find((s) => s.question === question);
        sessionId = session?.id ?? '';
        return session?.status;
      })
      .toMatch(/^(completed|failed)$/);
    events = await storedFrames(page, token, sessionId);
    if (events.some((e) => e.type === 'tool')) break;
  }
  const tools = events.filter((e) => e.type === 'tool');
  expect(tools[0]).toMatchObject({ tool: 'get_customer_metrics', status: 'timeout' });
  expect(['completed', 'error']).toContain(events.at(-1)?.type);
  // The card shows the same call with its real status.
  const calls = card.getByRole('list', { name: 'Tool calls' });
  await expect(calls.getByText('get_customer_metrics')).toBeVisible();
  await expect(calls.getByText('timeout', { exact: true })).toBeVisible();
  // No row of business data is shown for a call that returned nothing.
  await expect(card.getByRole('table')).toHaveCount(0);
  expect(logs.filter((line) => !line.includes('Failed to load resource'))).toEqual([]);
  await signOut(page);
});

/** The MCP server state the Host reports to ADMIN (GET /system/status). */
async function mcpStatus(page: Page, token: string): Promise<string> {
  const response = await page.request.get(`${ORIGIN}/api/v1/system/status`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const body = (await response.json()) as Envelope<{
    components: { mcpServer: { status: string } };
  }>;
  return body.data.components.mcpServer.status;
}
