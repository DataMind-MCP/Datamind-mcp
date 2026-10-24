import type { IMcpAuditRepository, McpToolExecutionLog } from '../domain/interfaces/IMcpAuditRepository.js';
import { maskPII } from '../infrastructure/security/security.utils.js';
import type { PrismaClient } from './prisma.service.js';

/** Column limits from schema.prisma. */
const TOOL_NAME_MAX = 100;
const TRACE_ID_MAX = 64;
/** Bound row size: error text can include whole upstream responses. */
const ERROR_MESSAGE_MAX = 2_000;
/** Serialized parameters above this are replaced by a marker instead of bloating the table. */
const PARAMETERS_MAX_BYTES = 16_384;
const INT4_MAX = 2_147_483_647;

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/**
 * Mask PII, then round-trip through JSON so only plain JSON reaches Postgres
 * (drops undefined/functions, converts Dates to ISO strings).
 */
export function toAuditParameters(parameters: unknown): JsonValue {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(maskPII(parameters ?? {}));
  } catch {
    return { _unserializable: true };
  }
  if (serialized === undefined) return {};
  if (Buffer.byteLength(serialized, 'utf8') > PARAMETERS_MAX_BYTES) {
    return { _truncated: true, originalBytes: Buffer.byteLength(serialized, 'utf8') };
  }
  return JSON.parse(serialized) as JsonValue;
}

const truncate = (value: string, max: number): string => (value.length > max ? `${value.slice(0, max - 1)}…` : value);

export class PrismaMcpAuditRepository implements IMcpAuditRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async logExecution(data: McpToolExecutionLog): Promise<void> {
    const duration = Number.isFinite(data.executionDurationMs)
      ? Math.min(INT4_MAX, Math.max(0, Math.round(data.executionDurationMs)))
      : 0;

    await this.prisma.mcpToolAuditLog.create({
      data: {
        userId: data.userId,
        toolName: truncate(data.toolName, TOOL_NAME_MAX),
        parameters: toAuditParameters(data.parameters) as never,
        executionDurationMs: duration,
        isSuccess: data.isSuccess,
        errorMessage:
          data.errorMessage === undefined ? null : truncate(String(maskPII(data.errorMessage)), ERROR_MESSAGE_MAX),
        traceId: truncate(data.traceId, TRACE_ID_MAX),
      },
    });
  }
}
