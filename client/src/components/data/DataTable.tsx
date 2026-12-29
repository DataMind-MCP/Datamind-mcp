import { useMemo, useState, type ReactNode } from 'react';
import { cn } from '../../lib/cn';
import { formatCount } from '../../lib/format';
import { ApiErrorState } from '../states/ApiErrorState';
import { EmptyState } from '../states/StateViews';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Skeleton } from '../ui/Skeleton';
import { Table, TBody, Td, Th, THead, Tr } from '../ui/Table';

export type SortDirection = 'asc' | 'desc';

export interface SortState<Id extends string = string> {
  readonly columnId: Id;
  readonly direction: SortDirection;
}

export interface Column<Row, Id extends string = string> {
  readonly id: Id;
  readonly header: string;
  readonly cell: (row: Row) => ReactNode;
  /** Right-aligned tabular mono cell (numbers, money, percentages). */
  readonly numeric?: boolean;
  /** Mono cell (ids, timestamps). */
  readonly mono?: boolean;
  /** The header becomes a sort button (server sort with `onSortChange`, else client sort by `sortValue`). */
  readonly sortable?: boolean;
  /** Client-side sort key; `null` sorts last in both directions. */
  readonly sortValue?: (row: Row) => string | number | null;
  /** Hidden on narrow screens (the table still scrolls horizontally). */
  readonly hideBelow?: 'md' | 'lg';
}

export interface Pagination {
  /** 1-based page number. */
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly onPageChange: (page: number) => void;
}

export interface DataTableProps<Row, Id extends string = string> {
  readonly caption: string;
  readonly captionHidden?: boolean;
  readonly columns: readonly Column<Row, Id>[];
  /** Undefined while the first page is loading. */
  readonly rows: readonly Row[] | undefined;
  readonly rowKey: (row: Row) => string;
  readonly loading?: boolean;
  /** A newer page is loading while the old rows stay visible. */
  readonly busy?: boolean;
  readonly error?: unknown;
  readonly onRetry?: () => void;
  readonly emptyTitle?: string;
  readonly emptyMessage?: ReactNode;
  /** Controlled sort (server-side): the table shows it and reports clicks. */
  readonly sort?: SortState<Id> | null;
  readonly onSortChange?: (sort: SortState<Id>) => void;
  /** Server pagination. */
  readonly pagination?: Pagination;
  /** Client pagination of `rows` (ignored when `pagination` is set). */
  readonly clientPageSize?: number;
  readonly skeletonRows?: number;
}

const HIDE = { md: 'hidden md:table-cell', lg: 'hidden lg:table-cell' } as const;
const hideClass = (hide: 'md' | 'lg' | undefined) =>
  hide === 'md' ? HIDE.md : hide === 'lg' ? HIDE.lg : null;

const ariaSort = (direction: SortDirection | null) =>
  direction === 'asc' ? 'ascending' : direction === 'desc' ? 'descending' : 'none';

function compare(a: string | number | null, b: string | number | null, direction: SortDirection) {
  if (a === b) return 0;
  // Missing values last in both directions.
  if (a === null) return 1;
  if (b === null) return -1;
  const order =
    typeof a === 'number' && typeof b === 'number'
      ? a - b
      : String(a).localeCompare(String(b), 'en-US', { numeric: true });
  return direction === 'asc' ? order : -order;
}

/** Client-side stable sort. Exported for tests and for screens that sort loaded pages. */
export function sortRows<Row>(
  rows: readonly Row[],
  value: (row: Row) => string | number | null,
  direction: SortDirection,
): Row[] {
  return rows
    .map((row, index) => ({ row, index, key: value(row) }))
    .sort((x, y) => compare(x.key, y.key, direction) || x.index - y.index)
    .map((entry) => entry.row);
}

function PageControls({
  caption,
  page,
  pageSize,
  total,
  onPageChange,
  busy,
}: Pagination & { readonly caption: string; readonly busy: boolean }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = Math.min(total, page * pageSize);
  return (
    <nav
      aria-label={`${caption} pages`}
      className="flex flex-wrap items-center justify-between gap-3 px-1 pt-3"
    >
      <p aria-live="polite" className="text-body-sm text-fg-muted tabular">
        {`Showing ${formatCount(first)}–${formatCount(last)} of ${formatCount(total)}`}
      </p>
      <div className="flex items-center gap-2">
        <span className="text-body-sm text-fg-muted tabular">{`Page ${formatCount(page)} of ${formatCount(pages)}`}</span>
        <Button
          size="sm"
          variant="secondary"
          disabled={page <= 1 || busy}
          icon={<Icon name="chevronLeft" size={16} />}
          onClick={() => {
            onPageChange(page - 1);
          }}
        >
          Previous
        </Button>
        <Button
          size="sm"
          variant="secondary"
          disabled={page >= pages || busy}
          onClick={() => {
            onPageChange(page + 1);
          }}
        >
          Next
          <Icon name="chevronRight" size={16} />
        </Button>
      </div>
    </nav>
  );
}

/**
 * Accessible data table (DESIGN.md "Lists & Data Tables"): a real <table> with
 * a caption, column headers with `aria-sort` and sort buttons, skeleton rows
 * while loading, an empty state, a safe error state (forbidden, model
 * unavailable, or the mapped message with a reference id and a retry),
 * horizontal scrolling and optional column hiding on narrow screens, and
 * server or client pagination. Cells render only what the caller passes in;
 * customer emails must go through `maskEmail`.
 */
export function DataTable<Row, Id extends string = string>({
  caption,
  captionHidden = false,
  columns,
  rows,
  rowKey,
  loading = false,
  busy = false,
  error,
  onRetry,
  emptyTitle = 'No results',
  emptyMessage,
  sort,
  onSortChange,
  pagination,
  clientPageSize,
  skeletonRows = 5,
}: DataTableProps<Row, Id>) {
  const controlled = onSortChange !== undefined;
  const [localSort, setLocalSort] = useState<SortState<Id> | null>(null);
  const [localPage, setLocalPage] = useState(1);
  const activeSort = controlled ? (sort ?? null) : localSort;

  const visible = useMemo(() => {
    if (!rows) return undefined;
    let out: readonly Row[] = rows;
    if (!controlled && localSort) {
      const column = columns.find((c) => c.id === localSort.columnId);
      if (column?.sortValue) out = sortRows(out, column.sortValue, localSort.direction);
    }
    return out;
  }, [rows, controlled, localSort, columns]);

  const clientPaging = !pagination && clientPageSize !== undefined && visible !== undefined;
  const pages = clientPaging ? Math.max(1, Math.ceil(visible.length / clientPageSize)) : 1;
  const page = Math.min(localPage, pages);
  const shown = clientPaging
    ? visible.slice((page - 1) * clientPageSize, page * clientPageSize)
    : visible;

  const toggleSort = (id: Id) => {
    const next: SortState<Id> =
      activeSort?.columnId === id && activeSort.direction === 'asc'
        ? { columnId: id, direction: 'desc' }
        : { columnId: id, direction: 'asc' };
    if (controlled) onSortChange(next);
    else {
      setLocalSort(next);
      setLocalPage(1);
    }
  };

  if (error !== undefined && error !== null) {
    return (
      <section aria-label={caption} className="rounded-lg border border-line bg-surface">
        <ApiErrorState error={error} compact {...(onRetry ? { onRetry } : {})} />
      </section>
    );
  }

  const isLoading = loading || rows === undefined;
  const columnCount = columns.length;

  return (
    <div>
      {isLoading ? <p role="status" className="sr-only">{`Loading ${caption}`}</p> : null}
      <div aria-busy={isLoading || busy} className={cn(busy ? 'opacity-70' : null)}>
        <Table caption={caption} captionHidden={captionHidden}>
          <THead>
            <tr>
              {columns.map((column) => {
                const sorted = activeSort?.columnId === column.id ? activeSort.direction : null;
                const sortable =
                  column.sortable === true && (controlled || column.sortValue !== undefined);
                return (
                  <Th
                    key={column.id}
                    numeric={column.numeric ?? false}
                    aria-sort={sortable ? ariaSort(sorted) : undefined}
                    className={cn(hideClass(column.hideBelow), sortable ? 'p-0' : null)}
                  >
                    {sortable ? (
                      <button
                        type="button"
                        onClick={() => {
                          toggleSort(column.id);
                        }}
                        className={cn(
                          'inline-flex w-full items-center gap-1 px-4 py-2.5 font-medium hover:text-fg',
                          column.numeric ? 'justify-end' : 'justify-start',
                          sorted ? 'text-fg' : null,
                        )}
                      >
                        {column.header}
                        <Icon
                          name={sorted === 'desc' ? 'chevronDown' : 'chevronUp'}
                          size={14}
                          className={sorted ? 'text-accent' : 'opacity-40'}
                        />
                      </button>
                    ) : (
                      column.header
                    )}
                  </Th>
                );
              })}
            </tr>
          </THead>
          <TBody>
            {isLoading
              ? Array.from({ length: skeletonRows }, (_, i) => (
                  <tr key={`skeleton-${String(i)}`}>
                    {columns.map((column) => (
                      <Td key={column.id} className={hideClass(column.hideBelow) ?? undefined}>
                        <Skeleton
                          className={cn('h-4', column.numeric ? 'ml-auto w-16' : 'w-3/4')}
                        />
                      </Td>
                    ))}
                  </tr>
                ))
              : null}
            {!isLoading && shown?.length === 0 ? (
              <tr>
                <td colSpan={columnCount}>
                  <EmptyState compact title={emptyTitle} message={emptyMessage} />
                </td>
              </tr>
            ) : null}
            {!isLoading
              ? shown?.map((row) => (
                  <Tr key={rowKey(row)}>
                    {columns.map((column) => (
                      <Td
                        key={column.id}
                        numeric={column.numeric ?? false}
                        mono={column.mono ?? false}
                        className={hideClass(column.hideBelow) ?? undefined}
                      >
                        {column.cell(row)}
                      </Td>
                    ))}
                  </Tr>
                ))
              : null}
          </TBody>
        </Table>
      </div>
      {pagination && !isLoading ? (
        <PageControls caption={caption} busy={busy} {...pagination} />
      ) : null}
      {clientPaging && pages > 1 ? (
        <PageControls
          caption={caption}
          busy={false}
          page={page}
          pageSize={clientPageSize}
          total={visible.length}
          onPageChange={setLocalPage}
        />
      ) : null}
    </div>
  );
}
