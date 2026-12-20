/**
 * Read-only analytics endpoints the dashboard needs before and after a query:
 * - capabilities: what this user may do and how this instance runs (demo/live);
 * - sessions: the caller's own question history (masked text only).
 */
import { MCP_CONTRACT_VERSION } from '../../domain/analytics/analytics.schemas.js';
import type { LlmProviderName } from '../../domain/analytics/llmProviders.js';
import type { Principal } from '../../domain/entities/principal.js';
import type {
  IQuerySessionRepository,
  QuerySessionPage,
  QuerySessionRecord,
} from '../../domain/interfaces/IQuerySessionRepository.js';
import { allowedToolsFor, type McpToolName, type Role } from '../../domain/policies/rbac.policy.js';
import { MAX_PAGE_LIMIT, MAX_QUERY_WINDOW_DAYS } from '../validators/semantic.validator.js';

export type McpMode = 'demo' | 'live';

export interface AnalyticsInfoSettings {
  readonly mode: McpMode;
  readonly llmProvider: LlmProviderName;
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
}

export interface SessionList {
  readonly items: readonly SessionSummary[];
  readonly nextCursor: string | null;
}

export const DEFAULT_SESSION_PAGE_SIZE = 20;

const toSummary = (session: QuerySessionRecord): SessionSummary => ({
  id: session.id,
  question: session.title,
  status: session.status,
  errorCode: session.errorCode,
  createdAt: session.createdAt.toISOString(),
  finishedAt: session.finishedAt?.toISOString() ?? null,
});

export class AnalyticsInfoService {
  constructor(
    private readonly settings: AnalyticsInfoSettings,
    private readonly sessions: IQuerySessionRepository,
  ) {}

  capabilities(principal: Principal): AnalyticsCapabilities {
    const { settings } = this;
    return {
      role: principal.role,
      allowedTools: allowedToolsFor(principal.role),
      mode: settings.mode,
      demoFallbackMode: settings.mode === 'demo',
      llmProvider: settings.llmProvider,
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
    return { items: result.items.map(toSummary), nextCursor: result.nextCursor ?? null };
  }
}