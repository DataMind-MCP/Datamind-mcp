/**
 * Groq validates tool arguments itself: when the model's arguments do not match
 * a tool schema it answers 400 `tool_use_failed` instead of returning the call
 * (seen live with openai/gpt-oss-120b on analyze_metric). The adapter asks once
 * more with a fixed correction note; it never feeds the provider's text back
 * and never loops. Mocked fetch only.
 */
import type { LlmStepRequest } from '../src/domain/interfaces/ILLMService.js';
import { TOOL_ARGUMENT_REPAIR_NOTE } from '../src/infrastructure/llm/OpenAICompatibleLLMAdapter.js';
import { GroqProvider } from '../src/infrastructure/llm/providers/GroqProvider.js';
import { json, scriptedFetch } from './fakes/providerFetch.js';

const KEY = 'gsk_test_0123456789abcdefghijklmnop';
const MODEL = 'openai/gpt-oss-120b';
const rejected = json(400, {
  error: {
    message: 'Tool call validation failed: parameters for tool analyze_metric did not match schema: errors: [`/group_by`: expected string, but got array]',
    type: 'invalid_request_error',
    code: 'tool_use_failed',
    failed_generation: '{"name":"analyze_metric","arguments":{"group_by":["plan_tier"]}}',
  },
});
const toolCall = json(200, {
  id: 'c',
  model: MODEL,
  choices: [
    {
      index: 0,
      finish_reason: 'tool_calls',
      message: {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'analyze_metric', arguments: '{"metric":"customer_count","group_by":"plan_tier"}' } }],
      },
    },
  ],
  usage: { prompt_tokens: 10, completion_tokens: 5 },
});
const step = (deadlineAt?: number): LlmStepRequest => ({
  messages: [
    { role: 'system', content: 'You are DataMind.' },
    { role: 'user', content: 'Compare Starter and Enterprise customers' },
  ],
  tools: [{ name: 'analyze_metric', description: 'metric', inputSchema: { type: 'object', properties: {} }, readOnly: true }],
  traceId: 't',
  signal: new AbortController().signal,
  ...(deadlineAt === undefined ? {} : { deadlineAt }),
});
const service = (fake: ReturnType<typeof scriptedFetch>, now?: () => number) =>
  new GroqProvider({ fetch: fake.fetch, retryBackoffMs: 1, ...(now ? { now } : {}) }).createService(KEY, MODEL, { timeoutMs: 10_000 });

describe('provider-rejected tool arguments (Groq tool_use_failed)', () => {
  it('asks once more with the fixed correction note and returns the corrected tool call', async () => {
    const fake = scriptedFetch(rejected, toolCall);
    const out = await service(fake).nextStep(step());
    expect(out.result).toMatchObject({ type: 'tool_calls', calls: [{ name: 'analyze_metric' }] });
    expect(fake.sent).toHaveLength(2);
    const retried = fake.sent[1]?.body?.['messages'] as { role: string; content: string }[];
    expect(retried.at(-1)).toEqual({ role: 'user', content: TOOL_ARGUMENT_REPAIR_NOTE });
    expect(retried).toHaveLength(3);
    // The provider's error text and the failed generation never reach the model.
    expect(JSON.stringify(fake.sent[1]?.body)).not.toContain('failed_generation');
    expect(JSON.stringify(fake.sent[1]?.body)).not.toContain('expected string');
  });

  it('a second rejection fails the step (no loop) with the sanitized upstream error', async () => {
    const fake = scriptedFetch(rejected, rejected);
    await expect(service(fake).nextStep(step())).rejects.toMatchObject({ code: 'LLM_UPSTREAM_ERROR' });
    expect(fake.sent).toHaveLength(2);
  });

  it('other 400 errors are not repaired', async () => {
    const fake = scriptedFetch(json(400, { error: { message: '`tool calling` is not supported with this model', type: 'invalid_request_error' } }));
    await expect(service(fake).nextStep(step())).rejects.toMatchObject({ code: 'LLM_UPSTREAM_ERROR' });
    expect(fake.sent).toHaveLength(1);
  });

  it('is not repaired when the run deadline leaves no room for another attempt', async () => {
    const fake = scriptedFetch(rejected);
    let t = 1_000;
    const now = () => t;
    const s = service(fake, now);
    await expect(s.nextStep(step(t + 500))).rejects.toMatchObject({ code: 'LLM_UPSTREAM_ERROR' });
    expect(fake.sent).toHaveLength(1);
    t += 1;
  });
});
