/**
 * Anthropic (Claude): Messages API at https://api.anthropic.com/v1, or at an
 * Anthropic-format gateway named by the configuration's endpoint (for example
 * FableAI: base URL https://api.fableaiapi.com, calls /v1/messages and /v1/models).
 *
 * Headers: x-api-key (Anthropic, or a gateway with authScheme x-api-key) or
 * Authorization: Bearer (authScheme bearer); anthropic-version: 2023-06-01;
 * content-type: application/json.
 * Credential check: GET /v1/models (data[].id, display_name), paginated with
 * after_id, at most 5 pages.
 * Chat: POST /v1/messages with
 *   { model, max_tokens, system (top level), messages, tools[{name, description, input_schema}],
 *     tool_choice {type:'auto'} when tools are offered }.
 * Conversation mapping (Anthropic needs alternating user/assistant turns):
 *   assistant tool calls -> assistant [{type:'tool_use', id, name, input}]
 *   tool results         -> user [{type:'tool_result', tool_use_id, content}]
 *   consecutive messages with the same role are merged into one turn.
 * Response: any tool_use block -> tool_calls; otherwise the text blocks -> final.
 * Errors {type:'error', error:{type, message}}:
 *   authentication_error, permission_error -> auth_failed
 *   not_found_error                        -> model_unavailable
 *   rate_limit_error                       -> rate_limited
 *   overloaded_error (529), api_error      -> unavailable
 *   anything else                          -> classifyStatus(HTTP status, text)
 */
import { z } from 'zod';
import type { ProviderCheckStatus, ProviderEndpoint } from '../../../domain/analytics/llmProviders.js';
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
import { KeyedProviderBase, type CallContext, type ProbeOutcome } from './keyedProviderBase.js';
import {
  assertKey,
  assertModelId,
  classifyStatus,
  DEFAULT_MANAGED_MAX_RETRIES,
  INFERENCE_PROBE_MAX_TOKENS,
  INFERENCE_PROBE_PROMPT,
  INFERENCE_PROBE_TOOL,
  priorToolCallCount,
  sanitizeReportedModel,
  type ModelInfo,
  type ProviderServiceOptions,
} from './providerAdapter.js';
import { JSON_HEADERS, type ClassifiedProviderError, type ProviderTransport } from './providerTransport.js';

/** Anthropic's own API origin, used when a configuration names no gateway. */
export const ANTHROPIC_API_ORIGIN = 'https://api.anthropic.com';
export const ANTHROPIC_BASE_URL = `${ANTHROPIC_API_ORIGIN}/v1`;
export const ANTHROPIC_VERSION = '2023-06-01';
const MODEL_PAGE_LIMIT = 1000;
const MAX_MODEL_PAGES = 5;

/**
 * Where and how to call: Anthropic itself (x-api-key), or the configuration's
 * Anthropic-format gateway at {baseUrl}/v1 with its auth scheme. anthropic-version
 * is sent either way (gateways pass it through). The gateway URL is used as
 * stored, never swapped for Anthropic's.
 */
export function anthropicTarget(endpoint?: ProviderEndpoint): {
  readonly baseUrl: string;
  readonly headers: (apiKey: string) => Record<string, string>;
} {
  const origin = endpoint?.baseUrl ?? ANTHROPIC_API_ORIGIN;
  const bearer = endpoint?.authScheme === 'bearer';
  return {
    baseUrl: `${origin}/v1`,
    headers: (apiKey) => ({
      ...JSON_HEADERS,
      ...(bearer ? { authorization: `Bearer ${apiKey}` } : { 'x-api-key': apiKey }),
      'anthropic-version': ANTHROPIC_VERSION,
    }),
  };
}

// ---- Wire format (required fields validated, unknown fields ignored) ----

const modelPageSchema = z.object({
  data: z.array(z.object({ id: z.string().min(1).max(200), display_name: z.string().max(200).nullish() })),
  has_more: z.boolean().nullish(),
  last_id: z.string().max(200).nullish(),
});

const usageSchema = z
  .object({
    input_tokens: z.number().int().nonnegative().optional(),
    output_tokens: z.number().int().nonnegative().optional(),
  })
  .nullish();

const contentBlockSchema = z.object({
  type: z.string(),
  text: z.string().optional(),
  id: z.string().max(200).optional(),
  name: z.string().max(200).optional(),
  input: z.unknown().optional(),
});

const messageResponseSchema = z.object({
  model: z.string().nullish(),
  content: z.array(contentBlockSchema),
  stop_reason: z.string().nullish(),
  usage: usageSchema,
});
type MessageResponse = z.infer<typeof messageResponseSchema>;

const probeSchema = z.object({ model: z.string().nullish(), content: z.array(z.unknown()), usage: usageSchema });

const errorBodySchema = z.object({
  error: z.object({ type: z.string().max(100).optional(), message: z.string().optional() }),
});

const ERROR_TYPES: Readonly<Record<string, ProviderCheckStatus>> = Object.freeze({
  authentication_error: 'auth_failed',
  permission_error: 'auth_failed',
  not_found_error: 'model_unavailable',
  rate_limit_error: 'rate_limited',
  overloaded_error: 'unavailable',
  api_error: 'unavailable',
});

export function classifyAnthropicError(httpStatus: number, body: string): ClassifiedProviderError {
  let type: string | undefined;
  let message = body;
  try {
    const parsed = errorBodySchema.safeParse(JSON.parse(body));
    if (parsed.success) {
      type = parsed.data.error.type;
      message = parsed.data.error.message ?? body;
    }
  } catch {
    // Not JSON (gateway page): classify by status only.
  }
  const status = (type === undefined ? undefined : ERROR_TYPES[type]) ?? classifyStatus(httpStatus, `${type ?? ''} ${message}`);
  return { status, message, ...(type === undefined ? {} : { code: type }) };
}

// ---- Conversation mapping ----

type AnthropicBlock =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'tool_use'; readonly id: string; readonly name: string; readonly input: Record<string, unknown> }
  | { readonly type: 'tool_result'; readonly tool_use_id: string; readonly content: string };

interface AnthropicMessage {
  readonly role: 'user' | 'assistant';
  readonly content: AnthropicBlock[];
}

export function toAnthropicMessages(messages: readonly LlmMessage[], limits: PayloadLimits): AnthropicMessage[] {
  const out: AnthropicMessage[] = [];
  const push = (role: AnthropicMessage['role'], blocks: AnthropicBlock[]): void => {
    if (blocks.length === 0) return;
    const last = out.at(-1);
    if (last?.role === role) last.content.push(...blocks);
    else out.push({ role, content: blocks });
  };
  // Anthropic rejects empty text blocks.
  const text = (value: string): AnthropicBlock[] => (value.trim() ? [{ type: 'text', text: value }] : []);

  for (const message of messages) {
    switch (message.role) {
      case 'system':
        break; // top-level `system`
      case 'user':
        push('user', text(message.content));
        break;
      case 'assistant':
        push('assistant', [
          ...text(message.content),
          ...(message.toolCalls ?? []).map(
            (call): AnthropicBlock => ({ type: 'tool_use', id: call.id, name: call.name, input: argumentsObject(call.arguments) }),
          ),
        ]);
        break;
      case 'tool':
        push('user', [{ type: 'tool_result', tool_use_id: message.toolCallId ?? '', content: toolResultText(message.content, limits) }]);
        break;
    }
  }
  return out;
}

// ---- Service ----

export class AnthropicLLMService implements ILLMService {
  readonly provider = 'anthropic' as const;
  private readonly limits: PayloadLimits;
  private readonly target: ReturnType<typeof anthropicTarget>;

  constructor(
    readonly model: string,
    private readonly apiKey: string,
    private readonly transport: ProviderTransport,
    private readonly options: ProviderServiceOptions,
  ) {
    if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) throw new RangeError('timeoutMs must be positive');
    this.limits = resolveLimits(options.limits);
    this.target = anthropicTarget(options.endpoint);
  }

  async nextStep(request: LlmStepRequest): Promise<LlmStepOutput> {
    const body = JSON.stringify(this.buildBody(request));
    assertRequestBudget(body, this.limits);
    const response = await this.transport.send({
      method: 'POST',
      url: `${this.target.baseUrl}/messages`,
      headers: this.target.headers(this.apiKey),
      body,
      schema: messageResponseSchema,
      operation: 'messages',
      signal: request.signal,
      timeoutMs: this.options.timeoutMs,
      deadlineAt: request.deadlineAt,
    });
    return this.toStepOutput(response, priorToolCallCount(request.messages));
  }

  private buildBody(request: LlmStepRequest): Record<string, unknown> {
    const system = systemText(request.messages);
    const tools = request.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: toolParameters(tool),
    }));
    return {
      model: this.model,
      max_tokens: this.limits.maxCompletionTokens,
      ...(system ? { system } : {}),
      messages: toAnthropicMessages(request.messages, this.limits),
      ...(tools.length > 0 ? { tools, tool_choice: { type: 'auto' } } : {}),
    };
  }

  private toStepOutput(response: MessageResponse, priorCalls: number): LlmStepOutput {
    const usage: LlmUsage = {
      promptTokens: response.usage?.input_tokens ?? 0,
      completionTokens: response.usage?.output_tokens ?? 0,
    };
    const reportedModel = sanitizeReportedModel(response.model);
    const reported = reportedModel === undefined ? {} : { reportedModel };

    const toolUses = response.content.filter((block) => block.type === 'tool_use');
    if (toolUses.length > 0) {
      const calls: LlmToolCall[] = toolUses.slice(0, MAX_TOOL_CALLS_PER_STEP).map((block, index) => ({
        id: block.id || `toolu_${priorCalls + index + 1}`,
        name: block.name ?? '',
        // Untrusted: the guard validates whatever came back.
        arguments: block.input ?? {},
      }));
      return { result: { type: 'tool_calls', calls }, usage, ...reported };
    }

    const summary = boundSummary(
      response.content
        .filter((block) => block.type === 'text')
        .map((block) => block.text ?? '')
        .join(''),
    );
    if (!summary) throw this.transport.error({ reason: 'empty_completion' });
    return { result: { type: 'final', summary }, usage, ...reported };
  }
}

// ---- Adapter ----

export class AnthropicProvider extends KeyedProviderBase {
  readonly id = 'anthropic' as const;
  readonly label = 'Anthropic (Claude)';

  createService(apiKey: string | undefined, modelId: string, options: ProviderServiceOptions): ILLMService {
    assertKey(this.id, apiKey);
    assertModelId(modelId);
    // A gateway configuration always goes through the guarded gateway fetch.
    const fetchImpl = options.endpoint ? this.fetchFor(options.endpoint) : (options.fetch ?? this.fetchImpl);
    const transport = this.transport(apiKey, fetchImpl, options.maxRetries ?? DEFAULT_MANAGED_MAX_RETRIES);
    return new AnthropicLLMService(modelId, apiKey, transport, options);
  }

  protected override classifyError(httpStatus: number, body: string): ClassifiedProviderError {
    return classifyAnthropicError(httpStatus, body);
  }

  protected async fetchModels(context: CallContext): Promise<readonly ModelInfo[]> {
    const target = anthropicTarget(context.endpoint);
    const models: ModelInfo[] = [];
    let afterId: string | undefined;
    for (let page = 0; page < MAX_MODEL_PAGES; page += 1) {
      const query = new URLSearchParams({ limit: String(MODEL_PAGE_LIMIT), ...(afterId ? { after_id: afterId } : {}) });
      const body = await context.transport.send({
        method: 'GET',
        url: `${target.baseUrl}/models?${query.toString()}`,
        headers: target.headers(context.apiKey),
        schema: modelPageSchema,
        operation: 'models',
        signal: context.signal,
        timeoutMs: context.timeoutMs,
        deadlineAt: context.deadlineAt,
      });
      models.push(...body.data.map((model) => ({ id: model.id, ...(model.display_name ? { label: model.display_name } : {}) })));
      if (!body.has_more || !body.last_id) break;
      afterId = body.last_id;
    }
    return models;
  }

  protected async probe(context: CallContext, modelId: string): Promise<ProbeOutcome> {
    const target = anthropicTarget(context.endpoint);
    const body = await context.transport.send({
      method: 'POST',
      url: `${target.baseUrl}/messages`,
      headers: target.headers(context.apiKey),
      body: JSON.stringify({
        model: modelId,
        max_tokens: INFERENCE_PROBE_MAX_TOKENS,
        messages: [{ role: 'user', content: INFERENCE_PROBE_PROMPT }],
        // A question always offers tools; a model or gateway that rejects them fails here.
        tools: [
          {
            name: INFERENCE_PROBE_TOOL.name,
            description: INFERENCE_PROBE_TOOL.description,
            input_schema: INFERENCE_PROBE_TOOL.parameters,
          },
        ],
        tool_choice: { type: 'auto' },
      }),
      schema: probeSchema,
      operation: 'inference_test',
      signal: context.signal,
      timeoutMs: context.timeoutMs,
      deadlineAt: context.deadlineAt,
    });
    return {
      reportedModel: body.model,
      ...(body.usage ? { usage: { inputTokens: body.usage.input_tokens ?? 0, outputTokens: body.usage.output_tokens ?? 0 } } : {}),
    };
  }
}
