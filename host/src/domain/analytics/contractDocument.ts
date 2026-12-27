/**
 * The shared contract as one JSON document: tool schemas, the final response
 * and the SSE events. Written to docs/contracts/mcp-tool-contract.json by
 * `npm run contract:export`; a test fails when that file is stale.
 *
 * 1.1.0: added `sseEvents` (progress, tool, result, error).
 * 1.2.0: provider identities xai and anthropic; optional meta.modelId.
 */
import { MCP_TOOLS } from '../policies/rbac.policy.js';
import { SSE_EVENT_SCHEMAS } from './agentEvents.js';
import {
  ACTIVITY_EVENT_TYPES,
  CHURN_FEATURE_RANGES,
  CUSTOMER_FILTER_VALUES,
  DEFAULT_CUSTOMER_LIMIT,
  DOMAIN_TOPICS,
  ENTITY_ID_PATTERN,
  MAX_CHURN_BATCH_SIZE,
  MAX_DATE_RANGE_DAYS,
  MAX_DOMAIN_MATCHES,
  MAX_TOOL_LIMIT,
  MCP_CONTRACT_VERSION,
  MCP_TOOL_DESCRIPTIONS,
  TOOL_RESULT_SCHEMAS,
  structuredAnalyticsResponseSchema,
  toJsonSchema,
  toolArgumentsJsonSchema,
  type JsonSchema,
} from './analytics.schemas.js';

export function buildMcpContractDocument(): JsonSchema {
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'DataMind MCP tool contract',
    version: MCP_CONTRACT_VERSION,
    generatedFrom: 'host/src/domain/analytics/analytics.schemas.ts, agentEvents.ts',
    rules: [
      'All objects are strict: unknown keys are rejected in arguments and in results.',
      'predict_churn accepts customer_ids only; feature values are loaded by the server, never sent by the caller.',
      `date_range: start <= end and at most ${MAX_DATE_RANGE_DAYS} days. timestamp_range: start <= end.`,
      'Timestamps without an offset are UTC.',
      'search_activity_logs: returned must equal events.length; event_counts covers every matching event.',
      'Results must already be PII-masked (contact_email as x***@domain).',
      'SSE (Accept: text/event-stream): progress/tool events, then exactly one result or one error; errors before the stream opens are JSON.',
    ],
    constants: {
      CUSTOMER_FILTER_VALUES,
      ACTIVITY_EVENT_TYPES,
      DOMAIN_TOPICS,
      CHURN_FEATURE_RANGES,
      ENTITY_ID_PATTERN: ENTITY_ID_PATTERN.source,
      MAX_TOOL_LIMIT,
      DEFAULT_CUSTOMER_LIMIT,
      MAX_CHURN_BATCH_SIZE,
      MAX_DATE_RANGE_DAYS,
      MAX_DOMAIN_MATCHES,
    },
    tools: Object.fromEntries(
      MCP_TOOLS.map((tool) => [
        tool,
        {
          description: MCP_TOOL_DESCRIPTIONS[tool],
          readOnly: true,
          arguments: toolArgumentsJsonSchema(tool),
          result: toJsonSchema(TOOL_RESULT_SCHEMAS[tool], 'output'),
        },
      ]),
    ),
    finalResponse: toJsonSchema(structuredAnalyticsResponseSchema, 'output'),
    sseEvents: Object.fromEntries(
      Object.entries(SSE_EVENT_SCHEMAS).map(([name, schema]) => [name, toJsonSchema(schema, 'output')]),
    ),
  };
}

/** Stable serialized form (2-space indent, trailing newline). */
export const renderMcpContract = (): string => `${JSON.stringify(buildMcpContractDocument(), null, 2)}\n`;
