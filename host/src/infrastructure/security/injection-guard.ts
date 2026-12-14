/**
 * Defense-in-depth injection guard.
 *
 * The real protection is structural: Prisma / psycopg2 use parameterized
 * queries and the Python tools only accept whitelisted fields. This module is
 * the extra layer in front of that, for two kinds of untrusted input:
 *   1. HTTP requests (body + query string), via sanitizeAndDetectInjection.
 *   2. MCP tool arguments, usually written by the LLM, via validateToolArguments.
 */
import { INJECTION_RULES, normalizeForInspection } from '../../application/validators/semantic.validator.js';
import { parseToolArguments, type McpToolArguments } from '../../domain/analytics/analytics.schemas.js';
import {
  InjectionDetectedError,
  InvalidToolArgumentsError,
  type InjectionFinding,
} from '../../domain/errors/AppError.js';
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

/**
 * Validate (usually LLM-generated) arguments before they are sent to MCP.
 * Order: injection scan on the raw value, then the canonical strict schema
 * (domain/analytics/analytics.schemas.ts). Returns the parsed, typed copy;
 * the raw object is never forwarded.
 */
export function validateToolArguments<T extends McpToolName>(tool: T, args: unknown): McpToolArguments[T];
export function validateToolArguments(tool: string, args: unknown): unknown;
export function validateToolArguments(tool: string, args: unknown): unknown {
  if (!isMcpToolName(tool)) {
    throw new InvalidToolArgumentsError(tool, [{ path: 'tool', code: 'unknown_tool', message: 'Unknown tool' }]);
  }
  assertNoInjection(args);
  return parseToolArguments(tool, args);
}
