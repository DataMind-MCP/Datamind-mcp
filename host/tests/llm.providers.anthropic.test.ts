/** Anthropic Messages API wire format. Mocked fetch only. */
import type { LlmMessage, LlmStepRequest } from '../src/domain/interfaces/ILLMService.js';
import type { McpToolDescriptor } from '../src/domain/interfaces/IMcpClient.js';
import { DEFAULT_PAYLOAD_LIMITS } from '../src/infrastructure/llm/OpenAICompatibleLLMAdapter.js';
import {
  AnthropicProvider,
  classifyAnthropicError,
  toAnthropicMessages,
} from '../src/infrastructure/llm/providers/AnthropicProvider.js';
import { MockMcpClient } from '../src/infrastructure/mcp/MockMcpClient.js';
import { ANTHROPIC_KEY, failure, json, scriptedFetch } from './fakes/providerFetch.js';

let TOOLS: readonly McpToolDescriptor[] = [];
beforeAll(async () => {
  TOOLS = await new MockMcpClient({ latencyMs: 0 }).discoverTools({ traceId: 't', signal: new AbortController().signal });
});

const MODEL = 'claude-test-4';
const step = (messages: readonly LlmMessage[], tools: readonly McpToolDescriptor[] = TOOLS): LlmStepRequest => ({
  messages,
  tools,
  traceId: 't',
  signal: new AbortController().signal,
});
const reply = (content: unknown[], extra: Record<string, unknown> = {}) =>
  json(200, { id: 'msg', type: 'message', role: 'assistant', model: MODEL, content, stop_reason: 'end_turn', usage: { input_tokens: 7, output_tokens: 3 }, ...extra });

const service = (fetch: typeof globalThis.fetch) =>
  new AnthropicProvider({ fetch, retryBackoffMs: 1 }).createService(ANTHROPIC_KEY, MODEL, { timeoutMs: 5_000 });

describe('Anthropic request', () => {
  it('headers, top-level system, tools with input_schema (no $schema), tool_choice auto, max_tokens', async () => {
    const fake = scriptedFetch(reply([{ type: 'text', text: 'ok' }]));
    await service(fake.fetch).nextStep(step([{ role: 'system', content: 'SYS' }, { role: 'user', content: 'Q' }]));
    const sent = fake.sent[0];
    expect(sent?.url).toBe('https://api.anthropic.com/v1/messages');
    expect(sent?.headers).toMatchObject({ 'x-api-key': ANTHROPIC_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' });
    expect(sent?.headers).not.toHaveProperty('authorization');
    expect(sent?.body).toMatchObject({ model: MODEL, max_tokens: 1_024, system: 'SYS', tool_choice: { type: 'auto' } });
    expect(sent?.body?.['messages']).toEqual([{ role: 'user', content: [{ type: 'text', text: 'Q' }] }]);
    const tools = sent?.body?.['tools'] as { name: string; description: string; input_schema: Record<string, unknown> }[];
    expect(tools.map((tool) => tool.name)).toEqual(TOOLS.map((tool) => tool.name));
    expect(tools[0]).toEqual({ name: TOOLS[0]?.name, description: TOOLS[0]?.description, input_schema: expect.objectContaining({ type: 'object' }) });
    expect(tools[0]?.input_schema).not.toHaveProperty('$schema');
  });

  it('no tools -> neither tools nor tool_choice', async () => {
    const fake = scriptedFetch(reply([{ type: 'text', text: 'ok' }]));
    await service(fake.fetch).nextStep(step([{ role: 'user', content: 'Q' }], []));
    expect(fake.sent[0]?.body).not.toHaveProperty('tools');
    expect(fake.sent[0]?.body).not.toHaveProperty('tool_choice');
    expect(fake.sent[0]?.body).not.toHaveProperty('system');
  });
});

describe('Anthropic conversation mapping', () => {
  it('tool_use in the assistant turn, every tool_result grouped in ONE user turn, roles alternate', () => {
    const wire = toAnthropicMessages(
      [
        { role: 'system', content: 'SYS' },
        { role: 'user', content: 'Q' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [
            { id: 'toolu_1', name: 'get_customer_metrics', arguments: { limit: 2 } },
            { id: 'toolu_2', name: 'predict_churn', arguments: '{"customer_ids":["CUST-0001"]}' },
          ],
        },
        { role: 'tool', toolCallId: 'toolu_1', content: 'r1 jane.doe@example.org' },
        { role: 'tool', toolCallId: 'toolu_2', content: 'r2' },
        { role: 'user', content: 'and more?' },
      ],
      DEFAULT_PAYLOAD_LIMITS,
    );
    expect(wire).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'Q' }] },
      {
        role: 'assistant',
        content: [
          { type: 'tool_use', id: 'toolu_1', name: 'get_customer_metrics', input: { limit: 2 } },
          { type: 'tool_use', id: 'toolu_2', name: 'predict_churn', input: { customer_ids: ['CUST-0001'] } },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'toolu_1', content: 'r1 j***@example.org' },
          { type: 'tool_result', tool_use_id: 'toolu_2', content: 'r2' },
          { type: 'text', text: 'and more?' },
        ],
      },
    ]);
    for (let i = 1; i < wire.length; i += 1) expect(wire[i]?.role).not.toBe(wire[i - 1]?.role);
  });

  it('a non-object tool input (raw invalid JSON) is echoed as {} so the request stays well-formed', () => {
    const wire = toAnthropicMessages(
      [{ role: 'assistant', content: '', toolCalls: [{ id: 't', name: 'predict_churn', arguments: 'not json' }] }],
      DEFAULT_PAYLOAD_LIMITS,
    );
    expect(wire[0]?.content[0]).toEqual({ type: 'tool_use', id: 't', name: 'predict_churn', input: {} });
  });

  it('full continuation: tool_use response -> tool_result request -> final text', async () => {
    const fake = scriptedFetch(
      reply(
        [
          { type: 'text', text: 'Checking.' },
          { type: 'tool_use', id: 'toolu_a', name: 'get_customer_metrics', input: { limit: 3 } },
          { type: 'tool_use', id: 'toolu_b', name: 'retrieve_domain_context', input: { query: 'churn' } },
        ],
        { stop_reason: 'tool_use' },
      ),
      reply([{ type: 'text', text: 'Three ' }, { type: 'text', text: 'customers.' }]),
    );
    const llm = service(fake.fetch);
    const messages: LlmMessage[] = [{ role: 'system', content: 'SYS' }, { role: 'user', content: 'Q' }];
    const first = await llm.nextStep(step(messages));
    expect(first.result).toEqual({
      type: 'tool_calls',
      calls: [
        { id: 'toolu_a', name: 'get_customer_metrics', arguments: { limit: 3 } },
        { id: 'toolu_b', name: 'retrieve_domain_context', arguments: { query: 'churn' } },
      ],
    });
    expect(first.usage).toEqual({ promptTokens: 7, completionTokens: 3 });
    if (first.result.type !== 'tool_calls') return;
    messages.push({ role: 'assistant', content: '', toolCalls: first.result.calls });
    messages.push({ role: 'tool', toolCallId: 'toolu_a', content: 'A' }, { role: 'tool', toolCallId: 'toolu_b', content: 'B' });
    const second = await llm.nextStep(step(messages));
    expect(second).toEqual({ result: { type: 'final', summary: 'Three customers.' }, usage: { promptTokens: 7, completionTokens: 3 }, reportedModel: MODEL });
    const wire = fake.sent[1]?.body?.['messages'] as { role: string; content: { type: string }[] }[];
    expect(wire.map((message) => [message.role, message.content.map((block) => block.type)])).toEqual([
      ['user', ['text']],
      ['assistant', ['tool_use', 'tool_use']],
      ['user', ['tool_result', 'tool_result']],
    ]);
  });

  it('a tool_use block without an id gets a run-unique generated id', async () => {
    const fake = scriptedFetch(reply([{ type: 'tool_use', name: 'get_customer_metrics', input: {} }]));
    const { result } = await service(fake.fetch).nextStep(
      step([
        { role: 'user', content: 'Q' },
        { role: 'assistant', content: '', toolCalls: [{ id: 'x', name: 'get_customer_metrics', arguments: {} }] },
        { role: 'tool', toolCallId: 'x', content: 'r' },
      ]),
    );
    expect(result).toEqual({ type: 'tool_calls', calls: [{ id: 'toolu_2', name: 'get_customer_metrics', arguments: {} }] });
  });
});

describe('Anthropic errors', () => {
  it.each([
    [401, 'authentication_error', 'auth_failed'],
    [403, 'permission_error', 'auth_failed'],
    [404, 'not_found_error', 'model_unavailable'],
    [429, 'rate_limit_error', 'rate_limited'],
    [529, 'overloaded_error', 'unavailable'],
    [500, 'api_error', 'unavailable'],
    [400, 'invalid_request_error', 'error'],
  ])('HTTP %d %s -> %s', (status, type, expected) => {
    expect(classifyAnthropicError(status, JSON.stringify({ type: 'error', error: { type, message: 'm' } }))).toEqual({
      status: expected,
      message: 'm',
      code: type,
    });
  });

  it('error type wins over the HTTP status; non-JSON bodies fall back to the status', () => {
    expect(classifyAnthropicError(400, JSON.stringify({ type: 'error', error: { type: 'rate_limit_error', message: 'x' } })).status).toBe('rate_limited');
    expect(classifyAnthropicError(400, JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'model: claude-x not found' } })).status).toBe('model_unavailable');
    expect(classifyAnthropicError(502, '<html>bad gateway</html>')).toEqual({ status: 'unavailable', message: '<html>bad gateway</html>' });
  });

  it('529 overloaded is retried once, then surfaces as unavailable', async () => {
    const overloaded = json(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } });
    const fake = scriptedFetch(overloaded, overloaded);
    const error = await failure(service(fake.fetch).nextStep(step([{ role: 'user', content: 'Q' }])));
    expect(error).toMatchObject({ code: 'LLM_UPSTREAM_ERROR', checkStatus: 'unavailable', meta: { upstreamCode: 'overloaded_error', status: 529 } });
    expect(fake.fn).toHaveBeenCalledTimes(2);
  });
});

describe('Anthropic model list', () => {
  it('follows has_more / last_id pagination with after_id, labels from display_name', async () => {
    const fake = scriptedFetch(
      json(200, { data: [{ id: 'claude-b', display_name: 'Claude B' }], has_more: true, last_id: 'claude-b' }),
      json(200, { data: [{ id: 'claude-a', display_name: 'Claude A' }], has_more: false, last_id: 'claude-a' }),
    );
    const result = await new AnthropicProvider({ fetch: fake.fetch }).listModels(ANTHROPIC_KEY, { signal: new AbortController().signal, timeoutMs: 5_000 });
    expect(result).toEqual({ status: 'ok', models: [{ id: 'claude-a', label: 'Claude A' }, { id: 'claude-b', label: 'Claude B' }] });
    expect(fake.sent.map((request) => request.url)).toEqual([
      'https://api.anthropic.com/v1/models?limit=1000',
      'https://api.anthropic.com/v1/models?limit=1000&after_id=claude-b',
    ]);
  });
});
