/**
 * Helpers shared by the non-OpenAI chat services (Anthropic, Gemini). They
 * apply the same rules as OpenAICompatibleLLMAdapter: tool outputs are
 * PII-masked and truncated before they leave, the serialized request has a
 * size cap, tool calls are capped per step, and the summary is bounded.
 */
import { MAX_SUMMARY_CHARS } from '../../../domain/analytics/analytics.schemas.js';
import { SemanticValidationError } from '../../../domain/errors/AppError.js';
import type { McpToolDescriptor } from '../../../domain/interfaces/IMcpClient.js';
import { maskPIIInText } from '../../security/security.utils.js';
import { DEFAULT_PAYLOAD_LIMITS, truncate, type PayloadLimits } from '../OpenAICompatibleLLMAdapter.js';

export { MAX_TOOL_CALLS_PER_STEP } from '../OpenAICompatibleLLMAdapter.js';

export const resolveLimits = (limits: Partial<PayloadLimits> | undefined): PayloadLimits => ({
  ...DEFAULT_PAYLOAD_LIMITS,
  ...limits,
});

/** Defence in depth: tool data is masked again before it leaves for a third party. */
export const toolResultText = (content: string, limits: PayloadLimits): string =>
  truncate(maskPIIInText(content), limits.maxToolOutputChars);

/** Refuses (422) a request larger than the budget before any provider call. */
export function assertRequestBudget(body: string, limits: PayloadLimits): void {
  if (body.length > limits.maxRequestChars) {
    throw new SemanticValidationError([
      {
        path: 'messages',
        code: 'llm_context_budget_exceeded',
        message: `The model request is ${body.length} characters; the limit is ${limits.maxRequestChars}`,
      },
    ]);
  }
}

export const boundSummary = (text: string): string => text.trim().slice(0, MAX_SUMMARY_CHARS);

/** The tool's JSON Schema without the `$schema` dialect marker. */
export function toolParameters(tool: McpToolDescriptor): Record<string, unknown> {
  const { $schema: _dialect, ...parameters } = tool.inputSchema as Record<string, unknown>;
  return parameters;
}

/** Arguments as a JSON object for providers that require one (Anthropic `input`, Gemini `args`). */
export function argumentsObject(value: unknown): Record<string, unknown> {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      // Not JSON: fall through. The guard already rejected this call; the provider only needs a well-formed echo.
    }
  }
  return {};
}

/** All system messages, in order, as one instruction text. */
export const systemText = (messages: readonly { readonly role: string; readonly content: string }[]): string =>
  messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content)
    .join('\n\n');
