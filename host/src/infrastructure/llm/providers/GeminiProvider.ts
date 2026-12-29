/**
 * Google Gemini: native Gemini API at https://generativelanguage.googleapis.com/v1beta.
 *
 * The key travels in the `x-goog-api-key` header, NEVER in the URL query.
 * Credential check: GET /models (pageSize 1000, pageToken, at most 5 pages),
 * keeping models whose supportedGenerationMethods include generateContent;
 * id = name without "models/", label = displayName.
 * Chat: POST /models/{model}:generateContent with
 *   { systemInstruction:{parts:[{text}]}, contents:[{role:'user'|'model', parts}],
 *     tools:[{functionDeclarations:[{name, description, parameters}]}],
 *     toolConfig:{functionCallingConfig:{mode:'AUTO'}}, generationConfig:{maxOutputTokens, temperature:0} }
 * Parameters go through toGeminiSchema (geminiSchema.ts).
 * Conversation mapping:
 *   assistant tool calls -> {role:'model', parts:[{functionCall:{name, args}, thoughtSignature?}]}
 *   tool results         -> {role:'user', parts:[{functionResponse:{name, response:{content}}}]}
 *   (the function name comes from the preceding assistant message; consecutive
 *   same-role contents are merged). A call id is echoed only when Gemini
 *   supplied it; ids the Host generated (gemini_<n>) are not sent.
 * Response: functionCall parts -> tool_calls; otherwise text parts -> final.
 * A finishReason other than STOP / MAX_TOKENS (SAFETY, RECITATION, ...) or a
 * blocked prompt -> bad_response.
 * Errors {error:{code, status, message}}:
 *   UNAUTHENTICATED, PERMISSION_DENIED, 400 API_KEY_INVALID -> auth_failed
 *   RESOURCE_EXHAUSTED -> rate_limited; NOT_FOUND -> model_unavailable
 *   UNAVAILABLE, INTERNAL -> unavailable; DEADLINE_EXCEEDED -> timeout
 */
import { z } from 'zod';
import type { ProviderCheckStatus } from '../../../domain/analytics/llmProviders.js';
import type {
  ILLMService,
  LlmMessage,
  LlmStepOutput,
  LlmStepRequest,
  LlmToolCall,
  LlmUsage,
} from '../../../domain/interfaces/ILLMService.js';
import type { PayloadLimits } from '../OpenAICompatibleLLMAdapter.js';
import {
  argumentsObject,
  assertRequestBudget,
  boundSummary,
  MAX_TOOL_CALLS_PER_STEP,
  resolveLimits,
  systemText,
  toolParameters,
  toolResultText,
} from './chatHelpers.js';
import { toGeminiSchema } from './geminiSchema.js';
import { KeyedProviderBase, type CallContext, type ProbeOutcome } from './keyedProviderBase.js';
import {
  assertKey,
  classifyStatus,
  DEFAULT_MANAGED_MAX_RETRIES,
  INFERENCE_PROBE_MAX_TOKENS,
  INFERENCE_PROBE_PROMPT,
  INFERENCE_PROBE_TOOL,
  isValidModelId,
  priorToolCallCount,
  sanitizeReportedModel,
  type ModelInfo,
  type ProviderServiceOptions,
} from './providerAdapter.js';
import { JSON_HEADERS, type ClassifiedProviderError, type ProviderTransport } from './providerTransport.js';

export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';
const MODEL_PAGE_SIZE = 1000;
const MAX_MODEL_PAGES = 5;
/** The model id is a URL path segment: no "/", ":", ".." tricks. */
const GEMINI_MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const GENERATED_ID = /^gemini_\d+$/;
const OK_FINISH_REASONS: ReadonlySet<string> = new Set(['STOP', 'MAX_TOKENS', 'FINISH_REASON_UNSPECIFIED']);

const geminiHeaders = (apiKey: string): Record<string, string> => ({ ...JSON_HEADERS, 'x-goog-api-key': apiKey });

/** "models/gemini-x" -> "gemini-x". */
export const normalizeGeminiModelId = (modelId: string): string => modelId.replace(/^models\//, '');

export const isGeminiModelId = (modelId: string): boolean =>
  isValidModelId(modelId) && GEMINI_MODEL_ID.test(normalizeGeminiModelId(modelId)) && !normalizeGeminiModelId(modelId).includes('..');

// ---- Wire format ----

const modelPageSchema = z.object({
  models: z.array(
    z.object({
      name: z.string().min(1).max(250),
      displayName: z.string().max(200).nullish(),
      supportedGenerationMethods: z.array(z.string()).nullish(),
    }),
  ),
  nextPageToken: z.string().max(2_000).nullish(),
});

const partSchema = z.object({
  text: z.string().optional(),
  thought: z.boolean().optional(),
  thoughtSignature: z.string().max(100_000).optional(),
  functionCall: z
    .object({
      name: z.string().max(200),
      args: z.unknown().optional(),
      id: z.string().max(200).optional(),
    })
    .optional(),
});

const generateResponseSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z.object({ role: z.string().optional(), parts: z.array(partSchema).optional() }).optional(),
        finishReason: z.string().max(100).optional(),
      }),
    )
    .optional(),
  promptFeedback: z.object({ blockReason: z.string().max(100).optional() }).optional(),
  usageMetadata: z
    .object({
      promptTokenCount: z.number().int().nonnegative().optional(),
      candidatesTokenCount: z.number().int().nonnegative().optional(),
    })
    .optional(),
  modelVersion: z.string().optional(),
});
type GenerateResponse = z.infer<typeof generateResponseSchema>;

const errorBodySchema = z.object({
  error: z.object({
    code: z.number().optional(),
    status: z.string().max(100).optional(),
    message: z.string().optional(),
    details: z.array(z.unknown()).optional(),
  }),
});

const ERROR_STATUSES: Readonly<Record<string, ProviderCheckStatus>> = Object.freeze({
  UNAUTHENTICATED: 'auth_failed',
  PERMISSION_DENIED: 'auth_failed',
  RESOURCE_EXHAUSTED: 'rate_limited',
  NOT_FOUND: 'model_unavailable',
  UNAVAILABLE: 'unavailable',
  INTERNAL: 'unavailable',
  DEADLINE_EXCEEDED: 'timeout',
});

export function classifyGeminiError(httpStatus: number, body: string): ClassifiedProviderError {
  let status: string | undefined;
  let message = body;
  let keyInvalid = false;
  try {
    const parsed = errorBodySchema.safeParse(JSON.parse(body));
    if (parsed.success) {
      status = parsed.data.error.status;
      message = parsed.data.error.message ?? body;
      keyInvalid = JSON.stringify(parsed.data.error.details ?? []).includes('API_KEY_INVALID');
    }
  } catch {
    // Not JSON: classify by status only.
  }
  const mapped = keyInvalid ? 'auth_failed' : status === undefined ? undefined : ERROR_STATUSES[status];
  return {
    status: mapped ?? classifyStatus(httpStatus, `${status ?? ''} ${message}`),
    message,
    ...(keyInvalid ? { code: 'API_KEY_INVALID' } : status === undefined ? {} : { code: status }),
  };
}

// ---- Conversation mapping ----

interface GeminiPart {
  readonly text?: string;
  readonly functionCall?: { readonly name: string; readonly args: Record<string, unknown>; readonly id?: string };
  readonly functionResponse?: { readonly name: string; readonly response: { readonly content: string }; readonly id?: string };
  readonly thoughtSignature?: string;
}

interface GeminiContent {
  readonly role: 'user' | 'model';
  readonly parts: GeminiPart[];
}

const providerId = (id: string | undefined): { id: string } | Record<string, never> =>
  id && !GENERATED_ID.test(id) ? { id } : {};

export function toGeminiContents(messages: readonly LlmMessage[], limits: PayloadLimits): GeminiContent[] {
  const out: GeminiContent[] = [];
  const push = (role: GeminiContent['role'], parts: GeminiPart[]): void => {
    if (parts.length === 0) return;
    const last = out.at(-1);
    if (last?.role === role) last.parts.push(...parts);
    else out.push({ role, parts });
  };
  const text = (value: string): GeminiPart[] => (value.trim() ? [{ text: value }] : []);
  // Gemini's functionResponse needs the function name; the tool message only has the call id.
  let callNames = new Map<string, string>();

  for (const message of messages) {
    switch (message.role) {
      case 'system':
        break; // systemInstruction
      case 'user':
        push('user', text(message.content));
        break;
      case 'assistant': {
        const calls = message.toolCalls ?? [];
        if (calls.length > 0) callNames = new Map(calls.map((call) => [call.id, call.name]));
        push('model', [
          ...text(message.content),
          ...calls.map(
            (call): GeminiPart => ({
              functionCall: { name: call.name, args: argumentsObject(call.arguments), ...providerId(call.id) },
              ...(call.signature ? { thoughtSignature: call.signature } : {}),
            }),
          ),
        ]);
        break;
      }
      case 'tool':
        push('user', [
          {
            functionResponse: {
              name: callNames.get(message.toolCallId ?? '') ?? 'unknown_tool',
              response: { content: toolResultText(message.content, limits) },
              ...providerId(message.toolCallId),
            },
          },
        ]);
        break;
    }
  }
  return out;
}

// ---- Service ----

export class GeminiLLMService implements ILLMService {
  readonly provider = 'gemini' as const;
  readonly model: string;
  private readonly limits: PayloadLimits;
  private readonly endpoint: string;

  constructor(
    modelId: string,
    private readonly apiKey: string,
    private readonly transport: ProviderTransport,
    private readonly options: ProviderServiceOptions,
  ) {
    if (!isGeminiModelId(modelId)) throw new RangeError('Invalid model id');
    if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) throw new RangeError('timeoutMs must be positive');
    this.model = normalizeGeminiModelId(modelId);
    this.limits = resolveLimits(options.limits);
    this.endpoint = `${GEMINI_BASE_URL}/models/${encodeURIComponent(this.model)}:generateContent`;
  }

  async nextStep(request: LlmStepRequest): Promise<LlmStepOutput> {
    const body = JSON.stringify(this.buildBody(request));
    assertRequestBudget(body, this.limits);
    const response = await this.transport.send({
      method: 'POST',
      url: this.endpoint,
      headers: geminiHeaders(this.apiKey),
      body,
      schema: generateResponseSchema,
      operation: 'generate_content',
      signal: request.signal,
      timeoutMs: this.options.timeoutMs,
      deadlineAt: request.deadlineAt,
    });
    return this.toStepOutput(response, priorToolCallCount(request.messages));
  }

  private buildBody(request: LlmStepRequest): Record<string, unknown> {
    const system = systemText(request.messages);
    const declarations = request.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: toGeminiSchema(toolParameters(tool)),
    }));
    return {
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents: toGeminiContents(request.messages, this.limits),
      ...(declarations.length > 0
        ? { tools: [{ functionDeclarations: declarations }], toolConfig: { functionCallingConfig: { mode: 'AUTO' } } }
        : {}),
      generationConfig: { maxOutputTokens: this.limits.maxCompletionTokens, temperature: 0 },
    };
  }

  private toStepOutput(response: GenerateResponse, priorCalls: number): LlmStepOutput {
    const usage: LlmUsage = {
      promptTokens: response.usageMetadata?.promptTokenCount ?? 0,
      completionTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
    };
    const reportedModel = sanitizeReportedModel(response.modelVersion);
    const reported = reportedModel === undefined ? {} : { reportedModel };

    const candidate = response.candidates?.[0];
    if (!candidate) {
      const blockReason = response.promptFeedback?.blockReason;
      throw blockReason
        ? this.transport.error({ reason: 'blocked', upstreamCode: blockReason })
        : this.transport.error({ reason: 'unexpected_response_shape' });
    }
    const parts = candidate.content?.parts ?? [];

    const callParts = parts.filter((part) => part.functionCall !== undefined);
    if (callParts.length > 0) {
      const calls: LlmToolCall[] = callParts.slice(0, MAX_TOOL_CALLS_PER_STEP).map((part, index) => ({
        id: part.functionCall?.id || `gemini_${priorCalls + index + 1}`,
        name: part.functionCall?.name ?? '',
        // Untrusted: the guard validates whatever came back.
        arguments: part.functionCall?.args ?? {},
        ...(part.thoughtSignature ? { signature: part.thoughtSignature } : {}),
      }));
      return { result: { type: 'tool_calls', calls }, usage, ...reported };
    }

    const finishReason = candidate.finishReason;
    if (finishReason !== undefined && !OK_FINISH_REASONS.has(finishReason)) {
      throw this.transport.error({ reason: 'blocked', upstreamCode: finishReason });
    }
    const summary = boundSummary(
      parts
        .filter((part) => part.thought !== true && typeof part.text === 'string')
        .map((part) => part.text)
        .join(''),
    );
    if (!summary) throw this.transport.error({ reason: 'empty_completion' });
    return { result: { type: 'final', summary }, usage, ...reported };
  }
}

// ---- Adapter ----

export class GeminiProvider extends KeyedProviderBase {
  readonly id = 'gemini' as const;
  readonly label = 'Google Gemini';

  createService(apiKey: string | undefined, modelId: string, options: ProviderServiceOptions): ILLMService {
    assertKey(this.id, apiKey);
    const transport = this.transport(apiKey, options.fetch ?? this.fetchImpl, options.maxRetries ?? DEFAULT_MANAGED_MAX_RETRIES);
    return new GeminiLLMService(modelId, apiKey, transport, options);
  }

  protected override acceptsModelId(modelId: string): boolean {
    return isGeminiModelId(modelId);
  }

  protected override classifyError(httpStatus: number, body: string): ClassifiedProviderError {
    return classifyGeminiError(httpStatus, body);
  }

  protected async fetchModels(context: CallContext): Promise<readonly ModelInfo[]> {
    const models: ModelInfo[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < MAX_MODEL_PAGES; page += 1) {
      const query = new URLSearchParams({ pageSize: String(MODEL_PAGE_SIZE), ...(pageToken ? { pageToken } : {}) });
      const body = await context.transport.send({
        method: 'GET',
        url: `${GEMINI_BASE_URL}/models?${query.toString()}`,
        headers: geminiHeaders(context.apiKey),
        schema: modelPageSchema,
        operation: 'models',
        signal: context.signal,
        timeoutMs: context.timeoutMs,
        deadlineAt: context.deadlineAt,
      });
      for (const model of body.models) {
        if (!model.supportedGenerationMethods?.includes('generateContent')) continue;
        const id = normalizeGeminiModelId(model.name);
        if (!isGeminiModelId(id)) continue;
        models.push({ id, ...(model.displayName ? { label: model.displayName } : {}) });
      }
      if (!body.nextPageToken) break;
      pageToken = body.nextPageToken;
    }
    return models;
  }

  protected async probe(context: CallContext, modelId: string): Promise<ProbeOutcome> {
    const model = normalizeGeminiModelId(modelId);
    const body = await context.transport.send({
      method: 'POST',
      url: `${GEMINI_BASE_URL}/models/${encodeURIComponent(model)}:generateContent`,
      headers: geminiHeaders(context.apiKey),
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: INFERENCE_PROBE_PROMPT }] }],
        // A question always offers tools; a model without function calling fails here.
        tools: [{ functionDeclarations: [{ name: INFERENCE_PROBE_TOOL.name, description: INFERENCE_PROBE_TOOL.description }] }],
        toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
        generationConfig: { maxOutputTokens: INFERENCE_PROBE_MAX_TOKENS, temperature: 0 },
      }),
      schema: generateResponseSchema,
      operation: 'inference_test',
      signal: context.signal,
      timeoutMs: context.timeoutMs,
      deadlineAt: context.deadlineAt,
    });
    const usage = body.usageMetadata;
    return {
      reportedModel: body.modelVersion,
      ...(usage ? { usage: { inputTokens: usage.promptTokenCount ?? 0, outputTokens: usage.candidatesTokenCount ?? 0 } } : {}),
    };
  }
}
