/**
 * Domain error taxonomy. Framework-agnostic: nothing here imports Express,
 * Node APIs or any library. Every layer throws these; only the presentation
 * layer turns them into HTTP responses.
 *
 * Two kinds of context, kept apart on purpose:
 * - `details`: client-safe, returned in the response envelope;
 * - `meta`: internal only (constraint names, upstream messages...), written to
 *   logs and never sent to the client.
 *
 * `isOperational`:
 * - true  = expected failure (bad input, auth, outage); the message is safe to return;
 * - false = a bug or unknown failure; the client only ever sees a generic 500.
 */
import type { ProviderCheckStatus } from '../analytics/llmProviders.js';

export type ErrorCode =
  // ---- client / validation ----
  | 'BAD_REQUEST'
  | 'MALFORMED_REQUEST'
  | 'PAYLOAD_TOO_LARGE'
  | 'SYNTACTIC_VALIDATION_FAILED'
  | 'SEMANTIC_VALIDATION_ERROR'
  | 'PROMPT_INJECTION_DETECTED'
  | 'INJECTION_DETECTED'
  | 'INVALID_TOOL_ARGUMENTS'
  // ---- auth ----
  | 'UNAUTHORIZED'
  | 'TOKEN_REUSE_DETECTED'
  | 'FORBIDDEN_ROLE'
  | 'RATE_LIMIT_EXCEEDED'
  // ---- resources / database ----
  | 'RESOURCE_NOT_FOUND'
  | 'RESOURCE_ALREADY_EXISTS'
  | 'CONCURRENCY_CONFLICT'
  | 'DATABASE_UNAVAILABLE'
  | 'DATABASE_QUERY_ERROR'
  // ---- upstream MCP / agent ----
  | 'MCP_UPSTREAM_TIMEOUT'
  | 'MCP_UNAVAILABLE'
  | 'MCP_TOOL_EXECUTION_FAILED'
  | 'INVALID_TOOL_RESULT'
  | 'LLM_UPSTREAM_ERROR'
  | 'LLM_UPSTREAM_TIMEOUT'
  | 'AGENT_MAX_STEPS_EXCEEDED'
  | 'AGENT_DEADLINE_EXCEEDED'
  | 'AUDIT_UNAVAILABLE'
  | 'CONCURRENT_QUERY_LIMIT'
  // ---- dashboard data (REST contract 1.0.0, P6-05) ----
  | 'MODEL_UNAVAILABLE'
  | 'INVALID_UPSTREAM_RESPONSE'
  // ---- admin-managed AI providers (REST contract 1.1.0) ----
  | 'PROVIDER_CHECK_FAILED'
  | 'PROVIDER_ACTIVE'
  | 'PROVIDER_ALREADY_CONFIGURED'
  | 'PROVIDER_STORAGE_UNAVAILABLE'
  | 'LLM_NOT_AVAILABLE'
  // ---- External Data Sources Extension (REST contract 1.2.0) ----
  | 'FORBIDDEN_SOURCE'
  | 'SOURCE_DISABLED'
  | 'SOURCE_ACTIVE'
  | 'SOURCE_UNAVAILABLE'
  | 'SOURCE_CHECK_FAILED'
  | 'MAPPING_INVALID'
  | 'SOURCE_STORAGE_UNAVAILABLE'
  // ---- generic ----
  | 'NOT_IMPLEMENTED'
  | 'SERVICE_UNAVAILABLE'
  | 'INTERNAL_SERVER_ERROR';

/** A single field-level validation problem (safe to return to clients). */
export interface ValidationIssue {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

/** Where an injection pattern was found. Values are never echoed back. */
export interface InjectionFinding {
  readonly path: string;
  readonly rule: string;
}

export interface AppErrorOptions {
  readonly statusCode: number;
  readonly code: ErrorCode;
  readonly isOperational?: boolean;
  /** Client-safe structured context. */
  readonly details?: unknown;
  /** Internal context for logs only. */
  readonly meta?: Record<string, unknown>;
  /** Sets the Retry-After header (seconds) when present. */
  readonly retryAfterSeconds?: number;
  /** Original error, kept for logs only. */
  readonly cause?: unknown;
}

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: ErrorCode;
  public readonly isOperational: boolean;
  // `declare`: no class-field initializer is emitted, so absent options stay absent
  // (no `meta: undefined` keys showing up in logs or serialization).
  declare public readonly details?: unknown;
  declare public readonly meta?: Record<string, unknown>;
  declare public readonly retryAfterSeconds?: number;

  constructor(message: string, options: AppErrorOptions) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    // Keep `instanceof` working for subclasses after transpilation.
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = new.target.name;
    this.statusCode = options.statusCode;
    this.code = options.code;
    this.isOperational = options.isOperational ?? true;
    if (options.details !== undefined) this.details = options.details;
    if (options.meta !== undefined) this.meta = options.meta;
    if (options.retryAfterSeconds !== undefined) this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

export const isAppError = (value: unknown): value is AppError => value instanceof AppError;

// ===========================================================================
// Application & logical errors
// ===========================================================================

/** 400: generic invalid request (e.g. a foreign key that points nowhere). */
export class BadRequestError extends AppError {
  constructor(message = 'Bad request', details?: unknown, meta?: Record<string, unknown>) {
    super(message, {
      statusCode: 400,
      code: 'BAD_REQUEST',
      ...(details === undefined ? {} : { details }),
      ...(meta === undefined ? {} : { meta }),
    });
  }
}

export class MalformedRequestError extends AppError {
  constructor(message = 'Malformed request') {
    super(message, { statusCode: 400, code: 'MALFORMED_REQUEST' });
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(limit: string) {
    super(`Request body exceeds the ${limit} limit`, { statusCode: 413, code: 'PAYLOAD_TOO_LARGE' });
  }
}

/** 400: the request shape is wrong (types, unknown fields, missing fields). */
export class SyntacticValidationError extends AppError {
  constructor(issues: readonly ValidationIssue[]) {
    super('Request validation failed', {
      statusCode: 400,
      code: 'SYNTACTIC_VALIDATION_FAILED',
      details: { issues },
    });
  }
}

/** 422: the request is well-formed but violates a business rule. */
export class SemanticValidationError extends AppError {
  constructor(issues: readonly ValidationIssue[]) {
    super('Request violates business constraints', {
      statusCode: 422,
      code: 'SEMANTIC_VALIDATION_ERROR',
      details: { issues },
    });
  }
}

/** 400: the prompt matched a Prompt Injection Firewall rule. */
export class PromptFirewallError extends AppError {
  constructor(ruleIds: readonly string[]) {
    super('The prompt was blocked by the security policy', {
      statusCode: 400,
      code: 'PROMPT_INJECTION_DETECTED',
      // Rule ids only, never the patterns, so the firewall cannot be mapped out.
      details: { rules: ruleIds },
    });
  }
}

/** 400: a request field contained SQL / NoSQL injection syntax or a dangerous key. */
export class InjectionDetectedError extends AppError {
  constructor(findings: readonly InjectionFinding[]) {
    super('The request was blocked by the injection guard', {
      statusCode: 400,
      code: 'INJECTION_DETECTED',
      details: { findings },
    });
  }
}

/** 422: MCP tool arguments (usually LLM-generated) are outside the contract. */
export class InvalidToolArgumentsError extends AppError {
  constructor(tool: string, issues: readonly ValidationIssue[]) {
    super(`Arguments for tool '${tool}' are invalid`, {
      statusCode: 422,
      code: 'INVALID_TOOL_ARGUMENTS',
      details: { tool, issues },
    });
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required') {
    super(message, { statusCode: 401, code: 'UNAUTHORIZED' });
  }
}

export const TOKEN_REUSE_MESSAGE = 'Token reuse detected. All sessions terminated.';

/** 401: a rotated refresh token was replayed; its whole family has been revoked. */
export class TokenReuseDetectedError extends AppError {
  constructor(meta?: Record<string, unknown>) {
    super(TOKEN_REUSE_MESSAGE, {
      statusCode: 401,
      code: 'TOKEN_REUSE_DETECTED',
      ...(meta === undefined ? {} : { meta }),
    });
  }
}

/** 403: the caller's role may not use this resource or tool. */
export class ForbiddenRoleError extends AppError {
  constructor(message = 'You do not have permission to perform this action') {
    super(message, { statusCode: 403, code: 'FORBIDDEN_ROLE' });
  }
}

export class RateLimitExceededError extends AppError {
  constructor(retryAfterSeconds: number, scope: string) {
    super('Too many requests, please retry later', {
      statusCode: 429,
      code: 'RATE_LIMIT_EXCEEDED',
      details: { scope, retryAfterSeconds },
      retryAfterSeconds,
    });
  }
}

export class NotImplementedError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, { statusCode: 501, code: 'NOT_IMPLEMENTED', ...(details === undefined ? {} : { details }) });
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = 'Service temporarily unavailable', details?: unknown) {
    super(message, {
      statusCode: 503,
      code: 'SERVICE_UNAVAILABLE',
      ...(details === undefined ? {} : { details }),
    });
  }
}

// ===========================================================================
// Database & concurrency errors
// ===========================================================================

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found', meta?: Record<string, unknown>) {
    super(message, { statusCode: 404, code: 'RESOURCE_NOT_FOUND', ...(meta === undefined ? {} : { meta }) });
  }
}

/** 409: a unique constraint was violated. Constraint/column names go to `meta` only. */
export class ConflictError extends AppError {
  constructor(message = 'Resource already exists', meta?: Record<string, unknown>) {
    super(message, { statusCode: 409, code: 'RESOURCE_ALREADY_EXISTS', ...(meta === undefined ? {} : { meta }) });
  }
}

/** 409: transaction conflict / deadlock / serialization failure. Safe to retry. */
export class ConcurrencyError extends AppError {
  constructor(message = 'The resource was modified concurrently, please retry', meta?: Record<string, unknown>) {
    super(message, { statusCode: 409, code: 'CONCURRENCY_CONFLICT', ...(meta === undefined ? {} : { meta }) });
  }
}

/** 503: the database is unreachable or the pool is exhausted. Transient. */
export class DatabaseUnavailableError extends AppError {
  constructor(cause?: unknown, retryAfterSeconds = 5) {
    super('The database is temporarily unavailable, please retry shortly', {
      statusCode: 503,
      code: 'DATABASE_UNAVAILABLE',
      retryAfterSeconds,
      cause,
    });
  }
}

/**
 * 500, non-operational: the query itself is broken (raw query failure, missing
 * table, engine panic). Signals a bug or a schema/migration mismatch, so the
 * client only sees a generic 500.
 */
export class DatabaseQueryError extends AppError {
  constructor(cause?: unknown, meta?: Record<string, unknown>) {
    super('A database error occurred', {
      statusCode: 500,
      code: 'DATABASE_QUERY_ERROR',
      isOperational: false,
      cause,
      ...(meta === undefined ? {} : { meta }),
    });
  }
}

// ===========================================================================
// External & upstream (FastMCP) errors
// ===========================================================================

/** 504: an MCP call (tool, resource, discovery) did not finish within its budget. LLM calls use LlmTimeoutError. */
export class McpTimeoutError extends AppError {
  constructor(operation: string, timeoutMs: number) {
    super(`'${operation}' timed out after ${timeoutMs}ms`, {
      statusCode: 504,
      code: 'MCP_UPSTREAM_TIMEOUT',
      details: { operation, timeoutMs },
    });
  }
}

/**
 * 503: the MCP server cannot be used right now (unreachable, transport error
 * after retries, or it rejected the Host's service token). Ends the run: the
 * Host never falls back to demo data silently.
 */
export class McpUpstreamUnavailableError extends AppError {
  constructor(cause?: unknown, meta?: Record<string, unknown>) {
    super('The analytics engine is temporarily unavailable', {
      statusCode: 503,
      code: 'MCP_UNAVAILABLE',
      retryAfterSeconds: 5,
      cause,
      ...(meta === undefined ? {} : { meta }),
    });
  }
}

/** 502: the tool ran but failed. The upstream message stays in `meta` (it may contain internals). */
export class McpToolExecutionError extends AppError {
  constructor(toolName: string, meta?: Record<string, unknown>, cause?: unknown) {
    super(`Tool '${toolName}' failed to execute`, {
      statusCode: 502,
      code: 'MCP_TOOL_EXECUTION_FAILED',
      details: { tool: toolName },
      cause,
      ...(meta === undefined ? {} : { meta }),
    });
  }
}

/**
 * 502: the tool answered, but its result breaks the contract (wrong shape,
 * unknown keys, unmasked contact data...). The result is discarded and never
 * reaches the LLM; the validation issues stay in `meta` (logs only).
 */
export class InvalidToolResultError extends AppError {
  constructor(toolName: string, meta?: Record<string, unknown>) {
    super(`Tool '${toolName}' returned a result outside the contract`, {
      statusCode: 502,
      code: 'INVALID_TOOL_RESULT',
      details: { tool: toolName },
      ...(meta === undefined ? {} : { meta }),
    });
  }
}

export interface LlmUpstreamErrorInfo {
  /** Short machine reason: 'http_error', 'network', 'invalid_json', 'empty_completion'... */
  readonly reason: string;
  /** HTTP status returned by the provider, when there was a response. */
  readonly status?: number;
  /** Provider's Retry-After hint, in milliseconds. */
  readonly retryAfterMs?: number;
  /** Provider error text, already redacted by the adapter. Logs only. */
  readonly upstreamMessage?: string;
  /** Provider's machine error code (e.g. 'rate_limit_error', 'RESOURCE_EXHAUSTED'). Logs only. */
  readonly upstreamCode?: string;
  /** The failure classified as a fixed provider-check status (REST `$defs.ProviderCheckStatus`). */
  readonly checkStatus?: ProviderCheckStatus;
}

/**
 * Client-facing `details.reason` of a failed question (AI_PROVIDER_MANAGEMENT.md
 * section 7.2): a fixed word, never upstream text.
 */
export type LlmFailureReason = 'auth' | 'model' | 'rate_limited' | 'timeout' | 'unavailable' | 'bad_response' | 'error';

const FAILURE_REASON_BY_STATUS: Readonly<Record<ProviderCheckStatus, LlmFailureReason>> = {
  ok: 'error',
  auth_failed: 'auth',
  model_unavailable: 'model',
  rate_limited: 'rate_limited',
  timeout: 'timeout',
  unavailable: 'unavailable',
  bad_response: 'bad_response',
  error: 'error',
};

/**
 * Fallback classification when the adapter did not attach a checkStatus
 * (the environment-configured OpenAI-compatible adapter): HTTP status first,
 * then the transport reason.
 */
function fallbackCheckStatus(info: LlmUpstreamErrorInfo): ProviderCheckStatus {
  const status = info.status;
  if (status !== undefined) {
    if (status === 401 || status === 403) return 'auth_failed';
    if (status === 404) return 'model_unavailable';
    if (status === 408) return 'timeout';
    if (status === 429) return 'rate_limited';
    if (status >= 500 && status <= 599) return 'unavailable';
    return 'error';
  }
  switch (info.reason) {
    case 'network':
      return 'unavailable';
    case 'invalid_json':
    case 'unexpected_response_shape':
    case 'response_too_large':
    case 'empty_completion':
    case 'blocked':
      return 'bad_response';
    default:
      return 'error';
  }
}

export const llmFailureReasonOf = (status: ProviderCheckStatus): LlmFailureReason => FAILURE_REASON_BY_STATUS[status];

/**
 * 502: the LLM provider failed (HTTP error, network error, unusable response).
 * The client sees a generic message, the provider name and a fixed
 * `reason` (auth, model, rate_limited, unavailable, bad_response, error);
 * status, transport reason and the redacted upstream text stay in `meta`.
 */
export class LlmUpstreamError extends AppError {
  declare public readonly upstreamStatus?: number;
  declare public readonly upstreamRetryAfterMs?: number;
  declare public readonly upstreamReason: string;
  declare public readonly checkStatus?: ProviderCheckStatus;

  constructor(provider: string, info: LlmUpstreamErrorInfo) {
    super('The language model provider is temporarily unavailable', {
      statusCode: 502,
      code: 'LLM_UPSTREAM_ERROR',
      retryAfterSeconds: 5,
      details: { provider, reason: llmFailureReasonOf(info.checkStatus ?? fallbackCheckStatus(info)) },
      meta: {
        provider,
        reason: info.reason,
        ...(info.status === undefined ? {} : { status: info.status }),
        ...(info.checkStatus === undefined ? {} : { checkStatus: info.checkStatus }),
        ...(info.upstreamCode === undefined ? {} : { upstreamCode: info.upstreamCode }),
        ...(info.upstreamMessage === undefined ? {} : { upstreamMessage: info.upstreamMessage }),
      },
    });
    this.upstreamReason = info.reason;
    if (info.status !== undefined) this.upstreamStatus = info.status;
    if (info.retryAfterMs !== undefined) this.upstreamRetryAfterMs = info.retryAfterMs;
    if (info.checkStatus !== undefined) this.checkStatus = info.checkStatus;
  }
}

/**
 * 504: an LLM provider call did not finish within LLM_TIMEOUT_MS (retries
 * included). Separate from McpTimeoutError so dashboards and the evaluation
 * can tell a slow model from a slow tool server.
 */
export class LlmTimeoutError extends AppError {
  constructor(provider: string, timeoutMs: number) {
    super(`The language model provider did not answer within ${timeoutMs}ms`, {
      statusCode: 504,
      code: 'LLM_UPSTREAM_TIMEOUT',
      details: { provider, timeoutMs, reason: 'timeout' satisfies LlmFailureReason },
    });
  }
}

/** Why the active admin-managed provider cannot answer (LLM_NOT_AVAILABLE `details.reason`). */
export const LLM_UNAVAILABLE_REASONS = ['storage_not_configured', 'key_unknown', 'decrypt_failed', 'config_missing'] as const;
export type LlmUnavailableReason = (typeof LLM_UNAVAILABLE_REASONS)[number];

/**
 * 503: the active admin-managed AI provider cannot be loaded (no master key,
 * unknown key version, decryption failure, missing or unusable configuration).
 * Questions fail with this error; the Host never switches to another provider
 * (local-rule included) on its own. An ADMIN fixes or activates another configuration.
 */
export class LlmNotAvailableError extends AppError {
  declare public readonly reason: LlmUnavailableReason;

  constructor(reason: LlmUnavailableReason) {
    super('The configured AI provider is not available; an administrator must fix or replace it', {
      statusCode: 503,
      code: 'LLM_NOT_AVAILABLE',
      details: { reason },
    });
    this.reason = reason;
  }
}

// ===========================================================================
// Admin-managed AI providers (REST contract 1.1.0 admin.aiProviders.*)
// ===========================================================================

/** 422: the credential or model check failed. `details.reason` is a fixed ProviderCheckStatus. */
export class ProviderCheckFailedError extends AppError {
  constructor(reason: ProviderCheckStatus) {
    super('The AI provider check failed', { statusCode: 422, code: 'PROVIDER_CHECK_FAILED', details: { reason } });
  }
}

/** 409: the active configuration cannot be disabled or removed. */
export class ProviderActiveError extends AppError {
  constructor() {
    super('The active AI provider configuration cannot be disabled or removed', { statusCode: 409, code: 'PROVIDER_ACTIVE' });
  }
}

/** 409: one configuration per provider. */
export class ProviderAlreadyConfiguredError extends AppError {
  constructor() {
    super('This AI provider already has a configuration', { statusCode: 409, code: 'PROVIDER_ALREADY_CONFIGURED' });
  }
}

export type ProviderStorageUnavailableReason = Extract<LlmUnavailableReason, 'storage_not_configured' | 'key_unknown' | 'decrypt_failed'>;

/** 503: no LLM_CREDENTIALS_KEYS master key, or a stored key cannot be opened. */
export class ProviderStorageUnavailableError extends AppError {
  constructor(reason: ProviderStorageUnavailableReason) {
    super('AI provider key storage is not available', {
      statusCode: 503,
      code: 'PROVIDER_STORAGE_UNAVAILABLE',
      details: { reason },
    });
  }
}

// ===========================================================================
// Agent errors
// ===========================================================================

/**
 * 422: the agent used its whole MAX_AGENT_STEPS budget without a final answer.
 * Operational: the question usually needs narrowing, so the client is told so.
 * The partial trace belongs in `meta` (logs only).
 */
export class AgentMaxStepsExceededError extends AppError {
  constructor(maxSteps: number, meta?: Record<string, unknown>) {
    super(`The question could not be answered within ${maxSteps} agent steps; try narrowing it`, {
      statusCode: 422,
      code: 'AGENT_MAX_STEPS_EXCEEDED',
      details: { maxSteps },
      ...(meta === undefined ? {} : { meta }),
    });
  }
}

/**
 * 504: the whole question ran past AGENT_STREAM_TIMEOUT_MS. Every LLM and MCP
 * call (retries included) runs inside this one deadline.
 */
export class AgentDeadlineExceededError extends AppError {
  constructor(timeoutMs: number) {
    super(`The question could not be answered within ${Math.round(timeoutMs / 1000)} seconds; try narrowing it`, {
      statusCode: 504,
      code: 'AGENT_DEADLINE_EXCEEDED',
      details: { timeoutMs },
    });
  }
}

/**
 * 503: the audit log could not be written and AUDIT_STRICT is on, so the tool
 * result is withheld and the run stops. Transient: the client may retry.
 */
export class AuditUnavailableError extends AppError {
  constructor() {
    super('The request could not be recorded in the audit log; please retry', {
      statusCode: 503,
      code: 'AUDIT_UNAVAILABLE',
      retryAfterSeconds: 5,
    });
  }
}

/**
 * 429: the user already has the maximum number of analytics questions running
 * (MAX_CONCURRENT_QUERIES_PER_USER). Checked before the stream opens, so it is
 * a JSON response. Per process: with several instances the total is N x limit.
 */
export class ConcurrentQueryLimitError extends AppError {
  constructor(limit: number) {
    super(`You already have ${limit} question(s) running; wait for one to finish`, {
      statusCode: 429,
      code: 'CONCURRENT_QUERY_LIMIT',
      details: { limit },
      retryAfterSeconds: 2,
    });
  }
}

// ===========================================================================
// Dashboard data (REST contract 1.0.0, P6-05)
// ===========================================================================

/** 503: a model-dependent call (churn prediction) with no verified model active. */
export class ModelUnavailableError extends AppError {
  constructor() {
    super('No churn model is active; predictions are unavailable', { statusCode: 503, code: 'MODEL_UNAVAILABLE' });
  }
}

/** 502: the internal data service answered outside the REST contract. Details stay in `meta`. */
export class InvalidUpstreamResponseError extends AppError {
  constructor(operation: string, meta?: Record<string, unknown>) {
    super('The data service returned an unexpected response', {
      statusCode: 502,
      code: 'INVALID_UPSTREAM_RESPONSE',
      meta: { operation, ...(meta ?? {}) },
    });
  }
}

// ---- External Data Sources Extension (REST contract 1.2.0) ----
// details carry fixed codes only (a SourceCheckStatus or mapping issue codes).

/** 403: the caller holds no grant for the selected source. */
export class ForbiddenSourceError extends AppError {
  constructor() {
    super('You do not have access to this data source', { statusCode: 403, code: 'FORBIDDEN_SOURCE' });
  }
}

/** 403: the selected source is disabled. */
export class SourceDisabledError extends AppError {
  constructor() {
    super('This data source is disabled', { statusCode: 403, code: 'SOURCE_DISABLED' });
  }
}

/** 409: an active source cannot be removed (disable it first). */
export class SourceActiveError extends AppError {
  constructor() {
    super('An active data source cannot be removed; disable it first', { statusCode: 409, code: 'SOURCE_ACTIVE' });
  }
}

/** 503: the source cannot be reached or loaded; details.reason is a SourceCheckStatus. */
export class SourceUnavailableError extends AppError {
  constructor(reason: string, meta?: Record<string, unknown>) {
    super('The data source is not available', {
      statusCode: 503,
      code: 'SOURCE_UNAVAILABLE',
      details: { reason },
      ...(meta === undefined ? {} : { meta }),
    });
  }
}

/** 422: the inspection failed; details.reason is a SourceCheckStatus. Nothing was stored. */
export class SourceCheckFailedError extends AppError {
  constructor(reason: string) {
    super('The data source check failed', { statusCode: 422, code: 'SOURCE_CHECK_FAILED', details: { reason } });
  }
}

/** 422: the mapping does not match the schema or the discovery; details.codes lists fixed issue codes. */
export class MappingInvalidError extends AppError {
  constructor(codes: readonly string[]) {
    super('The mapping is not valid', { statusCode: 422, code: 'MAPPING_INVALID', details: { codes: [...new Set(codes)].slice(0, 20) } });
  }
}

/** 503: Python has no DATA_SOURCE_MASTER_KEYS (or the Host registry protection is not intact). */
export class SourceStorageUnavailableError extends AppError {
  constructor(meta?: Record<string, unknown>) {
    super('Data source credential storage is not available', {
      statusCode: 503,
      code: 'SOURCE_STORAGE_UNAVAILABLE',
      ...(meta === undefined ? {} : { meta }),
    });
  }
}
