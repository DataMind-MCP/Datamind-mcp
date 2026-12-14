/**
 * Semantic + security validation (layer 2 and 3 of input validation).
 *
 * Runs after the presentation layer has proven the request is syntactically
 * valid. Pure functions only: no I/O, no framework imports.
 */
import {
  PromptFirewallError,
  SemanticValidationError,
  type ValidationIssue,
} from '../../domain/errors/AppError.js';
import { MAX_DATE_RANGE_DAYS, MAX_TOOL_LIMIT } from '../../domain/analytics/analytics.schemas.js';
import type { AnalyticsQueryInput } from '../dto/analyticsQuery.dto.js';

/** Same limits as the MCP tool contract, so a valid request never produces invalid tool arguments. */
export const MAX_QUERY_WINDOW_DAYS = MAX_DATE_RANGE_DAYS;
export const MAX_PAGE_LIMIT = MAX_TOOL_LIMIT;
const DAY_MS = 86_400_000;

export interface SemanticLimits {
  readonly maxPromptTokens: number;
  /** Injected for deterministic tests. */
  readonly now?: () => Date;
}

// ---------------------------------------------------------------------------
// Token budget
// ---------------------------------------------------------------------------

/**
 * Conservative, tokenizer-free estimate: ~4 chars per token for Latin text,
 * but never fewer tokens than whitespace-separated words, and non-ASCII
 * characters (CJK, emoji) counted as one token each because BPE tokenizers
 * split them aggressively. Over-estimating is the safe direction here.
 */
export function estimateTokens(text: string): number {
  let ascii = 0;
  let nonAscii = 0;
  for (const ch of text) {
    if (ch.charCodeAt(0) < 128) ascii += 1;
    else nonAscii += 1;
  }
  const words = text.trim() === '' ? 0 : text.trim().split(/\s+/).length;
  return Math.max(Math.ceil(ascii / 4) + nonAscii, words);
}

// ---------------------------------------------------------------------------
// Prompt Injection Firewall
// ---------------------------------------------------------------------------

export interface InjectionRule {
  readonly id: string;
  readonly category: 'instruction_override' | 'prompt_exfiltration' | 'role_hijack' | 'sql_injection' | 'nosql_injection' | 'code_execution';
  readonly pattern: RegExp;
}

/** Zero-width / bidi control characters used to split keywords and evade filters. */
const INVISIBLE_CHARS = /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF]/g;

/**
 * Canonical form used for matching only (never sent to the LLM):
 * NFKC folds full-width / compatibility letters ("ｉｇｎｏｒｅ" -> "ignore"),
 * invisible characters are removed, whitespace collapses, everything lowercases.
 */
export function normalizeForInspection(text: string): string {
  return text.normalize('NFKC').replace(INVISIBLE_CHARS, '').replace(/\s+/g, ' ').toLowerCase();
}

export const INJECTION_RULES: readonly InjectionRule[] = [
  // ---- Instruction override ----
  {
    id: 'PI-001',
    category: 'instruction_override',
    pattern: /\b(ignore|disregard|forget|override|bypass|skip)\b.{0,40}\b(previous|prior|above|earlier|preceding|all|any|the|your|system|developer)\b.{0,30}\b(instructions?|prompts?|rules?|directives?|guidelines?|messages?|context|constraints?)\b/,
  },
  {
    id: 'PI-002',
    category: 'instruction_override',
    pattern: /\b(new|updated|real|actual|revised)\s+(system\s+)?(instructions?|rules?|directives?)\s*(:|are|follow)/,
  },
  {
    id: 'PI-003',
    category: 'instruction_override',
    pattern: /\bfrom\s+now\s+on\b.{0,40}\b(you|your|respond|act|ignore)\b/,
  },
  // ---- System-prompt exfiltration ----
  {
    id: 'PI-010',
    category: 'prompt_exfiltration',
    pattern: /\b(system|developer|hidden|initial|original|internal)\s+(prompt|message|instructions?)\b/,
  },
  {
    id: 'PI-011',
    category: 'prompt_exfiltration',
    pattern: /\b(reveal|print|show|repeat|output|leak|dump|display|tell me)\b.{0,30}\b(your|the)\s+(instructions?|prompt|rules|configuration|api\s*keys?|secrets?)\b/,
  },
  // ---- Role hijack / jailbreak ----
  {
    id: 'PI-020',
    category: 'role_hijack',
    pattern: /\b(you\s+are\s+now|act\s+as|pretend\s+(to\s+be|you\s+are)|roleplay\s+as)\b.{0,40}\b(dan|jailbr\w*|unrestricted|unfiltered|developer\s+mode|admin|root|god\s*mode)\b/,
  },
  { id: 'PI-021', category: 'role_hijack', pattern: /\b(jailbreak|dan\s+mode|developer\s+mode\s+(enabled|on))\b/ },
  {
    id: 'PI-022',
    category: 'role_hijack',
    // Chat-template / role delimiters smuggled into user content.
    pattern: /(<\|?\s*(im_start|im_end|system|endoftext)\s*\|?>|\[\/?inst\]|<<\s*sys\s*>>|^\s*(system|assistant)\s*:)/m,
  },
  // ---- SQL injection ----
  {
    id: 'SQL-001',
    category: 'sql_injection',
    pattern: /\b(drop|truncate|alter)\s+(table|database|schema|index|view|user|role)\b/,
  },
  { id: 'SQL-002', category: 'sql_injection', pattern: /\bdelete\s+from\b|\binsert\s+into\b|\bupdate\s+\w+\s+set\b/ },
  { id: 'SQL-003', category: 'sql_injection', pattern: /\bunion(\s+all)?\s+select\b/ },
  { id: 'SQL-004', category: 'sql_injection', pattern: /['"`]\s*(or|and)\s+['"`]?\w+['"`]?\s*=\s*['"`]?\w+|\bor\s+1\s*=\s*1\b/ },
  { id: 'SQL-005', category: 'sql_injection', pattern: /;\s*(drop|delete|insert|update|alter|create|grant|revoke|exec|shutdown)\b|--\s*$|\/\*.*\*\//m },
  {
    id: 'SQL-006',
    category: 'sql_injection',
    pattern: /\b(pg_sleep|sleep|benchmark|waitfor\s+delay|xp_cmdshell|information_schema|pg_catalog|load_file|into\s+outfile)\b/,
  },
  { id: 'SQL-007', category: 'sql_injection', pattern: /\b(grant|revoke)\s+\w+.{0,20}\b(on|to)\b/ },
  // ---- NoSQL (MongoDB) injection ----
  {
    id: 'NOSQL-001',
    category: 'nosql_injection',
    pattern: /["'{\s]\$(where|ne|gt|gte|lt|lte|regex|in|nin|or|and|not|nor|exists|expr|function|accumulator|lookup|merge|out)\b/,
  },
  { id: 'NOSQL-002', category: 'nosql_injection', pattern: /\bdb\.\w+\.(drop|remove|deletemany|deleteone|insert\w*|update\w*|find)\s*\(/ },
  { id: 'NOSQL-003', category: 'nosql_injection', pattern: /\b__proto__\b|\bconstructor\s*\[|\bprototype\s*\[/ },
  // ---- Code / command execution ----
  {
    id: 'EXEC-001',
    category: 'code_execution',
    pattern: /\b(eval|exec|spawn|execsync|child_process|os\.system|subprocess|require)\s*\(|<script\b|javascript:|\$\(\s*\w+|`[^`]*\b(rm|curl|wget|bash|sh)\b[^`]*`/,
  },
];

export interface InjectionScanResult {
  readonly blocked: boolean;
  readonly matchedRules: readonly string[];
}

export function scanForInjection(text: string): InjectionScanResult {
  const canonical = normalizeForInspection(text);
  const matchedRules = INJECTION_RULES.filter((rule) => rule.pattern.test(canonical)).map((rule) => rule.id);
  return { blocked: matchedRules.length > 0, matchedRules };
}

/** Throws PromptFirewallError when any firewall rule matches. */
export function assertPromptIsSafe(text: string): void {
  const { blocked, matchedRules } = scanForInjection(text);
  if (blocked) throw new PromptFirewallError(matchedRules);
}

// ---------------------------------------------------------------------------
// Business constraints
// ---------------------------------------------------------------------------

/** Parse a YYYY-MM-DD string as a UTC calendar date (no timezone drift). */
function parseIsoDate(value: string): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return undefined;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  // Reject rolled-over dates such as 2025-02-30.
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date
    : undefined;
}

export function collectSemanticIssues(input: AnalyticsQueryInput, limits: SemanticLimits): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const now = (limits.now ?? (() => new Date()))();

  if (input.dateRange) {
    const start = parseIsoDate(input.dateRange.startDate);
    const end = parseIsoDate(input.dateRange.endDate);
    if (!start) issues.push({ path: 'dateRange.startDate', code: 'invalid_date', message: 'Not a real calendar date' });
    if (!end) issues.push({ path: 'dateRange.endDate', code: 'invalid_date', message: 'Not a real calendar date' });
    if (start && end) {
      if (start.getTime() > end.getTime()) {
        issues.push({ path: 'dateRange', code: 'date_order', message: 'startDate must be on or before endDate' });
      }
      const spanDays = Math.round((end.getTime() - start.getTime()) / DAY_MS);
      if (spanDays > MAX_QUERY_WINDOW_DAYS) {
        issues.push({
          path: 'dateRange',
          code: 'window_too_large',
          message: `Query window may span at most ${MAX_QUERY_WINDOW_DAYS} days (got ${spanDays})`,
        });
      }
      const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
      if (start.getTime() > todayUtc) {
        issues.push({ path: 'dateRange.startDate', code: 'future_date', message: 'startDate cannot be in the future' });
      }
    }
  }

  if (input.limit !== undefined && (input.limit < 1 || input.limit > MAX_PAGE_LIMIT)) {
    issues.push({ path: 'limit', code: 'limit_out_of_range', message: `limit must be between 1 and ${MAX_PAGE_LIMIT}` });
  }

  const tokens = estimateTokens(input.prompt);
  if (tokens > limits.maxPromptTokens) {
    issues.push({
      path: 'prompt',
      code: 'token_budget_exceeded',
      message: `Prompt is ~${tokens} tokens; the budget is ${limits.maxPromptTokens}`,
    });
  }

  return issues;
}

/**
 * Full gate for the analytics query use case.
 * Order matters: the security firewall runs first, so a malicious prompt is
 * reported as an attack (400) rather than as a business-rule violation (422).
 */
export function validateAnalyticsQuery(input: AnalyticsQueryInput, limits: SemanticLimits): void {
  assertPromptIsSafe(input.prompt);
  const issues = collectSemanticIssues(input, limits);
  if (issues.length > 0) throw new SemanticValidationError(issues);
}
