/**
 * Durable admin audit trail (table admin_audit_events,
 * docs/architecture/AI_PROVIDER_MANAGEMENT.md section 4).
 *
 * Only ids, a fixed action, the provider id, the outcome, a fixed code and the
 * trace id. Never a request body, key, ciphertext, email or model output.
 */
import type { ManagedLlmProviderName } from '../analytics/llmProviders.js';

export const ADMIN_AUDIT_ACTIONS = [
  'llm_provider.configured',
  'llm_provider.key_replaced',
  'llm_provider.model_changed',
  'llm_provider.tested',
  'llm_provider.inference_tested',
  'llm_provider.activated',
  'llm_provider.disabled',
  'llm_provider.enabled',
  'llm_provider.removed',
  // External Data Sources Extension (decision record section 5.2).
  'data_source.created',
  'data_source.connection_version_created',
  'data_source.tested',
  'data_source.discovered',
  'data_source.previewed',
  'data_source.mapping_version_created',
  'data_source.mapping_validated',
  'data_source.mapping_tested',
  'data_source.activated',
  'data_source.disabled',
  'data_source.enabled',
  'data_source.removed',
  'data_source.grants_changed',
  'data_source.ai_processing_changed',
  'data_source.selection_refused',
] as const;
export type AdminAuditAction = (typeof ADMIN_AUDIT_ACTIONS)[number];

export const ADMIN_AUDIT_TARGET_TYPES = ['llm_provider', 'data_source'] as const;
export type AdminAuditTargetType = (typeof ADMIN_AUDIT_TARGET_TYPES)[number];

export const ADMIN_AUDIT_OUTCOMES = ['success', 'refused', 'failed'] as const;
export type AdminAuditOutcome = (typeof ADMIN_AUDIT_OUTCOMES)[number];

/** A fixed status value or error code (e.g. ok, auth_failed, PROVIDER_ACTIVE); never free text. */
export const ADMIN_AUDIT_CODE_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

export interface AdminAuditEventInput {
  /** null when the actor is unknown (e.g. a script). */
  readonly actorId: string | null;
  readonly action: AdminAuditAction;
  readonly targetType: AdminAuditTargetType;
  /** The configuration id. */
  readonly targetId?: string | null;
  readonly provider?: ManagedLlmProviderName | null;
  readonly outcome: AdminAuditOutcome;
  readonly code?: string | null;
  readonly traceId: string;
}

/** An audit event outside the fixed sets. The message names the field only. */
export class AdminAuditValidationError extends Error {
  constructor(readonly field: string) {
    super(`Invalid admin audit event field: ${field}`);
    this.name = 'AdminAuditValidationError';
  }
}

export interface IAdminAuditRepository {
  record(event: AdminAuditEventInput): Promise<void>;
}
