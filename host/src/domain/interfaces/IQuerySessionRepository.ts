/** One analytics question and how its run ended. */
export const QUERY_SESSION_STATUSES = ['running', 'completed', 'failed', 'aborted'] as const;
export type QuerySessionStatus = (typeof QUERY_SESSION_STATUSES)[number];
export type TerminalQuerySessionStatus = Exclude<QuerySessionStatus, 'running'>;

export const MAX_SESSION_TITLE_CHARS = 255;

export interface QuerySessionRecord {
  readonly id: string;
  readonly userId: string;
  /** The masked question, at most 255 characters. */
  readonly title: string;
  readonly status: QuerySessionStatus;
  readonly errorCode: string | null;
  readonly createdAt: Date;
  readonly finishedAt: Date | null;
  /** External source provenance, set at insert and never changed (null = internal). */
  readonly dataSource?: SessionSourceSnapshot | null;
}

/** The run's source versions and as-of time (immutable on the row, EDS section 5.2). */
export interface SessionSourceSnapshot {
  readonly id: string;
  readonly connectionVersion: number;
  readonly mappingVersion: number;
  readonly asOf: Date;
}

export interface QuerySessionOutcome {
  readonly status: TerminalQuerySessionStatus;
  /** Set for failed/aborted runs, e.g. AGENT_DEADLINE_EXCEEDED or CLIENT_DISCONNECTED. */
  readonly errorCode?: string;
}

export const MAX_SESSION_PAGE_SIZE = 50;

export interface QuerySessionPage {
  /** Newest first. */
  readonly items: readonly QuerySessionRecord[];
  /** Pass back as `cursor` to get the next page; absent on the last page. */
  readonly nextCursor?: string;
}

export interface IQuerySessionRepository {
  /** One user's sessions, newest first. `cursor` is the id of the last item of the previous page. */
  listForUser(userId: string, page: { readonly limit: number; readonly cursor?: string }): Promise<QuerySessionPage>;
  /** Creates a 'running' session. Implementations mask the title and cut it to 255 characters. */
  start(input: {
    readonly userId: string;
    readonly title: string;
    readonly dataSource?: SessionSourceSnapshot;
  }): Promise<QuerySessionRecord>;
  /** Moves a running session to its terminal status. A session that already finished is left unchanged. */
  finish(id: string, outcome: QuerySessionOutcome): Promise<void>;
  /** The session when it exists and belongs to `userId`; otherwise null (no cross-user probing). */
  findForUser(id: string, userId: string): Promise<QuerySessionRecord | null>;
}
