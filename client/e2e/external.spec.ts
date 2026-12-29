import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '@playwright/test';
import { HOST_MODE, LIVE, ORIGIN, openFromSidebar, signIn, signOut } from './live';

/**
 * External Data Sources, live acceptance (opt-in: E2E_LIVE_HOST=1 and the
 * external test logins E2E_EXT_PG_URL / E2E_EXT_MONGO_URI, read-only users of
 * the dedicated _test databases). Through the real browser, Host and Python:
 *
 * 1. ADMIN adds a PostgreSQL and a MongoDB source with the UI form, discovers
 *    the schema, maps every concept with value maps (MongoDB derives the churn
 *    band with Rule_V1), validates (no blocking issue, Legacy_Profile
 *    available), tests the capabilities, activates and grants DATA_ANALYST only.
 * 2. DATA_ANALYST selects each source in the AI Workspace: fresh answers carry
 *    "External source: <name>" with the mapping version; on a Legacy_Profile
 *    source the customer tool runs on that source; a semantic-only source uses
 *    analyze_metric; the internal source stays internal; live, not demo data;
 *    each session keeps its own source.
 * 3. VIEWER cannot select the sources and the Host refuses them (403
 *    FORBIDDEN_SOURCE).
 * 4. Sign out and sign in again: the sources and the session provenance remain.
 */
test.skip(!LIVE || HOST_MODE !== 'live', 'live Host acceptance is opt-in (live mode)');
test.skip(
  !process.env.E2E_EXT_PG_URL || !process.env.E2E_EXT_MONGO_URI,
  'set E2E_EXT_PG_URL and E2E_EXT_MONGO_URI (read-only test logins)',
);
test.describe.configure({ mode: 'serial' });
test.setTimeout(240_000);

const RUN = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
const PG_NAME = `E2E Legacy CRM ${RUN}`;
const MONGO_NAME = `E2E Legacy Shop ${RUN}`;
const LATEST = '2026-12-23';
const TIERS = 'Basic=starter\nPro=growth\nEnt=enterprise';
const LIFECYCLE = 'live=active\nwatch=at_risk\ngone=churned';
const STANDING = 'running=active\nstopped=cancelled\nlapsed=expired';

interface Login {
  readonly host: string;
  readonly port: string;
  readonly database: string;
  readonly user: string;
  readonly password: string;
  readonly authSource: string;
}

function login(url: string): Login {
  const parsed = new URL(url.replace(/^postgresql\+psycopg:/, 'postgresql:'));
  return {
    host: parsed.hostname === 'localhost' ? '127.0.0.1' : parsed.hostname,
    port: parsed.port,
    database: parsed.pathname.replace(/^\//, ''),
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    authSource: parsed.searchParams.get('authSource') ?? parsed.pathname.replace(/^\//, ''),
  };
}

type FieldSpec = readonly [name: string, type: string, path: string, valueMap?: string];

async function mapConcept(
  page: Page,
  legend: string,
  relation: string,
  primaryKey: string,
  fields: readonly FieldSpec[],
  link?: string,
): Promise<void> {
  const group = page.getByRole('group', { name: legend, exact: true });
  const enable = group.getByLabel('Map this concept');
  if (await enable.count()) await enable.check();
  await group.getByLabel('Table or collection', { exact: true }).selectOption(relation);
  await group.getByLabel('Primary key', { exact: true }).selectOption(primaryKey);
  if (link) {
    await group
      .getByLabel('Customer reference (links to the customer primary key)')
      .selectOption(link);
  }
  for (const [name, type, path, valueMap] of fields) {
    const select = group.getByLabel(`${name} (${type})`, { exact: true });
    await select.selectOption(path);
    // The field's own cell: the innermost element holding its select and its extra control.
    // (Inner `has` locators are relative to each candidate, so they start from `page`.)
    const own = page.getByLabel(`${name} (${type})`, { exact: true });
    const cell = (extra: string): Locator =>
      group
        .locator('div')
        .filter({ has: own })
        .filter({ has: page.locator(extra) })
        .last();
    if (valueMap) await cell('textarea').locator('textarea').fill(valueMap);
    if (type === 'money')
      await cell('input[type=checkbox]').getByLabel('Stored in cents (divide by 100)').check();
  }
}

async function addSource(page: Page, name: string, engine: 'PostgreSQL' | 'MongoDB', l: Login) {
  await openFromSidebar(page, 'Data Sources', 'Data sources');
  await page.getByRole('button', { name: 'Add source' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add an external data source' });
  await dialog.getByLabel('Name', { exact: true }).fill(name);
  await dialog.getByLabel('Database type').selectOption({ label: engine });
  if (engine === 'MongoDB') {
    await dialog.getByLabel('Hosts', { exact: true }).fill(`${l.host}:${l.port}`);
    await dialog.getByLabel('Authentication database').fill(l.authSource);
  } else {
    await dialog.getByLabel('Host', { exact: true }).fill(l.host);
    await dialog.getByLabel('Port', { exact: true }).fill(l.port);
  }
  await dialog.getByLabel('Database', { exact: true }).fill(l.database);
  await dialog.getByLabel('Read-only user name').fill(l.user);
  await dialog.getByLabel(/Disable TLS/).check();
  await dialog.getByLabel('Password', { exact: true }).fill(l.password);
  const created = page.waitForResponse(
    (r) => r.url().endsWith('/api/v1/admin/data-sources') && r.request().method() === 'POST',
  );
  await dialog.getByRole('button', { name: 'Check and save' }).click();
  expect((await created).status()).toBe(201);
  await expect(dialog).toBeHidden();
  await page.getByRole('link', { name }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  // The password is never shown again.
  expect(await page.content()).not.toContain(l.password);
}

async function validateTestActivateGrant(page: Page): Promise<void> {
  await page.getByLabel('Latest supported date (optional)').fill(LATEST);
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/mapping-versions') && r.request().method() === 'POST',
  );
  await page.getByRole('button', { name: 'Save mapping version' }).click();
  expect((await saved).status()).toBe(201);
  const validated = page.waitForResponse((r) => r.url().endsWith('/validate'));
  await page.getByRole('button', { name: 'Validate', exact: true }).click();
  expect((await validated).status()).toBe(200);
  await expect(page.getByText('No blocking issues.')).toBeVisible();
  await expect(page.getByTestId('legacy-profile')).toContainText('Available');
  await expect(page.getByTestId('legacy-profile')).toContainText(
    'Legacy_Profile: the customer and activity tools',
  );
  const tested = page.waitForResponse((r) => r.url().endsWith('/test'));
  await page.getByRole('button', { name: 'Test capabilities' }).click();
  expect((await tested).status()).toBe(200);
  await expect(page.getByText(/ok\s+Customer/).first()).toBeVisible();
  const activated = page.waitForResponse((r) => r.url().endsWith('/activate'));
  await page.getByRole('button', { name: 'Activate', exact: true }).click();
  expect((await activated).status()).toBe(200);
  // Grant restriction: data analysts only (administrators always may).
  const access = page.getByRole('group', {
    name: 'Roles that may select this source in the AI Workspace',
  });
  await access.getByLabel('Data analysts').check();
  await access.getByLabel('Viewers').uncheck();
  const granted = page.waitForResponse((r) => r.url().endsWith('/grants'));
  await page.getByRole('button', { name: 'Save access' }).click();
  expect((await granted).status()).toBe(200);
}

test('ADMIN connects, discovers, maps, validates, activates and grants an external PostgreSQL source', async ({
  page,
}) => {
  await signIn(page, 'ADMIN');
  await addSource(page, PG_NAME, 'PostgreSQL', login(process.env.E2E_EXT_PG_URL ?? ''));
  await page.getByRole('button', { name: 'Discover schema' }).click();
  await expect(page.getByText('legacy.accounts').first()).toBeVisible({ timeout: 30_000 });
  await mapConcept(page, 'Customer (required)', 'legacy.accounts', 'acct_ref', [
    ['company_name', 'text', 'company'],
    ['contact_name', 'text', 'contact'],
    ['contact_email', 'email', 'email'],
    ['plan_tier', 'enum', 'tier', TIERS],
    ['industry', 'enum', 'sector'],
    ['region', 'enum', 'area'],
    ['status', 'enum', 'lifecycle', LIFECYCLE],
    ['signup_at', 'timestamp', 'joined'],
    ['seats', 'integer', 'seat_count'],
    ['churned_at', 'timestamp', 'left_on'],
    ['last_login_at', 'timestamp', 'last_seen'],
    ['usage_score', 'number', 'usage'],
    ['support_tickets_90d', 'integer', 'tickets'],
    ['churn_risk', 'enum', 'risk'],
  ]);
  await mapConcept(
    page,
    'Subscription',
    'legacy.terms',
    'term_id',
    [
      ['start_at', 'timestamp', 'began'],
      ['end_at', 'timestamp', 'finished'],
      ['monthly_price', 'money', 'fee_cents'],
      ['term_months', 'integer', 'months'],
      ['status', 'enum', 'standing', STANDING],
    ],
    'acct_ref',
  );
  await mapConcept(
    page,
    'Activity event',
    'legacy.events',
    'event_no',
    [
      ['event_type', 'enum', 'kind'],
      ['occurred_at', 'timestamp', 'at'],
    ],
    'acct_ref',
  );
  await validateTestActivateGrant(page);
  await signOut(page);
});

test('ADMIN does the same for an external MongoDB source (churn band derived with Rule_V1)', async ({
  page,
}) => {
  await signIn(page, 'ADMIN');
  await addSource(page, MONGO_NAME, 'MongoDB', login(process.env.E2E_EXT_MONGO_URI ?? ''));
  await page.getByRole('button', { name: 'Discover schema' }).click();
  await expect(page.getByText('legacy_accounts').first()).toBeVisible({ timeout: 30_000 });
  await mapConcept(page, 'Customer (required)', 'legacy_accounts', 'ref', [
    ['company_name', 'text', 'org.name'],
    ['contact_name', 'text', 'person.name'],
    ['contact_email', 'email', 'person.email'],
    ['plan_tier', 'enum', 'plan.label', TIERS],
    ['industry', 'enum', 'sector'],
    ['region', 'enum', 'geo.region'],
    ['status', 'enum', 'state', LIFECYCLE],
    ['signup_at', 'timestamp', 'dates.joined'],
    ['seats', 'integer', 'seats'],
    ['churned_at', 'timestamp', 'dates.left'],
    ['last_login_at', 'timestamp', 'dates.seen'],
    ['usage_score', 'number', 'scores.usage'],
    ['support_tickets_90d', 'integer', 'scores.tickets'],
  ]);
  await page
    .getByRole('group', { name: 'Customer (required)', exact: true })
    .getByLabel(/Derive with Rule_V1/)
    .check();
  await mapConcept(
    page,
    'Subscription',
    'legacy_terms',
    'term',
    [
      ['start_at', 'timestamp', 'period.from'],
      ['end_at', 'timestamp', 'period.to'],
      ['monthly_price', 'money', 'fee.cents'],
      ['term_months', 'integer', 'months'],
      ['status', 'enum', 'standing', STANDING],
    ],
    'account',
  );
  await mapConcept(
    page,
    'Activity event',
    'legacy_events',
    'event',
    [
      ['event_type', 'enum', 'kind'],
      ['occurred_at', 'timestamp', 'at'],
    ],
    'account',
  );
  await validateTestActivateGrant(page);
  await signOut(page);
});

async function askIn(page: Page, source: string, question: string, index: number) {
  await page.getByLabel('Data source').selectOption({ label: source });
  await page.getByLabel('Your question').fill(question);
  await page.getByRole('button', { name: /Ask DataMind/ }).click();
  const turn = page.getByRole('log', { name: 'Conversation' }).getByRole('article').nth(index);
  await expect(turn.getByText(/^Completed in /)).toBeVisible({ timeout: 90_000 });
  return turn;
}

test('DATA_ANALYST: fresh external answers with provenance, legacy tools only where compatible, sessions keep their source', async ({
  page,
}) => {
  await signIn(page, 'DATA_ANALYST');
  await openFromSidebar(page, 'AI Analytics', 'AI Analytics Workspace');
  await expect(page.getByLabel('Data source').locator('option', { hasText: PG_NAME })).toHaveCount(
    1,
  );
  const options = await page.getByLabel('Data source').locator('option').allTextContents();
  expect(options[0]).toBe('DataMind internal dataset');
  expect(options).toContain(`External source: ${PG_NAME}`);
  expect(options).toContain(`External source: ${MONGO_NAME}`);

  const tools = (turn: Locator) => turn.getByRole('list', { name: 'Tool calls' }).innerText();
  const question = 'Show enterprise customers';
  const answers: string[] = [];
  let index = 0;
  for (const name of [PG_NAME, MONGO_NAME]) {
    const turn = await askIn(page, `External source: ${name}`, question, index++);
    const source = turn.getByTestId('answer-source');
    await expect(source).toContainText(`External source: ${name}`);
    await expect(source).toContainText('mapping v1');
    // Legacy_Profile: the customer tool answered from this source; never predict_churn.
    expect(await tools(turn)).toContain('get_customer_metrics');
    expect(await tools(turn)).not.toContain('predict_churn');
    await expect(turn.getByText('Demo data')).toHaveCount(0);
    answers.push(
      (
        await turn
          .getByText(/^Executive summary$/)
          .locator('..')
          .innerText()
      ).replace(/\s+/g, ' '),
    );
  }
  // The same business data in both layouts: the same answer text.
  expect(answers[0]).toBe(answers[1]);

  // A semantic-only source (no Legacy_Profile) is answered with analyze_metric.
  const showcase = options.find((o) => o.startsWith('External source: Showcase CRM'));
  if (showcase) {
    const turn = await askIn(page, showcase, 'What was our revenue by month?', index++);
    expect(await tools(turn)).toContain('analyze_metric');
    expect(await tools(turn)).not.toContain('get_customer_metrics');
    await expect(turn.getByTestId('answer-source')).toContainText(showcase);
  }

  // Switching back: the internal source answers from the internal dataset.
  const internal = await askIn(page, 'DataMind internal dataset', question, index);
  await expect(internal.getByTestId('answer-source')).toHaveText(
    'Source: DataMind internal dataset',
  );
  expect(await tools(internal)).toContain('get_customer_metrics');

  // Each session keeps its own source in the history.
  const sessions = page.getByRole('region', { name: 'Recent sessions' });
  await expect(sessions.getByText(`External: ${PG_NAME}`).first()).toBeVisible();
  await expect(sessions.getByText(`External: ${MONGO_NAME}`).first()).toBeVisible();

  await signOut(page);
  // Sign in again: the sources are still offered and the sessions keep their source.
  await signIn(page, 'DATA_ANALYST');
  await openFromSidebar(page, 'AI Analytics', 'AI Analytics Workspace');
  await expect(page.getByLabel('Data source').locator('option', { hasText: PG_NAME })).toHaveCount(
    1,
  );
  await expect(
    page
      .getByRole('region', { name: 'Recent sessions' })
      .getByText(`External: ${MONGO_NAME}`)
      .first(),
  ).toBeVisible();
  await signOut(page);
});

test('VIEWER cannot select the analyst-only sources and the Host refuses them', async ({
  page,
}) => {
  const token = await signIn(page, 'VIEWER');
  await openFromSidebar(page, 'AI Analytics', 'AI Analytics Workspace');
  await expect(page.getByLabel('Data source').locator('option').first()).toHaveText(
    'DataMind internal dataset',
  );
  const options = await page.getByLabel('Data source').locator('option').allTextContents();
  expect(options.some((o) => o.includes(PG_NAME) || o.includes(MONGO_NAME))).toBe(false);
  const listed = await page.request.get(`${ORIGIN}/api/v1/analytics/data-sources`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const items = ((await listed.json()) as { data: { items: { id: string; label: string }[] } }).data
    .items;
  expect(items.some((i) => i.label === PG_NAME)).toBe(false);
  // The id is not offered; asking with it directly is refused before any tool call.
  const admin = await page.context().browser()?.newContext();
  const adminPage = await admin?.newPage();
  if (!admin || !adminPage) throw new Error('no browser');
  const adminToken = await signIn(adminPage, 'ADMIN');
  const all = await adminPage.request.get(`${ORIGIN}/api/v1/admin/data-sources`, {
    headers: { authorization: `Bearer ${adminToken}` },
  });
  const body = (await all.json()) as { data: { sources: { id: string; name: string }[] } };
  const pgId = body.data.sources.find((s) => s.name === PG_NAME)?.id;
  expect(pgId).toBeDefined();
  await admin.close();
  const refused = await page.request.post(`${ORIGIN}/api/v1/analytics/query`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
    data: { prompt: 'Show enterprise customers', dataSourceId: pgId },
  });
  expect(refused.status()).toBe(403);
  expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
    'FORBIDDEN_SOURCE',
  );
  await signOut(page);
});
