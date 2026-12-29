/**
 * Contract for the LLM provider adapters (OpenAI-compatible, local rule engine).
 *
 * The agent loop calls `nextStep` repeatedly: the model either asks for tool
 * calls (dynamic routing) or returns its final prose summary. The host runs
 * the tools itself and builds tables, charts, trace and meta deterministically
 * (see domain/analytics/composeResponse.ts), so the model never talks to MCP
 * and never authors structured output.
 */
import type { LlmProviderName } from '../analytics/llmProviders.js';
import type { McpToolDescriptor } from './IMcpClient.js';

export type { LlmProviderName };

export type LlmRole = 'system' | 'user' | 'assistant' | 'tool';

export interface LlmMessage {
  readonly role: LlmRole;
  readonly content: string;
  /** Set on role='tool' messages: which call this result answers. */
  readonly toolCallId?: string;
  /** Set on role='assistant' messages that requested tools. */
  readonly toolCalls?: readonly LlmToolCall[];
}

/**
 * A tool call exactly as the model produced it. Untrusted: `name` may be a tool
 * that does not exist or was not offered, and `arguments` is either the parsed
 * JSON or, when it was not valid JSON, the raw string. Both must pass the RBAC
 * check and the tool-argument guard before anything runs.
 */
export interface LlmToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: unknown;
  /**
   * Opaque provider state that must be sent back unchanged with this call in
   * the next request (Gemini "thought signatures"). Never shown, logged or
   * interpreted by the Host; adapters that do not need it ignore it.
   */
  readonly signature?: string;
}

export interface LlmStepRequest {
  readonly messages: readonly LlmMessage[];
  /** Only the tools the caller's role may use; the model cannot see the others. */
  readonly tools: readonly McpToolDescriptor[];
  readonly traceId: string;
  readonly signal: AbortSignal;
  /**
   * Overall request deadline (epoch ms). Adapters use min(their own timeout,
   * time left until this), so retries can never run past it.
   */
  readonly deadlineAt?: number;
}

export type LlmStepResult =
  | { readonly type: 'tool_calls'; readonly calls: readonly LlmToolCall[] }
  | { readonly type: 'final'; readonly summary: string };

export interface LlmUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
}

export interface LlmStepOutput {
  readonly result: LlmStepResult;
  readonly usage: LlmUsage;
  /**
   * The model id the provider says served this call (OpenAI-style
   * `completion.model`, Anthropic `model`, Gemini `modelVersion`), when it
   * reported one that matches MODEL_ID_PATTERN. Per call, so concurrent runs
   * on one service never overwrite each other. Callers fall back to `model`.
   * Intended for MCP 1.2.0 `meta.modelId`.
   */
  readonly reportedModel?: string;
}

export interface ILLMService {
  /** Reported as `meta.llmProvider` in every response. */
  readonly provider: LlmProviderName;
  /** The configured model id. */
  readonly model: string;
  nextStep(request: LlmStepRequest): Promise<LlmStepOutput>;
}
