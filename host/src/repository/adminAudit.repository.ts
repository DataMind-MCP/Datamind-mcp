import { MANAGED_LLM_PROVIDERS } from '../domain/analytics/llmProviders.js';
import {
  ADMIN_AUDIT_ACTIONS,
  ADMIN_AUDIT_CODE_PATTERN,
  ADMIN_AUDIT_OUTCOMES,
  ADMIN_AUDIT_TARGET_TYPES,
  AdminAuditValidationError,
  type AdminAuditEventInput,
  type IAdminAuditRepository,
} from '../domain/interfaces/IAdminAuditRepository.js';
import type { Prisma } from './generated/prisma/client.js';
import type { PrismaClient } from './prisma.service.js';

/** Column limits from schema.prisma. */
const TARGET_ID_MAX = 64;
const TRACE_ID_MAX = 64;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Ids and trace ids: no spaces or free text. */
const ID_RE = /^[\w.:-]+$/;

const oneOf = (values: readonly string[], value: unknown): boolean => typeof value === 'string' && values.includes(value);

/**
 * Validates an event against the fixed sets and returns the row to insert.
 * Throws AdminAuditValidationError (naming the field, never the value).
 */
export function toAdminAuditRow(event: AdminAuditEventInput): Prisma.AdminAuditEventUncheckedCreateInput {
  if (!oneOf(ADMIN_AUDIT_ACTIONS, event.action)) throw new AdminAuditValidationError('action');
  if (!oneOf(ADMIN_AUDIT_TARGET_TYPES, event.targetType)) throw new AdminAuditValidationError('targetType');
  if (!oneOf(ADMIN_AUDIT_OUTCOMES, event.outcome)) throw new AdminAuditValidationError('outcome');
  if (event.actorId !== null && !UUID_RE.test(event.actorId)) throw new AdminAuditValidationError('actorId');
  const targetId = event.targetId ?? null;
  if (targetId !== null && (targetId.length > TARGET_ID_MAX || !ID_RE.test(targetId))) throw new AdminAuditValidationError('targetId');
  const provider = event.provider ?? null;
  if (provider !== null && !oneOf(MANAGED_LLM_PROVIDERS, provider)) throw new AdminAuditValidationError('provider');
  const code = event.code ?? null;
  if (code !== null && !ADMIN_AUDIT_CODE_PATTERN.test(code)) throw new AdminAuditValidationError('code');
  // Correlation ids may be up to 128 characters (correlationId.middleware); the column keeps 64, like mcp_tool_audit_logs.
  const traceId = event.traceId.slice(0, TRACE_ID_MAX);
  if (traceId.length === 0 || !ID_RE.test(traceId)) throw new AdminAuditValidationError('traceId');
  return {
    actorId: event.actorId,
    action: event.action,
    targetType: event.targetType,
    targetId,
    provider,
    outcome: event.outcome,
    code,
    traceId,
  };
}

export class PrismaAdminAuditRepository implements IAdminAuditRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async record(event: AdminAuditEventInput): Promise<void> {
    await this.prisma.adminAuditEvent.create({ data: toAdminAuditRow(event) });
  }
}
