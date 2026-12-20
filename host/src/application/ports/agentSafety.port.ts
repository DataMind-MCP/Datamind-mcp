import type { McpToolName } from '../../domain/policies/rbac.policy.js';

/**
 * Validates LLM-written tool arguments (injection scan + strict contract
 * schema). Returns the parsed copy; throws InvalidToolArgumentsError or
 * InjectionDetectedError. Implemented by infrastructure/security/injection-guard.
 */
export type ToolArgumentGuard = (tool: McpToolName, args: unknown) => unknown;

/** The user's question as it may be sent to the LLM, with a Host-only way back. */
export interface ProtectedQuestion {
  /** Cards/SSNs/credentials masked; emails/phones replaced by placeholders like [EMAIL_1]. */
  readonly text: string;
  readonly placeholders: number;
  /** Restore placeholders in tool arguments and in the final summary (Host only). */
  restore<T>(value: T): T;
}

/** PII handling applied before data leaves the host for the LLM provider (R9). */
export interface PrivacyFilter {
  protectQuestion(text: string): ProtectedQuestion;
  /** Tool results sent to the model. */
  maskData(value: unknown): unknown;
}
