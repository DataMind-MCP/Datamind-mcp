import { useCustomer, useCustomerActivity } from '../../api/queries';
import type { Role } from '../../api/schemas/common';
import type { CustomerActivityData, CustomerDetailData } from '../../api/schemas/dashboard';
import { ChurnRiskBadge, ChurnSourceBadge } from '../../components/data/StatusBadges';
import { ApiErrorState } from '../../components/states/ApiErrorState';
import { EmptyState, ForbiddenState } from '../../components/states/StateViews';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Icon } from '../../components/ui/Icon';
import { SkeletonLines } from '../../components/ui/Skeleton';
import {
  formatCount,
  formatDate,
  formatMoney,
  formatNumber,
  formatTimestamp,
  MISSING,
} from '../../lib/format';
import {
  customerStatusLabel,
  eventTypeLabel,
  industryLabel,
  planTierLabel,
  regionLabel,
  subscriptionLabel,
} from '../../lib/labels';
import { maskEmail } from '../../lib/mask';
import { probabilityText } from './churnDisplay';

function Fact({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="rounded-lg border border-line bg-canvas p-3">
      <dt className="text-label-md text-fg-muted">{label}</dt>
      <dd className="mt-1 font-mono text-mono-code text-fg tabular">{value}</dd>
    </div>
  );
}

function ChurnBlock({ data, role }: { readonly data: CustomerDetailData; readonly role: Role }) {
  const churn = data.churn;
  return (
    <section
      aria-labelledby="detail-churn"
      className="rounded-lg border border-line bg-ai-surface p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 id="detail-churn" className="flex items-center gap-2 text-title-md text-fg">
          <Icon name="sparkles" size={16} className="text-ai-text" />
          Churn risk
        </h3>
        <span className="flex items-center gap-2">
          <ChurnRiskBadge risk={churn.risk} />
          <ChurnSourceBadge source={churn.source} />
        </span>
      </div>
      {churn.source === 'model' ? (
        <dl className="grid grid-cols-2 gap-3">
          <Fact label="Probability" value={probabilityText('model', churn.probability, role)} />
          <Fact
            label="Predicted to churn"
            value={
              churn.willChurn === null
                ? role === 'VIEWER'
                  ? 'Hidden for your role'
                  : MISSING
                : churn.willChurn
                  ? 'Yes'
                  : 'No'
            }
          />
          <Fact label="Model version" value={churn.modelVersion ?? MISSING} />
          <Fact label="Scored" value={formatTimestamp(churn.scoredAt)} />
        </dl>
      ) : (
        <p className="text-body-sm text-fg-muted">
          No stored model prediction for this customer. The band comes from Rule_V1, a fixed rule on
          activity and support signals; it is not a machine-learning prediction and has no
          probability.
        </p>
      )}
      {churn.source === 'model' ? (
        <p className="mt-3 text-body-sm text-fg-muted">
          Prediction of the model trained on synthetic data (90-day horizon). Probabilities are
          model scores, not calibrated likelihoods.
        </p>
      ) : null}
    </section>
  );
}

function metadataText(key: string, value: string | number | boolean | null): string {
  if (value === null) return `${key}: ${MISSING}`;
  if (typeof value === 'string') return `${key}: ${value.includes('@') ? maskEmail(value) : value}`;
  return `${key}: ${typeof value === 'number' ? formatNumber(value) : String(value)}`;
}

function ActivityList({ data }: { readonly data: CustomerActivityData }) {
  const counts = Object.entries(data.eventCounts);
  return (
    <div className="flex flex-col gap-3">
      {counts.length > 0 ? (
        <ul aria-label="Event counts" className="flex flex-wrap gap-2">
          {counts.map(([type, n]) => (
            <li key={type}>
              <Badge mono>{`${eventTypeLabel(type)} ${formatCount(n)}`}</Badge>
            </li>
          ))}
        </ul>
      ) : null}
      {data.items.length === 0 ? (
        <EmptyState compact title="No activity events" />
      ) : (
        <ol aria-label="Recent events" className="flex flex-col divide-y divide-line">
          {data.items.map((event, index) => (
            <li key={`${event.timestamp}-${String(index)}`} className="flex flex-col gap-1 py-2">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-body-md text-fg">{eventTypeLabel(event.eventType)}</span>
                <span className="font-mono text-mono-label text-fg-muted">
                  {formatTimestamp(event.timestamp)}
                </span>
              </span>
              {Object.keys(event.metadata).length > 0 ? (
                <span className="flex flex-wrap gap-1.5 text-body-sm text-fg-muted">
                  {Object.entries(event.metadata)
                    .slice(0, 4)
                    .map(([key, value]) => (
                      <span
                        key={key}
                        className="rounded bg-surface-raised px-1.5 py-0.5 font-mono text-mono-label"
                      >
                        {metadataText(key, value)}
                      </span>
                    ))}
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      )}
      {data.nextCursor ? (
        <p className="text-body-sm text-fg-muted">{`Showing the latest ${formatCount(data.items.length)} events.`}</p>
      ) : null}
    </div>
  );
}

function Activity({ customerId, role }: { readonly customerId: string; readonly role: Role }) {
  // VIEWER may not read activity (contract field rule: endpoint forbidden): no request is made.
  const allowed = role !== 'VIEWER';
  const activity = useCustomerActivity(customerId, { limit: 20 }, { enabled: allowed });
  return (
    <section aria-labelledby="detail-activity">
      <h3 id="detail-activity" className="mb-3 text-title-md text-fg">
        Recent activity
      </h3>
      {!allowed ? (
        <ForbiddenState message="Customer activity is available to analysts and administrators." />
      ) : activity.isPending ? (
        <SkeletonLines label="Loading activity" lines={4} />
      ) : activity.error ? (
        <ApiErrorState compact error={activity.error} onRetry={() => void activity.refetch()} />
      ) : (
        <ActivityList data={activity.data} />
      )}
    </section>
  );
}

/** Customer detail panel (Stitch `customerDetailPanel`): `GET /customers/{id}` and, for analysts, its activity. */
export function CustomerDetail({
  customerId,
  role,
  onClose,
}: {
  readonly customerId: string;
  readonly role: Role;
  readonly onClose: () => void;
}) {
  const detail = useCustomer(customerId);
  return (
    <aside
      aria-label="Customer detail"
      className="flex w-full flex-col gap-5 rounded-xl border border-line bg-surface p-5 xl:sticky xl:top-20 xl:w-96 xl:shrink-0"
    >
      <div className="flex items-start justify-between gap-3">
        {detail.data ? (
          <div className="min-w-0">
            <h2 className="break-words text-headline-sm text-fg">
              {detail.data.customer.companyName}
            </h2>
            <p className="mt-1 font-mono text-mono-label text-fg-muted">
              {`${detail.data.customer.customerId} • ${planTierLabel(detail.data.customer.planTier)} • ${subscriptionLabel(detail.data.customer.subscriptionType)}`}
            </p>
          </div>
        ) : (
          <h2 className="text-headline-sm text-fg">Customer</h2>
        )}
        <Button
          size="sm"
          variant="ghost"
          aria-label="Close customer detail"
          icon={<Icon name="close" size={16} />}
          onClick={onClose}
        />
      </div>
      {detail.isPending ? <SkeletonLines label="Loading customer" lines={6} /> : null}
      {detail.error ? (
        <ApiErrorState compact error={detail.error} onRetry={() => void detail.refetch()} />
      ) : null}
      {detail.data ? (
        <>
          <dl className="grid grid-cols-2 gap-3">
            <Fact label="Total spending" value={formatMoney(detail.data.customer.totalSpending)} />
            <Fact label="Monthly spend" value={formatMoney(detail.data.customer.monthlySpend)} />
            <Fact
              label="Support tickets (90 days)"
              value={formatCount(detail.data.customer.supportTickets90d)}
            />
            <Fact
              label="Last login"
              value={`${formatCount(detail.data.customer.lastLoginDays)} days ago`}
            />
            <Fact label="Seats" value={formatCount(detail.data.customer.seats)} />
            <Fact
              label="Tenure"
              value={`${formatCount(detail.data.customer.tenureMonths)} months`}
            />
            <Fact label="Purchases" value={formatCount(detail.data.customer.purchaseCount)} />
            <Fact label="Usage score" value={formatNumber(detail.data.customer.usageScore)} />
          </dl>
          <dl className="grid grid-cols-1 gap-2 text-body-sm">
            {[
              [
                'Contact',
                `${detail.data.customer.contactName || MISSING} · ${maskEmail(detail.data.customer.contactEmail)}`,
              ],
              ['Industry', industryLabel(detail.data.customer.industry)],
              ['Region', regionLabel(detail.data.customer.region)],
              ['Status', customerStatusLabel(detail.data.customer.status)],
              ['Customer since', formatDate(detail.data.customer.signupDate)],
              ['Login frequency', `${formatNumber(detail.data.customer.loginFrequency)} per week`],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3">
                <dt className="text-fg-muted">{label}</dt>
                <dd className="text-right text-fg">{value}</dd>
              </div>
            ))}
          </dl>
          <section
            aria-labelledby="detail-subscription"
            className="rounded-lg border border-line p-4"
          >
            <h3 id="detail-subscription" className="mb-2 text-title-md text-fg">
              Subscription
            </h3>
            {detail.data.customer.subscription ? (
              <dl className="grid grid-cols-2 gap-3">
                <Fact
                  label="Plan"
                  value={subscriptionLabel(detail.data.customer.subscription.subscriptionType)}
                />
                <Fact
                  label="Term"
                  value={`${formatCount(detail.data.customer.subscription.termMonths)} months`}
                />
                <Fact
                  label="Monthly price"
                  value={formatMoney(detail.data.customer.subscription.monthlyPrice)}
                />
                <Fact label="Status" value={detail.data.customer.subscription.status} />
                <Fact
                  label="Start"
                  value={formatDate(detail.data.customer.subscription.startDate)}
                />
                <Fact label="End" value={formatDate(detail.data.customer.subscription.endDate)} />
              </dl>
            ) : (
              <p className="text-body-sm text-fg-muted">No subscription on record.</p>
            )}
          </section>
          <ChurnBlock data={detail.data} role={role} />
          <Activity customerId={customerId} role={role} />
          <p className="text-body-sm text-fg-muted">{`Data as of ${formatDate(detail.data.asOfDate)}.`}</p>
        </>
      ) : null}
    </aside>
  );
}
