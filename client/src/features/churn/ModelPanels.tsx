import type { ModelMetricsData } from '../../api/schemas/dashboard';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';
import { Table, TBody, Td, Th, THead, Tr } from '../../components/ui/Table';
import { formatCount, formatPercent, formatProbability, MISSING } from '../../lib/format';

/** Metrics of a trained model (the caller renders these panels only when `status` is `trained`). */
type Trained = ModelMetricsData;

function Metric({
  label,
  value,
  note,
}: {
  readonly label: string;
  readonly value: string;
  readonly note?: string;
}) {
  return (
    <div className="rounded-lg border border-line bg-canvas p-4">
      <dt className="text-label-md text-fg-muted">{label}</dt>
      <dd className="mt-1 font-mono text-mono-metric text-fg tabular">{value}</dd>
      {note ? <dd className="mt-1 text-body-sm text-fg-muted">{note}</dd> : null}
    </div>
  );
}

/** Holdout metrics, split, thresholds and confusion matrix, all copied from the model metadata by the Host. */
export function PerformancePanel({ data }: { readonly data: Trained }) {
  const m = data.testMetrics;
  const split = data.split;
  const cm = data.confusionMatrix;
  return (
    <Card
      title="Model performance"
      description={
        split
          ? `Holdout set of ${formatCount(split.test)} customers; trained on ${formatCount(split.train)} with ${formatCount(split.cvFolds)}-fold cross-validation.`
          : 'Holdout evaluation'
      }
      actions={
        data.syntheticData ? (
          <Badge tone="warning" mono>
            Synthetic data
          </Badge>
        ) : null
      }
    >
      <dl className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Metric label="PR-AUC" value={formatProbability(m?.prAuc)} note="main selection metric" />
        <Metric label="ROC-AUC" value={formatProbability(m?.rocAuc)} />
        <Metric label="F1" value={formatProbability(m?.f1)} />
        <Metric label="Recall" value={formatPercent(m?.recall, 2)} />
        <Metric label="Precision" value={formatPercent(m?.precision, 2)} />
        <Metric
          label="Accuracy"
          value={formatPercent(m?.accuracy, 2)}
          note="of little use with rare churn"
        />
      </dl>
      {data.thresholds ? (
        <p className="mt-4 text-body-sm text-fg-muted">
          {`Decision threshold ${formatProbability(data.thresholds.decision, 4)}; risk bands: medium from ${formatProbability(data.thresholds.mediumFrom, 4)}, high from ${formatProbability(data.thresholds.highFrom, 4)}.`}
        </p>
      ) : null}
      {cm ? (
        <div className="mt-4 max-w-sm">
          <Table caption="Confusion matrix on the holdout set">
            <THead>
              <tr>
                <Th />
                <Th numeric>Predicted churn</Th>
                <Th numeric>Predicted stay</Th>
              </tr>
            </THead>
            <TBody>
              <Tr>
                <Th scope="row" className="font-normal text-fg">
                  Churned
                </Th>
                <Td numeric>{formatCount(cm.tp)}</Td>
                <Td numeric>{formatCount(cm.fn)}</Td>
              </Tr>
              <Tr>
                <Th scope="row" className="font-normal text-fg">
                  Stayed
                </Th>
                <Td numeric>{formatCount(cm.fp)}</Td>
                <Td numeric>{formatCount(cm.tn)}</Td>
              </Tr>
            </TBody>
          </Table>
        </div>
      ) : null}
      <p className="mt-4 rounded-md border border-warning bg-warning-surface px-3 py-2 text-body-sm text-warning">
        Evaluated on synthetic data, not on production customers: these figures describe the model
        on generated data only. Probabilities are model scores and are not calibrated.
      </p>
    </Card>
  );
}

/** Cross-validation results of every candidate model (model selection). */
export function CandidatesPanel({ data }: { readonly data: Trained }) {
  if (data.candidates.length === 0) return null;
  return (
    <Card
      title="Model selection"
      description="Cross-validation results of every candidate compared during training (as recorded in the model metadata)."
    >
      <Table caption="Candidate models (cross-validation)" captionHidden>
        <THead>
          <tr>
            <Th>Candidate</Th>
            <Th numeric>PR-AUC (mean ± sd)</Th>
            <Th numeric>ROC-AUC</Th>
            <Th numeric>Precision</Th>
            <Th numeric>Recall</Th>
            <Th numeric>F1</Th>
            <Th numeric>Threshold</Th>
          </tr>
        </THead>
        <TBody>
          {data.candidates.map((c) => {
            const cv = c.crossValidation;
            return (
              <Tr key={c.name}>
                <Th scope="row" className="font-mono text-mono-code font-normal text-fg">
                  {c.name}
                </Th>
                <Td
                  numeric
                >{`${formatProbability(cv.prAucMean)} ± ${formatProbability(cv.prAucStd)}`}</Td>
                <Td numeric>{formatProbability(cv.rocAucMean)}</Td>
                <Td numeric>{formatPercent(cv.precision)}</Td>
                <Td numeric>{formatPercent(cv.recall)}</Td>
                <Td numeric>{formatProbability(cv.f1)}</Td>
                <Td numeric>{formatProbability(cv.threshold, 4)}</Td>
              </Tr>
            );
          })}
        </TBody>
      </Table>
    </Card>
  );
}

/** Ranked feature names and the method; the metadata holds no importance values, so none are shown (OD-P6-10). */
export function FeaturePanel({ data }: { readonly data: Trained }) {
  const method = data.featureImportance[0]?.method ?? MISSING;
  return (
    <Card
      title="Feature importance"
      description={`Ranked by ${method}. Values are not published in the model metadata.`}
    >
      {data.featureImportance.length === 0 ? (
        <p className="text-body-sm text-fg-muted">No feature ranking in the model metadata.</p>
      ) : (
        <ol className="flex flex-col gap-2">
          {[...data.featureImportance]
            .sort((a, b) => a.rank - b.rank)
            .map((f) => (
              <li
                key={f.feature}
                className="flex items-center gap-3 rounded-lg border border-line bg-canvas px-3 py-2"
              >
                <span className="w-8 font-mono text-mono-label text-fg-muted">{`#${String(f.rank)}`}</span>
                <span className="font-mono text-mono-code text-fg">{f.feature}</span>
              </li>
            ))}
        </ol>
      )}
    </Card>
  );
}
