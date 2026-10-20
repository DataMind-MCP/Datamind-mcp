/**
 * Defense-in-depth injection guard.
 *
 * The real protection is structural: Prisma / psycopg2 use parameterized
 * queries and the Python tools only accept whitelisted fields. This module is
 * the extra layer in front of that, for two kinds of untrusted input:
 *   1. HTTP requests (body + query string), via sanitizeAndDetectInjection.
 *   2. MCP tool arguments, usually written by the LLM, via validateToolArguments.
 */
import { z } from 'zod';
import { INJECTION_RULES, normalizeForInspection } from '../../application/validators/semantic.validator.js';
import {
  InjectionDetectedError,
  InvalidToolArgumentsError,
  type InjectionFinding,
  type ValidationIssue,
} from '../../domain/errors/AppError.js';
import {
  ACTIVITY_EVENT_TYPES,
  CHURN_FEATURE_RANGES,
  CUSTOMER_FILTER_VALUES,
  DOMAIN_TOPICS,
  ENTITY_ID_PATTERN,
  MAX_BATCH_SIZE,
  MAX_TOOL_LIMIT,
  type ChurnFeatureName,
  type McpToolArguments,
} from '../../domain/interfaces/IMcpClient.js';
import { isMcpToolName, type McpToolName } from '../../domain/policies/rbac.policy.js';

export type { InjectionFinding };

/** Keys that can reach Object.prototype or a class constructor when merged. */
const PROTOTYPE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** SQL + NoSQL rules shared with the prompt firewall (one source of truth). */
const VALUE_RULES = INJECTION_RULES.filter(
  (rule) => rule.category === 'sql_injection' || rule.category === 'nosql_injection',
);

/** A bare Mongo operator or aggregation expression used as a value, e.g. "$where". */
const OPERATOR_VALUE = /^\s*\$[a-z][a-z0-9]*\b/i;

export interface SanitizeOptions {
  /** Keys whose string values are not pattern-scanned (keys are still checked). */
  readonly skipValueScanKeys?: ReadonlySet<string>;
  readonly maxDepth?: number;
}

export interface SanitizeResult {
  /** Deep copy with dangerous keys removed (null-prototype safe). */
  readonly sanitized: unknown;
  readonly findings: readonly InjectionFinding[];
  readonly blocked: boolean;
}

/** Scan one string; returns the matched rule ids. */
export function detectInjectionInString(value: string): string[] {
  const rules: string[] = [];
  if (OPERATOR_VALUE.test(value)) rules.push('NOSQL-OPERATOR-VALUE');
  const canonical = normalizeForInspection(value);
  for (const rule of VALUE_RULES) if (rule.pattern.test(canonical)) rules.push(rule.id);
  return rules;
}

/**
 * Walk any JSON-like value and:
 * - strip `$`-prefixed keys (MongoDB operators) and prototype-pollution keys;
 * - flag string values matching SQL / NoSQL injection rules;
 * - stop at maxDepth (deeply nested payloads are an attack in themselves).
 * Never mutates the input.
 */
export function sanitizeAndDetectInjection(input: unknown, options: SanitizeOptions = {}): SanitizeResult {
  const findings: InjectionFinding[] = [];
  const skip = options.skipValueScanKeys ?? new Set<string>();
  const maxDepth = options.maxDepth ?? 10;
  const seen = new WeakSet<object>();

  const walk = (value: unknown, path: string, depth: number, key: string | undefined): unknown => {
    if (typeof value === 'string') {
      if (key === undefined || !skip.has(key)) {
        for (const rule of detectInjectionInString(value)) findings.push({ path: path || '$', rule });
      }
      return value;
    }
    if (value === null || typeof value !== 'object') return value;
    if (depth > maxDepth) {
      findings.push({ path: path || '$', rule: 'MAX_DEPTH_EXCEEDED' });
      return undefined;
    }
    if (seen.has(value)) {
      findings.push({ path: path || '$', rule: 'CIRCULAR_REFERENCE' });
      return undefined;
    }
    seen.add(value);

    if (Array.isArray(value)) {
      return value.map((item, index) => walk(item, `${path}[${index}]`, depth + 1, key));
    }

    const out: Record<string, unknown> = {};
    // Object.keys returns own keys only, including a JSON-parsed "__proto__".
    for (const childKey of Object.keys(value)) {
      const childPath = path ? `${path}.${childKey}` : childKey;
      if (PROTOTYPE_KEYS.has(childKey)) {
        findings.push({ path: childPath, rule: 'PROTOTYPE_POLLUTION_KEY' });
        continue;
      }
      if (childKey.startsWith('$')) {
        findings.push({ path: childPath, rule: 'NOSQL-OPERATOR-KEY' });
        continue;
      }
      const child = walk((value as Record<string, unknown>)[childKey], childPath, depth + 1, childKey);
      // defineProperty never triggers setters, so no key can alter the prototype.
      Object.defineProperty(out, childKey, { value: child, enumerable: true, writable: true, configurable: true });
    }
    return out;
  };

  const sanitized = walk(input, '', 0, undefined);
  return { sanitized, findings, blocked: findings.length > 0 };
}

/** Throws InjectionDetectedError when anything was found. */
export function assertNoInjection(input: unknown, options?: SanitizeOptions): void {
  const { findings } = sanitizeAndDetectInjection(input, options);
  if (findings.length > 0) throw new InjectionDetectedError(findings);
}

// ---------------------------------------------------------------------------
// MCP tool argument guard (field whitelisting)
// ---------------------------------------------------------------------------

const entityId = z.string().regex(ENTITY_ID_PATTERN, 'Invalid identifier');
const toolLimit = z.number().int().min(1).max(MAX_TOOL_LIMIT);
const isoTimestamp = z.iso.datetime({ offset: true, local: true });

const customerFilters = z.strictObject(
  Object.fromEntries(
    Object.entries(CUSTOMER_FILTER_VALUES).map(([field, values]) => [
      field,
      z.enum(values as unknown as [string, ...string[]]).optional(),
    ]),
  ),
);

const churnFeatures = z.strictObject(
  Object.fromEntries(
    (Object.entries(CHURN_FEATURE_RANGES) as [ChurnFeatureName, readonly [number, number]][]).map(
      ([feature, [min, max]]) => [feature, z.number().finite().min(min).max(max)],
    ),
  ),
);

/** Every tool, every field, every allowed value. Anything else is rejected. */
const TOOL_ARGUMENT_SCHEMAS: { readonly [T in McpToolName]: z.ZodType } = {
  get_customer_metrics: z.strictObject({
    filter_params: customerFilters.optional(),
    date_range: z.strictObject({ start: z.iso.date().optional(), end: z.iso.date().optional() }).optional(),
    limit: toolLimit.optional(),
  }),
  search_activity_logs: z.strictObject({
    user_id: entityId,
    event_types: z.array(z.enum(ACTIVITY_EVENT_TYPES)).min(1).max(ACTIVITY_EVENT_TYPES.length).optional(),
    timestamp_range: z.strictObject({ start: isoTimestamp.optional(), end: isoTimestamp.optional() }).optional(),
    limit: toolLimit.optional(),
  }),
  predict_churn: z.union([
    z.strictObject({ customer_ids: z.array(entityId).min(1).max(MAX_BATCH_SIZE) }),
    z.strictObject({ feature_payload: z.array(churnFeatures).min(1).max(MAX_BATCH_SIZE) }),
  ]),
  retrieve_domain_context: z.strictObject({
    query: z.string().trim().min(1).max(500),
    topic: z.enum(DOMAIN_TOPICS).optional(),
  }),
};

/**
 * Validate (usually LLM-generated) arguments before they are sent to MCP.
 * Order: injection scan on the raw value, then strict whitelist schema.
 * Returns the parsed, typed arguments; the raw object is never forwarded.
 */
export function validateToolArguments<T extends McpToolName>(tool: T, args: unknown): McpToolArguments[T];
export function validateToolArguments(tool: string, args: unknown): unknown;
export function validateToolArguments(tool: string, args: unknown): unknown {
  if (!isMcpToolName(tool)) {
    throw new InvalidToolArgumentsError(tool, [{ path: 'tool', code: 'unknown_tool', message: 'Unknown tool' }]);
  }
  assertNoInjection(args);

  const parsed = TOOL_ARGUMENT_SCHEMAS[tool].safeParse(args ?? {});
  if (!parsed.success) {
    const issues: ValidationIssue[] = parsed.error.issues.map((issue) => ({
      path: issue.path.map(String).join('.') || '$',
      code: issue.code,
      message: issue.message,
    }));
    throw new InvalidToolArgumentsError(tool, issues);
  }
  return parsed.data;
}
