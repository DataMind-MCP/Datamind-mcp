/**
 * Centralized, framework-agnostic error hierarchy.
 *
 * Nothing in this file imports Express, Node or any library: every layer can
 * throw these errors and only the presentation layer translates them into HTTP.
 */

export type ErrorCode =
  | 'SYNTACTIC_VALIDATION_FAILED'
  | 'SEMANTIC_VALIDATION_FAILED'
  | 'PROMPT_INJECTION_DETECTED'
  | 'INJECTION_DETECTED'
  | 'INVALID_TOOL_ARGUMENTS'
  | 'MALFORMED_REQUEST'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN_ROLE'
  | 'NOT_FOUND'
  | 'RATE_LIMIT_EXCEEDED'
  | 'MCP_TOOL_TIMEOUT'
  | 'MCP_EXECUTION_FAILED'
  | 'AGENT_MAX_STEPS_EXCEEDED'
  | 'NOT_IMPLEMENTED'
  | 'SERVICE_UNAVAILABLE'
  | 'DATABASE_UNAVAILABLE'
  | 'INTERNAL_SERVER_ERROR';

/** A single field-level validation problem (safe to return to clients). */
export interface ValidationIssue {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

export interface AppErrorOptions {
  readonly statusCode: number;
  readonly errorCode: ErrorCode;
  /** true = expected failure (bad input, auth); false = bug or unknown failure. */
  readonly isOperational?: boolean;
  /** Client-safe structured context. Never put secrets or raw internals here. */
  readonly details?: unknown;
  /** Original error, kept for logs only. */
  readonly cause?: unknown;
}

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly errorCode: ErrorCode;
  public readonly isOperational: boolean;
  public readonly details?: unknown;

  constructor(message: string, options: AppErrorOptions) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    // Keep `instanceof` working for subclasses after transpilation.
    Object.setPrototypeOf(this, new.target.prototype);
    this.name = new.target.name;
    this.statusCode = options.statusCode;
    this.errorCode = options.errorCode;
    this.isOperational = options.isOperational ?? true;
    this.details = options.details;
  }
}

export const isAppError = (value: unknown): value is AppError => value instanceof AppError;

/** 400: the request shape is wrong (types, unknown fields, missing fields). */
export class SyntacticValidationError extends AppError {
  constructor(issues: readonly ValidationIssue[]) {
    super('Request validation failed', {
      statusCode: 400,
      errorCode: 'SYNTACTIC_VALIDATION_FAILED',
      details: { issues },
    });
  }
}

/** 422: the request is well-formed but violates a business rule. */
export class SemanticValidationError extends AppError {
  constructor(issues: readonly ValidationIssue[]) {
    super('Request violates business constraints', {
      statusCode: 422,
      errorCode: 'SEMANTIC_VALIDATION_FAILED',
      details: { issues },
    });
  }
}

/** 400: the prompt matched a prompt-injection / payload-injection rule. */
export class PromptInjectionError extends AppError {
  constructor(ruleIds: readonly string[]) {
    super('The prompt was blocked by the security policy', {
      statusCode: 400,
      errorCode: 'PROMPT_INJECTION_DETECTED',
      // Only rule ids are returned, never the regexes, so the firewall is not mapped out.
      details: { rules: ruleIds },
    });
  }
}

/** Where an injection pattern was found. Values are never echoed back. */
export interface InjectionFinding {
  readonly path: string;
  readonly rule: string;
}

/** 400: a request field contained SQL / NoSQL injection syntax or a dangerous key. */
export class InjectionDetectedError extends AppError {
  constructor(findings: readonly InjectionFinding[]) {
    super('The request was blocked by the injection guard', {
      statusCode: 400,
      errorCode: 'INJECTION_DETECTED',
      details: { findings },
    });
  }
}

/**
 * 422: arguments for an MCP tool (usually LLM-generated) are outside the
 * contract. The agent loop catches this and asks the model to correct itself.
 */
export class InvalidToolArgumentsError extends AppError {
  constructor(tool: string, issues: readonly ValidationIssue[]) {
    super(`Arguments for tool '${tool}' are invalid`, {
      statusCode: 422,
      errorCode: 'INVALID_TOOL_ARGUMENTS',
      details: { tool, issues },
    });
  }
}

export class MalformedRequestError extends AppError {
  constructor(message = 'Malformed request') {
    super(message, { statusCode: 400, errorCode: 'MALFORMED_REQUEST' });
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(limit: string) {
    super(`Request body exceeds the ${limit} limit`, {
      statusCode: 413,
      errorCode: 'PAYLOAD_TOO_LARGE',
    });
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required') {
    super(message, { statusCode: 401, errorCode: 'UNAUTHORIZED' });
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'You do not have permission to perform this action') {
    super(message, { statusCode: 403, errorCode: 'FORBIDDEN_ROLE' });
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found') {
    super(message, { statusCode: 404, errorCode: 'NOT_FOUND' });
  }
}

export class RateLimitExceededError extends AppError {
  public readonly retryAfterSeconds: number;

  constructor(retryAfterSeconds: number, scope: string) {
    super('Too many requests, please retry later', {
      statusCode: 429,
      errorCode: 'RATE_LIMIT_EXCEEDED',
      details: { scope, retryAfterSeconds },
    });
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class NotImplementedError extends AppError {
  constructor(message: string, details?: unknown) {
    super(message, { statusCode: 501, errorCode: 'NOT_IMPLEMENTED', details });
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = 'Service temporarily unavailable', details?: unknown) {
    super(message, { statusCode: 503, errorCode: 'SERVICE_UNAVAILABLE', details });
  }
}

/**
 * 503: the database is unreachable or the connection pool is exhausted.
 * Transient: clients may retry after `retryAfterSeconds`.
 */
export class DatabaseUnavailableError extends AppError {
  public readonly retryAfterSeconds: number;

  constructor(cause?: unknown, retryAfterSeconds = 5) {
    super('The database is temporarily unavailable, please retry shortly', {
      statusCode: 503,
      errorCode: 'DATABASE_UNAVAILABLE',
      cause,
    });
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export class McpTimeoutError extends AppError {
  constructor(toolName: string, timeoutMs: number) {
    super(`MCP tool '${toolName}' timed out after ${timeoutMs}ms`, {
      statusCode: 504,
      errorCode: 'MCP_TOOL_TIMEOUT',
      details: { toolName, timeoutMs },
    });
  }
}
