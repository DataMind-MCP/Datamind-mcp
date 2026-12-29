/**
 * Read-only analytics endpoints the dashboard needs before and after a query:
 * - capabilities: what this user may do and how this instance runs (demo/live);
 * - sessions: the caller's own question history (masked text only);
 * - session detail and stored trace (P6-06): owner only, whatever the role;
 *   another user's or an unknown session is 404, so existence never leaks.
 */
import { MCP_CONTRACT_VERSION } from '../../domain/analytics/analytics.schemas.js';
import type { LlmProviderName } from '../../domain/analytics/llmProviders.js';
import type { Principal } from '../../domain/entities/principal.js';
import { NotFoundError } from '../../domain/errors/AppError.js';
import type { DataSourceProvenance } from '../../domain/rest/dataSources.schemas.js';
import type { IMcpAuditReader } from '../../domain/interfaces/IMcpAuditRepository.js';
import type {
  IQuerySessionRepository,
  QuerySessionPage,
  QuerySessionRecord,
} from '../../domain/interfaces/IQuerySessionRepository.js';
import type { IQuerySessionTraceRepository, StoredTraceEvent } from '../../domain/interfaces/IQuerySessionTraceRepository.js';
import type { TraceStatus } from '../../domain/analytics/analytics.schemas.js';
import { allowedToolsFor, type McpToolName, type Role } from '../../domain/policies/rbac.policy.js';
import { MAX_PAGE_LIMIT, MAX_QUERY_WINDOW_DAYS } from '../validators/semantic.validator.js';

export type McpMode = 'demo' | 'live';

export interface AnalyticsInfoSettings {
  readonly mode: McpMode;
  /** Used when `llmStatus` is not wired (fixed provider). */
  readonly llmProvider: LlmProviderName;
  /**
   * The active provider (ActiveLlmResolver.status). When the active admin
   * configuration cannot be loaded it reports that provider with model null.
   */
  readonly llmStatus?: () => Promise<{ readonly provider: LlmProviderName; readonly model: string | null }>;
  readonly maxQuestionChars: number;
  readonly maxQuestionTokens: number;
  readonly maxAgentSteps: number;
  readonly streamTimeoutMs: number;
}

export interface AnalyticsCapabilities {
  readonly role: Role;
  readonly allowedTools: readonly McpToolName[];
  readonly mode: McpMode;
  /** true in demo mode: every answer is sample data and must be labelled as such. */
  readonly demoFallbackMode: boolean;
  readonly llmProvider: LlmProviderName;
  /** REST 1.1.0 (optional): the active model; null when the active provider is not available. */
  readonly llmModel?: string | null;
  readonly contractVersion: string;
  readonly limits: {
    readonly maxQuestionChars: number;
    readonly maxQuestionTokens: number;
    readonly maxAgentSteps: number;
    readonly streamTimeoutMs: number;
    readonly maxRows: number;
    readonly maxDateRangeDays: number;
  };
}

/** What the API returns per session: the masked question, never the raw text. */
export interface SessionSummary {
  readonly id: string;
  readonly question: string;
  readonly status: QuerySessionRecord['status'];
  readonly errorCode: string | null;
  readonly createdAt: string;
  readonly finishedAt: string | null;
  /** REST 1.2.0: the session's external source (null = internal). */
  readonly dataSource: DataSourceProvenance | null;
}

export interface SessionList {
  readonly items: readonly SessionSummary[];
  readonly nextCursor: string | null;
}

export const DEFAULT_SESSION_PAGE_SIZE = 20;

export interface SessionDetail extends SessionSummary {
  /** finishedAt - createdAt; null while the session is running. */
  readonly durationMs: number | null;
  readonly toolCalls: readonly {
    readonly tool: string;
    readonly status: TraceStatus;
    readonly durationMs: number;
    readonly at: string;
  }[];
}

export type SessionTraceEvent =
  | { readonly seq: number; readonly at: string; readonly type: 'progress'; readonly stage: string; readonly step?: number; readonly tools?: readonly string[] }
  | {
      readonly seq: number;
      readonly at: string;
      readonly type: 'tool';
      readonly step: number;
      readonly tool: string;
      readonly status: TraceStatus;
      readonly durationMs: number;
      readonly summary: string;
    }
  | { readonly seq: number; readonly at: string; readonly type: 'completed' }
  | { readonly seq: number; readonly at: string; readonly type: 'error'; readonly status: number; readonly code: string };

export interface SessionTrace {
  readonly sessionId: string;
  readonly status: QuerySessionRecord['status'];
  /** false for sessions recorded before the trace existed (no stored events). */
  readonly available: boolean;
  readonly truncated: boolean;
  readonly events: readonly SessionTraceEvent[];
}

/** Read side for the session detail and trace; absent in tests that do not need it. */
export interface SessionHistoryReaders {
  readonly audit: IMcpAuditReader;
  readonly traces: IQuerySessionTraceRepository;
}

const toTraceEvent = (event: StoredTraceEvent): SessionTraceEvent => ({ ...event, at: event.at.toISOString() });

/** Label of a session whose external source was removed later. */
export const REMOVED_SOURCE_LABEL = 'Removed data source';

const toSummary = (session: QuerySessionRecord, names: ReadonlyMap<string, string>): SessionSummary => {
  const source = session.dataSource;
  return {
    id: session.id,
    question: session.title,
    status: session.status,
    errorCode: session.errorCode,
    createdAt: session.createdAt.toISOString(),
    finishedAt: session.finishedAt?.toISOString() ?? null,
    // D8: provenance stored on the session at run start (null = internal stores).
    dataSource: source
      ? {
          id: source.id,
          label: names.get(source.id) ?? REMOVED_SOURCE_LABEL,
          kind: 'external',
          connectionVersion: source.connectionVersion,
          mappingVersion: source.mappingVersion,
          asOf: source.asOf.toISOString(),
        }
      : null,
  };
};

/** Name of a source by id (deleted or unknown: null). */
export type SourceNameReader = (sourceId: string) => Promise<string | null>;

export class AnalyticsInfoService {
  constructor(
    private readonly settings: AnalyticsInfoSettings,
    private readonly sessions: IQuerySessionRepository,
    private readonly history?: SessionHistoryReaders,
    private readonly sourceName?: SourceNameReader,
  ) {}

  private async names(sessions: readonly QuerySessionRecord[]): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    if (!this.sourceName) return names;
    const ids = new Set(sessions.flatMap((s) => (s.dataSource ? [s.dataSource.id] : [])));
    for (const id of ids) {
      const name = await this.sourceName(id);
      if (name) names.set(id, name);
    }
    return names;
  }

  async capabilities(principal: Principal): Promise<AnalyticsCapabilities> {
    const { settings } = this;
    const llm = settings.llmStatus ? await settings.llmStatus() : undefined;
    return {
      role: principal.role,
      allowedTools: allowedToolsFor(principal.role),
      mode: settings.mode,
      demoFallbackMode: settings.mode === 'demo',
      llmProvider: llm?.provider ?? settings.llmProvider,
      ...(llm ? { llmModel: llm.model } : {}),
      contractVersion: MCP_CONTRACT_VERSION,
      limits: {
        maxQuestionChars: settings.maxQuestionChars,
        maxQuestionTokens: settings.maxQuestionTokens,
        maxAgentSteps: settings.maxAgentSteps,
        streamTimeoutMs: settings.streamTimeoutMs,
        maxRows: MAX_PAGE_LIMIT,
        maxDateRangeDays: MAX_QUERY_WINDOW_DAYS,
      },
    };
  }

  /** Always the caller's own sessions, whatever the role. */
  async listSessions(principal: Principal, page: { readonly limit?: number; readonly cursor?: string }): Promise<SessionList> {
    const result: QuerySessionPage = await this.sessions.listForUser(principal.userId, {
      limit: page.limit ?? DEFAULT_SESSION_PAGE_SIZE,
      ...(page.cursor ? { cursor: page.cursor } : {}),
    });
    const names = await this.names(result.items);
    return { items: result.items.map((session) => toSummary(session, names)), nextCursor: result.nextCursor ?? null };
  }

  /** The caller's own session with its audited tool calls (never their parameters). */
  async getSession(principal: Principal, sessionId: string): Promise<SessionDetail> {
    const session = await this.ownSession(principal, sessionId);
    const calls = this.history ? await this.history.audit.listForSession(session.id) : [];
    return {
      ...toSummary(session, await this.names([session])),
      durationMs: session.finishedAt ? Math.max(0, session.finishedAt.getTime() - session.createdAt.getTime()) : null,
      toolCalls: calls.map((call) => ({ ...call, durationMs: Math.round(call.durationMs), at: call.at.toISOString() })),
    };
  }

  /** The caller's own stored trace; `available: false` for sessions recorded before P6-06. */
  async getTrace(principal: Principal, sessionId: string): Promise<SessionTrace> {
    const session = await this.ownSession(principal, sessionId);
    const stored = this.history ? await this.history.traces.listForSession(session.id) : { events: [], truncated: false };
    return {
      sessionId: session.id,
      status: session.status,
      available: stored.events.length > 0,
      truncated: stored.truncated,
      events: stored.events.map(toTraceEvent),
    };
  }

  private async ownSession(principal: Principal, sessionId: string): Promise<QuerySessionRecord> {
    const session = await this.sessions.findForUser(sessionId, principal.userId);
    if (!session) throw new NotFoundError('Session not found');
    return session;
  }
}
