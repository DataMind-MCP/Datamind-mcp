import { useSelectableSources } from '../../api/queries';
import type { SelectableSource } from '../../api/schemas/dataSources';
import { ApiErrorState } from '../../components/states/ApiErrorState';
import { SelectField } from '../../components/ui/Field';
import { SkeletonLines } from '../../components/ui/Skeleton';
import { INTERNAL_SOURCE, type WorkspaceSource } from './useConversation';

/** What the selected source means for the answer (EDS section 6, D3, D8). */
export function sourceNote(source: SelectableSource | undefined): string {
  if (!source || source.kind === 'internal') {
    return 'Answers use DataMind’s internal dataset.';
  }
  const parts = [`Answers are labelled "External source: ${source.label}".`];
  parts.push(
    source.aiProcessing
      ? 'An administrator allowed AI processing: aggregated values from this source may be sent to the active AI provider.'
      : 'AI processing is not allowed for this source: answers use the offline local-rule engine and no values are sent to a hosted AI provider.',
  );
  parts.push('Churn prediction is not available for external sources.');
  return parts.join(' ');
}

/**
 * The workspace's data source (REST 1.2.0 analytics.dataSources). The choice
 * stays in this page for the signed-in session; the Host checks the grant and
 * the source status again for every question.
 */
export function SourcePicker({
  value,
  onChange,
  disabled,
}: {
  readonly value: WorkspaceSource;
  readonly onChange: (source: WorkspaceSource) => void;
  readonly disabled: boolean;
}) {
  const sources = useSelectableSources();
  if (sources.isPending) return <SkeletonLines label="Loading data sources" lines={1} />;
  if (sources.error) return <ApiErrorState compact error={sources.error} />;
  const items = sources.data.items;
  const selected = items.find((item) => item.id === value.id);
  return (
    <div className="flex flex-col gap-1">
      <SelectField
        label="Data source"
        value={selected ? selected.id : INTERNAL_SOURCE.id}
        disabled={disabled}
        hint={sourceNote(selected)}
        options={items.map((item) => ({
          value: item.id,
          label: item.kind === 'internal' ? item.label : `External source: ${item.label}`,
        }))}
        onChange={(event) => {
          const next = items.find((item) => item.id === event.target.value);
          onChange(next ? { id: next.id, label: next.label } : INTERNAL_SOURCE);
        }}
      />
    </div>
  );
}
