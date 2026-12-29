/**
 * Schema discovery and the masked preview (REST 1.2.0 admin.dataSources.discover,
 * .discovery, .preview). Discovery stores metadata only (names, types, keys,
 * row estimates). A preview shows at most ten rows, with emails and PII masked
 * and sensitive fields hidden by the MCP server; it is never cached or stored.
 */
import { useState } from 'react';
import { useDataSourceMutations, useDiscovery } from '../../../api/queries';
import type {
  DataSourceDetail,
  DiscoveryItem,
  PreviewData,
} from '../../../api/schemas/dataSources';
import { Button } from '../../../components/ui/Button';
import { Card } from '../../../components/ui/Card';
import { Icon } from '../../../components/ui/Icon';
import { Table, TBody, THead, Td, Th, Tr } from '../../../components/ui/Table';
import { useToast } from '../../../components/toast/Toast';
import { formatCount, formatTimestamp } from '../../../lib/format';
import { sourceErrorMessage } from './sourceText';

export const relationLabel = (item: DiscoveryItem) =>
  item.relation.schema ? `${item.relation.schema}.${item.relation.name}` : item.relation.name;

function PreviewTable({ data }: { readonly data: PreviewData }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <Table caption="Masked preview (at most 10 rows, not stored)">
        <THead>
          <Tr>
            {data.columns.map((c) => (
              <Th key={c}>{c}</Th>
            ))}
          </Tr>
        </THead>
        <TBody>
          {data.rows.map((row, i) => (
            <Tr key={String(i)}>
              {data.columns.map((c) => {
                const value = Object.entries(row).find(([key]) => key === c)?.[1];
                return (
                  <Td key={c}>{value === null || value === undefined ? '—' : String(value)}</Td>
                );
              })}
            </Tr>
          ))}
        </TBody>
      </Table>
      <p className="mt-2 text-body-sm text-fg-muted">
        {`${String(data.rows.length)} rows, not stored. Masked: ${data.masked.join(', ') || 'none'}. Hidden: ${
          data.hidden.join(', ') || 'none'
        }.`}
      </p>
    </div>
  );
}

function RelationCard({
  source,
  discoveryId,
  item,
}: {
  readonly source: DataSourceDetail;
  readonly discoveryId: string;
  readonly item: DiscoveryItem;
}) {
  const { preview } = useDataSourceMutations();
  const toast = useToast();
  const [rows, setRows] = useState<PreviewData | null>(null);
  return (
    <details className="rounded-lg border border-line p-3">
      <summary className="cursor-pointer text-body-md text-fg">
        <span className="font-mono text-mono-code">{relationLabel(item)}</span>
        {` · ${item.kind} · ${String(item.fields.length)} fields${
          item.estimatedRows === null ? '' : ` · about ${formatCount(item.estimatedRows)} rows`
        }`}
      </summary>
      <div className="mt-3 overflow-x-auto">
        <Table caption={`Fields of ${relationLabel(item)}`}>
          <THead>
            <Tr>
              <Th>Field</Th>
              <Th>Type</Th>
              <Th>Key</Th>
              <Th>Nullable</Th>
              <Th>Present in sample</Th>
            </Tr>
          </THead>
          <TBody>
            {item.fields.map((f) => (
              <Tr key={f.path}>
                <Td>
                  <span className="font-mono text-mono-code">{f.path}</span>
                </Td>
                <Td>{f.type}</Td>
                <Td>{f.primaryKey ? 'Primary key' : ''}</Td>
                <Td>{f.nullable === null ? '—' : f.nullable ? 'Yes' : 'No'}</Td>
                <Td>{f.presence === null ? '—' : `${String(Math.round(f.presence * 100))}%`}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
        {item.foreignKeys.length > 0 ? (
          <p className="mt-2 text-body-sm text-fg-muted">
            {`Relationships: ${item.foreignKeys
              .map(
                (fk) =>
                  `${fk.fields.join(', ')} → ${fk.target.name}(${fk.targetFields.join(', ')})`,
              )
              .join('; ')}`}
          </p>
        ) : null}
      </div>
      <div className="mt-3 flex gap-2">
        <Button
          size="sm"
          icon={<Icon name="eye" size={16} />}
          loading={preview.isPending}
          onClick={() => {
            preview.mutate(
              { sourceId: source.id, body: { discoveryId, relation: item.relation, limit: 10 } },
              {
                onSuccess: (data) => {
                  setRows(data);
                },
                onError: (error) => {
                  toast.notify({
                    tone: 'danger',
                    title: 'Preview failed',
                    message: sourceErrorMessage(error),
                  });
                },
                onSettled: () => {
                  preview.reset();
                },
              },
            );
          }}
        >
          Preview 10 masked rows
        </Button>
        {rows ? (
          <Button
            size="sm"
            onClick={() => {
              setRows(null);
            }}
          >
            Hide preview
          </Button>
        ) : null}
      </div>
      {rows ? <PreviewTable data={rows} /> : null}
    </details>
  );
}

export function DiscoveryBrowser({
  source,
  discoveryId,
}: {
  readonly source: DataSourceDetail;
  readonly discoveryId: string;
}) {
  const snapshot = useDiscovery(source.id, discoveryId);
  if (snapshot.isPending)
    return <p className="text-body-sm text-fg-muted">Loading the discovered schema…</p>;
  if (!snapshot.data) return null;
  const data = snapshot.data;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-body-sm text-fg-muted">
        {`Discovered ${formatTimestamp(data.createdAt)} on connection version ${String(data.connectionVersion)}: ${String(
          data.relations,
        )} ${source.engine === 'mongodb' ? 'collections' : 'tables and views'}, ${String(data.fields)} fields${
          data.partial ? ' (partial: some objects were skipped or timed out)' : ''
        }. Metadata only; no row values are stored.`}
      </p>
      {data.items.map((item) => (
        <RelationCard key={relationLabel(item)} source={source} discoveryId={data.id} item={item} />
      ))}
    </div>
  );
}

export function DiscoverySection({
  source,
  discoveryId,
  onDiscovered,
}: {
  readonly source: DataSourceDetail;
  readonly discoveryId: string | null;
  readonly onDiscovered: (discoveryId: string) => void;
}) {
  const { discover } = useDataSourceMutations();
  const toast = useToast();
  const latestMapping = source.mappingVersions.at(-1);
  const shown = discoveryId;
  return (
    <Card
      title="Schema discovery"
      description={`Read-only catalogue of what the login can see. ${
        source.engine === 'mongodb'
          ? 'MongoDB fields are inferred from a bounded sample of documents.'
          : ''
      }`}
      actions={
        <Button
          size="sm"
          variant="primary"
          icon={<Icon name="search" size={16} />}
          loading={discover.isPending}
          onClick={() => {
            discover.mutate(source.id, {
              onSuccess: (summary) => {
                onDiscovered(summary.id);
                toast.notify({
                  tone: 'success',
                  title: 'Schema discovered',
                  message: `${String(summary.relations)} objects, ${String(summary.fields)} fields.`,
                });
              },
              onError: (error) => {
                toast.notify({
                  tone: 'danger',
                  title: 'Discovery failed',
                  message: sourceErrorMessage(error),
                });
              },
            });
          }}
        >
          Discover schema
        </Button>
      }
    >
      {shown ? (
        <DiscoveryBrowser source={source} discoveryId={shown} />
      ) : (
        <p className="text-body-md text-fg-muted">
          {latestMapping
            ? 'Run a discovery to browse the schema again or to start a new mapping version.'
            : 'Run a discovery to see the tables, collections and fields this login can read.'}
        </p>
      )}
    </Card>
  );
}
