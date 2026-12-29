/**
 * Deterministic keyword baseline for tool selection.
 *
 * Standalone on purpose: Phase D runs it on the evaluation question set next
 * to the real LLM to compare tool-selection accuracy. The LocalRuleLLMAdapter
 * uses the same router, so offline answers follow exactly the routes measured.
 *
 * Rules: keywords match at word starts on NFKC-lowercased text ("churn" also
 * matches "churned"); a definition question ("what does churn risk mean?")
 * does not trigger predict_churn on the topic word alone; tools are returned
 * in canonical order; dependencies are
 * added (predict_churn and search_activity_logs need customer ids, so
 * get_customer_metrics is added when the prompt names no id); tools the caller
 * may not use are reported in `excluded`, never returned.
 */
import {
  CUSTOMER_FILTER_VALUES,
  ENTITY_ID_PATTERN,
  MAX_CHURN_BATCH_SIZE,
  type CustomerFilterField,
  type CustomerFilterParams,
  type DomainTopic,
} from '../../domain/analytics/analytics.schemas.js';
import { MCP_TOOLS, type McpToolName } from '../../domain/policies/rbac.policy.js';

export type KeywordRules = Readonly<Record<McpToolName, readonly string[]>>;

export const DEFAULT_KEYWORD_RULES: KeywordRules = Object.freeze({
  get_customer_metrics: [
    'customer', 'account', 'client', 'revenue', 'spend', 'mrr', 'arr', 'plan', 'tier', 'region',
    'segment', 'industry', 'seat', 'metric', 'enterprise', 'starter', 'growth', 'top', 'list',
  ],
  search_activity_logs: [
    'activity', 'login', 'logged in', 'log in', 'logout', 'event', 'session', 'page view', 'engagement',
    'inactive', 'last seen', 'usage log', 'support ticket', 'export',
  ],
  predict_churn: ['churn', 'attrition', 'likely to leave', 'at risk of leaving', 'cancel', 'retention', 'predict', 'forecast'],
  retrieve_domain_context: [
    'what does', 'what is', 'define', 'definition', 'meaning', 'mean', 'explain', 'schema', 'threshold',
    'how is', 'how are', 'rule', 'guardrail', 'policy',
  ],
  // The semantic tools are chosen by the local-rule source intents, not by keywords.
  describe_data_source: [],
  analyze_metric: [],
});

export interface RouteDecision {
  /** Tools to run, in canonical order, all allowed for the caller. */
  readonly tools: readonly McpToolName[];
  /** Keywords that selected each tool ('dependency' when added for another tool). */
  readonly matches: Readonly<Partial<Record<McpToolName, readonly string[]>>>;
  /** Tools the prompt needed but the caller's role may not use. */
  readonly excluded: readonly McpToolName[];
  /** true when no keyword matched and the fallback tool was chosen. */
  readonly fallback: boolean;
}

/** predict_churn keywords that only name the topic; they do not ask for a prediction. */
export const TOPIC_ONLY_CHURN_KEYWORDS: ReadonlySet<string> = new Set(['churn', 'retention']);

/** Fallback when nothing matches: definitions are the safest read. */
export const FALLBACK_TOOL: McpToolName = 'retrieve_domain_context';

/** NFKC + lowercase + collapsed whitespace; used for matching only. */
export const normalizePrompt = (text: string): string => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const keywordPattern = (keyword: string, prefix: boolean): RegExp =>
  new RegExp(`\\b${escapeRegex(keyword).replace(/ /g, '[\\s-]+')}${prefix ? '' : '\\b'}`, 'i');

export class BaselineKeywordRouter {
  private readonly patterns: readonly (readonly [McpToolName, string, RegExp])[];

  constructor(rules: KeywordRules = DEFAULT_KEYWORD_RULES) {
    this.patterns = MCP_TOOLS.flatMap((tool) =>
      rules[tool].map((keyword) => [tool, keyword, keywordPattern(keyword, true)] as const),
    );
  }

  route(prompt: string, allowedTools: readonly McpToolName[] = MCP_TOOLS): RouteDecision {
    const text = normalizePrompt(prompt);
    const matches = new Map<McpToolName, string[]>();
    for (const [tool, keyword, pattern] of this.patterns) {
      if (pattern.test(text)) matches.set(tool, [...(matches.get(tool) ?? []), keyword]);
    }

    // "What does high churn risk mean?" asks for a definition, not a prediction.
    const churnKeywords = matches.get('predict_churn');
    if (
      churnKeywords &&
      matches.has('retrieve_domain_context') &&
      churnKeywords.every((keyword) => TOPIC_ONLY_CHURN_KEYWORDS.has(keyword))
    ) {
      matches.delete('predict_churn');
    }

    const fallback = matches.size === 0;
    if (fallback) matches.set(FALLBACK_TOOL, []);

    // Tools that need customer ids get get_customer_metrics when the prompt names none.
    const needsIds = matches.has('predict_churn') || matches.has('search_activity_logs');
    if (needsIds && extractEntityIds(prompt).length === 0 && !matches.has('get_customer_metrics')) {
      matches.set('get_customer_metrics', ['dependency']);
    }

    const allowed = new Set(allowedTools);
    const wanted = MCP_TOOLS.filter((tool) => matches.has(tool));
    return {
      tools: wanted.filter((tool) => allowed.has(tool)),
      matches: Object.fromEntries(wanted.map((tool) => [tool, matches.get(tool) ?? []])),
      excluded: wanted.filter((tool) => !allowed.has(tool)),
      fallback,
    };
  }
}

// ---------------------------------------------------------------------------
// Prompt signals shared with the LocalRuleLLMAdapter
// ---------------------------------------------------------------------------

const ID_CANDIDATE_RE = /\b[A-Za-z]{2,16}[-_]\d{1,12}\b/g;

/** Ids such as CUST-0013 mentioned in the prompt (uppercased, de-duplicated, capped). */
export function extractEntityIds(prompt: string): string[] {
  const ids = [...prompt.matchAll(ID_CANDIDATE_RE)].map((match) => match[0].toUpperCase());
  return [...new Set(ids)].filter((id) => ENTITY_ID_PATTERN.test(id)).slice(0, MAX_CHURN_BATCH_SIZE);
}

/** Extra phrasings for whitelisted filter values. */
const FILTER_SYNONYMS: Readonly<Partial<Record<string, readonly string[]>>> = {
  apac: ['asia pacific', 'asia-pacific'],
  saas: ['software'],
  at_risk: ['at-risk'],
  high: ['high risk', 'high-risk'],
  medium: ['medium risk', 'medium-risk'],
  low: ['low risk', 'low-risk'],
};

/**
 * Whitelisted customer filters named in the prompt. A field is set only when
 * exactly one of its values appears ("europe and apac" sets no region), so the
 * baseline never narrows the query on a guess. churn_risk needs the word
 * "risk" ("high risk"), so "highest spend" does not match.
 */
export function extractCustomerFilters(prompt: string): CustomerFilterParams {
  const text = normalizePrompt(prompt);
  const filters: Partial<Record<CustomerFilterField, string>> = {};
  for (const field of Object.keys(CUSTOMER_FILTER_VALUES) as CustomerFilterField[]) {
    const found = CUSTOMER_FILTER_VALUES[field].filter((value) => {
      const phrases = field === 'churn_risk' ? [] : [value.replace(/_/g, ' ')];
      phrases.push(...(FILTER_SYNONYMS[value] ?? []));
      return phrases.some((phrase) => keywordPattern(phrase, false).test(text));
    });
    if (found.length === 1 && found[0] !== undefined) filters[field] = found[0];
  }
  return filters as CustomerFilterParams;
}

/** Domain-context topic implied by the prompt, if any. */
export function inferDomainTopic(prompt: string): DomainTopic | undefined {
  const text = normalizePrompt(prompt);
  if (/\bchurn/.test(text)) return 'churn';
  if (/\b(schema|table|column|field)/.test(text)) return 'schema';
  if (/\b(guardrail|limit|security|allowed|policy)/.test(text)) return 'guardrails';
  if (/\b(metric|spend|usage score|mrr|revenue)/.test(text)) return 'metrics';
  return undefined;
}
