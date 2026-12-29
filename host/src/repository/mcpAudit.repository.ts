import type { TraceStatus } from '../domain/analytics/analytics.schemas.js';
import {
  MAX_SESSION_TOOL_CALLS,
  type IMcpAuditReader,
  type IMcpAuditRepository,
  type McpToolExecutionLog,
  type SessionToolCall,
} from '../domain/interfaces/IMcpAuditRepository.js';
import { maskPII } from '../infrastructure/security/security.utils.js';
import type { McpCallStatus } from './generated/prisma/enums.js';
import type { PrismaClient } from './prisma.service.js';

/** Column limits from schema.prisma. */
const TOOL_NAME_MAX = 100;
const TRACE_ID_MAX = 64;
/** Bound row size: error text can include whole upstream responses. */
const ERROR_MESSAGE_MAX = 2_000;
/** Serialized parameters above this are replaced by a marker instead of bloating the table. */
const PARAMETERS_MAX_BYTES = 16_384;
const INT4_MAX = 2_147_483_647;

const STATUS_TO_DB: Readonly<Record<TraceStatus, McpCallStatus>> = {
  success: 'SUCCESS',
  error: 'ERROR',
  timeout: 'TIMEOUT',
  denied: 'DENIED',
  invalid: 'INVALID',
};

const STATUS_FROM_DB: Readonly<Record<McpCallStatus, TraceStatus>> = {
  SUCCESS: 'success',
  ERROR: 'error',
  TIMEOUT: 'timeout',
  DENIED: 'denied',
  INVALID: 'invalid',
};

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

export class PrismaMcpAuditRepository implements IMcpAuditRepository, IMcpAuditReader {
  constructor(private readonly prisma: PrismaClient) {}

  async logExecution(data: McpToolExecutionLog): Promise<void> {
    const duration = Number.isFinite(data.executionDurationMs)
      ? Math.min(INT4_MAX, Math.max(0, Math.round(data.executionDurationMs)))
      : 0;
    const status = data.status ?? (data.isSuccess ? 'success' : 'error');

    await this.prisma.mcpToolAuditLog.create({
      data: {
        userId: data.userId,
        toolName: truncate(data.toolName, TOOL_NAME_MAX),
        parameters: toAuditParameters(data.parameters) as never,
        executionDurationMs: duration,
        isSuccess: status === 'success',
        status: STATUS_TO_DB[status],
        errorMessage:
          data.errorMessage === undefined ? null : truncate(String(maskPII(data.errorMessage)), ERROR_MESSAGE_MAX),
        traceId: truncate(data.traceId, TRACE_ID_MAX),
        ...(data.sessionId === undefined ? {} : { sessionId: data.sessionId }),
      },
    });
  }

  async listForSession(sessionId: string): Promise<readonly SessionToolCall[]> {
    const rows = await this.prisma.mcpToolAuditLog.findMany({
      where: { sessionId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: MAX_SESSION_TOOL_CALLS,
      // Never the parameters or the error text.
      select: { toolName: true, status: true, executionDurationMs: true, createdAt: true },
    });
    return rows.map((row) => ({
      tool: row.toolName,
      status: STATUS_FROM_DB[row.status],
      durationMs: Math.max(0, row.executionDurationMs),
      at: row.createdAt,
    }));
  }
}
