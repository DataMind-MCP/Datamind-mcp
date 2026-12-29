/**
 * One adapter for every OpenAI-compatible Chat Completions API: OpenAI, Groq,
 * OpenRouter, Ollama and Gemini's OpenAI endpoint (selected by LLM_PROVIDER,
 * overridable with LLM_BASE_URL / LLM_MODEL). The admin-managed xAI, OpenAI
 * and Groq services (providers/) reuse it with a constant base URL, their own
 * request profile and one retry on 429/5xx/network.
 *
 * Per nextStep():
 * - builds the request with tool definitions, caps tool outputs and the whole
 *   request, and masks PII in tool outputs (last point before data leaves);
 * - POSTs {baseUrl}/chat/completions under ONE time budget (LLM_TIMEOUT_MS)
 *   that covers every attempt, so retries cannot exceed it; running out of it
 *   raises LlmTimeoutError (504 LLM_UPSTREAM_TIMEOUT);
 * - retries at most `maxRetries` times, only on 429/502/503, honouring
 *   Retry-After, and only when enough of the budget is left for an attempt;
 * - parses tool calls without trusting them (see LlmToolCall);
 * - redacts the API key and other credentials from every error it raises.
 */
import { z } from 'zod';
import { MAX_SUMMARY_CHARS } from '../../domain/analytics/analytics.schemas.js';
import { LlmTimeoutError, LlmUpstreamError, SemanticValidationError } from '../../domain/errors/AppError.js';
import type { ProviderCheckStatus } from '../../domain/analytics/llmProviders.js';
import type {
  ILLMService,
  LlmMessage,
  LlmStepOutput,
  LlmStepRequest,
  LlmToolCall,
  LlmUsage,
} from '../../domain/interfaces/ILLMService.js';
import { withRetry } from '../resilience/withRetry.js';
import { withTimeout } from '../resilience/withTimeout.js';
import { maskPIIInText, redactSecretsInText } from '../security/security.utils.js';
import { LLM_PROVIDER_PRESETS, type HostedLlmProvider } from './llmProviderPresets.js';
import { classifyStatus, sanitizeReportedModel, statusForReason } from './providers/providerAdapter.js';

export interface PayloadLimits {
  /** Each tool-result message is truncated to this many characters. */
  readonly maxToolOutputChars: number;
  /** The serialized request may not exceed this; larger requests are refused (422). */
  readonly maxRequestChars: number;
  /** Output token cap sent to the provider. */
  readonly maxCompletionTokens: number;
}

export const DEFAULT_PAYLOAD_LIMITS: PayloadLimits = Object.freeze({
  maxToolOutputChars: 8_000,
  maxRequestChars: 64_000,
  maxCompletionTokens: 1_024,
});

export const RETRYABLE_STATUSES: ReadonlySet<number> = new Set([429, 502, 503]);
/** Do not start a retry with less budget left than this. */
export const MIN_ATTEMPT_BUDGET_MS = 1_000;
export const MAX_RESPONSE_CHARS = 2_000_000;
export const MAX_ERROR_TEXT_CHARS = 500;
export const MAX_TOOL_CALLS_PER_STEP = 8;
const MAX_ARGUMENT_CHARS = 8_000;
const MAX_RETRY_AFTER_MS = 60_000;

/**
 * Providers this adapter can speak for: the environment presets plus 'xai',
 * which is admin-managed only (providers/XAIProvider.ts) and has no preset.
 */
export type OpenAICompatibleProvider = HostedLlmProvider | 'xai';

/** Request fields that differ per provider. Defaults to the environment preset of `provider`. */
export interface OpenAICompatibleRequestProfile {
  readonly maxTokensField: 'max_completion_tokens' | 'max_tokens';
  /** undefined = not sent. */
  readonly temperature?: number;
  readonly extraBody?: Readonly<Record<string, unknown>>;
}

export interface OpenAICompatibleLLMAdapterOptions {
  readonly provider: OpenAICompatibleProvider;
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey?: string | undefined;
  /** Total budget for one nextStep() call, retries included. */
  readonly timeoutMs: number;
  readonly maxRetries?: number;
  readonly retryBackoffMs?: number;
  readonly limits?: Partial<PayloadLimits>;
  /** Overrides the environment preset (required for 'xai', which has none). */
  readonly requestProfile?: OpenAICompatibleRequestProfile;
  /** HTTP statuses worth one more attempt (default RETRYABLE_STATUSES: 429, 502, 503). */
  readonly retryableStatuses?: ReadonlySet<number>;
  /** Also retry network failures (default false; the admin-managed providers set it). */
  readonly retryNetworkErrors?: boolean;
  /** Injected in tests. */
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
  readonly random?: () => number;
}

// ---- Wire format (only the fields we use; unknown fields are dropped) ----

const toolCallSchema = z.object({
  id: z.string().max(200).optional(),
  type: z.string().optional(),
  function: z.object({
    name: z.string().max(200),
    arguments: z.union([z.string(), z.record(z.string(), z.unknown())]).nullish(),
  }),
});

export const chatCompletionSchema = z.object({
  /** The model that served the call, as reported (untrusted; sanitized before use). */
  model: z.string().nullish(),
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullish(),
          tool_calls: z.array(toolCallSchema).nullish(),
        }),
        finish_reason: z.string().nullish(),
      }),
    )
    .min(1),
  usage: z
    .object({
      prompt_tokens: z.number().int().nonnegative().optional(),
      completion_tokens: z.number().int().nonnegative().optional(),
    })
    .nullish(),
});

type ChatCompletion = z.infer<typeof chatCompletionSchema>;

export const truncate = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}…[truncated ${text.length - max} chars]` : text;

/** Retry-After as seconds or an HTTP date; capped. */
export function parseRetryAfter(header: string | null, now: number): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - now;
  return Number.isFinite(ms) && ms >= 0 ? Math.min(ms, MAX_RETRY_AFTER_MS) : undefined;
}

/** Pull a human-readable message out of a provider error body. */
export function extractErrorText(body: string): string {
  try {
    const parsed = JSON.parse(body) as { error?: { message?: unknown } | string; message?: unknown };
    const message =
      typeof parsed.error === 'string' ? parsed.error : (parsed.error?.message ?? parsed.message ?? body);
    return String(message);
  } catch {
    return body;
  }
}

/** Fixed text added once after a provider rejected the model's tool arguments. */
export const TOOL_ARGUMENT_REPAIR_NOTE =
  'Your previous tool call was rejected because its arguments did not match the tool input schema. ' +
  'Call a tool again using only the property names, types and enum values its schema lists ' +
  '(a single string where a string is expected, never a list), or answer without a tool.';

/** Provider-side rejection of the model's tool arguments (HTTP 400, code tool_use_failed). */
export function isRejectedToolCall(error: unknown): boolean {
  return (
    error instanceof LlmUpstreamError && error.upstreamStatus === 400 && error.meta?.['upstreamCode'] === 'tool_use_failed'
  );
}

export class OpenAICompatibleLLMAdapter implements ILLMService {
  readonly provider: OpenAICompatibleProvider;
  readonly model: string;
  private readonly endpoint: string;
  private readonly limits: PayloadLimits;
  private readonly profile: OpenAICompatibleRequestProfile;
  private readonly retryableStatuses: ReadonlySet<number>;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly options: OpenAICompatibleLLMAdapterOptions) {
    const url = new URL(options.baseUrl);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new RangeError('LLM base URL must be http(s)');
    if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) throw new RangeError('timeoutMs must be positive');
    const profile = options.requestProfile ?? (options.provider === 'xai' ? undefined : LLM_PROVIDER_PRESETS[options.provider]);
    if (!profile) throw new RangeError(`No request profile for LLM provider '${options.provider}'`);
    this.provider = options.provider;
    this.model = options.model;
    this.profile = profile;
    this.retryableStatuses = options.retryableStatuses ?? RETRYABLE_STATUSES;
    this.endpoint = `${options.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    this.limits = { ...DEFAULT_PAYLOAD_LIMITS, ...options.limits };
    this.fetchImpl = options.fetch ?? globalThis.fetch;
    this.now = options.now ?? Date.now;
  }

  /**
   * One model step. Some providers (Groq) validate the model's tool arguments
   * themselves and answer 400 `tool_use_failed` instead of returning the call,
   * so the Host guard never sees it and the model gets no chance to correct
   * it. That case is asked once more, inside the same deadline, with a fixed
   * correction note (the provider's text is never fed back).
   */
  async nextStep(request: LlmStepRequest): Promise<LlmStepOutput> {
    try {
      return await this.completeStep(request);
    } catch (error) {
      if (!isRejectedToolCall(error) || request.tools.length === 0 || request.signal.aborted) throw error;
      if (request.deadlineAt !== undefined && request.deadlineAt - this.now() < MIN_ATTEMPT_BUDGET_MS) throw error;
      return this.completeStep({
        ...request,
        messages: [...request.messages, { role: 'user', content: TOOL_ARGUMENT_REPAIR_NOTE }],
      });
    }
  }

  private async completeStep(request: LlmStepRequest): Promise<LlmStepOutput> {
    const body = JSON.stringify(this.buildBody(request));
    if (body.length > this.limits.maxRequestChars) {
      throw new SemanticValidationError([
        {
          path: 'messages',
          code: 'llm_context_budget_exceeded',
          message: `The model request is ${body.length} characters; the limit is ${this.limits.maxRequestChars}`,
        },
      ]);
    }

    // Per-call budget, capped by the overall request deadline when one is given.
    const remaining = request.deadlineAt === undefined ? Infinity : request.deadlineAt - this.now();
    const timeoutMs = Math.max(1, Math.min(this.options.timeoutMs, remaining));
    const deadline = this.now() + timeoutMs;
    const budget = new AbortController();
    const signal = AbortSignal.any([request.signal, budget.signal]);
    const backoffMs = this.options.retryBackoffMs ?? 250;

    const completion = await withTimeout(
      withRetry(() => this.post(body, signal), this.options.maxRetries ?? 2, backoffMs, {
        signal,
        random: this.options.random,
        retryAfterMs: (error) => (error instanceof LlmUpstreamError ? error.upstreamRetryAfterMs : undefined),
        shouldRetry: (error, attempt) => {
          if (!(error instanceof LlmUpstreamError) || signal.aborted) return false;
          const retryable =
            this.retryableStatuses.has(error.upstreamStatus ?? 0) ||
            (this.options.retryNetworkErrors === true && error.upstreamReason === 'network');
          if (!retryable) return false;
          const wait = error.upstreamRetryAfterMs ?? backoffMs * 2 ** (attempt - 1);
          return deadline - this.now() - wait >= MIN_ATTEMPT_BUDGET_MS;
        },
      }),
      timeoutMs,
      `llm.${this.provider}.chat_completions`,
      // LLM-specific 504 (LLM_UPSTREAM_TIMEOUT), never the MCP timeout code.
      { controller: budget, onTimeout: (_name, ms) => new LlmTimeoutError(this.provider, ms) },
    );
    return this.toStepResult(completion);
  }

  // -------------------------------------------------------------------------
  // Request
  // -------------------------------------------------------------------------

  private buildBody(request: LlmStepRequest): Record<string, unknown> {
    const preset = this.profile;
    const tools = request.tools.map((tool) => {
      const { $schema: _dialect, ...parameters } = tool.inputSchema as Record<string, unknown>;
      return { type: 'function', function: { name: tool.name, description: tool.description, parameters } };
    });
    return {
      model: this.model,
      messages: request.messages.map((message) => this.toWireMessage(message)),
      ...(tools.length > 0 ? { tools, tool_choice: 'auto' } : {}),
      [preset.maxTokensField]: this.limits.maxCompletionTokens,
      ...(preset.temperature === undefined ? {} : { temperature: preset.temperature }),
      ...preset.extraBody,
    };
  }

  private toWireMessage(message: LlmMessage): Record<string, unknown> {
    switch (message.role) {
      case 'tool':
        return {
          role: 'tool',
          tool_call_id: message.toolCallId ?? '',
          // Defence in depth: tool data is masked again before it leaves for a third party.
          content: truncate(maskPIIInText(message.content), this.limits.maxToolOutputChars),
        };
      case 'assistant':
        return message.toolCalls?.length
          ? {
              role: 'assistant',
              content: message.content || null,
              tool_calls: message.toolCalls.map((call) => ({
                id: call.id,
                type: 'function',
                function: {
                  name: call.name,
                  arguments: typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments ?? {}),
                },
              })),
            }
          : { role: 'assistant', content: message.content };
      default:
        return { role: message.role, content: message.content };
    }
  }

  // -------------------------------------------------------------------------
  // Transport
  // -------------------------------------------------------------------------

  private async post(body: string, signal: AbortSignal): Promise<ChatCompletion> {
    const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' };
    if (this.options.apiKey) headers['authorization'] = `Bearer ${this.options.apiKey}`;

    let response: Response;
    let text: string;
    try {
      response = await this.fetchImpl(this.endpoint, { method: 'POST', headers, body, signal });
      text = await response.text();
    } catch (error) {
      // Client disconnect or budget expiry: surface the abort reason, never retry.
      if (signal.aborted) throw signal.reason ?? error;
      throw this.upstreamError({ reason: 'network', upstreamMessage: error instanceof Error ? error.message : String(error) });
    }

    if (!response.ok) {
      const retryAfterMs = parseRetryAfter(response.headers.get('retry-after'), this.now());
      const upstreamMessage = extractErrorText(text);
      const upstreamCode = extractErrorCode(text);
      throw this.upstreamError({
        reason: 'http_error',
        status: response.status,
        ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
        ...(upstreamCode === undefined ? {} : { upstreamCode }),
        checkStatus: classifyStatus(response.status, `${upstreamCode ?? ''} ${upstreamMessage}`),
        upstreamMessage,
      });
    }
    if (text.length > MAX_RESPONSE_CHARS) throw this.upstreamError({ reason: 'response_too_large' });

    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw this.upstreamError({ reason: 'invalid_json' });
    }
    const parsed = chatCompletionSchema.safeParse(json);
    if (!parsed.success) throw this.upstreamError({ reason: 'unexpected_response_shape' });
    return parsed.data;
  }

  /** Every error leaves through here: credentials are redacted and the text is bounded. */
  private upstreamError(info: {
    readonly reason: string;
    readonly status?: number;
    readonly retryAfterMs?: number;
    readonly upstreamMessage?: string;
    readonly upstreamCode?: string;
    readonly checkStatus?: ProviderCheckStatus;
  }): LlmUpstreamError {
    const { upstreamMessage, upstreamCode, ...rest } = info;
    return new LlmUpstreamError(this.provider, {
      checkStatus: statusForReason(info.reason),
      ...rest,
      ...(upstreamCode === undefined
        ? {}
        : { upstreamCode: truncate(redactSecretsInText(upstreamCode, [this.options.apiKey]), 64) }),
      ...(upstreamMessage === undefined
        ? {}
        : {
            // Provider errors can echo request content: redact credentials and mask PII before logging.
            upstreamMessage: truncate(maskPIIInText(redactSecretsInText(upstreamMessage, [this.options.apiKey])), MAX_ERROR_TEXT_CHARS),
          }),
    });
  }

  // -------------------------------------------------------------------------
  // Response
  // -------------------------------------------------------------------------

  private toStepResult(completion: ChatCompletion): LlmStepOutput {
    const usage: LlmUsage = {
      promptTokens: completion.usage?.prompt_tokens ?? 0,
      completionTokens: completion.usage?.completion_tokens ?? 0,
    };
    const reportedModel = sanitizeReportedModel(completion.model);
    const reported = reportedModel === undefined ? {} : { reportedModel };
    const message = completion.choices[0]?.message;
    const toolCalls = message?.tool_calls ?? [];
    if (toolCalls.length > 0) {
      const calls: LlmToolCall[] = toolCalls.slice(0, MAX_TOOL_CALLS_PER_STEP).map((call, index) => ({
        id: call.id || `call_${index + 1}`,
        name: call.function.name,
        arguments: parseArguments(call.function.arguments),
      }));
      return { result: { type: 'tool_calls', calls }, usage, ...reported };
    }

    const summary = (message?.content ?? '').trim();
    if (!summary) throw this.upstreamError({ reason: 'empty_completion' });
    return { result: { type: 'final', summary: summary.slice(0, MAX_SUMMARY_CHARS) }, usage, ...reported };
  }
}

/** The provider's machine error code (`error.code` or `error.type`), when the body has one. */
export function extractErrorCode(body: string): string | undefined {
  try {
    const parsed = JSON.parse(body) as { error?: { code?: unknown; type?: unknown; status?: unknown } };
    const code = parsed.error?.code ?? parsed.error?.type ?? parsed.error?.status;
    return typeof code === 'string' && code.length > 0 ? code : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Parsed JSON arguments, or the raw string when they are not valid JSON (the
 * tool-argument guard then rejects them). Never `{}` on failure: an empty
 * object is a valid call for some tools and would hide the model's mistake.
 */
export function parseArguments(raw: string | Record<string, unknown> | null | undefined): unknown {
  if (raw === null || raw === undefined) return {};
  if (typeof raw !== 'string') return raw;
  const text = raw.trim();
  if (text === '') return {};
  if (text.length > MAX_ARGUMENT_CHARS) return truncate(text, 200);
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}
