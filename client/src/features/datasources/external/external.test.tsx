import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, type JsonBodyType } from 'msw';
import { describe, expect, it } from 'vitest';
import { API, FakeHost, fail, ok } from '../../../test/fakeHost';
import { exampleData } from '../../../test/contractFixtures';
import { renderApp } from '../../../test/renderApp';

const PASSWORD = 'Browser-S3cret-not-real-77';
const ID = '3f2b8c1e-7a4d-4e9b-8c21-5d6e7f8a9b0c';

interface Seen {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

function sourceHandlers(seen: Seen[], options: { readonly createFailure?: boolean } = {}) {
  const detail = exampleData('admin.dataSources.detail') as Record<string, unknown>;
  const record = async (request: Request) => {
    const body: unknown =
      request.method === 'GET' || request.method === 'DELETE' ? undefined : await request.json();
    seen.push({ method: request.method, path: new URL(request.url).pathname, body });
  };
  const base = `${API}/admin/data-sources`;
  return [
    http.get(base, async ({ request }) => {
      await record(request);
      return ok(exampleData('admin.dataSources.list') as JsonBodyType);
    }),
    http.post(base, async ({ request }) => {
      await record(request);
      if (options.createFailure) {
        return new Response(
          JSON.stringify({
            success: false,
            data: null,
            meta: { traceId: 'trace-ds-1', timestamp: '2026-12-27T10:00:00.000Z' },
            error: {
              code: 'SOURCE_CHECK_FAILED',
              message: 'raw server text',
              details: { reason: 'not_read_only' },
            },
          }),
          { status: 422, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return ok(detail as JsonBodyType, { status: 201 });
    }),
    http.get(`${base}/${ID}`, async ({ request }) => {
      await record(request);
      return ok(detail as JsonBodyType);
    }),
    http.post(`${base}/${ID}/test`, async ({ request }) => {
      await record(request);
      return ok(exampleData('admin.dataSources.test') as JsonBodyType);
    }),
    http.put(`${base}/${ID}/ai-processing`, async ({ request }) => {
      await record(request);
      return ok({ ...detail, aiProcessing: true } as JsonBodyType);
    }),
    http.post(`${base}/${ID}/discover`, async ({ request }) => {
      await record(request);
      return ok(exampleData('admin.dataSources.discover') as JsonBodyType, { status: 201 });
    }),
    http.get(`${base}/${ID}/discoveries/:discoveryId`, async ({ request }) => {
      await record(request);
      return ok(exampleData('admin.dataSources.discovery') as JsonBodyType);
    }),
    http.post(`${base}/${ID}/preview`, async ({ request }) => {
      await record(request);
      return ok(exampleData('admin.dataSources.preview') as JsonBodyType);
    }),
    http.post(`${base}/${ID}/disable`, async ({ request }) => {
      await record(request);
      return fail(503, 'SOURCE_UNAVAILABLE');
    }),
  ];
}

async function openList(seen: Seen[], options: { readonly createFailure?: boolean } = {}) {
  const view = renderApp('/data-sources', {
    role: 'ADMIN',
    host: new FakeHost(),
    overrides: sourceHandlers(seen, options),
  });
  await screen.findByRole('heading', { level: 1, name: 'Data sources' }, { timeout: 15_000 });
  return { ...view, user: userEvent.setup() };
}

describe('external data sources (ADMIN)', () => {
  it('lists external sources with the read-only egress policy and adds one with a one-time password', async () => {
    const seen: Seen[] = [];
    const { user } = await openList(seen);
    const card = await screen.findByRole('region', { name: 'External data sources' });
    expect(await within(card).findByRole('link', { name: 'Acme billing' })).toBeInTheDocument();
    expect(
      within(card).getByText(/Egress policy \(set by the operator, read-only here\)/),
    ).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Add source' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add an external data source' });
    await user.type(within(dialog).getByLabelText('Name'), 'Acme billing');
    await user.type(within(dialog).getByLabelText('Host'), 'db.example.com');
    await user.type(within(dialog).getByLabelText('Database'), 'billing');
    await user.type(within(dialog).getByLabelText('Read-only user name'), 'datamind_reader');
    await user.type(within(dialog).getByLabelText('Password'), PASSWORD);
    await user.click(within(dialog).getByRole('button', { name: 'Check and save' }));
    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: 'Add an external data source' }),
      ).not.toBeInTheDocument();
    });
    const create = seen.filter(
      (s) => s.method === 'POST' && s.path.endsWith('/admin/data-sources'),
    );
    expect(create).toHaveLength(1);
    expect(create[0]?.body).toMatchObject({
      name: 'Acme billing',
      password: PASSWORD,
      settings: {
        engine: 'postgresql',
        host: 'db.example.com',
        tlsMode: 'verify-full',
        port: 5432,
      },
    });
    expect(JSON.stringify(create[0]?.body)).not.toMatch(/postgres(ql)?:\/\//);
    expect(document.body.innerHTML).not.toContain(PASSWORD);
    expect(JSON.stringify(Object.entries(localStorage))).not.toContain(PASSWORD);
    expect(JSON.stringify(Object.entries(sessionStorage))).not.toContain(PASSWORD);
  });

  it('a failed check shows the fixed reason, never server text, and clears the password', async () => {
    const seen: Seen[] = [];
    const { user } = await openList(seen, { createFailure: true });
    await user.click(await screen.findByRole('button', { name: 'Add source' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add an external data source' });
    await user.type(within(dialog).getByLabelText('Name'), 'x');
    await user.type(within(dialog).getByLabelText('Password'), PASSWORD);
    await user.click(within(dialog).getByRole('button', { name: 'Check and save' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent(
      'Nothing was saved. The login can change data; use a read-only login.',
    );
    expect(alert).toHaveTextContent('Reference: trace-ds-1');
    expect(screen.queryByText(/raw server text/)).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText('Password')).toHaveValue('');
  });

  it('the detail page shows settings without a password, tests the connection and explains AI processing', async () => {
    const seen: Seen[] = [];
    const host = new FakeHost();
    renderApp(`/data-sources/${ID}`, { role: 'ADMIN', host, overrides: sourceHandlers(seen) });
    const user = userEvent.setup();
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Acme billing' }, { timeout: 15_000 }),
    ).toBeInTheDocument();
    expect(screen.getByText('db.example.com:5432')).toBeInTheDocument();
    expect(screen.getByText(/the Host stores ciphertext only/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Test connection' }));
    await waitFor(() => {
      expect(seen.some((s) => s.path.endsWith('/test'))).toBe(true);
    });
    await user.click(screen.getByRole('button', { name: 'Allow AI processing…' }));
    const confirm = await screen.findByRole('alertdialog', {
      name: 'Allow AI processing for this source?',
    });
    expect(within(confirm).getByText(/Customer records are never sent/)).toBeInTheDocument();
    expect(within(confirm).getByText(/Active AI provider:/)).toBeInTheDocument();
    await user.click(within(confirm).getByRole('button', { name: 'Allow AI processing' }));
    await waitFor(() => {
      expect(seen.find((s) => s.method === 'PUT')?.body).toEqual({ allow: true });
    });
  });

  it('discovers the schema, browses it and shows at most ten masked preview rows', async () => {
    const seen: Seen[] = [];
    renderApp(`/data-sources/${ID}`, {
      role: 'ADMIN',
      host: new FakeHost(),
      overrides: sourceHandlers(seen),
    });
    const user = userEvent.setup();
    await screen.findByRole('heading', { level: 1, name: 'Acme billing' }, { timeout: 15_000 });
    await user.click(screen.getByRole('button', { name: 'Discover schema' }));
    expect(await screen.findByText(/Metadata only; no row values are stored/)).toBeInTheDocument();
    const relation = (await screen.findAllByText(/fields/, { selector: 'summary' }))[0];
    if (!relation) throw new Error('no relation');
    await user.click(relation);
    const previewButtons = await screen.findAllByRole('button', { name: 'Preview 10 masked rows' });
    const first = previewButtons[0];
    if (!first) throw new Error('no preview button');
    await user.click(first);
    expect(await screen.findByText(/^\d+ rows, not stored\./)).toBeInTheDocument();
    const previewBody = seen.find((s) => s.path.endsWith('/preview'))?.body as { limit: number };
    expect(previewBody.limit).toBe(10);
  });

  it('shows a safe error when an action fails', async () => {
    const seen: Seen[] = [];
    renderApp(`/data-sources/${ID}`, {
      role: 'ADMIN',
      host: new FakeHost(),
      overrides: sourceHandlers(seen),
    });
    const user = userEvent.setup();
    await screen.findByRole('heading', { level: 1, name: 'Acme billing' }, { timeout: 15_000 });
    await user.click(screen.getByRole('button', { name: 'Disable' }));
    const confirm = await screen.findByRole('alertdialog');
    await user.click(within(confirm).getByRole('button', { name: 'Disable' }));
    expect(
      await screen.findByText(/could not be reached through the MCP server/),
    ).toBeInTheDocument();
  });
});
