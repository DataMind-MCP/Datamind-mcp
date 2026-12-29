/**
 * Scripted fetch for the provider adapter tests. No network: every request
 * is recorded and answered by the next scripted reply. An unscripted request
 * fails the test.
 */
import type { KeyedManagedLlmProviderName } from '../../src/domain/analytics/llmProviders.js';
import { AnthropicProvider } from '../../src/infrastructure/llm/providers/AnthropicProvider.js';
import { GeminiProvider } from '../../src/infrastructure/llm/providers/GeminiProvider.js';
import { GroqProvider } from '../../src/infrastructure/llm/providers/GroqProvider.js';
import { OpenAIProvider } from '../../src/infrastructure/llm/providers/OpenAIProvider.js';
import type { ProviderAdapter, ProviderDependencies } from '../../src/infrastructure/llm/providers/providerAdapter.js';
import { XAIProvider } from '../../src/infrastructure/llm/providers/XAIProvider.js';

export interface SentRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  /** Parsed JSON body; undefined for GET. */
  readonly body: Record<string, unknown> | undefined;
  readonly signal: AbortSignal;
}

export type Reply = (request: SentRequest) => Response | Promise<Response>;

export function scriptedFetch(...replies: Reply[]) {
  const sent: SentRequest[] = [];
  const queue = [...replies];
  const fn = jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const raw = init?.body === undefined || init.body === null ? undefined : String(init.body);
    const request: SentRequest = {
      url: String(url),
      method: init?.method ?? 'GET',
      headers: { ...(init?.headers as Record<string, string>) },
      body: raw === undefined ? undefined : (JSON.parse(raw) as Record<string, unknown>),
      signal: init?.signal as AbortSignal,
    };
    sent.push(request);
    const reply = queue.shift();
    if (!reply) throw new Error('unexpected extra request');
    return reply(request);
  });
  return { fetch: fn as unknown as typeof fetch, sent, fn, script: (...more: Reply[]) => queue.push(...more) };
}

export const json =
  (status: number, body: unknown, headers: Record<string, string> = {}): Reply =>
  () =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

export const raw =
  (status: number, text: string): Reply =>
  () =>
    new Response(text, { status, headers: { 'content-type': 'text/html' } });

/** Never answers; rejects with the signal's reason when aborted (like fetch). */
export const hang: Reply = (request) =>
  new Promise<Response>((_resolve, reject) => {
    if (request.signal.aborted) return reject(request.signal.reason);
    request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true });
  });

export const networkFailure =
  (message: string): Reply =>
  () => {
    throw new TypeError(message);
  };

export const failure = async (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => 'resolved',
    (error: unknown) => error,
  );

/** Everything an error exposes, as one string (for "the key never leaks" checks). */
export const everything = (value: unknown): string => {
  if (value instanceof Error) {
    return `${value.message} ${String(value.stack)} ${JSON.stringify(value)} ${JSON.stringify((value as { meta?: unknown }).meta ?? null)}`;
  }
  return JSON.stringify(value);
};

// ---------------------------------------------------------------------------
// Per-provider wire fixtures
// ---------------------------------------------------------------------------

export interface WireCall {
  readonly id: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
}

export interface ProviderFixture {
  readonly id: KeyedManagedLlmProviderName;
  readonly key: string;
  readonly model: string;
  readonly make: (deps: ProviderDependencies) => ProviderAdapter;
  /** First URL of the credential check. */
  readonly modelsUrl: string;
  readonly chatUrl: string;
  /** The header that carries the key and its expected value. */
  readonly authHeader: readonly [name: string, value: string];
  readonly modelsOk: unknown;
  readonly expectedModelIds: readonly string[];
  readonly errorBody: (status: number, message: string) => unknown;
  readonly textReply: (text: string) => unknown;
  readonly toolReply: (calls: readonly WireCall[]) => unknown;
  /** Field names in the request body: output cap and where the model id goes. */
  readonly maxTokens: (body: Record<string, unknown>) => unknown;
  /** Reported model in textReply / toolReply. */
  readonly reportedModel: string;
  /** A 200 body that parses as JSON but misses required fields. */
  readonly wrongShape: unknown;
}

const openAIStyle = (
  id: 'xai' | 'openai' | 'groq',
  key: string,
  base: string,
  model: string,
  models: unknown,
  expectedModelIds: readonly string[],
  maxTokensField: string,
  make: (deps: ProviderDependencies) => ProviderAdapter,
): ProviderFixture => ({
  id,
  key,
  model,
  make,
  modelsUrl: `${base}/models`,
  chatUrl: `${base}/chat/completions`,
  authHeader: ['authorization', `Bearer ${key}`],
  modelsOk: models,
  expectedModelIds,
  errorBody: (_status, message) => ({ error: { message, type: 'invalid_request_error', code: null } }),
  textReply: (text) => ({
    id: 'cmpl-1',
    model: `${model}-reported`,
    choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 120, completion_tokens: 30 },
  }),
  toolReply: (calls) => ({
    id: 'cmpl-2',
    model: `${model}-reported`,
    choices: [
      {
        index: 0,
        finish_reason: 'tool_calls',
        message: {
          role: 'assistant',
          content: null,
          tool_calls: calls.map((call) => ({ id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } })),
        },
      },
    ],
    usage: { prompt_tokens: 120, completion_tokens: 30 },
  }),
  maxTokens: (body) => body[maxTokensField],
  reportedModel: `${model}-reported`,
  wrongShape: { object: 'list' },
});

export const XAI_KEY = 'xai-TESTKEY-0123456789abcdefghij';
export const OPENAI_KEY = 'sk-proj-TESTKEY-0123456789abcdef';
export const GROQ_KEY = 'gsk_TESTKEY0123456789abcdefghij';
export const ANTHROPIC_KEY = 'sk-ant-api03-TESTKEY-0123456789abcdef';
export const GEMINI_KEY = 'AIzaSyTESTKEY-0123456789abcdefghijk';

export const FIXTURES: readonly ProviderFixture[] = [
  openAIStyle(
    'xai',
    XAI_KEY,
    'https://api.x.ai/v1',
    'grok-test-1',
    { object: 'list', data: [{ id: 'grok-test-1', object: 'model' }, { id: 'grok-image-test', object: 'model' }, { id: 'grok-imagine-video', object: 'model' }] },
    ['grok-test-1'],
    'max_tokens',
    (deps) => new XAIProvider(deps),
  ),
  openAIStyle(
    'openai',
    OPENAI_KEY,
    'https://api.openai.com/v1',
    'gpt-test-mini',
    {
      object: 'list',
      data: [
        { id: 'gpt-test-mini' },
        { id: 'gpt-test' },
        { id: 'text-embedding-3-small' },
        { id: 'whisper-1' },
        { id: 'tts-1-hd' },
        { id: 'dall-e-3' },
        { id: 'omni-moderation-latest' },
        { id: 'gpt-image-1' },
        { id: 'gpt-test-audio-preview' },
        { id: 'gpt-test-realtime' },
        { id: 'gpt-test-transcribe' },
        { id: 'gpt-test-search-preview' },
        { id: 'babbage-002' },
        { id: 'davinci-002' },
      ],
    },
    ['gpt-test', 'gpt-test-mini'],
    'max_completion_tokens',
    (deps) => new OpenAIProvider(deps),
  ),
  openAIStyle(
    'groq',
    GROQ_KEY,
    'https://api.groq.com/openai/v1',
    'openai/gpt-oss-test',
    {
      object: 'list',
      data: [
        { id: 'openai/gpt-oss-test', active: true },
        { id: 'llama-test-retired', active: false },
        { id: 'whisper-large-v3', active: true },
        { id: 'playai-tts', active: true },
        { id: 'meta-llama/llama-guard-4-12b', active: true },
        { id: 'llama-3.3-70b-versatile', active: true },
      ],
    },
    ['llama-3.3-70b-versatile', 'openai/gpt-oss-test'],
    'max_completion_tokens',
    (deps) => new GroqProvider(deps),
  ),
  {
    id: 'anthropic',
    key: ANTHROPIC_KEY,
    model: 'claude-test-4',
    make: (deps) => new AnthropicProvider(deps),
    modelsUrl: 'https://api.anthropic.com/v1/models?limit=1000',
    chatUrl: 'https://api.anthropic.com/v1/messages',
    authHeader: ['x-api-key', ANTHROPIC_KEY],
    modelsOk: {
      data: [
        { type: 'model', id: 'claude-test-4', display_name: 'Claude Test 4', created_at: '2026-01-01T00:00:00Z' },
        { type: 'model', id: 'claude-test-3', display_name: 'Claude Test 3', created_at: '2025-01-01T00:00:00Z' },
      ],
      has_more: false,
      first_id: 'claude-test-4',
      last_id: 'claude-test-3',
    },
    expectedModelIds: ['claude-test-3', 'claude-test-4'],
    errorBody: (status, message) => ({
      type: 'error',
      error: {
        type:
          status === 401
            ? 'authentication_error'
            : status === 403
              ? 'permission_error'
              : status === 404
                ? 'not_found_error'
                : status === 429
                  ? 'rate_limit_error'
                  : status === 529
                    ? 'overloaded_error'
                    : status >= 500
                      ? 'api_error'
                      : 'invalid_request_error',
        message,
      },
    }),
    textReply: (text) => ({
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: 'claude-test-4-20260101',
      content: [{ type: 'text', text }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 120, output_tokens: 30 },
    }),
    toolReply: (calls) => ({
      id: 'msg_2',
      type: 'message',
      role: 'assistant',
      model: 'claude-test-4-20260101',
      content: [
        { type: 'text', text: 'Let me look that up.' },
        ...calls.map((call) => ({ type: 'tool_use', id: call.id, name: call.name, input: call.args })),
      ],
      stop_reason: 'tool_use',
      usage: { input_tokens: 120, output_tokens: 30 },
    }),
    maxTokens: (body) => body['max_tokens'],
    reportedModel: 'claude-test-4-20260101',
    wrongShape: { type: 'message', role: 'assistant' },
  },
  {
    id: 'gemini',
    key: GEMINI_KEY,
    model: 'gemini-test-flash',
    make: (deps) => new GeminiProvider(deps),
    modelsUrl: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000',
    chatUrl: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-test-flash:generateContent',
    authHeader: ['x-goog-api-key', GEMINI_KEY],
    modelsOk: {
      models: [
        { name: 'models/gemini-test-flash', displayName: 'Gemini Test Flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
        { name: 'models/gemini-test-pro', displayName: 'Gemini Test Pro', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/text-embedding-test', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] },
      ],
    },
    expectedModelIds: ['gemini-test-flash', 'gemini-test-pro'],
    errorBody: (status, message) => ({
      error: {
        code: status,
        message,
        status:
          status === 401
            ? 'UNAUTHENTICATED'
            : status === 403
              ? 'PERMISSION_DENIED'
              : status === 404
                ? 'NOT_FOUND'
                : status === 429
                  ? 'RESOURCE_EXHAUSTED'
                  : status === 503
                    ? 'UNAVAILABLE'
                    : status >= 500
                      ? 'INTERNAL'
                      : 'INVALID_ARGUMENT',
      },
    }),
    textReply: (text) => ({
      candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP', index: 0 }],
      usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 30, totalTokenCount: 150 },
      modelVersion: 'gemini-test-flash-001',
    }),
    toolReply: (calls) => ({
      candidates: [
        {
          content: { role: 'model', parts: calls.map((call) => ({ functionCall: { name: call.name, args: call.args } })) },
          finishReason: 'STOP',
          index: 0,
        },
      ],
      usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 30 },
      modelVersion: 'gemini-test-flash-001',
    }),
    maxTokens: (body) => (body['generationConfig'] as Record<string, unknown> | undefined)?.['maxOutputTokens'],
    reportedModel: 'gemini-test-flash-001',
    wrongShape: { candidates: 'not-an-array' },
  },
];
