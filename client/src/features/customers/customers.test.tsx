import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { exampleData } from '../../test/contractFixtures';
import { http } from 'msw';
import { API, FakeHost, ok } from '../../test/fakeHost';
import { server } from '../../test/msw';
import { findMainAlert, renderApp } from '../../test/renderApp';
import { probabilityText } from './churnDisplay';

type Role = 'ADMIN' | 'DATA_ANALYST' | 'VIEWER';

/** Analyst page of the contract: one model-scored and one Rule_V1 customer. */
function analystHost() {
  const host = new FakeHost();
  host.overrides.set('customers.list', exampleData('customers.list', 1));
  return host;
}

async function open(role: Role, host: FakeHost) {
  const view = renderApp('/customers', { role, host });
  await screen.findByRole('heading', { level: 1, name: 'Customer Analytics' });
  await screen.findByText(role === 'VIEWER' ? 'Example Analytics' : 'Example Logistics');
  return { ...view, user: userEvent.setup() };
}

const rowOf = (company: string) => {
  const cell = screen.getByText(company);
  const row = cell.closest('tr');
  if (!row) throw new Error(`no row for ${company}`);
  return row;
};

describe('churn probability per customer source', () => {
  it('never shows a probability for a Rule_V1 customer and hides it for VIEWER', () => {
    expect(probabilityText('rule', null, 'ADMIN')).toBe('Rule_V1 band');
    expect(probabilityText('rule', 0.5, 'ADMIN')).toBe('Rule_V1 band');
    expect(probabilityText('model', 0.2991, 'DATA_ANALYST')).toBe('0.299');
    expect(probabilityText('model', null, 'VIEWER')).toBe('Hidden for your role');
  });
});

describe('Customer Analytics', () => {
  it('lists customers with masked emails and each row’s own churn source', async () => {
    await open('DATA_ANALYST', analystHost());
    const model = rowOf('Example Logistics');
    expect(within(model).getByText('CUST-0003')).toBeInTheDocument();
    expect(within(model).getByText('s***@example.org')).toBeInTheDocument();
    expect(within(model).getByText('0.299')).toBeInTheDocument();
    expect(within(model).getByText('High risk')).toBeInTheDocument();
    expect(within(model).getByText('Model')).toBeInTheDocument();
    expect(within(model).getByText('$548.80')).toBeInTheDocument();
    const rule = rowOf('Example Foods');
    expect(within(rule).getByText('Rule_V1 band')).toBeInTheDocument();
    expect(within(rule).getByText('Rule')).toBeInTheDocument();
    expect(within(rule).queryByText(/^0\.\d{3}$/)).not.toBeInTheDocument();
    expect(screen.getByText('2,000 customers · as of 23 Dec 2026')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Customers pages' })).toHaveTextContent(
      'Showing 1–2 of 2,000',
    );
  });

  it('VIEWER: probabilities hidden, no probability sort offered', async () => {
    await open('VIEWER', new FakeHost());
    const row = rowOf('Example Analytics');
    expect(within(row).getByText('Hidden for your role')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Churn probability' })).not.toHaveAttribute(
      'aria-sort',
    );
    const sort = screen.getByLabelText('Sort');
    expect(within(sort).queryByText(/Churn probability/)).not.toBeInTheDocument();
  });

  it('sends search, filters, sort and page to the Host', async () => {
    const urls: URL[] = [];
    const host = analystHost();
    const { user } = await open('DATA_ANALYST', host);
    server.events.on('request:start', ({ request }) => {
      if (new URL(request.url).pathname === '/api/v1/customers') urls.push(new URL(request.url));
    });
    await user.type(screen.getByLabelText('Search customers'), 'logis');
    await waitFor(() => {
      expect(urls.at(-1)?.searchParams.get('search')).toBe('logis');
    });
    await user.selectOptions(screen.getByLabelText('Segment'), 'growth');
    await user.selectOptions(screen.getByLabelText('Risk level'), 'high');
    await user.selectOptions(screen.getByLabelText('Sort'), 'totalSpending:desc');
    await waitFor(() => {
      const last = urls.at(-1);
      expect(last?.searchParams.get('planTier')).toBe('growth');
      expect(last?.searchParams.get('churnRisk')).toBe('high');
      expect(last?.searchParams.get('sort')).toBe('totalSpending');
      expect(last?.searchParams.get('order')).toBe('desc');
      expect(last?.searchParams.get('page')).toBe('1');
    });
    await user.click(screen.getByRole('button', { name: /Next/ }));
    await waitFor(() => {
      expect(urls.at(-1)?.searchParams.get('page')).toBe('2');
    });
    await user.click(screen.getByRole('button', { name: /Company/ }));
    await waitFor(() => {
      expect(urls.at(-1)?.searchParams.get('sort')).toBe('companyName');
    });
    server.events.removeAllListeners();
  });

  it('keeps a page chosen right after the screen opens (P6-18)', async () => {
    const { user } = await open('DATA_ANALYST', analystHost());
    // The Host answers with the page it was asked for (the fake host always says page 1).
    server.use(
      http.get(`${API}/customers`, ({ request }) => {
        const page = Number(new URL(request.url).searchParams.get('page') ?? '1');
        return ok({ ...(exampleData('customers.list', 1) as object), page });
      }),
    );
    // Within the 300 ms search delay of the first render.
    await user.click(screen.getByRole('button', { name: /Next/ }));
    await screen.findByText(/Page 2 of/);
    await new Promise((resolve) => setTimeout(resolve, 450));
    expect(screen.getByText(/Page 2 of/)).toBeInTheDocument();
  });

  it('opens the detail panel with subscription, model churn and activity (analyst)', async () => {
    const host = analystHost();
    const detail = exampleData('customers.detail') as {
      customer: Record<string, unknown>;
      churn: Record<string, unknown>;
    };
    host.overrides.set('customers.detail', {
      ...detail,
      customer: {
        ...detail.customer,
        customerId: 'CUST-0003',
        companyName: 'Example Logistics',
        churnProbability: 0.2991,
      },
      churn: { ...detail.churn, probability: 0.2991, willChurn: true, risk: 'high' },
    });
    const { user } = await open('DATA_ANALYST', host);
    await user.click(screen.getByRole('button', { name: /Example Logistics/ }));
    const panel = await screen.findByRole('complementary', { name: 'Customer detail' });
    expect(
      await within(panel).findByRole('heading', { name: 'Example Logistics' }),
    ).toBeInTheDocument();
    expect(within(panel).getByText('$882.00')).toBeInTheDocument();
    expect(within(panel).getByText('0.299')).toBeInTheDocument();
    expect(within(panel).getByText('Yes')).toBeInTheDocument();
    expect(within(panel).getAllByText('churn-rf-ds-6f4f387c9517-v1').length).toBeGreaterThan(0);
    expect(within(panel).getByText(/not calibrated likelihoods/)).toBeInTheDocument();
    expect(within(panel).getByText(/Alex M\. · a\*\*\*@example\.com/)).toBeInTheDocument();
    const events = await within(panel).findByRole('list', { name: 'Recent events' });
    expect(within(events).getByText('Support ticket')).toBeInTheDocument();
    expect(within(events).getByText('ticket_category: billing')).toBeInTheDocument();
    expect(within(panel).getByText('Login 212')).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Close customer detail' }));
    expect(
      screen.queryByRole('complementary', { name: 'Customer detail' }),
    ).not.toBeInTheDocument();
  });

  it('a Rule_V1 customer’s detail says it is not a model prediction', async () => {
    const host = analystHost();
    const detail = exampleData('customers.detail') as {
      customer: Record<string, unknown>;
      churn: Record<string, unknown>;
    };
    host.overrides.set('customers.detail', {
      ...detail,
      customer: { ...detail.customer, churnRiskSource: 'rule' },
      churn: {
        source: 'rule',
        risk: 'high',
        probability: null,
        willChurn: null,
        modelVersion: null,
        scoredAt: null,
      },
    });
    const { user } = await open('DATA_ANALYST', host);
    await user.click(screen.getByRole('button', { name: /Example Foods/ }));
    const panel = await screen.findByRole('complementary', { name: 'Customer detail' });
    expect(
      await within(panel).findByText(
        /it is not a machine-learning prediction and has no probability/,
      ),
    ).toBeInTheDocument();
    expect(within(panel).queryByText('Probability')).not.toBeInTheDocument();
  });

  it('VIEWER detail: activity is forbidden and never requested', async () => {
    const host = new FakeHost();
    const { user } = await open('VIEWER', host);
    await user.click(screen.getByRole('button', { name: /Example Analytics/ }));
    const panel = await screen.findByRole('complementary', { name: 'Customer detail' });
    expect(await within(panel).findByText('Not available for your role')).toBeInTheDocument();
    expect(within(panel).getAllByText('Hidden for your role').length).toBeGreaterThan(0);
    expect(host.calls.some((c) => c.path.endsWith('/activity'))).toBe(false);
  });

  it('exports the displayed rows as masked CSV', async () => {
    let blob: Blob | undefined;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((value) => {
      blob = value as Blob;
      return 'blob:local/customers';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const { user } = await open('DATA_ANALYST', analystHost());
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(blob).toBeDefined();
    const text = (await blob?.text()) ?? '';
    const lines = text.replace('\uFEFF', '').trim().split('\r\n');
    expect(lines[0]).toBe(
      'Customer ID,Company,Contact,Email,Segment,Subscription,Total spending (USD),Last activity (UTC),Churn probability,Risk level,Risk source',
    );
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain(
      'CUST-0003,Example Logistics,Sam K.,s***@example.org,Starter,Monthly,548.8',
    );
    expect(lines[1]).toContain('0.2991,High,Model');
    expect(lines[2]).toContain('Rule_V1 band,High,Rule_V1');
    expect(text).not.toMatch(/[a-z]{2,}@example/);
  });

  it('shows the empty and the safe error state', async () => {
    const host = new FakeHost();
    host.overrides.set('customers.list', {
      dataMode: 'live',
      asOfDate: '2026-12-23',
      items: [],
      page: 1,
      pageSize: 25,
      total: 0,
    });
    renderApp('/customers', { role: 'ADMIN', host });
    expect(await screen.findByText('No customers match these filters')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeDisabled();
  });

  it('a 403 shows the permission-denied state', async () => {
    const host = new FakeHost();
    host.failures.set('customers.list', { status: 403, code: 'FORBIDDEN_ROLE' });
    renderApp('/customers', { role: 'VIEWER', host });
    expect(await screen.findByText('Not available for your role')).toBeInTheDocument();
  });

  it('demo data is labelled', async () => {
    const host = analystHost();
    host.mode = 'demo';
    await open('ADMIN', host);
    expect(screen.getByText('Demo data', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getAllByRole('note').some((n) => n.textContent.includes('Demo data'))).toBe(true);
  });

  it('a safe error appears in the table region', async () => {
    const host = new FakeHost();
    host.failures.set('customers.list', { status: 502, code: 'INVALID_UPSTREAM_RESPONSE' });
    renderApp('/customers', { role: 'ADMIN', host });
    const alert = await findMainAlert();
    expect(alert).toHaveTextContent(
      'The analytics service sent an unexpected answer. Try again later.',
    );
    expect(alert).toHaveTextContent('Reference: trace-error-0001');
  });
});
