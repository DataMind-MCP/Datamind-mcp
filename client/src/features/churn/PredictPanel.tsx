import { useId, useState, type SubmitEvent } from 'react';
import { usePredictChurn } from '../../api/queries';
import { ApiErrorState } from '../../components/states/ApiErrorState';
import { ChurnRiskBadge } from '../../components/data/StatusBadges';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Table, TBody, Td, Th, THead, Tr } from '../../components/ui/Table';
import { formatProbability } from '../../lib/format';

const MAX_IDS = 50;
const CUSTOMER_ID = /^CUST-[0-9]{4,}$/;

/** Unique ids from free text (commas, spaces or lines); upper-cased. */
export function parseCustomerIds(text: string): {
  readonly ids: string[];
  readonly invalid: string[];
} {
  const tokens = text
    .split(/[\s,;]+/)
    .map((t) => t.trim().toUpperCase())
    .filter(Boolean);
  const unique = [...new Set(tokens)];
  return {
    ids: unique.filter((t) => CUSTOMER_ID.test(t)),
    invalid: unique.filter((t) => !CUSTOMER_ID.test(t)),
  };
}

/**
 * On-demand scoring (`POST /churn/predict`, ADMIN and DATA_ANALYST): the active
 * model scores the given customers at the as-of date. Nothing is stored and no
 * batch is started; unknown and already-churned ids come back as not found.
 */
export function PredictPanel() {
  const predict = usePredictChurn();
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const inputId = useId();
  const hintId = useId();

  const onSubmit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { ids, invalid } = parseCustomerIds(text);
    if (invalid.length > 0) {
      setProblem(
        `Not a customer id: ${invalid.slice(0, 3).join(', ')}${invalid.length > 3 ? '…' : ''}`,
      );
      return;
    }
    if (ids.length === 0) {
      setProblem('Enter at least one customer id, for example CUST-0001.');
      return;
    }
    if (ids.length > MAX_IDS) {
      setProblem(`Enter at most ${String(MAX_IDS)} customer ids.`);
      return;
    }
    setProblem(null);
    predict.mutate(ids);
  };

  const result = predict.data;
  return (
    <Card
      title="Score customers"
      description="Ask the active model for a prediction now. Scores are computed on request and are not stored."
    >
      <form
        noValidate
        onSubmit={onSubmit}
        aria-label="Score customers"
        className="flex flex-col gap-3"
      >
        <label htmlFor={inputId} className="text-label-md text-fg-muted">
          Customer ids
        </label>
        <textarea
          id={inputId}
          rows={2}
          value={text}
          aria-describedby={hintId}
          aria-invalid={problem ? true : undefined}
          placeholder="CUST-0001, CUST-0002"
          onChange={(event) => {
            setText(event.target.value);
          }}
          className="w-full rounded-lg border border-line-strong bg-canvas px-3.5 py-2 font-mono text-mono-code text-fg placeholder:text-fg-muted focus:border-accent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-focus aria-[invalid=true]:border-danger"
        />
        <p
          id={hintId}
          className={problem ? 'text-body-sm text-danger' : 'text-body-sm text-fg-muted'}
          role={problem ? 'alert' : undefined}
        >
          {problem ?? `Up to ${String(MAX_IDS)} ids, separated by commas, spaces or lines.`}
        </p>
        <div>
          <Button type="submit" variant="primary" loading={predict.isPending}>
            Score
          </Button>
        </div>
      </form>
      {predict.error ? (
        <div className="mt-4">
          <ApiErrorState compact error={predict.error} />
        </div>
      ) : null}
      {result ? (
        <div className="mt-4 flex flex-col gap-3">
          <p className="flex flex-wrap items-center gap-2 text-body-sm text-fg-muted">
            Scored by
            <Badge tone="ai" mono>
              {result.modelVersion}
            </Badge>
            {result.dataMode === 'demo' ? (
              <Badge tone="warning" mono>
                Demo data
              </Badge>
            ) : null}
          </p>
          {result.predictions.length > 0 ? (
            <Table caption="Predictions">
              <THead>
                <tr>
                  <Th>Customer</Th>
                  <Th numeric>Probability</Th>
                  <Th>Risk</Th>
                  <Th>Predicted to churn</Th>
                </tr>
              </THead>
              <TBody>
                {result.predictions.map((p) => (
                  <Tr key={p.customerId}>
                    <Td mono>{p.customerId}</Td>
                    <Td numeric>{formatProbability(p.churnProbability)}</Td>
                    <Td>
                      <ChurnRiskBadge risk={p.churnRisk} />
                    </Td>
                    <Td>{p.willChurn ? 'Yes' : 'No'}</Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          ) : null}
          {result.notFound.length > 0 ? (
            <p className="text-body-sm text-fg-muted">
              {`Not found or already churned: ${result.notFound.join(', ')}`}
            </p>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
}
