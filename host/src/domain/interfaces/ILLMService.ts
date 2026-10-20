/**
 * Contract for the LLM provider adapter (OpenAI, Gemini, Groq).
 *
 * The agent loop calls `nextStep` repeatedly: the model either asks for tool
 * calls (dynamic routing) or returns the final structured answer. The host
 * executes tools itself, so the model never talks to MCP directly.
 */
import type { McpToolDescriptor, McpToolName } from './IMcpClient.js';

export type LlmRole = 'system' | 'user' | 'assistant' | 'tool';

export interface LlmMessage {
  readonly role: LlmRole;
  readonly content: string;
  /** Set on role='tool' messages: which call this result answers. */
  readonly toolCallId?: string;
  /** Set on role='assistant' messages that requested tools. */
  readonly toolCalls?: readonly LlmToolCall[];
}

export interface LlmToolCall {
  readonly id: string;
  readonly tool: McpToolName;
  /** Untrusted: produced by the model. Must pass the tool-argument guard before execution. */
  readonly arguments: unknown;
}

// ---- Final structured response ----

export type TableCell = string | number | boolean | null;

export interface TableData {
  readonly columns: readonly { readonly key: string; readonly label: string }[];
  readonly rows: readonly Readonly<Record<string, TableCell>>[];
}

export type ChartType = 'bar' | 'line' | 'pie' | 'area' | 'scatter';

export interface ChartConfig {
  readonly type: ChartType;
  readonly title: string;
  /** Column in tableData used for the x axis / categories. */
  readonly xKey: string;
  /** Columns in tableData plotted as series. */
  readonly yKeys: readonly string[];
}

export interface ExecutionTraceStep {
  readonly step: number;
  readonly tool: McpToolName;
  readonly status: 'success' | 'error' | 'timeout' | 'denied';
  readonly durationMs: number;
  /** Short, PII-free description of what was asked (no raw arguments). */
  readonly summary: string;
}

export interface StructuredAnalyticsResponse {
  readonly summary: string;
  readonly tableData: TableData | null;
  readonly chartConfig: ChartConfig | null;
  readonly executionTrace: readonly ExecutionTraceStep[];
}

// ---- Routing ----

export interface LlmStepRequest {
  readonly messages: readonly LlmMessage[];
  /** Only the tools the caller's role may use; the model cannot see the others. */
  readonly tools: readonly McpToolDescriptor[];
  readonly traceId: string;
  readonly signal: AbortSignal;
}

export type LlmStepResult =
  | { readonly type: 'tool_calls'; readonly calls: readonly LlmToolCall[] }
  | { readonly type: 'final'; readonly response: StructuredAnalyticsResponse };

export interface LlmUsage {
  readonly promptTokens: number;
  readonly completionTokens: number;
}

export interface ILLMService {
  readonly provider: 'openai' | 'gemini' | 'groq';
  nextStep(request: LlmStepRequest): Promise<{ readonly result: LlmStepResult; readonly usage: LlmUsage }>;
}
