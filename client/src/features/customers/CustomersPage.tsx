import { useEffect, useMemo, useState } from 'react';
import type { CustomerListQuery, CustomerSort } from '../../api/endpoints';
import { useCustomers } from '../../api/queries';
import {
  churnRiskSchema,
  customerStatusSchema,
  industrySchema,
  planTierSchema,
  regionSchema,
  type Role,
} from '../../api/schemas/common';
import type { CustomerSummary } from '../../api/schemas/dashboard';
import { useCurrentUser } from '../../app/ServicesProvider';
import { DataModeBadge } from '../../components/data/DataModeBadge';
import { DataTable, type Column, type SortState } from '../../components/data/DataTable';
import { ChurnRiskBadge, ChurnSourceBadge } from '../../components/data/StatusBadges';
import { PageHeader } from '../../components/layout/PageHeader';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { SelectField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { csvFileName, downloadCsv, toCsv, type CsvColumn } from '../../lib/csv';
import { formatCount, formatDate, formatMoney, formatTimestamp } from '../../lib/format';
import {
  customerStatusLabel,
  industryLabel,
  planTierLabel,
  regionLabel,
  riskLabel,
  subscriptionLabel,
} from '../../lib/labels';
import { displayCustomerId, maskEmail } from '../../lib/mask';
import { ChurnProbability, probabilityText } from './churnDisplay';
import { CustomerDetail } from './CustomerDetail';

const PAGE_SIZE = 25;
const SEARCH_DELAY_MS = 300;

type Filters = Pick<CustomerListQuery, 'planTier' | 'industry' | 'region' | 'status' | 'churnRisk'>;
type ColumnId =
  | 'customerId'
  | 'companyName'
  | 'contactEmail'
  | 'planTier'
  | 'subscriptionType'
  | 'totalSpending'
  | 'lastLoginDays'
  | 'churnProbability'
  | 'churnRisk';

/** Table columns that map to a contract sort key (customers.list `sort`). */
const SORT_KEYS: ReadonlySet<string> = new Set<CustomerSort>([
  'customerId',
  'companyName',
  'monthlySpend',
  'totalSpending',
  'lastLoginDays',
  'churnProbability',
  'signupDate',
]);

const SORT_OPTIONS: readonly {
  readonly value: string;
  readonly label: string;
  readonly analystOnly?: boolean;
}[] = [
  { value: 'customerId:asc', label: 'Customer ID (A → Z)' },
  { value: 'companyName:asc', label: 'Company (A → Z)' },
  { value: 'totalSpending:desc', label: 'Total spending (high → low)' },
  { value: 'monthlySpend:desc', label: 'Monthly spend (high → low)' },
  { value: 'lastLoginDays:desc', label: 'Days since last login (most first)' },
  { value: 'churnProbability:desc', label: 'Churn probability (high → low)', analystOnly: true },
  { value: 'signupDate:asc', label: 'Signup date (oldest first)' },
];

const options = (values: readonly string[], label: (v: string) => string, all: string) => [
  { value: '', label: all },
  ...values.map((value) => ({ value, label: label(value) })),
];

function columnsFor(
  role: Role,
  onSelect: (id: string) => void,
  selected: string | null,
): readonly Column<CustomerSummary, ColumnId>[] {
  return [
    {
      id: 'customerId',
      header: 'Customer ID',
      mono: true,
      cell: (c) => displayCustomerId(c.customerId),
      sortable: true,
    },
    {
      id: 'companyName',
      header: 'Company',
      sortable: true,
      cell: (c) => (
        <button
          type="button"
          aria-pressed={selected === c.customerId}
          onClick={() => {
            onSelect(c.customerId);
          }}
          className="text-left"
        >
          <span className="block font-medium text-fg hover:text-primary">{c.companyName}</span>
          {c.contactName ? (
            <span className="block text-body-sm text-fg-muted">{c.contactName}</span>
          ) : null}
        </button>
      ),
    },
    {
      id: 'contactEmail',
      header: 'Email',
      cell: (c) => maskEmail(c.contactEmail),
      hideBelow: 'lg',
    },
    { id: 'planTier', header: 'Segment', cell: (c) => planTierLabel(c.planTier), hideBelow: 'md' },
    {
      id: 'subscriptionType',
      header: 'Subscription',
      cell: (c) => subscriptionLabel(c.subscriptionType),
      hideBelow: 'lg',
    },
    {
      id: 'totalSpending',
      header: 'Total spending',
      numeric: true,
      cell: (c) => formatMoney(c.totalSpending),
      sortable: true,
    },
    {
      id: 'lastLoginDays',
      header: 'Last activity',
      cell: (c) => formatTimestamp(c.lastActivityAt),
      sortable: true,
      hideBelow: 'md',
      mono: true,
    },
    {
      id: 'churnProbability',
      header: 'Churn probability',
      numeric: true,
      // VIEWER may not sort by probability (contract field rule).
      sortable: role !== 'VIEWER',
      cell: (c) => (
        <ChurnProbability source={c.churnRiskSource} probability={c.churnProbability} role={role} />
      ),
    },
    {
      id: 'churnRisk',
      header: 'Risk level',
      cell: (c) => (
        <span className="flex flex-wrap items-center gap-1.5">
          <ChurnRiskBadge risk={c.churnRisk} />
          <ChurnSourceBadge source={c.churnRiskSource} />
        </span>
      ),
    },
  ];
}

/** CSV of the rows on screen: the same columns as the table, already masked (OD-P6-12). */
function csvColumns(role: Role): readonly CsvColumn<CustomerSummary>[] {
  return [
    { header: 'Customer ID', value: (c) => displayCustomerId(c.customerId) },
    { header: 'Company', value: (c) => c.companyName },
    { header: 'Contact', value: (c) => c.contactName },
    { header: 'Email', value: (c) => maskEmail(c.contactEmail) },
    { header: 'Segment', value: (c) => planTierLabel(c.planTier) },
    { header: 'Subscription', value: (c) => subscriptionLabel(c.subscriptionType) },
    { header: 'Total spending (USD)', value: (c) => c.totalSpending },
    { header: 'Last activity (UTC)', value: (c) => c.lastActivityAt },
    {
      header: 'Churn probability',
      value: (c) =>
        c.churnRiskSource === 'model' && c.churnProbability !== null
          ? c.churnProbability
          : probabilityText(c.churnRiskSource, c.churnProbability, role),
    },
    { header: 'Risk level', value: (c) => riskLabel(c.churnRisk) },
    { header: 'Risk source', value: (c) => (c.churnRiskSource === 'model' ? 'Model' : 'Rule_V1') },
  ];
}

/**
 * Customer Analytics (Stitch `customer_analytics`, P6-15): `GET /customers`
 * with server-side search, filters, sort and pages; the detail panel reads
 * `GET /customers/{id}` and (analysts) its activity. Each row shows its own
 * churn source: a stored model prediction, or a Rule_V1 band with no
 * probability. Emails are masked by the Host and again here. "Run Churn Scan",
 * the per-driver breakdown and spending history have no API and are omitted.
 */
export function CustomersPage() {
  const user = useCurrentUser();
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<Filters>({});
  const [sort, setSort] = useState<SortState<ColumnId> | null>({
    columnId: 'customerId',
    direction: 'asc',
  });
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    const next = searchInput.trim();
    // Only a changed search resets the page: before P6-18 the timer also ran on
    // mount, so a page chosen in the first 300 ms was set back to 1.
    if (next === search) return undefined;
    const timer = setTimeout(() => {
      setSearch(next);
      setPage(1);
    }, SEARCH_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [searchInput, search]);

  const query: CustomerListQuery = {
    ...filters,
    ...(search ? { search } : {}),
    ...(sort && SORT_KEYS.has(sort.columnId)
      ? { sort: sort.columnId as CustomerSort, order: sort.direction }
      : {}),
    page,
    pageSize: PAGE_SIZE,
  };
  const customers = useCustomers(query);
  const data = customers.data;
  const columns = useMemo(
    () => columnsFor(user.role, setSelected, selected),
    [user.role, selected],
  );

  const setFilter = (key: keyof Filters, value: string) => {
    setFilters((current) => {
      const next = { ...current };
      if (value) Object.assign(next, { [key]: value });
      else Reflect.deleteProperty(next, key);
      return next;
    });
    setPage(1);
  };

  const sortValue = sort ? `${sort.columnId}:${sort.direction}` : '';
  const exportRows = () => {
    if (!data) return;
    downloadCsv(
      csvFileName('customers', `page-${String(data.page)}`, data.asOfDate, data.dataMode),
      toCsv(csvColumns(user.role), data.items),
    );
  };

  return (
    <>
      <PageHeader
        title="Customer Analytics"
        description="Customer records, subscriptions, activity and churn risk. Each customer's risk comes from the model when a stored prediction exists, otherwise from Rule_V1."
        eyebrow={
          data ? (
            <>
              <DataModeBadge mode={data.dataMode} />
              <Badge
                mono
              >{`${formatCount(data.total)} customers · as of ${formatDate(data.asOfDate)}`}</Badge>
            </>
          ) : null
        }
        actions={
          <Button
            variant="secondary"
            icon={<Icon name="download" size={16} />}
            disabled={!data || data.items.length === 0}
            onClick={exportRows}
          >
            Export CSV
          </Button>
        }
      />

      <section
        aria-label="Search and filters"
        className="mb-4 flex flex-col gap-3 rounded-xl border border-line bg-surface p-4"
      >
        <div className="relative">
          <Icon
            name="search"
            size={16}
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-fg-muted"
          />
          <label htmlFor="customer-search" className="sr-only">
            Search customers
          </label>
          <input
            id="customer-search"
            type="search"
            maxLength={100}
            value={searchInput}
            placeholder="Search by customer ID or company name…"
            onChange={(event) => {
              setSearchInput(event.target.value);
            }}
            className="h-10 w-full rounded-lg border border-line-strong bg-canvas pr-3 pl-9 text-body-md text-fg placeholder:text-fg-muted focus:border-accent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-focus"
          />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <SelectField
            label="Segment"
            value={filters.planTier ?? ''}
            options={options(planTierSchema.options, planTierLabel, 'All segments')}
            onChange={(e) => {
              setFilter('planTier', e.target.value);
            }}
          />
          <SelectField
            label="Industry"
            value={filters.industry ?? ''}
            options={options(industrySchema.options, industryLabel, 'All industries')}
            onChange={(e) => {
              setFilter('industry', e.target.value);
            }}
          />
          <SelectField
            label="Region"
            value={filters.region ?? ''}
            options={options(regionSchema.options, regionLabel, 'All regions')}
            onChange={(e) => {
              setFilter('region', e.target.value);
            }}
          />
          <SelectField
            label="Status"
            value={filters.status ?? ''}
            options={options(customerStatusSchema.options, customerStatusLabel, 'All statuses')}
            onChange={(e) => {
              setFilter('status', e.target.value);
            }}
          />
          <SelectField
            label="Risk level"
            value={filters.churnRisk ?? ''}
            options={options(churnRiskSchema.options, riskLabel, 'All risk levels')}
            onChange={(e) => {
              setFilter('churnRisk', e.target.value);
            }}
          />
          <SelectField
            label="Sort"
            value={sortValue}
            options={SORT_OPTIONS.filter((o) => !o.analystOnly || user.role !== 'VIEWER')}
            onChange={(e) => {
              const [columnId, direction] = e.target.value.split(':');
              setSort({
                columnId: (columnId ?? 'customerId') as ColumnId,
                direction: direction === 'desc' ? 'desc' : 'asc',
              });
              setPage(1);
            }}
          />
        </div>
        <p className="text-body-sm text-fg-muted">
          Search, filters, sort and pages are applied by the Host to all customers. Export CSV saves
          the rows of the current page with masked emails.
        </p>
      </section>

      <div className="flex flex-col gap-6 xl:flex-row xl:items-start">
        <div className="min-w-0 flex-1">
          <DataTable
            caption="Customers"
            columns={columns}
            rows={data?.items}
            rowKey={(c) => c.customerId}
            loading={customers.isPending}
            busy={customers.isPlaceholderData}
            error={customers.error ?? undefined}
            onRetry={() => void customers.refetch()}
            emptyTitle="No customers match these filters"
            emptyMessage="Change the search or the filters."
            sort={sort}
            onSortChange={(next) => {
              // Columns without a contract sort key are not sortable; this keeps a stale value out.
              if (SORT_KEYS.has(next.columnId)) setSort(next);
              setPage(1);
            }}
            {...(data
              ? {
                  pagination: {
                    page: data.page,
                    pageSize: data.pageSize,
                    total: data.total,
                    onPageChange: setPage,
                  },
                }
              : {})}
          />
        </div>
        {selected ? (
          <CustomerDetail
            key={selected}
            customerId={selected}
            role={user.role}
            onClose={() => {
              setSelected(null);
            }}
          />
        ) : null}
      </div>
    </>
  );
}
