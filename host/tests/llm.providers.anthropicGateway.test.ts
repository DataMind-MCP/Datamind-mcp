/**
 * Anthropic-format gateways (FableAI and similar): a configuration's endpoint
 * {baseUrl, authScheme} is used as stored for every call (models, inference
 * test, questions), with Bearer or x-api-key; the official default is
 * unchanged. Mocked fetch only.
 */
import { canonicalBaseUrl, endpointBinding } from '../src/domain/analytics/llmProviders.js';
import type { LlmStepRequest } from '../src/domain/interfaces/ILLMService.js';
import { AnthropicProvider, anthropicTarget } from '../src/infrastructure/llm/providers/AnthropicProvider.js';
import { INFERENCE_PROBE_TOOL } from '../src/infrastructure/llm/providers/providerAdapter.js';
import { credentialAad } from '../src/infrastructure/security/credentialCipher.js';
import { ANTHROPIC_KEY, json, scriptedFetch } from './fakes/providerFetch.js';

const FABLE = { baseUrl: 'https://api.fableaiapi.com', authScheme: 'bearer' } as const;
const MODEL = 'claude-sonnet-5-6';
const opts = (endpoint?: typeof FABLE | { baseUrl: string; authScheme: 'x-api-key' }) => ({
  signal: new AbortController().signal,
  timeoutMs: 5_000,
  ...(endpoint ? { endpoint } : {}),
});
const step = (): LlmStepRequest => ({
  messages: [{ role: 'user', content: 'Hi' }],
  tools: [{ name: 'get_customer_metrics', description: 'metrics', inputSchema: { type: 'object', properties: {} }, readOnly: true }],
  traceId: 't',
  signal: new AbortController().signal,
});
const message = json(200, {
  id: 'msg',
  type: 'message',
  role: 'assistant',
  model: MODEL,
  content: [{ type: 'text', text: 'Hello' }],
  stop_reason: 'end_turn',
  usage: { input_tokens: 5, output_tokens: 2 },
});

describe('canonicalBaseUrl', () => {
  it('accepts an https origin (trailing slash removed) and never substitutes another URL', () => {
    expect(canonicalBaseUrl('https://api.fableaiapi.com')).toBe('https://api.fableaiapi.com');
    expect(canonicalBaseUrl('https://api.fableaiapi.com/')).toBe('https://api.fableaiapi.com');
    expect(canonicalBaseUrl('https://API.FableAIapi.com')).toBe('https://api.fableaiapi.com');
    expect(canonicalBaseUrl('https://api.fableaiapi.com:443')).toBe('https://api.fableaiapi.com');
  });
  it.each([
    'http://api.fableaiapi.com',
    'https://api.fableaiapi.com/v1',
    'https://api.fableaiapi.com/v1/messages',
    'https://api.fableaiapi.com?x=1',
    'https://api.fableaiapi.com#a',
    'https://user:pw@api.fableaiapi.com',
    'ftp://api.fableaiapi.com',
    'https://gw.example.com:8443',
    'https://127.0.0.1',
    'https://169.254.169.254',
    'https://0x7f.1',
    'https://[::1]',
    'https://localhost',
    'https://api.fableaiapi.com.',
    'https://api.fableaiapi.com@evil.example',
    'not a url',
    '',
  ])('refuses %s', (value) => {
    expect(canonicalBaseUrl(value)).toBeUndefined();
  });
});

describe('Anthropic gateway endpoint', () => {
  it('official default: api.anthropic.com/v1, x-api-key, no Authorization header', () => {
    const target = anthropicTarget();
    expect(target.baseUrl).toBe('https://api.anthropic.com/v1');
    expect(target.headers('k')).toMatchObject({ 'x-api-key': 'k', 'anthropic-version': '2023-06-01' });
    expect(target.headers('k')).not.toHaveProperty('authorization');
  });

  it('FableAI with Bearer: /v1/models and /v1/messages on the gateway, Authorization: Bearer, anthropic-version kept', async () => {
    const fake = scriptedFetch(
      json(200, { data: [{ id: MODEL, display_name: 'Sonnet 5.6' }, { id: 'claude-haiku-5-5' }], has_more: false }),
      message,
    );
    const adapter = new AnthropicProvider({ gatewayFetch: fake.fetch, retryBackoffMs: 1 });
    const models = await adapter.listModels(ANTHROPIC_KEY, opts(FABLE));
    expect(models.status).toBe('ok');
    // The exact ids the gateway returns, no provider prefix added.
    expect(models.models.map((m) => m.id)).toEqual(['claude-haiku-5-5', MODEL]);
    expect(fake.sent[0]?.url).toMatch(/^https:\/\/api\.fableaiapi\.com\/v1\/models\?/);
    expect(fake.sent[0]?.headers).toMatchObject({ authorization: `Bearer ${ANTHROPIC_KEY}`, 'anthropic-version': '2023-06-01' });
    expect(fake.sent[0]?.headers).not.toHaveProperty('x-api-key');

    const service = adapter.createService(ANTHROPIC_KEY, MODEL, { timeoutMs: 5_000, endpoint: FABLE });
    const out = await service.nextStep(step());
    expect(out.result).toEqual({ type: 'final', summary: 'Hello' });
    expect(fake.sent[1]?.url).toBe('https://api.fableaiapi.com/v1/messages');
    expect(fake.sent[1]?.headers).toMatchObject({ authorization: `Bearer ${ANTHROPIC_KEY}`, 'anthropic-version': '2023-06-01' });
    expect(fake.sent[1]?.headers).not.toHaveProperty('x-api-key');
    expect(fake.sent[1]?.body).toMatchObject({ model: MODEL, tool_choice: { type: 'auto' } });
  });

  it('gateway with x-api-key: same URLs, x-api-key header, no Authorization', async () => {
    const fake = scriptedFetch(message);
    const service = new AnthropicProvider({ gatewayFetch: fake.fetch }).createService(ANTHROPIC_KEY, MODEL, {
      timeoutMs: 5_000,
      endpoint: { baseUrl: FABLE.baseUrl, authScheme: 'x-api-key' },
    });
    await service.nextStep(step());
    expect(fake.sent[0]?.url).toBe('https://api.fableaiapi.com/v1/messages');
    expect(fake.sent[0]?.headers).toMatchObject({ 'x-api-key': ANTHROPIC_KEY });
    expect(fake.sent[0]?.headers).not.toHaveProperty('authorization');
  });

  it('the inference test goes to the gateway and offers the probe tool', async () => {
    const fake = scriptedFetch(message);
    const result = await new AnthropicProvider({ gatewayFetch: fake.fetch }).testInference(ANTHROPIC_KEY, MODEL, opts(FABLE));
    expect(result.status).toBe('ok');
    expect(fake.sent[0]?.url).toBe('https://api.fableaiapi.com/v1/messages');
    expect(JSON.stringify(fake.sent[0]?.body?.['tools'])).toContain(INFERENCE_PROBE_TOOL.name);
  });

  it('a gateway error in the Anthropic error shape is classified, the key never appears', async () => {
    const fake = scriptedFetch(
      json(404, { type: 'error', error: { type: 'not_found_error', message: `model not found (${ANTHROPIC_KEY})` } }),
    );
    const result = await new AnthropicProvider({ gatewayFetch: fake.fetch }).testInference(ANTHROPIC_KEY, MODEL, opts(FABLE));
    expect(result.status).toBe('model_unavailable');
    expect(JSON.stringify(result)).not.toContain(ANTHROPIC_KEY);
  });
});

describe('credential AAD and the endpoint', () => {
  it('is unchanged without an endpoint (existing keys still open) and differs with one', () => {
    const plain = credentialAad({ configId: 'c', provider: 'anthropic' }).toString('utf8');
    expect(credentialAad({ configId: 'c', provider: 'anthropic', endpoint: endpointBinding(null) }).toString('utf8')).toBe(plain);
    const bound = credentialAad({ configId: 'c', provider: 'anthropic', endpoint: endpointBinding(FABLE) }).toString('utf8');
    expect(bound).not.toBe(plain);
    expect(bound).toContain('https://api.fableaiapi.com|bearer');
  });
});
