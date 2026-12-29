/**
 * Base for the managed providers that speak OpenAI-style Chat Completions
 * (xAI, OpenAI, Groq). The chat service is OpenAICompatibleLLMAdapter with a
 * constant base URL, the provider's request profile and the managed retry
 * policy (one retry on 429/5xx/network). Credential check: GET {base}/models
 * with a Bearer key (no inference).
 */
import { z } from 'zod';
import type { ILLMService } from '../../../domain/interfaces/ILLMService.js';
import {
  OpenAICompatibleLLMAdapter,
  type OpenAICompatibleRequestProfile,
} from '../OpenAICompatibleLLMAdapter.js';
import { KeyedProviderBase, type CallContext, type ProbeOutcome } from './keyedProviderBase.js';
import {
  assertKey,
  assertModelId,
  DEFAULT_MANAGED_MAX_RETRIES,
  INFERENCE_PROBE_MAX_TOKENS,
  INFERENCE_PROBE_PROMPT,
  INFERENCE_PROBE_TOOL,
  MANAGED_RETRYABLE_STATUSES,
  type ModelInfo,
  type ProviderServiceOptions,
} from './providerAdapter.js';
import { JSON_HEADERS } from './providerTransport.js';

const modelListSchema = z.object({
  data: z.array(
    z.object({
      id: z.string().min(1).max(200),
      /** Groq marks retired models inactive. */
      active: z.boolean().nullish(),
    }),
  ),
});
export type OpenAIStyleModel = z.infer<typeof modelListSchema>['data'][number];

/** The probe only needs proof that the model answered; the text is never read. */
const probeSchema = z.object({
  model: z.string().nullish(),
  choices: z.array(z.unknown()).min(1),
  usage: z
    .object({
      prompt_tokens: z.number().int().nonnegative().optional(),
      completion_tokens: z.number().int().nonnegative().optional(),
    })
    .nullish(),
});

export abstract class OpenAICompatibleProvider extends KeyedProviderBase {
  abstract override readonly id: 'xai' | 'openai' | 'groq';
  /** Constant, including the API version; never user input. */
  protected abstract readonly baseUrl: string;
  protected abstract readonly requestProfile: OpenAICompatibleRequestProfile;
  /** Which listed models can serve chat with tools (heuristic per provider, documented in the subclass). */
  protected abstract isChatModel(model: OpenAIStyleModel): boolean;

  createService(apiKey: string | undefined, modelId: string, options: ProviderServiceOptions): ILLMService {
    assertKey(this.id, apiKey);
    assertModelId(modelId);
    return new OpenAICompatibleLLMAdapter({
      provider: this.id,
      baseUrl: this.baseUrl,
      model: modelId,
      apiKey,
      timeoutMs: options.timeoutMs,
      maxRetries: options.maxRetries ?? DEFAULT_MANAGED_MAX_RETRIES,
      retryBackoffMs: this.deps.retryBackoffMs ?? 250,
      requestProfile: this.requestProfile,
      retryableStatuses: MANAGED_RETRYABLE_STATUSES,
      retryNetworkErrors: true,
      fetch: options.fetch ?? this.fetchImpl,
      now: this.now,
      ...(options.limits ? { limits: options.limits } : {}),
      ...(this.deps.random ? { random: this.deps.random } : {}),
    });
  }

  protected async fetchModels(context: CallContext): Promise<readonly ModelInfo[]> {
    const body = await context.transport.send({
      method: 'GET',
      url: `${this.baseUrl}/models`,
      headers: { authorization: `Bearer ${context.apiKey}` },
      schema: modelListSchema,
      operation: 'models',
      signal: context.signal,
      timeoutMs: context.timeoutMs,
      deadlineAt: context.deadlineAt,
    });
    return body.data.filter((model) => model.active !== false && this.isChatModel(model)).map((model) => ({ id: model.id }));
  }

  protected async probe(context: CallContext, modelId: string): Promise<ProbeOutcome> {
    const profile = this.requestProfile;
    const body = await context.transport.send({
      method: 'POST',
      url: `${this.baseUrl}/chat/completions`,
      headers: { ...JSON_HEADERS, authorization: `Bearer ${context.apiKey}` },
      body: JSON.stringify({
        model: modelId,
        messages: [{ role: 'user', content: INFERENCE_PROBE_PROMPT }],
        // The same tool shape as a question: a model that rejects tools fails the test.
        tools: [{ type: 'function', function: INFERENCE_PROBE_TOOL }],
        tool_choice: 'auto',
        [profile.maxTokensField]: INFERENCE_PROBE_MAX_TOKENS,
        ...(profile.temperature === undefined ? {} : { temperature: profile.temperature }),
        ...profile.extraBody,
      }),
      schema: probeSchema,
      operation: 'inference_test',
      signal: context.signal,
      timeoutMs: context.timeoutMs,
      deadlineAt: context.deadlineAt,
    });
    return {
      reportedModel: body.model,
      ...(body.usage
        ? { usage: { inputTokens: body.usage.prompt_tokens ?? 0, outputTokens: body.usage.completion_tokens ?? 0 } }
        : {}),
    };
  }
}
