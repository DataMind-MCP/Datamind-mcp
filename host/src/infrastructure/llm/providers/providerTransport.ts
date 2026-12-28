/**
 * HTTP for the admin-managed providers: credential checks, inference probes,
 * and the Anthropic and Gemini chat services (the OpenAI-compatible chat
 * services use OpenAICompatibleLLMAdapter, which follows the same rules).
 *
 * Per send():
 * - one time budget (min(timeoutMs, deadlineAt - now)) covering every attempt;
 *   running out of it raises LlmTimeoutError and aborts the in-flight fetch;
 * - at most `maxRetries` more attempts, only on 429/5xx/network failures,
 *   honouring Retry-After, and only when the budget still fits an attempt;
 * - the caller's abort is never retried and rejects with the caller's reason;
 * - the response is size-capped, parsed as JSON and validated with zod
 *   (required fields checked, unknown extra fields ignored);
 * - every error is an LlmUpstreamError with a fixed checkStatus, the API key
 *   redacted from the upstream text, PII masked and the text bounded. The key
 *   travels in a header only, never in the URL.
 */
import type { z } from 'zod';
import type { ManagedLlmProviderName, ProviderCheckStatus } from '../../../domain/analytics/llmProviders.js';
import { LlmTimeoutError, LlmUpstreamError } from '../../../domain/errors/AppError.js';
import { withRetry } from '../../resilience/withRetry.js';
import { withTimeout } from '../../resilience/withTimeout.js';
import { maskPIIInText, redactSecretsInText } from '../../security/security.utils.js';
import { GatewayRequestError, POLICY_REFUSALS } from '../gatewayEgress.js';
import {
  MAX_ERROR_TEXT_CHARS,
  MAX_RESPONSE_CHARS,
  MIN_ATTEMPT_BUDGET_MS,
  parseRetryAfter,
  truncate,
} from '../OpenAICompatibleLLMAdapter.js';
import { MANAGED_RETRYABLE_STATUSES, statusForReason } from './providerAdapter.js';

/** What a provider's error body means, decided by the provider adapter. */
export interface ClassifiedProviderError {
  readonly status: ProviderCheckStatus;
  /** Human-readable upstream text (redacted before it is stored). */
  readonly message: string;
  /** Provider's machine code, e.g. 'rate_limit_error' or 'RESOURCE_EXHAUSTED'. */
  readonly code?: string;
}

export interface ProviderTransportOptions {
  readonly provider: ManagedLlmProviderName;
  readonly apiKey: string | undefined;
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly random?: (() => number) | undefined;
  readonly retryBackoffMs: number;
  readonly maxRetries: number;
  readonly classifyError: (httpStatus: number, bodyText: string) => ClassifiedProviderError;
}

export interface ProviderHttpRequest<T> {
  readonly method: 'GET' | 'POST';
  /** Built from the adapter's constant base URL. Never contains the key. */
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly schema: z.ZodType<T>;
  /** Short operation name for the timeout context, e.g. 'models' or 'messages'. */
  readonly operation: string;
  readonly signal: AbortSignal;
  readonly timeoutMs: number;
  /** Absolute deadline (epoch ms) shared by several sends (pages, the agent run). */
  readonly deadlineAt?: number | undefined;
}

export class ProviderTransport {
  constructor(private readonly options: ProviderTransportOptions) {}

  async send<T>(request: ProviderHttpRequest<T>): Promise<T> {
    const { now } = this.options;
    if (request.signal.aborted) throw request.signal.reason;
    const remaining = request.deadlineAt === undefined ? Infinity : request.deadlineAt - now();
    const timeoutMs = Math.max(1, Math.min(request.timeoutMs, remaining));
    const deadline = now() + timeoutMs;
    const budget = new AbortController();
    const signal = AbortSignal.any([request.signal, budget.signal]);
    const backoffMs = this.options.retryBackoffMs;

    return withTimeout(
      withRetry(() => this.attempt(request, signal), this.options.maxRetries, backoffMs, {
        signal,
        random: this.options.random,
        retryAfterMs: (error) => (error instanceof LlmUpstreamError ? error.upstreamRetryAfterMs : undefined),
        shouldRetry: (error, attempt) => {
          if (!(error instanceof LlmUpstreamError) || signal.aborted) return false;
          const retryable =
            MANAGED_RETRYABLE_STATUSES.has(error.upstreamStatus ?? 0) || error.upstreamReason === 'network';
          if (!retryable) return false;
          const wait = error.upstreamRetryAfterMs ?? backoffMs * 2 ** (attempt - 1);
          return deadline - now() - wait >= MIN_ATTEMPT_BUDGET_MS;
        },
      }),
      timeoutMs,
      `llm.${this.options.provider}.${request.operation}`,
      { controller: budget, onTimeout: (_name, ms) => new LlmTimeoutError(this.options.provider, ms) },
    );
  }

  private async attempt<T>(request: ProviderHttpRequest<T>, signal: AbortSignal): Promise<T> {
    let response: Response;
    let text: string;
    try {
      response = await this.options.fetch(request.url, {
        method: request.method,
        headers: { accept: 'application/json', ...request.headers },
        ...(request.body === undefined ? {} : { body: request.body }),
        signal,
      });
      text = await response.text();
    } catch (error) {
      // Caller disconnect or budget expiry: surface the abort reason, never retry.
      if (signal.aborted) throw signal.reason ?? error;
      if (error instanceof GatewayRequestError) {
        // Policy refusals are final (not 'network', so never retried); the code names no host or address.
        if (error.reason === 'response_too_large') throw this.error({ reason: 'response_too_large' });
        const reason = POLICY_REFUSALS.has(error.reason) ? 'egress_refused' : 'network';
        throw this.error({ reason, upstreamCode: error.reason, upstreamMessage: error.message });
      }
      throw this.error({ reason: 'network', upstreamMessage: error instanceof Error ? error.message : String(error) });
    }

    if (!response.ok) {
      const retryAfterMs = parseRetryAfter(response.headers.get('retry-after'), this.options.now());
      const classified = this.options.classifyError(response.status, text.slice(0, MAX_RESPONSE_CHARS));
      throw this.error({
        reason: 'http_error',
        status: response.status,
        checkStatus: classified.status,
        ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
        ...(classified.code === undefined ? {} : { upstreamCode: classified.code }),
        upstreamMessage: classified.message,
      });
    }
    if (text.length > MAX_RESPONSE_CHARS) throw this.error({ reason: 'response_too_large' });

    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw this.error({ reason: 'invalid_json' });
    }
    const parsed = request.schema.safeParse(json);
    if (!parsed.success) throw this.error({ reason: 'unexpected_response_shape' });
    return parsed.data;
  }

  /** Every error leaves through here: credentials redacted, PII masked, text bounded. */
  error(info: {
    readonly reason: string;
    readonly status?: number;
    readonly retryAfterMs?: number;
    readonly checkStatus?: ProviderCheckStatus;
    readonly upstreamCode?: string;
    readonly upstreamMessage?: string;
  }): LlmUpstreamError {
    const { upstreamMessage, upstreamCode, ...rest } = info;
    const clean = (text: string, max: number): string =>
      truncate(maskPIIInText(redactSecretsInText(text, [this.options.apiKey])), max);
    return new LlmUpstreamError(this.options.provider, {
      checkStatus: statusForReason(info.reason),
      ...rest,
      ...(upstreamCode === undefined ? {} : { upstreamCode: clean(upstreamCode, 64) }),
      ...(upstreamMessage === undefined ? {} : { upstreamMessage: clean(upstreamMessage, MAX_ERROR_TEXT_CHARS) }),
    });
  }
}

/** Request JSON headers shared by the POST calls. */
export const JSON_HEADERS: Readonly<Record<string, string>> = Object.freeze({ 'content-type': 'application/json' });
