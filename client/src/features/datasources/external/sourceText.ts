/**
 * Fixed, safe texts for external data sources: check statuses, capabilities,
 * engines and error messages. Never server or driver text.
 */
import { isApiError } from '../../../api/errors';
import type {
  Capability,
  SourceCheckStatus,
  SourceEngine,
  SourceStatus,
} from '../../../api/schemas/dataSources';
import type { BadgeTone } from '../../../components/ui/Badge';
import { table } from '../../../lib/cn';

export const ENGINE_LABEL = table<SourceEngine, string>({
  postgresql: 'PostgreSQL',
  supabase: 'Supabase PostgreSQL',
  mongodb: 'MongoDB',
});

export const STATUS_LABEL = table<SourceStatus, string>({
  draft: 'Draft',
  active: 'Active',
  disabled: 'Disabled',
  deleted: 'Removed',
});

export const STATUS_TONE = table<SourceStatus, BadgeTone>({
  draft: 'info',
  active: 'success',
  disabled: 'warning',
  deleted: 'neutral',
});

export const CHECK_LABEL = table<SourceCheckStatus, string>({
  ok: 'Connected, read-only login confirmed',
  unreachable: 'The database could not be reached',
  timeout: 'The connection timed out',
  auth_failed: 'The database refused the user name or password',
  tls_required: 'TLS is required for this host',
  tls_failed: 'The TLS certificate could not be verified',
  permission_denied: 'The login lacks the permissions needed to inspect the database',
  not_read_only: 'The login can change data; use a read-only login',
  egress_refused: 'The address is not allowed by the server egress policy',
  capacity: 'Too many sources are loaded; try again later',
  error: 'The check failed',
});

export const CAPABILITY_LABEL = table<Capability, string>({
  'customer.list': 'Customer counts and lists',
  'customer.segment_compare': 'Segment comparisons',
  'revenue.by_period': 'Revenue by period',
  'transaction.analysis': 'Transaction counts and amounts',
  'subscription.mrr': 'Subscription MRR',
  'activity.trend': 'Activity trends',
  'support.trend': 'Support-ticket trends',
  'churn.rule_bands': 'Rule-based churn bands',
  'churn.prediction': 'Churn prediction (internal model only)',
  data_quality: 'Data-quality notes',
});

export const checkLabel = (status: SourceCheckStatus) =>
  CHECK_LABEL.get(status) ?? 'The check failed';

const CODE_TEXT = table<string, string>({
  SOURCE_STORAGE_UNAVAILABLE:
    'Credential storage is not available: the MCP server has no data-source master key, or the registry protection check failed. Nothing was stored.',
  SOURCE_ACTIVE: 'An active source cannot be removed. Disable it first.',
  SOURCE_UNAVAILABLE: 'The source could not be reached through the MCP server.',
  MAPPING_INVALID:
    'The mapping does not match the discovered schema (unknown table, field or key).',
  RESOURCE_ALREADY_EXISTS: 'A data source with this name already exists.',
  RESOURCE_NOT_FOUND: 'This data source no longer exists. Reload the list.',
  FORBIDDEN_SOURCE: 'You do not have access to this data source.',
  SOURCE_DISABLED: 'This data source is disabled.',
  MCP_UNAVAILABLE: 'The MCP server is not reachable.',
  SEMANTIC_VALIDATION_ERROR: 'The request was refused. Check the highlighted step.',
  SYNTACTIC_VALIDATION_FAILED: 'Some fields are not valid. Check them and try again.',
});

/** Issue codes of the Host's data-source refusals (fixed client texts). */
const ISSUE_TEXT = table<string, string>({
  engine: 'The engine of a source cannot change.',
  required: 'Enter the password for the new connection version.',
  current: 'Activate the current connection version.',
  connection: 'The mapping was discovered on another database; discover and map again.',
  validation: 'The mapping must pass validation without blocking issues.',
  probes: 'Run the capability test of the mapping first.',
  unknown: 'Every user must exist.',
});

/** Message for a failed data-source request; the fixed reason label for a failed check. */
export function sourceErrorMessage(error: unknown): string {
  if (!isApiError(error)) return 'The request could not be completed. Try again.';
  if (error.code === 'SOURCE_CHECK_FAILED') {
    const reason = error.reason as SourceCheckStatus | undefined;
    return `Nothing was saved. ${reason ? checkLabel(reason) : 'The check failed'}.`;
  }
  if (error.code === 'SEMANTIC_VALIDATION_ERROR' && error.issues.length > 0) {
    const texts = error.issues.flatMap((issue) => {
      const text = ISSUE_TEXT.get(issue.code);
      return text ? [text] : [];
    });
    if (texts.length > 0) return [...new Set(texts)].join(' ');
  }
  if (error.code === 'SOURCE_UNAVAILABLE' && error.reason) {
    return `${CODE_TEXT.get('SOURCE_UNAVAILABLE') ?? ''} ${checkLabel(error.reason as SourceCheckStatus)}.`;
  }
  return CODE_TEXT.get(error.code) ?? error.userMessage;
}
