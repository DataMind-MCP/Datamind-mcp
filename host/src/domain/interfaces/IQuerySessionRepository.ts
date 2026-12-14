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
}

export interface QuerySessionOutcome {
  readonly status: TerminalQuerySessionStatus;
  /** Set for failed/aborted runs, e.g. AGENT_DEADLINE_EXCEEDED or CLIENT_DISCONNECTED. */
  readonly errorCode?: string;
}

export interface IQuerySessionRepository {
  /** Creates a 'running' session. Implementations mask the title and cut it to 255 characters. */
  start(input: { readonly userId: string; readonly title: string }): Promise<QuerySessionRecord>;
  /** Moves a running session to its terminal status. A session that already finished is left unchanged. */
  finish(id: string, outcome: QuerySessionOutcome): Promise<void>;
}
