/**
 * Admin-managed AI providers (REST contract 1.1.0, `admin.aiProviders.*`;
 * docs/architecture/AI_PROVIDER_MANAGEMENT.md). Response schemas only: no
 * response carries an API key, a masked key or any key material. The key is
 * typed in the request bodies below and never stored by the client.
 */
import { z } from 'zod';
import { count, isoTimestamp, llmProviderSchema, modelIdSchema, uuid } from './common';

export const managedProviderSchema = z.enum([
  'xai',
  'anthropic',
  'openai',
  'gemini',
  'groq',
  'local-rule',
]);
export const keyedManagedProviderSchema = z.enum(['xai', 'anthropic', 'openai', 'gemini', 'groq']);
export const providerCheckStatusSchema = z.enum([
  'ok',
  'auth_failed',
  'model_unavailable',
  'rate_limited',
  'timeout',
  'unavailable',
  'bad_response',
  'error',
]);

/**
 * REST 1.2.0 $defs.ProviderEndpoint: an Anthropic-format gateway of the
 * anthropic provider (for example FableAI). Not secret; the Host validates it.
 */
export const providerEndpointSchema = z.strictObject({
  baseUrl: z.string().min(1).max(200),
  authScheme: z.enum(['x-api-key', 'bearer']),
});
export type ProviderEndpoint = z.infer<typeof providerEndpointSchema>;

export const modelInfoSchema = z.strictObject({
  id: modelIdSchema,
  label: z.string().min(1).max(200).optional(),
});

export const providerConfigSummarySchema = z.strictObject({
  id: uuid,
  provider: managedProviderSchema,
  label: z.string().min(1).max(100),
  modelId: modelIdSchema,
  endpoint: providerEndpointSchema.optional(),
  keyConfigured: z.boolean(),
  enabled: z.boolean(),
  active: z.boolean(),
  lastValidatedAt: isoTimestamp.nullable(),
  lastValidationStatus: providerCheckStatusSchema.nullable(),
  lastInferenceTestAt: isoTimestamp.nullable(),
  lastInferenceStatus: providerCheckStatusSchema.nullable(),
  createdAt: isoTimestamp,
  updatedAt: isoTimestamp,
});

export const providerRegistryEntrySchema = z.strictObject({
  provider: managedProviderSchema,
  label: z.string().min(1).max(100),
  requiresKey: z.boolean(),
  inferenceTestCostNote: z.string().min(1).max(300).nullable(),
});

export const aiProvidersDataSchema = z.strictObject({
  storage: z.enum(['ready', 'not_configured']),
  active: z.strictObject({
    provider: llmProviderSchema,
    modelId: modelIdSchema,
    source: z.enum(['admin', 'environment']),
    configId: uuid.nullable(),
    activatedAt: isoTimestamp.nullable(),
  }),
  registry: z.array(providerRegistryEntrySchema).max(6),
  configs: z.array(providerConfigSummarySchema).max(6),
});

export const providerModelsDataSchema = z.strictObject({
  status: providerCheckStatusSchema,
  models: z.array(modelInfoSchema).max(500),
  checkedAt: isoTimestamp,
});

export const inferenceTestDataSchema = z.strictObject({
  status: providerCheckStatusSchema,
  modelId: modelIdSchema,
  latencyMs: count,
  usage: z.strictObject({ inputTokens: count, outputTokens: count }).optional(),
  checkedAt: isoTimestamp,
});

/** Request bodies (typed only; the Host validates them). */
export interface AiProviderTestBody {
  readonly provider: z.infer<typeof keyedManagedProviderSchema>;
  readonly apiKey: string;
  readonly endpoint?: ProviderEndpoint;
}
export interface AiProviderCreateBody {
  readonly provider: ManagedProvider;
  readonly apiKey?: string;
  readonly modelId: string;
  readonly endpoint?: ProviderEndpoint;
}
export interface AiProviderUpdateBody {
  readonly modelId?: string;
  readonly apiKey?: string;
  /** null = back to the provider's own API; needs apiKey. */
  readonly endpoint?: ProviderEndpoint | null;
}
export interface AiProviderInferenceTestBody {
  readonly confirmUsage: true;
}

export type ManagedProvider = z.infer<typeof managedProviderSchema>;
export type ProviderCheckStatus = z.infer<typeof providerCheckStatusSchema>;
export type ProviderConfigSummary = z.infer<typeof providerConfigSummarySchema>;
export type ProviderRegistryEntry = z.infer<typeof providerRegistryEntrySchema>;
export type AiProvidersData = z.infer<typeof aiProvidersDataSchema>;
export type ProviderModelsData = z.infer<typeof providerModelsDataSchema>;
export type InferenceTestData = z.infer<typeof inferenceTestDataSchema>;
