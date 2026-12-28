import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  MCP_CONTRACT_VERSION,
  MCP_TOOL_DESCRIPTIONS,
  TOOL_RESULT_SCHEMAS,
  analyticsResponseMetaSchema,
  parseToolArguments,
  parseToolResult,
  structuredAnalyticsResponseSchema,
  type McpToolArguments,
} from '../src/domain/analytics/analytics.schemas.js';
import { composeAnalyticsResponse } from '../src/domain/analytics/composeResponse.js';
import { buildMcpContractDocument, renderMcpContract } from '../src/domain/analytics/contractDocument.js';
import { NO_VISUALS, buildDeterministicVisuals, selectPrimaryVisuals } from '../src/domain/analytics/deterministicVisuals.js';
import {
  STRIPPED_FIGURE,
  collectNumericValues,
  extractFigures,
  verifySummaryNumbersAgainstData,
} from '../src/domain/analytics/numberVerification.js';
import { InvalidToolArgumentsError, InvalidToolResultError } from '../src/domain/errors/AppError.js';
import { MCP_RESOURCE_URIS } from '../src/domain/interfaces/IMcpClient.js';
import { MCP_TOOLS, type McpToolName } from '../src/domain/policies/rbac.policy.js';
import { MockMcpClient } from '../src/infrastructure/mcp/MockMcpClient.js';
import { DEMO_CUSTOMERS } from '../src/infrastructure/mcp/fixtures/demoDataset.js';
import { validateToolArguments } from '../src/infrastructure/security/injection-guard.js';

const client = new MockMcpClient({ latencyMs: 0 });
const context = () => ({ traceId: 'trace-1', signal: new AbortController().signal });

const SAMPLE_ARGS: { readonly [T in McpToolName]: McpToolArguments[T] } = {
  get_customer_metrics: { filter_params: { plan_tier: 'enterprise' }, limit: 10 },
  search_activity_logs: { user_id: 'CUST-0003' },
  predict_churn: { customer_ids: ['CUST-0002', 'CUST-0011', 'CUST-9999'] },
  retrieve_domain_context: { query: 'what does high churn risk mean', topic: 'churn' },
  describe_data_source: {},
  analyze_metric: { metric: 'customer_count', group_by: 'plan_tier' },
};

/** Execute with arguments the type system would refuse, as an LLM might produce them. */
const executeRaw = (tool: McpToolName, args: unknown) => client.executeTool(tool, args as never, context());

describe('MockMcpClient: contract conformance', () => {
  it.each(MCP_TOOLS)('%s returns a result that matches the canonical result schema', async (tool) => {
    const execution = await client.executeTool(tool, SAMPLE_ARGS[tool] as never, context());
    expect(execution.tool).toBe(tool);
    expect(TOOL_RESULT_SCHEMAS[tool].safeParse(execution.result).success).toBe(true);
    expect(execution.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('advertises exactly the four whitelisted tools with strict JSON Schemas', async () => {
    const tools = await client.discoverTools(context());
    expect(tools.map((tool) => tool.name)).toEqual([...MCP_TOOLS]);
    for (const tool of tools) {
      expect(tool.description).toBe(MCP_TOOL_DESCRIPTIONS[tool.name]);
      expect(tool.readOnly).toBe(true);
      expect(tool.inputSchema).toMatchObject({ type: 'object', additionalProperties: false });
      expect(tool.inputSchema).not.toHaveProperty('$schema');
    }
  });

  it('every demo customer conforms and contact emails are pre-masked', () => {
    for (const customer of DEMO_CUSTOMERS) {
      expect(TOOL_RESULT_SCHEMAS.get_customer_metrics.shape.customers.element.safeParse(customer).success).toBe(true);
      expect(customer.contact_email).toMatch(/^.\*\*\*@/);
    }
  });

  it('is deterministic: the same call returns the same data', async () => {
    const a = await client.executeTool('get_customer_metrics', SAMPLE_ARGS.get_customer_metrics, context());
    const b = await client.executeTool('get_customer_metrics', SAMPLE_ARGS.get_customer_metrics, context());
    expect(a.result).toEqual(b.result);
    expect(a.result.summary).toMatchObject({ customers: 5, total_monthly_spend: 36_900, avg_monthly_spend: 7_380 });
  });

  it('applies filters, limits and not_found like the real server', async () => {
    const europe = await client.executeTool('get_customer_metrics', { filter_params: { region: 'europe' }, limit: 2 }, context());
    expect(europe.result.summary.customers).toBe(3);
    expect(europe.result.customers).toHaveLength(2);
    expect(europe.result.customers.every((customer) => customer.region === 'europe')).toBe(true);

    const churn = await client.executeTool('predict_churn', SAMPLE_ARGS.predict_churn, context());
    expect(churn.result.not_found).toEqual(['CUST-9999']);
    expect(churn.result.predictions.map((p) => [p.customer_id, p.churn_risk])).toEqual([
      ['CUST-0002', 'high'],
      ['CUST-0011', 'medium'],
    ]);
  });

  it('reads the canned resources', async () => {
    const resource = await client.readResource(MCP_RESOURCE_URIS.churnModelMetadata, context());
    expect(JSON.parse(resource.text)).toMatchObject({ model_version: 'demo-logistic-v1' });
  });
});

describe('MockMcpClient: demo labelling and runtime behaviour', () => {
  it('flags the client and every execution as demo data', async () => {
    expect(client.demoFallbackMode).toBe(true);
    const execution = await client.executeTool('retrieve_domain_context', SAMPLE_ARGS.retrieve_domain_context, context());
    expect(execution.demoFallbackMode).toBe(true);
    expect(await client.isHealthy()).toBe(true);
  });

  it('honours the abort signal during simulated latency', async () => {
    const slow = new MockMcpClient({ latencyMs: 1_000 });
    const controller = new AbortController();
    const pending = slow.executeTool('get_customer_metrics', {}, { traceId: 't', signal: controller.signal });
    controller.abort(new Error('client disconnected'));
    await expect(pending).rejects.toThrow('client disconnected');
  });

  it('keeps latency inside the configured range', async () => {
    const ranged = new MockMcpClient({ latencyMs: [5, 20], random: () => 0.5 });
    const execution = await ranged.executeTool('get_customer_metrics', {}, context());
    expect(execution.durationMs).toBeGreaterThanOrEqual(5);
    expect(execution.durationMs).toBeLessThan(500);
  });
});

describe('predict_churn accepts customer_ids only', () => {
  it.each([
    ['a fabricated feature payload', { feature_payload: [{ tenure_months: 3, usage_score: 10 }] }],
    ['ids plus fabricated feature fields', { customer_ids: ['CUST-0001'], usage_score: 99, last_login_days: 0 }],
    ['an empty id list', { customer_ids: [] }],
    ['more than 50 ids', { customer_ids: Array.from({ length: 51 }, (_, i) => `CUST-${i}`) }],
    ['an empty-string id', { customer_ids: [''] }],
    ['a non-string id', { customer_ids: [42] }],
  ])('rejects %s', async (_label, args) => {
    await expect(executeRaw('predict_churn', args)).rejects.toThrow(InvalidToolArgumentsError);
    expect(() => validateToolArguments('predict_churn', args)).toThrow(InvalidToolArgumentsError);
  });

  it('names the rejected key without echoing its value', () => {
    try {
      parseToolArguments('predict_churn', { customer_ids: ['CUST-0001'], monthly_spend: 123456 });
      throw new Error('expected rejection');
    } catch (error) {
      expect(error).toBeInstanceOf(InvalidToolArgumentsError);
      const text = JSON.stringify((error as InvalidToolArgumentsError).details);
      expect(text).toContain('monthly_spend');
      expect(text).not.toContain('123456');
    }
  });

  it('accepts up to 50 valid ids', () => {
    const ids = Array.from({ length: 50 }, (_, i) => `CUST-${i}`);
    expect(parseToolArguments('predict_churn', { customer_ids: ids })).toEqual({ customer_ids: ids });
  });
});

describe('strict argument rules for the other tools', () => {
  it.each([
    ['date range over 365 days', 'get_customer_metrics', { date_range: { start: '2025-01-01', end: '2026-03-01' } }],
    ['reversed date range', 'get_customer_metrics', { date_range: { start: '2026-03-01', end: '2026-01-01' } }],
    ['reversed timestamp range', 'search_activity_logs', { user_id: 'CUST-1', timestamp_range: { start: '2026-03-01T00:00:00Z', end: '2026-01-01T00:00:00Z' } }],
    ['missing user_id', 'search_activity_logs', {}],
    ['query over 500 characters', 'retrieve_domain_context', { query: 'x'.repeat(501) }],
  ] as const)('rejects %s', (_label, tool, args) => {
    expect(() => parseToolArguments(tool, args)).toThrow(InvalidToolArgumentsError);
  });

  it('rejects a tool result that breaks the contract (e.g. an unmasked email)', async () => {
    const real = await client.executeTool('get_customer_metrics', { limit: 1 }, context());
    const leaked = { ...real.result, customers: [{ ...real.result.customers[0], contact_email: 'priya@northwind.example' }] };
    expect(TOOL_RESULT_SCHEMAS.get_customer_metrics.safeParse(leaked).success).toBe(false);
    const extraField = { ...real.result, internal_notes: 'x' };
    expect(TOOL_RESULT_SCHEMAS.get_customer_metrics.safeParse(extraField).success).toBe(false);
  });

  it('parseToolResult turns a contract violation into INVALID_TOOL_RESULT', () => {
    expect(() => parseToolResult('predict_churn', { predictions: 'nope' })).toThrow(InvalidToolResultError);
  });
});

describe('buildDeterministicVisuals', () => {
  const run = async <T extends McpToolName>(tool: T, args: McpToolArguments[T]) =>
    (await client.executeTool(tool, args, context())).result;

  it('customer metrics -> customer table + bar chart of monthly spend', async () => {
    const visuals = buildDeterministicVisuals('get_customer_metrics', await run('get_customer_metrics', { limit: 4 }));
    expect(visuals.chartConfig).toEqual({ type: 'bar', title: 'Monthly spend by customer', xKey: 'company_name', yKeys: ['monthly_spend'] });
    expect(visuals.tableData?.rows).toHaveLength(4);
    expect(visuals.tableData?.columns.map((c) => c.key)).toEqual(
      expect.arrayContaining(['customer_id', 'company_name', 'monthly_spend', 'churn_risk']),
    );
    // Contact details never reach the table.
    expect(JSON.stringify(visuals)).not.toMatch(/contact|\*\*\*@/);
  });

  it('churn predictions -> highest probability first + bar chart', async () => {
    const visuals = buildDeterministicVisuals('predict_churn', await run('predict_churn', SAMPLE_ARGS.predict_churn));
    expect(visuals.chartConfig).toMatchObject({ type: 'bar', xKey: 'customer_id', yKeys: ['churn_probability'] });
    expect(visuals.tableData?.rows.map((row) => row['customer_id'])).toEqual(['CUST-0002', 'CUST-0011']);
  });

  it('activity logs -> events-per-day table + line chart', async () => {
    const result = await run('search_activity_logs', SAMPLE_ARGS.search_activity_logs);
    const visuals = buildDeterministicVisuals('search_activity_logs', result);
    expect(visuals.chartConfig).toEqual({ type: 'line', title: 'Activity events per day', xKey: 'date', yKeys: ['total'] });
    const rows = visuals.tableData?.rows ?? [];
    const dates = rows.map((row) => String(row['date']));
    expect(dates).toEqual([...dates].sort());
    expect(rows.reduce((sum, row) => sum + Number(row['total']), 0)).toBe(result.events.length);
  });

  it('domain context -> matches table, no chart', async () => {
    const visuals = buildDeterministicVisuals('retrieve_domain_context', await run('retrieve_domain_context', SAMPLE_ARGS.retrieve_domain_context));
    expect(visuals.chartConfig).toBeNull();
    expect(visuals.tableData?.columns.map((c) => c.key)).toEqual(['id', 'topic', 'title']);
  });

  it('returns no visuals for unknown tools, invalid outputs and empty results', async () => {
    expect(buildDeterministicVisuals('drop_database', {})).toBe(NO_VISUALS);
    expect(buildDeterministicVisuals('predict_churn', { predictions: 'nope' })).toBe(NO_VISUALS);
    const empty = await run('get_customer_metrics', { filter_params: { industry: 'saas', region: 'apac' } });
    expect(buildDeterministicVisuals('get_customer_metrics', empty)).toBe(NO_VISUALS);
  });

  it('selectPrimaryVisuals prefers churn over metrics regardless of call order', async () => {
    const metrics = await run('get_customer_metrics', { limit: 3 });
    const churn = await run('predict_churn', SAMPLE_ARGS.predict_churn);
    const visuals = selectPrimaryVisuals([
      { tool: 'predict_churn', output: churn },
      { tool: 'get_customer_metrics', output: metrics },
    ]);
    expect(visuals.chartConfig?.title).toBe('Churn probability by customer');
  });
});

describe('verifySummaryNumbersAgainstData', () => {
  it('passes figures that exist in the data, including rounding, % of a probability and k suffixes', () => {
    const result = verifySummaryNumbersAgainstData(
      'Total spend is $36,900 (about 36.9k), average 7,380; CUST-0002 has a 95% churn probability and 3 customers are at risk.',
      [36_900, 7_380, 0.948, 3],
    );
    expect(result).toMatchObject({ allSupported: true, unsupportedFigures: [], checkedFigures: 5 });
  });

  it('flags unsupported figures in place by default', () => {
    const result = verifySummaryNumbersAgainstData('Spend grew 42% to 36,900.', [36_900]);
    expect(result.unsupportedFigures).toEqual(['42%']);
    expect(result.summary).toBe('Spend grew 42% [unverified] to 36,900.');
  });

  it('strips unsupported figures in strip mode', () => {
    const result = verifySummaryNumbersAgainstData('Revenue is 1.2m and churn is 0.95.', [0.95], { mode: 'strip' });
    expect(result.summary).toBe(`Revenue is ${STRIPPED_FIGURE} and churn is 0.95.`);
  });

  it('ignores dates, times, years, identifiers and list markers', () => {
    const text = '1. On 2026-11-02 at 10:30 in 2026, CUST-0013 and Q3 v2 were checked.';
    expect(extractFigures(text)).toEqual([]);
  });

  it('collectNumericValues reads numbers, array lengths and figures inside strings', () => {
    const values = collectNumericValues({ a: 1.5, list: [1, 2], note: 'threshold 0.66 on 2026-01-01' });
    expect(values).toEqual(expect.arrayContaining([1.5, 2, 0.66]));
    expect(values).not.toContain(2026);
  });
});

describe('composeAnalyticsResponse', () => {
  it('maps a run to a schema-valid StructuredAnalyticsResponse with honest meta', async () => {
    const churn = (await client.executeTool('predict_churn', SAMPLE_ARGS.predict_churn, context())).result;
    const { response, unsupportedFigures } = composeAnalyticsResponse({
      summary: 'CUST-0002 is high risk (0.948). Revenue will drop 30%.',
      toolOutputs: [{ tool: 'predict_churn', output: churn }],
      executionTrace: [{ step: 1, tool: 'predict_churn', status: 'success', durationMs: 4, summary: 'Scored 3 ids' }],
      meta: { demoFallbackMode: true, llmProvider: 'local-rule' },
    });
    expect(structuredAnalyticsResponseSchema.safeParse(response).success).toBe(true);
    expect(response.meta).toEqual({ demoFallbackMode: true, llmProvider: 'local-rule' });
    expect(response.chartConfig?.xKey).toBe('customer_id');
    expect(unsupportedFigures).toEqual(['30%']);
    expect(response.summary).toContain('30% [unverified]');
  });

  it('uses a fallback summary when the model returned only whitespace', () => {
    const { response } = composeAnalyticsResponse({
      summary: '   ',
      toolOutputs: [],
      executionTrace: [],
      meta: { demoFallbackMode: false, llmProvider: 'openai' },
    });
    expect(response.summary).toBe('No summary was produced for this question.');
    expect(response.tableData).toBeNull();
  });
});

describe('shared contract file', () => {
  it('docs/contracts/mcp-tool-contract.json is up to date (run: npm run contract:export)', () => {
    const file = path.resolve(__dirname, '..', '..', 'docs', 'contracts', 'mcp-tool-contract.json');
    expect(readFileSync(file, 'utf8').replace(/\r\n/g, '\n')).toBe(renderMcpContract());
  });

  // 1.3.0 adds two tools, constants and rules; the 1.1.0/1.2.0 sections stay frozen:
  // SHA-256 of JSON.stringify({ tools, constants, rules }) of contract 1.1.0, over
  // the four original tools and the original constants and rules.
  it('keeps the four original tools, constants and rules identical to contract 1.1.0', () => {
    const doc = buildMcpContractDocument() as { tools: Record<string, unknown>; constants: Record<string, unknown>; rules: string[] };
    const original = ['get_customer_metrics', 'search_activity_logs', 'predict_churn', 'retrieve_domain_context'];
    const tools = Object.fromEntries(original.map((name) => [name, doc.tools[name]]));
    const constants = Object.fromEntries(
      [
        'CUSTOMER_FILTER_VALUES',
        'ACTIVITY_EVENT_TYPES',
        'DOMAIN_TOPICS',
        'CHURN_FEATURE_RANGES',
        'ENTITY_ID_PATTERN',
        'MAX_TOOL_LIMIT',
        'DEFAULT_CUSTOMER_LIMIT',
        'MAX_CHURN_BATCH_SIZE',
        'MAX_DATE_RANGE_DAYS',
        'MAX_DOMAIN_MATCHES',
      ].map((name) => [name, doc.constants[name]]),
    );
    const rules = doc.rules.slice(0, 7);
    const digest = createHash('sha256').update(JSON.stringify({ tools, constants, rules })).digest('hex');
    expect(digest).toBe('4db3a4ccb82a995057dd892b105f9aa55ba1a171e97e17f5be44cad2427b589a');
    expect(Object.keys(doc.tools)).toEqual([...original, 'describe_data_source', 'analyze_metric']);
  });

  it('1.3.0 meta: provider identities, optional modelId and optional dataSource, still strict', () => {
    expect(MCP_CONTRACT_VERSION).toBe('1.3.0');
    const external = { kind: 'external', id: '3f2b8c1e-7a4d-4e9b-8c21-5d6e7f8a9b0c', label: 'Acme', mappingVersion: 2, asOf: '2026-12-28T10:00:00Z' };
    expect(analyticsResponseMetaSchema.safeParse({ demoFallbackMode: false, llmProvider: 'openai', dataSource: external }).success).toBe(true);
    for (const bad of [
      { ...external, id: 'internal' },
      { ...external, mappingVersion: null },
      { ...external, kind: 'internal' },
      { ...external, host: 'db.example.com' },
    ]) {
      expect(analyticsResponseMetaSchema.safeParse({ demoFallbackMode: false, llmProvider: 'openai', dataSource: bad }).success).toBe(false);
    }
    for (const llmProvider of ['xai', 'anthropic', 'local-rule'] as const) {
      expect(analyticsResponseMetaSchema.safeParse({ demoFallbackMode: false, llmProvider }).success).toBe(true);
    }
    expect(analyticsResponseMetaSchema.safeParse({ demoFallbackMode: false, llmProvider: 'xai', modelId: 'grok-example-1' }).success).toBe(true);
    for (const modelId of ['', 'a'.repeat(201), 'gpt 6', 'model;drop']) {
      expect(analyticsResponseMetaSchema.safeParse({ demoFallbackMode: false, llmProvider: 'openai', modelId }).success).toBe(false);
    }
    expect(analyticsResponseMetaSchema.safeParse({ demoFallbackMode: false, llmProvider: 'mistral' }).success).toBe(false);
    expect(analyticsResponseMetaSchema.safeParse({ demoFallbackMode: false, llmProvider: 'openai', extra: 1 }).success).toBe(false);
  });
});
