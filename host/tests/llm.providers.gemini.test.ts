/** Gemini generateContent wire format and the tool-schema sanitizer. Mocked fetch only. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LlmMessage, LlmStepRequest } from '../src/domain/interfaces/ILLMService.js';
import type { McpToolDescriptor } from '../src/domain/interfaces/IMcpClient.js';
import { DEFAULT_PAYLOAD_LIMITS } from '../src/infrastructure/llm/OpenAICompatibleLLMAdapter.js';
import {
  classifyGeminiError,
  GeminiProvider,
  isGeminiModelId,
  toGeminiContents,
} from '../src/infrastructure/llm/providers/GeminiProvider.js';
import { toGeminiSchema } from '../src/infrastructure/llm/providers/geminiSchema.js';
import { MockMcpClient } from '../src/infrastructure/mcp/MockMcpClient.js';
import { failure, GEMINI_KEY, json, scriptedFetch } from './fakes/providerFetch.js';

let TOOLS: readonly McpToolDescriptor[] = [];
beforeAll(async () => {
  TOOLS = await new MockMcpClient({ latencyMs: 0 }).discoverTools({ traceId: 't', signal: new AbortController().signal });
});

const MODEL = 'gemini-test-flash';
const URL_ = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;
const step = (messages: readonly LlmMessage[], tools: readonly McpToolDescriptor[] = TOOLS): LlmStepRequest => ({
  messages,
  tools,
  traceId: 't',
  signal: new AbortController().signal,
});
const candidate = (parts: unknown[], finishReason = 'STOP', extra: Record<string, unknown> = {}) =>
  json(200, {
    candidates: [{ content: { role: 'model', parts }, finishReason }],
    usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 4 },
    modelVersion: `${MODEL}-002`,
    ...extra,
  });
const service = (fetch: typeof globalThis.fetch, model = MODEL) =>
  new GeminiProvider({ fetch, retryBackoffMs: 1 }).createService(GEMINI_KEY, model, { timeoutMs: 5_000 });

describe('Gemini request', () => {
  it('x-goog-api-key header (never ?key=), systemInstruction, functionDeclarations, AUTO, generationConfig', async () => {
    const fake = scriptedFetch(candidate([{ text: 'ok' }]));
    await service(fake.fetch).nextStep(step([{ role: 'system', content: 'SYS' }, { role: 'user', content: 'Q' }]));
    const sent = fake.sent[0];
    expect(sent?.url).toBe(URL_);
    expect(sent?.url).not.toMatch(/[?&]key=/);
    expect(sent?.url).not.toContain(GEMINI_KEY);
    expect(sent?.headers['x-goog-api-key']).toBe(GEMINI_KEY);
    expect(sent?.headers).not.toHaveProperty('authorization');
    expect(sent?.body).toMatchObject({
      systemInstruction: { parts: [{ text: 'SYS' }] },
      contents: [{ role: 'user', parts: [{ text: 'Q' }] }],
      toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
      generationConfig: { maxOutputTokens: 1_024, temperature: 0 },
    });
    const declarations = (sent?.body?.['tools'] as { functionDeclarations: { name: string; parameters: Record<string, unknown> }[] }[])[0]
      ?.functionDeclarations;
    expect(declarations?.map((declaration) => declaration.name)).toEqual(TOOLS.map((tool) => tool.name));
    expect(JSON.stringify(declarations)).not.toMatch(/\$schema|additionalProperties|"pattern"/);
  });

  it('"models/<id>" is accepted and normalized; ids that could escape the URL path are refused', async () => {
    const fake = scriptedFetch(candidate([{ text: 'ok' }]));
    const llm = service(fake.fetch, `models/${MODEL}`);
    expect(llm.model).toBe(MODEL);
    await llm.nextStep(step([{ role: 'user', content: 'Q' }]));
    expect(fake.sent[0]?.url).toBe(URL_);
    for (const bad of ['../../v1/files', 'gemini/../x', 'gemini:x', 'a/b', '..']) {
      expect(isGeminiModelId(bad)).toBe(false);
      expect(() => service(scriptedFetch().fetch, bad)).toThrow(RangeError);
    }
  });
});

describe('Gemini conversation mapping', () => {
  it('functionCall in a model turn, functionResponse (name from the preceding call) grouped in one user turn', () => {
    const contents = toGeminiContents(
      [
        { role: 'system', content: 'SYS' },
        { role: 'user', content: 'Q' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [
            { id: 'gemini_1', name: 'get_customer_metrics', arguments: { limit: 2 }, signature: 'SIG-1' },
            { id: 'fc-provided', name: 'predict_churn', arguments: { customer_ids: ['CUST-0001'] } },
          ],
        },
        { role: 'tool', toolCallId: 'gemini_1', content: 'r1 jane.doe@example.org' },
        { role: 'tool', toolCallId: 'fc-provided', content: 'r2' },
      ],
      DEFAULT_PAYLOAD_LIMITS,
    );
    expect(contents).toEqual([
      { role: 'user', parts: [{ text: 'Q' }] },
      {
        role: 'model',
        parts: [
          // Host-generated ids are not sent; the thought signature is echoed unchanged.
          { functionCall: { name: 'get_customer_metrics', args: { limit: 2 } }, thoughtSignature: 'SIG-1' },
          { functionCall: { name: 'predict_churn', args: { customer_ids: ['CUST-0001'] }, id: 'fc-provided' } },
        ],
      },
      {
        role: 'user',
        parts: [
          { functionResponse: { name: 'get_customer_metrics', response: { content: 'r1 j***@example.org' } } },
          { functionResponse: { name: 'predict_churn', response: { content: 'r2' }, id: 'fc-provided' } },
        ],
      },
    ]);
  });

  it('full continuation: functionCall response -> functionResponse request -> final text; signatures carried', async () => {
    const fake = scriptedFetch(
      candidate([
        { functionCall: { name: 'get_customer_metrics', args: { limit: 3 } }, thoughtSignature: 'SIG-A' },
        { functionCall: { name: 'retrieve_domain_context', args: { query: 'churn' } } },
      ]),
      candidate([{ text: 'thinking', thought: true }, { text: 'Three customers.' }]),
    );
    const llm = service(fake.fetch);
    const messages: LlmMessage[] = [{ role: 'system', content: 'SYS' }, { role: 'user', content: 'Q' }];
    const first = await llm.nextStep(step(messages));
    expect(first).toEqual({
      result: {
        type: 'tool_calls',
        calls: [
          { id: 'gemini_1', name: 'get_customer_metrics', arguments: { limit: 3 }, signature: 'SIG-A' },
          { id: 'gemini_2', name: 'retrieve_domain_context', arguments: { query: 'churn' } },
        ],
      },
      usage: { promptTokens: 11, completionTokens: 4 },
      reportedModel: `${MODEL}-002`,
    });
    if (first.result.type !== 'tool_calls') return;
    messages.push({ role: 'assistant', content: '', toolCalls: first.result.calls });
    messages.push({ role: 'tool', toolCallId: 'gemini_1', content: 'A' }, { role: 'tool', toolCallId: 'gemini_2', content: 'B' });
    const second = await llm.nextStep(step(messages));
    expect(second.result).toEqual({ type: 'final', summary: 'Three customers.' });
    const contents = fake.sent[1]?.body?.['contents'] as { role: string; parts: Record<string, unknown>[] }[];
    expect(contents.map((content) => content.role)).toEqual(['user', 'model', 'user']);
    expect(contents[1]?.parts[0]).toEqual({ functionCall: { name: 'get_customer_metrics', args: { limit: 3 } }, thoughtSignature: 'SIG-A' });
    expect(contents[2]?.parts).toEqual([
      { functionResponse: { name: 'get_customer_metrics', response: { content: 'A' } } },
      { functionResponse: { name: 'retrieve_domain_context', response: { content: 'B' } } },
    ]);
  });

  it('generated ids continue across steps (run-unique); API-provided ids are kept', async () => {
    const fake = scriptedFetch(candidate([{ functionCall: { name: 'predict_churn', args: {} } }, { functionCall: { name: 'predict_churn', args: {}, id: 'api-7' } }]));
    const { result } = await service(fake.fetch).nextStep(
      step([
        { role: 'user', content: 'Q' },
        { role: 'assistant', content: '', toolCalls: [{ id: 'gemini_1', name: 'get_customer_metrics', arguments: {} }] },
        { role: 'tool', toolCallId: 'gemini_1', content: 'r' },
      ]),
    );
    expect(result.type === 'tool_calls' && result.calls.map((call) => call.id)).toEqual(['gemini_2', 'api-7']);
  });
});

describe('Gemini response problems', () => {
  it.each(['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'MALFORMED_FUNCTION_CALL', 'OTHER'])('finishReason %s -> bad_response', async (reason) => {
    const fake = scriptedFetch(candidate([{ text: 'partial' }], reason));
    const error = await failure(service(fake.fetch).nextStep(step([{ role: 'user', content: 'Q' }])));
    expect(error).toMatchObject({ code: 'LLM_UPSTREAM_ERROR', checkStatus: 'bad_response', meta: { reason: 'blocked', upstreamCode: reason } });
    expect(fake.fn).toHaveBeenCalledTimes(1);
  });

  it('MAX_TOKENS with text is still an answer', async () => {
    const fake = scriptedFetch(candidate([{ text: 'Cut short' }], 'MAX_TOKENS'));
    expect((await service(fake.fetch).nextStep(step([{ role: 'user', content: 'Q' }]))).result).toEqual({ type: 'final', summary: 'Cut short' });
  });

  it('a blocked prompt (no candidates, promptFeedback.blockReason) -> bad_response', async () => {
    const fake = scriptedFetch(json(200, { promptFeedback: { blockReason: 'SAFETY' } }));
    expect(await failure(service(fake.fetch).nextStep(step([{ role: 'user', content: 'Q' }])))).toMatchObject({
      checkStatus: 'bad_response',
      meta: { reason: 'blocked', upstreamCode: 'SAFETY' },
    });
  });
});

describe('Gemini errors', () => {
  const body = (code: number, status: string, details: unknown[] = []) => JSON.stringify({ error: { code, status, message: 'm', details } });
  it.each([
    [401, 'UNAUTHENTICATED', 'auth_failed'],
    [403, 'PERMISSION_DENIED', 'auth_failed'],
    [429, 'RESOURCE_EXHAUSTED', 'rate_limited'],
    [404, 'NOT_FOUND', 'model_unavailable'],
    [503, 'UNAVAILABLE', 'unavailable'],
    [500, 'INTERNAL', 'unavailable'],
    [504, 'DEADLINE_EXCEEDED', 'timeout'],
    [400, 'INVALID_ARGUMENT', 'error'],
  ])('HTTP %d %s -> %s', (code, status, expected) => {
    expect(classifyGeminiError(code, body(code, status))).toEqual({ status: expected, message: 'm', code: status });
  });

  it('400 INVALID_ARGUMENT with reason API_KEY_INVALID -> auth_failed', () => {
    const details = [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'API_KEY_INVALID', domain: 'googleapis.com' }];
    expect(classifyGeminiError(400, body(400, 'INVALID_ARGUMENT', details))).toEqual({ status: 'auth_failed', message: 'm', code: 'API_KEY_INVALID' });
  });

  it('an invalid key during a question: 502 with auth_failed, key absent from the error', async () => {
    const fake = scriptedFetch(
      json(400, { error: { code: 400, status: 'INVALID_ARGUMENT', message: `API key not valid: ${GEMINI_KEY}`, details: [{ reason: 'API_KEY_INVALID' }] } }),
    );
    const error = await failure(service(fake.fetch).nextStep(step([{ role: 'user', content: 'Q' }])));
    expect(error).toMatchObject({ statusCode: 502, checkStatus: 'auth_failed' });
    expect(JSON.stringify((error as { meta: unknown }).meta)).not.toContain(GEMINI_KEY);
  });
});

describe('Gemini model list', () => {
  it('paginates with pageToken (at most 5 pages) and keeps generateContent models only', async () => {
    const page = (n: number, token?: string) =>
      json(200, {
        models: [{ name: `models/gemini-p${n}`, displayName: `P${n}`, supportedGenerationMethods: ['generateContent'] }],
        ...(token ? { nextPageToken: token } : {}),
      });
    const fake = scriptedFetch(page(1, 't2'), page(2, 't3'), page(3, 't4'), page(4, 't5'), page(5, 't6'), page(6));
    const result = await new GeminiProvider({ fetch: fake.fetch }).listModels(GEMINI_KEY, { signal: new AbortController().signal, timeoutMs: 5_000 });
    expect(result.models.map((model) => model.id)).toEqual(['gemini-p1', 'gemini-p2', 'gemini-p3', 'gemini-p4', 'gemini-p5']);
    expect(result.models[0]).toEqual({ id: 'gemini-p1', label: 'P1' });
    expect(fake.fn).toHaveBeenCalledTimes(5);
    expect(fake.sent[1]?.url).toBe('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000&pageToken=t2');
    for (const request of fake.sent) expect(request.url).not.toContain(GEMINI_KEY);
  });
});

// ---------------------------------------------------------------------------
// Sanitizer against the real exported MCP contract
// ---------------------------------------------------------------------------

const contract = JSON.parse(readFileSync(join(__dirname, '..', '..', 'docs', 'contracts', 'mcp-tool-contract.json'), 'utf8')) as {
  tools: Record<string, { arguments: Record<string, unknown> }>;
};
const ALLOWED_KEYS = new Set(['type', 'description', 'enum', 'properties', 'required', 'items', 'minimum', 'maximum', 'minItems', 'maxItems', 'nullable', 'format']);

function walk(schema: Record<string, unknown>, visit: (node: Record<string, unknown>) => void): void {
  visit(schema);
  for (const child of Object.values((schema['properties'] as Record<string, Record<string, unknown>> | undefined) ?? {})) walk(child, visit);
  if (schema['items']) walk(schema['items'] as Record<string, unknown>, visit);
}

describe('toGeminiSchema on the four MCP 1.2.0 tool input schemas', () => {
  it.each(Object.keys(contract.tools))('%s: only Gemini-supported keywords remain', (tool) => {
    const out = toGeminiSchema(contract.tools[tool]?.arguments);
    walk(out, (node) => {
      for (const key of Object.keys(node)) expect(ALLOWED_KEYS).toContain(key);
      if (node['format'] !== undefined) expect(['enum', 'date-time', 'int32', 'int64', 'float', 'double']).toContain(node['format']);
    });
    expect(out['type']).toBe('object');
  });

  it('get_customer_metrics: enums, bounds and descriptions kept; pattern, format date and additionalProperties dropped', () => {
    const out = toGeminiSchema(contract.tools['get_customer_metrics']?.arguments);
    expect(out).toEqual({
      type: 'object',
      properties: {
        filter_params: {
          description: 'Exact-match filters; whitelisted values only',
          type: 'object',
          properties: {
            industry: { type: 'string', enum: ['fintech', 'healthcare', 'retail', 'manufacturing', 'logistics', 'education', 'saas'] },
            plan_tier: { type: 'string', enum: ['starter', 'growth', 'enterprise'] },
            region: { type: 'string', enum: ['north_america', 'europe', 'apac', 'middle_east'] },
            status: { type: 'string', enum: ['active', 'at_risk', 'churned'] },
            churn_risk: { type: 'string', enum: ['low', 'medium', 'high'] },
          },
        },
        date_range: {
          description: 'Signup-date window, at most 365 days',
          type: 'object',
          properties: {
            start: { description: 'First day, inclusive (YYYY-MM-DD)', type: 'string' },
            end: { description: 'Last day, inclusive (YYYY-MM-DD)', type: 'string' },
          },
        },
        limit: { description: 'Customers returned, 1-50 (default 20)', type: 'integer', minimum: 1, maximum: 50 },
      },
    });
  });

  it('search_activity_logs and predict_churn keep required, array bounds and item enums', () => {
    const logs = toGeminiSchema(contract.tools['search_activity_logs']?.arguments);
    expect(logs['required']).toEqual(['user_id']);
    expect((logs['properties'] as Record<string, unknown>)['event_types']).toMatchObject({ type: 'array', minItems: 1, maxItems: 9, items: { type: 'string' } });
    const churn = toGeminiSchema(contract.tools['predict_churn']?.arguments);
    expect(churn).toMatchObject({ required: ['customer_ids'], properties: { customer_ids: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string' } } } });
    const context = toGeminiSchema(contract.tools['retrieve_domain_context']?.arguments);
    expect((context['properties'] as Record<string, unknown>)['query']).toEqual({ type: 'string', description: 'What to look up, in plain words' });
  });

  it('approximations: nullable type arrays, const, anyOf with null, string-enum unions, $ref, unknown types', () => {
    expect(toGeminiSchema({ type: ['string', 'null'] })).toEqual({ type: 'string', nullable: true });
    expect(toGeminiSchema({ const: 'x' })).toEqual({ type: 'string', enum: ['x'] });
    expect(toGeminiSchema({ anyOf: [{ type: 'integer', minimum: 1 }, { type: 'null' }], description: 'd' })).toEqual({
      type: 'integer',
      minimum: 1,
      nullable: true,
      description: 'd',
    });
    expect(toGeminiSchema({ oneOf: [{ type: 'string', enum: ['a'] }, { type: 'string', enum: ['b', 'a'] }] })).toEqual({ type: 'string', enum: ['a', 'b'] });
    expect(toGeminiSchema({ anyOf: [{ type: 'object', properties: { a: { type: 'string' } } }, { type: 'string' }] })).toEqual({
      type: 'object',
      properties: { a: { type: 'string' } },
    });
    expect(toGeminiSchema({ $ref: '#/$defs/x', description: 'ref' })).toEqual({ description: 'ref' });
    expect(toGeminiSchema({ type: 'integer', enum: [1, 2], format: 'int32' })).toEqual({ type: 'integer', format: 'int32' });
    expect(toGeminiSchema({ type: 'string', format: 'email', minLength: 1, maxLength: 5, pattern: '.+', default: 'a' })).toEqual({ type: 'string' });
    expect(toGeminiSchema({ type: 'object', properties: { a: {} }, required: ['a', 'missing'] })).toEqual({ type: 'object', properties: { a: {} }, required: ['a'] });
    expect(toGeminiSchema('not a schema')).toEqual({});
  });
});
