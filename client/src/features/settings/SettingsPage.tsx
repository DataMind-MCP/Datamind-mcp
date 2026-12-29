import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useCapabilities, useSystemStatus } from '../../api/queries';
import { roleLabel } from '../../app/SignedInShell';
import { useCurrentUser } from '../../app/ServicesProvider';
import { PageHeader } from '../../components/layout/PageHeader';
import { LiveDataBadges } from '../../components/data/DataModeBadge';
import { ApiErrorState } from '../../components/states/ApiErrorState';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';
import { SkeletonLines } from '../../components/ui/Skeleton';
import { formatCount, formatDate, formatDuration, MISSING } from '../../lib/format';
import { ComponentList } from '../overview/SystemStatusPanel';
import { AiProviders } from './AiProviders';
import { UserAdmin } from './UserAdmin';

function Row({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-2.5">
      <dt className="text-body-md text-fg-muted">{label}</dt>
      <dd className="text-right text-body-md text-fg">{children}</dd>
    </div>
  );
}

function Account() {
  const user = useCurrentUser();
  return (
    <Card title="Your account" description="From your current sign-in.">
      <dl className="divide-y divide-line">
        <Row label="Email">{user.email}</Row>
        <Row label="Role">
          <Badge tone={user.role === 'ADMIN' ? 'ai' : 'neutral'}>{roleLabel(user.role)}</Badge>
        </Row>
        <Row label="Session">
          Access token in this tab&apos;s memory; refresh token in an HttpOnly cookie
        </Row>
      </dl>
    </Card>
  );
}

/** What the Host allows this account (all roles): `GET /analytics/capabilities`. */
function Capabilities() {
  const caps = useCapabilities();
  const data = caps.data;
  return (
    <Card title="Analytics configuration" description="Read-only. Set by the Host for your role.">
      {caps.isPending ? <SkeletonLines label="Loading configuration" lines={4} /> : null}
      {caps.error ? (
        <ApiErrorState compact error={caps.error} onRetry={() => void caps.refetch()} />
      ) : null}
      {data ? (
        <dl className="divide-y divide-line">
          <Row label="Data mode">
            {data.mode === 'demo' ? (
              <Badge tone="warning" mono>
                Demo data
              </Badge>
            ) : (
              <span className="flex flex-wrap justify-end gap-1.5">
                <LiveDataBadges />
              </span>
            )}
          </Row>
          <Row label="LLM provider">
            <Badge mono>{data.llmProvider}</Badge>
          </Row>
          {data.llmModel ? (
            <Row label="LLM model">
              <span className="font-mono text-mono-code break-all">{data.llmModel}</span>
            </Row>
          ) : null}
          <Row label="MCP contract">
            <span className="font-mono text-mono-code">{data.contractVersion}</span>
          </Row>
          <Row label="Tools for your role">
            <span className="flex flex-wrap justify-end gap-1.5">
              {data.allowedTools.map((t) => (
                <Badge key={t} tone="ai" mono>
                  {t}
                </Badge>
              ))}
            </span>
          </Row>
          <Row label="Question limit">{`${formatCount(data.limits.maxQuestionChars)} characters`}</Row>
          <Row label="Agent steps per question">{formatCount(data.limits.maxAgentSteps)}</Row>
          <Row label="Answer time limit">{formatDuration(data.limits.streamTimeoutMs)}</Row>
          <Row label="Rows per tool result">{formatCount(data.limits.maxRows)}</Row>
          <Row label="Longest date range">{`${formatCount(data.limits.maxDateRangeDays)} days`}</Row>
        </dl>
      ) : null}
    </Card>
  );
}

/** ADMIN only (`GET /system/status`): component state and latency, LLM, dataset and model. */
function SystemStatus() {
  const status = useSystemStatus();
  const data = status.data;
  return (
    <Card
      title="Service connectivity"
      description="Live readiness checks. Credentials and addresses are never shown."
      actions={
        <Link to="/data-sources" className="text-label-md text-primary hover:underline">
          Open Data sources
        </Link>
      }
    >
      {status.isPending ? <SkeletonLines label="Loading service status" lines={5} /> : null}
      {status.error ? (
        <ApiErrorState compact error={status.error} onRetry={() => void status.refetch()} />
      ) : null}
      {data ? (
        <>
          <ComponentList data={data} />
          <dl className="mt-3 divide-y divide-line border-t border-line">
            <Row label="LLM">
              {`${data.llm.provider}${data.llm.model ? ` · ${data.llm.model}` : ''} · ${data.llm.configured ? 'configured' : 'not configured'}`}
            </Row>
            <Row label="Dataset">{`${data.dataset.datasetVersion ?? MISSING} · as of ${formatDate(data.dataset.asOfDate)}`}</Row>
            <Row label="Churn model">{`${data.model.modelVersion ?? MISSING} · ${data.model.status}`}</Row>
          </dl>
        </>
      ) : null}
    </Card>
  );
}

/**
 * Settings (Stitch `settings`, P6-17). Only what an API backs: the account
 * from the session, the analytics configuration from capabilities, service
 * connectivity, user administration and AI providers (REST 1.1.0) for ADMIN. The Stitch profile fields,
 * notification toggles, application preferences, export format, vendor and
 * certification claims and "Save Changes" have no API and are not shown
 * (OD-P6-12): nothing here claims to persist a preference.
 */
export function SettingsPage() {
  const user = useCurrentUser();
  const admin = user.role === 'ADMIN';
  return (
    <>
      <PageHeader
        title="Settings"
        description={
          admin
            ? 'Your account, the analytics configuration, service connectivity, user administration and AI providers.'
            : 'Your account and the analytics configuration for your role.'
        }
      />
      <div className="flex flex-col gap-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-6">
            <Account />
            {admin ? <SystemStatus /> : null}
          </div>
          <div className="min-w-0">
            <Capabilities />
          </div>
        </div>
        {admin ? <UserAdmin currentUserId={user.id} /> : null}
        {admin ? (
          <div id="ai-providers" className="min-w-0 scroll-mt-6">
            <AiProviders />
          </div>
        ) : null}
      </div>
    </>
  );
}
