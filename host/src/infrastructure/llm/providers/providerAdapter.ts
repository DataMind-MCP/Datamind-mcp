/**
 * Admin-managed AI provider adapters (docs/architecture/AI_PROVIDER_MANAGEMENT.md,
 * sections 2, 5, 7.2 and 7.4).
 *
 * One ProviderAdapter per managed provider. It offers three operations:
 * - listModels: the credential check. Calls the provider's model-list
 *   endpoint, which runs no inference.
 * - testInference: one tiny prompt with one tool definition (INFERENCE_PROBE_TOOL,
 *   so a model without tool calling fails here), only when an ADMIN asks for
 *   it explicitly (it may cost money). The model's text is never returned.
 * - createService: the ILLMService the orchestrator uses for questions.
 *
 * Base URLs are constants inside each adapter, except one: an anthropic
 * configuration may name an Anthropic-format gateway (`endpoint`: an https
 * origin validated by canonicalBaseUrl and an auth scheme), stored by an ADMIN
 * and bound into the key's AAD. Tests inject `fetch`.
 *
 * listModels and testInference never throw for provider failures: they return
 * a fixed ProviderCheckStatus. They do throw the caller's abort reason when the
 * caller cancels (that is not a provider failure).
 */
import {
  MAX_MODEL_ID_CHARS,
  MODEL_ID_PATTERN,
  type ManagedLlmProviderName,
  type ProviderCheckStatus,
  type ProviderEndpoint,
} from '../../../domain/analytics/llmProviders.js';
import { LlmTimeoutError, LlmUpstreamError } from '../../../domain/errors/AppError.js';
import type { ILLMService } from '../../../domain/interfaces/ILLMService.js';
import type { PayloadLimits } from '../OpenAICompatibleLLMAdapter.js';

export interface ModelInfo {
  readonly id: string;
  readonly label?: string;
}

export interface ProviderCheckResult {
  readonly status: ProviderCheckStatus;
  /** Empty unless status is 'ok'. Sorted by id. */
  readonly models: readonly ModelInfo[];
  /** Redacted failure context for SERVER LOGS only (reason, HTTP status, provider code). Never for the client. */
  readonly diagnostic?: Readonly<Record<string, unknown>>;
}

export interface InferenceProbeResult {
  readonly status: ProviderCheckStatus;
  /** The model id the provider reported, otherwise the requested one. */
  readonly modelId: string;
  readonly latencyMs: number;
  readonly usage?: { readonly inputTokens: number; readonly outputTokens: number };
  /** Redacted failure context for SERVER LOGS only. */
  readonly diagnostic?: Readonly<Record<string, unknown>>;
}

export interface ProviderCallOptions {
  /** The caller's signal (request disconnect, shutdown). Aborting it rejects with its reason. */
  readonly signal: AbortSignal;
  /** Total budget for the operation, retries and pages included. */
  readonly timeoutMs: number;
  /** The configuration's custom gateway (anthropic only); absent = the provider's own API. */
  readonly endpoint?: ProviderEndpoint;
}

export interface ProviderServiceOptions {
  /** Total budget for one nextStep() call, retries included (LLM_TIMEOUT_MS). */
  readonly timeoutMs: number;
  /** Default 1 (one retry on 429/5xx). */
  readonly maxRetries?: number;
  readonly limits?: Partial<PayloadLimits>;
  /** Injected in tests. */
  readonly fetch?: typeof fetch;
  /** The configuration's custom gateway (anthropic only); absent = the provider's own API. */
  readonly endpoint?: ProviderEndpoint;
}

export interface ProviderAdapter {
  readonly id: ManagedLlmProviderName;
  readonly label: string;
  readonly requiresKey: boolean;
  listModels(apiKey: string | undefined, opts: ProviderCallOptions): Promise<ProviderCheckResult>;
  testInference(apiKey: string | undefined, modelId: string, opts: ProviderCallOptions): Promise<InferenceProbeResult>;
  createService(apiKey: string | undefined, modelId: string, options: ProviderServiceOptions): ILLMService;
}

/** Test-only seams shared by every adapter. No URL. */
export interface ProviderDependencies {
  readonly fetch?: typeof fetch;
  /**
   * Fetch for a configuration's custom gateway (createGatewayFetch with the
   * operator allowlist). Gateway calls never use `fetch`; default: the built-in
   * gateways only.
   */
  readonly gatewayFetch?: typeof fetch;
  readonly now?: () => number;
  readonly random?: () => number;
  /** Base backoff before a retry (default 250 ms). */
  readonly retryBackoffMs?: number;
}

// ---------------------------------------------------------------------------
// Constants shared by the adapters
// ---------------------------------------------------------------------------

/** The only prompt the inference test sends. */
export const INFERENCE_PROBE_PROMPT = 'Reply with the single word OK.';
export const INFERENCE_PROBE_MAX_TOKENS = 16;
/**
 * One tool offered with the probe, because every analytics question offers
 * the MCP tools: a model or gateway that rejects tool definitions must fail
 * the inference test, not the first question. Takes no arguments; the prompt
 * does not ask for it.
 */
export const INFERENCE_PROBE_TOOL = Object.freeze({
  name: 'datamind_probe',
  description: 'Connectivity check. Do not call this tool.',
  parameters: Object.freeze({ type: 'object', properties: Object.freeze({}), additionalProperties: false }),
});
/** Managed services retry at most once (docs/architecture/LLM_PROVIDER_DESIGN.md: reduced from 2 for cost). */
export const DEFAULT_MANAGED_MAX_RETRIES = 1;
/** 429 and 5xx (529 is Anthropic's "overloaded"). */
export const MANAGED_RETRYABLE_STATUSES: ReadonlySet<number> = new Set([429, 500, 502, 503, 504, 529]);
/** Model lists longer than this are cut (the admin screen shows a list, not a catalogue). */
export const MAX_LISTED_MODELS = 500;

// ---------------------------------------------------------------------------
// Status classification
// ---------------------------------------------------------------------------

const AUTH_HINT = /api[ _-]?key|unauthori[sz]ed|authenticat|credential|permission/i;
const MODEL_HINT = /\bmodels?\b/i;

/**
 * Generic HTTP-status mapping for a provider failure (section 7.2):
 *   401, 403                          -> auth_failed
 *   400 whose text names an API key   -> auth_failed (some APIs answer 400 for a bad key)
 *   404, or 400 whose text names the model -> model_unavailable
 *   408                               -> timeout
 *   429                               -> rate_limited
 *   5xx (including 529)               -> unavailable
 *   anything else                     -> error
 * Network errors map to 'unavailable', unparseable or unexpected bodies to
 * 'bad_response' and an exhausted time budget to 'timeout' (see checkStatusOfError).
 * Provider adapters refine this with the provider's own error codes.
 */
export function classifyStatus(httpStatus: number, bodyHint = ''): ProviderCheckStatus {
  if (httpStatus === 401 || httpStatus === 403) return 'auth_failed';
  if (httpStatus === 400 && AUTH_HINT.test(bodyHint)) return 'auth_failed';
  if (httpStatus === 404 || (httpStatus === 400 && MODEL_HINT.test(bodyHint))) return 'model_unavailable';
  if (httpStatus === 408) return 'timeout';
  if (httpStatus === 429) return 'rate_limited';
  if (httpStatus >= 500 && httpStatus <= 599) return 'unavailable';
  return 'error';
}

/** Status for a non-HTTP failure reason raised by the transports. */
export function statusForReason(reason: string): ProviderCheckStatus {
  switch (reason) {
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

/** Maps an error raised by a provider call to a fixed status. */
export function checkStatusOfError(error: unknown): ProviderCheckStatus {
  if (error instanceof LlmTimeoutError) return 'timeout';
  if (error instanceof LlmUpstreamError) return error.checkStatus ?? statusForReason(error.upstreamReason);
  return 'error';
}

/** Redacted context for logs: the upstream error's meta (already redacted and PII-masked). */
export function diagnosticOf(error: unknown): Readonly<Record<string, unknown>> {
  if (error instanceof LlmUpstreamError || error instanceof LlmTimeoutError) {
    const details = typeof error.details === 'object' && error.details !== null ? (error.details as Record<string, unknown>) : {};
    return { code: error.code, ...details, ...(error.meta ?? {}) };
  }
  return { code: 'INTERNAL_ERROR' };
}

// ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------

export const isValidModelId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= MAX_MODEL_ID_CHARS && MODEL_ID_PATTERN.test(value);

/** A model id reported by a provider is untrusted: keep it only when it has the contract's shape. */
export const sanitizeReportedModel = (value: unknown): string | undefined => (isValidModelId(value) ? value : undefined);

export function assertModelId(modelId: string): void {
  if (!isValidModelId(modelId)) throw new RangeError('Invalid model id');
}

export function assertKey(provider: ManagedLlmProviderName, apiKey: string | undefined): asserts apiKey is string {
  if (!apiKey) throw new Error(`AI provider '${provider}' needs an API key`);
}

export const sortModels = (models: readonly ModelInfo[]): ModelInfo[] => {
  const unique = new Map<string, ModelInfo>();
  for (const model of models) if (isValidModelId(model.id) && !unique.has(model.id)) unique.set(model.id, model);
  return [...unique.values()].sort((a, b) => a.id.localeCompare(b.id)).slice(0, MAX_LISTED_MODELS);
};

/** Throws the caller's abort reason; returns otherwise. */
export function throwIfCallerAborted(signal: AbortSignal): void {
  if (signal.aborted) throw signal.reason ?? new Error('aborted');
}

/** Conversation-wide tool-call counter, so generated ids never repeat within a run. */
export const priorToolCallCount = (messages: readonly { readonly toolCalls?: readonly unknown[] }[]): number =>
  messages.reduce((count, message) => count + (message.toolCalls?.length ?? 0), 0);
