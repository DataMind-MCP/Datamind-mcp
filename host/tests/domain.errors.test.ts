import {
  AgentDeadlineExceededError,
  AgentMaxStepsExceededError,
  AppError,
  BadRequestError,
  ConcurrencyError,
  ConflictError,
  DatabaseQueryError,
  DatabaseUnavailableError,
  ForbiddenRoleError,
  InvalidToolResultError,
  LlmTimeoutError,
  LlmUpstreamError,
  McpTimeoutError,
  McpToolExecutionError,
  McpUpstreamUnavailableError,
  NotFoundError,
  PromptFirewallError,
  SemanticValidationError,
  TOKEN_REUSE_MESSAGE,
  TokenReuseDetectedError,
  isAppError,
} from '../src/domain/errors/AppError.js';

describe('domain error taxonomy', () => {
  it.each<[string, AppError, number, string, boolean]>([
    // Database & concurrency
    ['DatabaseUnavailableError', new DatabaseUnavailableError(), 503, 'DATABASE_UNAVAILABLE', true],
    ['ConflictError', new ConflictError(), 409, 'RESOURCE_ALREADY_EXISTS', true],
    ['ConcurrencyError', new ConcurrencyError(), 409, 'CONCURRENCY_CONFLICT', true],
    ['DatabaseQueryError', new DatabaseQueryError(), 500, 'DATABASE_QUERY_ERROR', false],
    ['NotFoundError', new NotFoundError(), 404, 'RESOURCE_NOT_FOUND', true],
    // Application & logical
    ['BadRequestError', new BadRequestError(), 400, 'BAD_REQUEST', true],
    ['SemanticValidationError', new SemanticValidationError([]), 422, 'SEMANTIC_VALIDATION_ERROR', true],
    ['PromptFirewallError', new PromptFirewallError(['PI-001']), 400, 'PROMPT_INJECTION_DETECTED', true],
    ['ForbiddenRoleError', new ForbiddenRoleError(), 403, 'FORBIDDEN_ROLE', true],
    ['TokenReuseDetectedError', new TokenReuseDetectedError(), 401, 'TOKEN_REUSE_DETECTED', true],
    // External & upstream
    ['McpTimeoutError', new McpTimeoutError('predict_churn', 5000), 504, 'MCP_UPSTREAM_TIMEOUT', true],
    ['McpUpstreamUnavailableError', new McpUpstreamUnavailableError(), 503, 'MCP_UNAVAILABLE', true],
    ['InvalidToolResultError', new InvalidToolResultError('predict_churn'), 502, 'INVALID_TOOL_RESULT', true],
    ['McpToolExecutionError', new McpToolExecutionError('predict_churn'), 502, 'MCP_TOOL_EXECUTION_FAILED', true],
    ['LlmUpstreamError', new LlmUpstreamError('openai', { reason: 'http_error', status: 503 }), 502, 'LLM_UPSTREAM_ERROR', true],
    ['LlmTimeoutError', new LlmTimeoutError('groq', 15_000), 504, 'LLM_UPSTREAM_TIMEOUT', true],
    // Agent
    ['AgentMaxStepsExceededError', new AgentMaxStepsExceededError(4), 422, 'AGENT_MAX_STEPS_EXCEEDED', true],
    ['AgentDeadlineExceededError', new AgentDeadlineExceededError(90_000), 504, 'AGENT_DEADLINE_EXCEEDED', true],
  ])('%s -> %d %s (operational=%s)', (name, error, statusCode, code, isOperational) => {
    expect(error).toBeInstanceOf(AppError);
    expect(error).toBeInstanceOf(Error);
    expect(isAppError(error)).toBe(true);
    expect(error.name).toBe(name);
    expect(error.statusCode).toBe(statusCode);
    expect(error.code).toBe(code);
    expect(error.isOperational).toBe(isOperational);
    expect(typeof error.stack).toBe('string');
  });

  it('DatabaseUnavailableError carries retryAfter = 5s and keeps the driver error as cause', () => {
    const driver = new Error('connect ECONNREFUSED');
    const error = new DatabaseUnavailableError(driver);
    expect(error.retryAfterSeconds).toBe(5);
    expect(error.cause).toBe(driver);
    expect(error.message).not.toContain('ECONNREFUSED');
  });

  it('keeps internal meta separate from client-safe details', () => {
    const conflict = new ConflictError(undefined, { target: ['email'], constraint: 'users_email_key' });
    expect(conflict.meta).toEqual({ target: ['email'], constraint: 'users_email_key' });
    expect(conflict.details).toBeUndefined();

    const tool = new McpToolExecutionError('search_activity_logs', { upstreamMessage: 'KeyError at /srv/tools.py:42' });
    expect(tool.details).toEqual({ tool: 'search_activity_logs' });
    expect(tool.message).not.toContain('tools.py');
  });

  it('AgentMaxStepsExceededError returns the step budget and keeps the trace in meta', () => {
    const error = new AgentMaxStepsExceededError(4, { tools: ['predict_churn'] });
    expect(error.details).toEqual({ maxSteps: 4 });
    expect(error.meta).toEqual({ tools: ['predict_churn'] });
    expect(error.message).toContain('4 agent steps');
  });

  it('TokenReuseDetectedError keeps the established client message', () => {
    expect(new TokenReuseDetectedError().message).toBe(TOKEN_REUSE_MESSAGE);
  });

  it('omits optional fields entirely when not provided', () => {
    const error = new NotFoundError();
    expect('meta' in error).toBe(false);
    expect('details' in error).toBe(false);
    expect('retryAfterSeconds' in error).toBe(false);
  });

  it('isAppError rejects plain errors and non-errors', () => {
    expect(isAppError(new Error('x'))).toBe(false);
    expect(isAppError({ statusCode: 400, code: 'BAD_REQUEST' })).toBe(false);
  });
});
