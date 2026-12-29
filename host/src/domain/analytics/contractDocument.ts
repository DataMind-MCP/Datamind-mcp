/**
 * The shared contract as one JSON document: tool schemas, the final response
 * and the SSE events. Written to docs/contracts/mcp-tool-contract.json by
 * `npm run contract:export`; a test fails when that file is stale.
 *
 * 1.1.0: added `sseEvents` (progress, tool, result, error).
 * 1.2.0: provider identities xai and anthropic; optional meta.modelId.
 * 1.3.0: describe_data_source and analyze_metric, the optional dms token claim
 *        and the optional meta.dataSource (External Data Sources Extension);
 *        the four 1.2.0 tools are unchanged.
 */
import { MCP_TOOLS } from '../policies/rbac.policy.js';
import { CAPABILITIES, CONCEPTS } from '../rest/dataSources.schemas.js';
import { SSE_EVENT_SCHEMAS } from './agentEvents.js';
import {
  ACTIVITY_EVENT_TYPES,
  CHURN_FEATURE_RANGES,
  CUSTOMER_FILTER_VALUES,
  DATA_QUALITY_CODES,
  DEFAULT_CUSTOMER_LIMIT,
  DEFAULT_GROUPS,
  DOMAIN_TOPICS,
  MAX_GROUPS,
  SEMANTIC_GROUP_BY,
  SEMANTIC_METRICS,
  SEMANTIC_PERIODS,
  UNAVAILABLE_REASONS,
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

const UUID_PATTERN = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
const VERSION = { type: 'integer', minimum: 1, maximum: 2_147_483_647 };

/** The optional `dms` claim of the service token (1.3.0). */
export const DMS_CLAIM_SCHEMA: JsonSchema = {
  type: 'object',
  properties: { id: { type: 'string', pattern: UUID_PATTERN }, cv: VERSION, mv: VERSION },
  required: ['id', 'cv', 'mv'],
  additionalProperties: false,
};

const DMS_RULES = [
  'dms is optional. Present: the request reads that external source (id), connection version (cv) and mapping version (mv). Absent: the internal stores.',
  'A dms value that does not match the schema exactly (extra key, wrong type, uppercase UUID, version < 1) is refused with HTTP 401 before any MCP or internal handling.',
  'Only the Host sets dms, per HTTP request, after it has authorised the caller for that source; it is never taken from tool arguments, request bodies, other headers or model output.',
  'Connection-level requests (initialize, ping, the GET stream, DELETE) carry no dms; the shared MCP session carries no source.',
  "A request whose dms names a (id, cv, mv) the server has not loaded: internal API 503 {code: SOURCE_NOT_LOADED}; MCP tools/call TOOL_FAILED with the fixed message 'The data source is not loaded'. The Host loads it (POST /internal/v1/sources/load) and retries once.",
];

const SEMANTIC_RULES = [
  'describe_data_source and analyze_metric return aggregates and source metadata only, never per-customer records, physical table, column or collection names, hosts or identifiers of the source.',
  'analyze_metric refuses a combination the source cannot support with available=false, a fixed unavailable_reason and the missing concept fields; it is not an error.',
  "date_range must lie inside the source's history boundaries (describe_data_source.source.history); otherwise available=false with unavailable_reason outside_history. Data outside the boundaries is never estimated.",
  'Capabilities are evaluated per (source, mapping version). churn.prediction is unavailable for every external source.',
  'For a request bound to an external source, the server advertises describe_data_source, analyze_metric and retrieve_domain_context; get_customer_metrics and search_activity_logs only for a Legacy_Profile mapping; predict_churn never.',
  'describe_data_source.capabilities lists every Capability exactly once.',
  'finalResponse.meta and the result SSE frame gain the optional dataSource (set by the Host from the run\'s source snapshot; never seen by the LLM).',
];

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
      ...SEMANTIC_RULES,
    ],
    tokenClaims: {
      dms: DMS_CLAIM_SCHEMA,
      rules: DMS_RULES,
    },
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
      CAPABILITIES,
      DATA_QUALITY_CODES,
      CONCEPTS,
      METRICS: SEMANTIC_METRICS,
      GROUP_BY: SEMANTIC_GROUP_BY,
      PERIODS: SEMANTIC_PERIODS,
      UNAVAILABLE_REASONS,
      MAX_GROUPS,
      DEFAULT_GROUPS,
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
