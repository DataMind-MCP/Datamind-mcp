import { table } from '../lib/cn';

/**
 * Normalised client error. The UI shows `userMessage` (chosen from the code,
 * never the raw server text) and `traceId` as a reference id. `kind` tells
 * HTTP failures from network, timeout, cancellation and contract violations.
 */
export type ApiErrorKind =
  | 'http' // the Host answered with an error envelope
  | 'network' // no response (offline, Host down, connection reset)
  | 'timeout' // no response within the client timeout
  | 'aborted' // cancelled by the caller (navigation, unmount, cancel button)
  | 'invalid_response' // a response or stream frame did not match the contract
  | 'interrupted'; // a stream ended without its result or error frame

export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  readonly status: number;
  /** Host error code (envelope `error.code`) or a client code for non-HTTP kinds. */
  readonly code: string;
  readonly traceId: string | undefined;
  /** Seconds from `Retry-After` (429, 503). */
  readonly retryAfterSeconds: number | undefined;
  /**
   * Validation issues of a 400/422 (`details.issues`): field path and issue
   * code only, both allow-listed patterns. The server's message text is dropped.
   */
  readonly issues: readonly ApiIssue[];
  /**
   * `details.reason` (REST 1.1.0: a fixed provider check status such as
   * `auth_failed`, or an LLM failure reason). Allow-listed pattern only.
   */
  readonly reason: string | undefined;

  constructor(options: {
    readonly kind: ApiErrorKind;
    readonly status?: number;
    readonly code: string;
    readonly traceId?: string | undefined;
    readonly retryAfterSeconds?: number | undefined;
    readonly issues?: readonly ApiIssue[];
    readonly reason?: string | undefined;
  }) {
    // The message is the safe user text: never a server message, token or URL.
    super(userMessage(options.code, options.kind, options.reason));
    this.name = 'ApiError';
    this.kind = options.kind;
    this.status = options.status ?? 0;
    this.code = options.code;
    this.traceId = options.traceId;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.issues = options.issues ?? [];
    this.reason = options.reason;
  }

  get userMessage(): string {
    return this.message;
  }

  /** Worth retrying automatically or with a "Try again" button. */
  get retryable(): boolean {
    return (
      this.kind === 'network' ||
      this.kind === 'timeout' ||
      this.kind === 'interrupted' ||
      (this.kind === 'http' && (this.status === 502 || this.status === 503 || this.status === 504))
    );
  }
}

export const isApiError = (value: unknown): value is ApiError => value instanceof ApiError;

export interface ApiIssue {
  /** Dotted field path, e.g. `userId` or `body.email`. */
  readonly path: string;
  /** Issue code, e.g. `LAST_ACTIVE_ADMIN`. */
  readonly code: string;
}

const ISSUE_CODE = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const ISSUE_PATH = /^[A-Za-z0-9_.[\]]{0,128}$/;

/** `details.issues` of an error envelope, reduced to safe path and code pairs (at most 20). */
export function parseIssues(details: unknown): ApiIssue[] {
  if (typeof details !== 'object' || details === null || !('issues' in details)) return [];
  const raw: unknown = details.issues;
  if (!Array.isArray(raw)) return [];
  const issues: ApiIssue[] = [];
  for (const item of (raw as unknown[]).slice(0, 20)) {
    if (typeof item !== 'object' || item === null) continue;
    const code: unknown = 'code' in item ? item.code : undefined;
    const path: unknown = 'path' in item ? item.path : '';
    const pathText = Array.isArray(path) ? path.join('.') : path;
    if (typeof code !== 'string' || !ISSUE_CODE.test(code)) continue;
    issues.push({
      code,
      path: typeof pathText === 'string' && ISSUE_PATH.test(pathText) ? pathText : '',
    });
  }
  return issues;
}

const REASON = /^[a-z][a-z_]{0,31}$/;

/** `details.reason` of an error envelope when it is a short snake_case code; otherwise undefined. */
export function parseReason(details: unknown): string | undefined {
  if (typeof details !== 'object' || details === null || !('reason' in details)) return undefined;
  const reason: unknown = details.reason;
  return typeof reason === 'string' && REASON.test(reason) ? reason : undefined;
}

const BY_CODE = table<string, string>({
  UNAUTHORIZED: 'Your session has ended. Sign in again.',
  TOKEN_REUSE_DETECTED:
    'For your security, every session of this account was signed out. Sign in again.',
  FORBIDDEN_ROLE: 'Your account does not have access to this.',
  RESOURCE_NOT_FOUND: 'This item was not found.',
  RESOURCE_ALREADY_EXISTS: 'An item with these details already exists.',
  RATE_LIMIT_EXCEEDED: 'Too many requests. Wait a moment and try again.',
  CONCURRENT_QUERY_LIMIT: 'You already have questions running. Wait for one to finish.',
  SYNTACTIC_VALIDATION_FAILED: 'Some of the information is not valid. Check it and try again.',
  MALFORMED_REQUEST: 'The request could not be read. Try again.',
  SEMANTIC_VALIDATION_ERROR: 'This request is not allowed with these values.',
  PROMPT_INJECTION_DETECTED: 'The question was blocked by the security policy. Rephrase it.',
  INJECTION_DETECTED: 'The request was blocked by the security policy.',
  PAYLOAD_TOO_LARGE: 'The request is too large.',
  MODEL_UNAVAILABLE: 'No churn model is active, so predictions are unavailable.',
  MCP_UNAVAILABLE: 'The analytics service is unavailable right now. Try again shortly.',
  MCP_UPSTREAM_TIMEOUT: 'The analytics service took too long to answer. Try again.',
  INVALID_UPSTREAM_RESPONSE: 'The analytics service sent an unexpected answer. Try again later.',
  DATABASE_UNAVAILABLE: 'The service is temporarily unavailable. Try again shortly.',
  AUDIT_UNAVAILABLE: 'The request could not be recorded. Try again.',
  SERVICE_UNAVAILABLE: 'The service is temporarily unavailable. Try again shortly.',
  LLM_UPSTREAM_ERROR: 'The language model is unavailable right now. Try again shortly.',
  LLM_UPSTREAM_TIMEOUT: 'The language model took too long to answer. Try again.',
  LLM_NOT_AVAILABLE:
    'The configured AI provider is not available. An administrator must fix or replace it.',
  AGENT_MAX_STEPS_EXCEEDED: 'The question needed too many steps. Try narrowing it.',
  AGENT_DEADLINE_EXCEEDED: 'The question took too long to answer. Try narrowing it.',
  INTERNAL_SERVER_ERROR: 'Something went wrong on the server. Try again later.',
  // REST 1.1.0, admin AI providers. Fixed texts: provider responses are never shown.
  PROVIDER_CHECK_FAILED:
    'The AI provider did not accept the key or model. Check them and try again.',
  PROVIDER_ACTIVE: 'This AI provider is active. Activate another provider first.',
  PROVIDER_ALREADY_CONFIGURED:
    'This AI provider is already configured. Edit the existing configuration.',
  PROVIDER_STORAGE_UNAVAILABLE:
    'AI provider keys cannot be stored or read: the key storage is not configured on the server.',
  // REST 1.2.0: External Data Sources Extension.
  FORBIDDEN_SOURCE: 'You do not have access to this data source.',
  SOURCE_DISABLED: 'This data source is disabled. Choose another source.',
  SOURCE_ACTIVE: 'An active data source cannot be removed. Disable it first.',
  SOURCE_UNAVAILABLE: 'The data source cannot be reached right now. Try again shortly.',
  SOURCE_CHECK_FAILED: 'The data source check failed; nothing was saved.',
  MAPPING_INVALID: 'The mapping does not match the discovered schema.',
  SOURCE_STORAGE_UNAVAILABLE:
    'Data source credentials cannot be stored or read: credential storage is not configured on the server.',
});

const BY_KIND = table<ApiErrorKind, string>({
  http: 'Something went wrong. Try again later.',
  network: 'DataMind MCP cannot be reached. Check your connection and try again.',
  timeout: 'The request took too long. Try again.',
  aborted: 'The request was cancelled.',
  invalid_response: 'The server sent an unexpected answer. Try again later.',
  interrupted: 'The connection was interrupted before the answer was complete. Try again.',
});

/**
 * LLM_UPSTREAM_ERROR `details.reason` (the Host's fixed LlmFailureReason). The
 * provider's own text is never shown; the reason says what an administrator
 * can fix. Unlisted reasons keep the generic code message.
 */
const LLM_UPSTREAM_BY_REASON = table<string, string>({
  auth: 'The AI provider rejected the configured API key. An administrator can replace it in Settings → AI providers.',
  model:
    'The active AI model cannot answer analytics questions (it is not available or does not support tool calling). An administrator can choose another model in Settings → AI providers.',
  rate_limited: 'The AI provider is limiting requests right now. Wait a moment and try again.',
});

export function userMessage(code: string, kind: ApiErrorKind = 'http', reason?: string): string {
  if (kind !== 'http') return BY_KIND.get(kind) ?? 'Something went wrong.';
  const specific =
    code === 'LLM_UPSTREAM_ERROR' && reason ? LLM_UPSTREAM_BY_REASON.get(reason) : undefined;
  return specific ?? BY_CODE.get(code) ?? BY_KIND.get('http') ?? 'Something went wrong.';
}

/** `Retry-After` in seconds (delta-seconds or HTTP date); undefined when absent or invalid. */
export function parseRetryAfter(
  value: string | null,
  now: number = Date.now(),
): number | undefined {
  if (!value) return undefined;
  if (/^\d{1,7}$/.test(value)) return Number(value);
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, Math.ceil((date - now) / 1000));
}
