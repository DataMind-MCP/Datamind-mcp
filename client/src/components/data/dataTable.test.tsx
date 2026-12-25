import { screen, within } from '@testing-library/react';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/errors';
import type { CustomerListQuery } from '../../api/endpoints';
import { useCustomers } from '../../api/queries';
import type { CustomerSummary } from '../../api/schemas/dashboard';
import { formatMoney, formatProbability, MISSING } from '../../lib/format';
import { displayCustomerId, maskEmail } from '../../lib/mask';
import { API, fail } from '../../test/fakeHost';
import { server } from '../../test/msw';
import { renderSignedIn } from '../../test/renderApp';
import { ChurnRiskBadge } from './StatusBadges';
import { DataTable, sortRows, type Column, type SortState } from './DataTable';

// Deterministic test fixture (not production data).
interface Item {
  readonly id: string;
  readonly name: string;
  readonly amount: number | null;
}
const ITEMS: readonly Item[] = [
  { id: 'a', name: 'Beta', amount: 20 },
  { id: 'b', name: 'alpha', amount: null },
  { id: 'c', name: 'Gamma', amount: 5 },
];
const COLUMNS: readonly Column<Item>[] = [
  { id: 'name', header: 'Name', cell: (r) => r.name, sortable: true, sortValue: (r) => r.name },
  {
    id: 'amount',
    header: 'Amount',
    numeric: true,
    cell: (r) => formatMoney(r.amount),
    sortable: true,
    sortValue: (r) => r.amount,
  },
  { id: 'id', header: 'Id', mono: true, cell: (r) => r.id, hideBelow: 'md' },
];

const bodyRows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);
const firstCells = () => bodyRows().map((row) => within(row).getAllByRole('cell')[0]?.textContent);

describe('DataTable', () => {
  it('renders a captioned table with column headers and formatted cells', () => {
    render(<DataTable caption="Items" columns={COLUMNS} rows={ITEMS} rowKey={(r) => r.id} />);
    const tableEl = screen.getByRole('table', { name: 'Items' });
    expect(
      within(tableEl)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Name', 'Amount', 'Id']);
    expect(within(tableEl).getByText('$20.00')).toHaveClass('tabular');
    expect(within(tableEl).getByText(MISSING)).toBeInTheDocument();
    // Responsive: the id column hides below 768 px; the region scrolls horizontally.
    expect(within(tableEl).getByRole('columnheader', { name: 'Id' })).toHaveClass(
      'hidden',
      'md:table-cell',
    );
    expect(screen.getByRole('region', { name: 'Items' })).toHaveClass('overflow-x-auto');
  });

  it('sorts on the client with aria-sort; missing values stay last', async () => {
    const user = userEvent.setup();
    render(<DataTable caption="Items" columns={COLUMNS} rows={ITEMS} rowKey={(r) => r.id} />);
    const amountHeader = screen.getByRole('columnheader', { name: /Amount/ });
    expect(amountHeader).toHaveAttribute('aria-sort', 'none');
    expect(screen.getByRole('columnheader', { name: 'Id' })).not.toHaveAttribute('aria-sort');

    await user.click(screen.getByRole('button', { name: /Amount/ }));
    expect(amountHeader).toHaveAttribute('aria-sort', 'ascending');
    expect(firstCells()).toEqual(['Gamma', 'Beta', 'alpha']);
    await user.click(screen.getByRole('button', { name: /Amount/ }));
    expect(amountHeader).toHaveAttribute('aria-sort', 'descending');
    expect(firstCells()).toEqual(['Beta', 'Gamma', 'alpha']);

    await user.click(screen.getByRole('button', { name: /Name/ }));
    expect(firstCells()).toEqual(['alpha', 'Beta', 'Gamma']);
    expect(amountHeader).toHaveAttribute('aria-sort', 'none');
  });

  it('reports sort changes in controlled (server) mode without reordering rows itself', async () => {
    const user = userEvent.setup();
    const onSortChange = vi.fn();
    const sort: SortState = { columnId: 'name', direction: 'asc' };
    render(
      <DataTable
        caption="Items"
        columns={COLUMNS}
        rows={ITEMS}
        rowKey={(r) => r.id}
        sort={sort}
        onSortChange={onSortChange}
      />,
    );
    expect(screen.getByRole('columnheader', { name: /Name/ })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
    await user.click(screen.getByRole('button', { name: /Name/ }));
    expect(onSortChange).toHaveBeenCalledWith({ columnId: 'name', direction: 'desc' });
    expect(firstCells()).toEqual(['Beta', 'alpha', 'Gamma']);
  });

  it('shows server pagination and asks for the next page', async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn();
    render(
      <DataTable
        caption="Items"
        columns={COLUMNS}
        rows={ITEMS}
        rowKey={(r) => r.id}
        pagination={{ page: 1, pageSize: 25, total: 1100, onPageChange }}
      />,
    );
    const nav = screen.getByRole('navigation', { name: 'Items pages' });
    expect(nav).toHaveTextContent('Showing 1–25 of 1,100');
    expect(nav).toHaveTextContent('Page 1 of 44');
    expect(within(nav).getByRole('button', { name: /Previous/ })).toBeDisabled();
    await user.click(within(nav).getByRole('button', { name: /Next/ }));
    expect(onPageChange).toHaveBeenCalledWith(2);
  });

  it('pages loaded rows on the client', async () => {
    const user = userEvent.setup();
    render(
      <DataTable
        caption="Items"
        columns={COLUMNS}
        rows={ITEMS}
        rowKey={(r) => r.id}
        clientPageSize={2}
      />,
    );
    expect(bodyRows()).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: /Next/ }));
    expect(firstCells()).toEqual(['Gamma']);
    expect(screen.getByRole('navigation', { name: 'Items pages' })).toHaveTextContent(
      'Showing 3–3 of 3',
    );
  });

  it('loading: skeleton rows, a status message and aria-busy', () => {
    render(<DataTable caption="Items" columns={COLUMNS} rows={undefined} rowKey={(r) => r.id} />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading Items');
    expect(bodyRows()).toHaveLength(5);
    expect(screen.getByRole('table').closest('[aria-busy]')).toHaveAttribute('aria-busy', 'true');
  });

  it('empty: one row with the empty state', () => {
    render(
      <DataTable
        caption="Items"
        columns={COLUMNS}
        rows={[]}
        rowKey={(r) => r.id}
        emptyTitle="No customers match these filters"
      />,
    );
    expect(screen.getByText('No customers match these filters')).toBeInTheDocument();
  });

  it('error: safe message, reference id and a retry; 403 shows the forbidden state', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const { rerender } = render(
      <DataTable
        caption="Items"
        columns={COLUMNS}
        rows={undefined}
        rowKey={(r) => r.id}
        error={
          new ApiError({ kind: 'http', status: 503, code: 'MCP_UNAVAILABLE', traceId: 'trace-77' })
        }
        onRetry={onRetry}
      />,
    );
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(
      'The analytics service is unavailable right now. Try again shortly.',
    );
    expect(alert).toHaveTextContent('Reference: trace-77');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    rerender(
      <DataTable
        caption="Items"
        columns={COLUMNS}
        rows={undefined}
        rowKey={(r) => r.id}
        error={new ApiError({ kind: 'http', status: 403, code: 'FORBIDDEN_ROLE' })}
        onRetry={onRetry}
      />,
    );
    expect(screen.getByText('Not available for your role')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('sortRows is stable', () => {
    const rows = [
      { k: 1, n: 'x' },
      { k: 1, n: 'y' },
      { k: 0, n: 'z' },
    ];
    expect(sortRows(rows, (r) => r.k, 'asc').map((r) => r.n)).toEqual(['z', 'x', 'y']);
    expect(sortRows(rows, (r) => r.k, 'desc').map((r) => r.n)).toEqual(['x', 'y', 'z']);
  });
});

describe('masking helpers', () => {
  it.each([
    ['a***@example.com', 'a***@example.com'],
    ['alex.morgan@example.com', 'a***@example.com'],
    ['not an email', MISSING],
    ['', MISSING],
    [null, MISSING],
  ])('maskEmail(%s) = %s', (value, expected) => {
    expect(maskEmail(value)).toBe(expected);
  });

  it('displayCustomerId shows only contract customer ids', () => {
    expect(displayCustomerId('CUST-0001')).toBe('CUST-0001');
    expect(displayCustomerId('<b>x</b>')).toBe(MISSING);
  });
});

/** A customer table over the real hook and API client, served by MSW contract examples. */
function CustomerTable() {
  const [query, setQuery] = useState<CustomerListQuery>({ pageSize: 25, page: 1 });
  const result = useCustomers(query);
  const columns: readonly Column<CustomerSummary>[] = [
    {
      id: 'customerId',
      header: 'Customer',
      mono: true,
      cell: (c) => displayCustomerId(c.customerId),
      sortable: true,
    },
    { id: 'companyName', header: 'Company', cell: (c) => c.companyName, sortable: true },
    { id: 'contactEmail', header: 'Contact', cell: (c) => maskEmail(c.contactEmail) },
    {
      id: 'monthlySpend',
      header: 'Monthly spend',
      numeric: true,
      cell: (c) => formatMoney(c.monthlySpend),
      sortable: true,
    },
    { id: 'churnRisk', header: 'Risk', cell: (c) => <ChurnRiskBadge risk={c.churnRisk} /> },
    {
      id: 'churnProbability',
      header: 'Probability',
      numeric: true,
      cell: (c) => formatProbability(c.churnProbability),
    },
  ];
  return (
    <DataTable
      caption="Customers"
      columns={columns}
      rows={result.data?.items}
      rowKey={(c) => c.customerId}
      busy={result.isPlaceholderData}
      error={result.error}
      onRetry={() => void result.refetch()}
      sort={query.sort ? { columnId: query.sort, direction: query.order ?? 'asc' } : null}
      onSortChange={(next) => {
        setQuery((q) => ({
          ...q,
          sort: next.columnId as CustomerListQuery['sort'],
          order: next.direction,
        }));
      }}
      {...(result.data
        ? {
            pagination: {
              page: result.data.page,
              pageSize: result.data.pageSize,
              total: result.data.total,
              onPageChange: (page: number) => {
                setQuery((q) => ({ ...q, page }));
              },
            },
          }
        : {})}
    />
  );
}

describe('DataTable with validated API data (MSW contract examples)', () => {
  it('renders the customer list with masked emails, money and the server total', async () => {
    const { host } = await renderSignedIn(<CustomerTable />, 'VIEWER');
    const tableEl = await screen.findByRole('table', { name: 'Customers' });
    expect(await within(tableEl).findByText('CUST-0001')).toBeInTheDocument();
    expect(within(tableEl).getByText('a***@example.com')).toBeInTheDocument();
    expect(within(tableEl).getByText('$49.00')).toBeInTheDocument();
    expect(within(tableEl).getByText('Medium risk')).toBeInTheDocument();
    // VIEWER: the contract example has no probability, shown as missing, never 0.
    expect(within(tableEl).getAllByText(MISSING).length).toBeGreaterThan(0);
    expect(screen.getByRole('navigation', { name: 'Customers pages' })).toHaveTextContent(
      'of 1,100',
    );
    expect(host.count('/customers')).toBe(1);
  });

  it('sends the sort to the Host as query values', async () => {
    const urls: URL[] = [];
    const { host } = await renderSignedIn(<CustomerTable />, 'DATA_ANALYST');
    await screen.findByText('CUST-0001');
    server.events.on('request:start', ({ request }) => {
      urls.push(new URL(request.url));
    });
    await userEvent.setup().click(screen.getByRole('button', { name: /Monthly spend/ }));
    await vi.waitFor(() => {
      expect(host.count('/customers')).toBe(2);
    });
    const last = urls.at(-1);
    expect(last?.searchParams.get('sort')).toBe('monthlySpend');
    expect(last?.searchParams.get('order')).toBe('asc');
    server.events.removeAllListeners();
  });

  it('shows the safe error with the reference id when the Host fails', async () => {
    let calls = 0;
    await renderSignedIn(<CustomerTable />, 'ADMIN', {
      overrides: [
        http.get(`${API}/customers`, () => {
          calls += 1;
          return fail(503, 'MCP_UNAVAILABLE');
        }),
      ],
    });
    // 503 is transient: one automatic retry (after about a second), then the error state.
    const reference = await screen.findByText('Reference: trace-error-0001', {}, { timeout: 4000 });
    const alert = reference.closest('[role="alert"]');
    if (!(alert instanceof HTMLElement)) throw new Error('no alert');
    expect(alert).toHaveTextContent(
      'The analytics service is unavailable right now. Try again shortly.',
    );
    expect(alert).not.toHaveTextContent('raw server text');
    expect(calls).toBe(2);
  });
});
