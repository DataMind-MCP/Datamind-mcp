import type { McpToolName } from '../../domain/policies/rbac.policy.js';

/**
 * Validates LLM-written tool arguments (injection scan + strict contract
 * schema). Returns the parsed copy; throws InvalidToolArgumentsError or
 * InjectionDetectedError. Implemented by infrastructure/security/injection-guard.
 */
export type ToolArgumentGuard = (tool: McpToolName, args: unknown) => unknown;

/** PII masking applied before data leaves the host for the LLM provider. */
export interface PrivacyFilter {
  /** R9: the user's question (cards, SSNs, emails, phones, credentials). */
  maskQuestion(text: string): string;
  /** Tool results sent to the model. */
  maskData(value: unknown): unknown;
}
