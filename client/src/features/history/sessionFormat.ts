import type { SessionSummary } from '../../api/schemas/sessions';
import { userMessage } from '../../api/errors';

/** Run time from the stored timestamps (`finishedAt - createdAt`); null while running. */
export function sessionDurationMs(
  session: Pick<SessionSummary, 'createdAt' | 'finishedAt'>,
): number | null {
  if (!session.finishedAt) return null;
  const ms = Date.parse(session.finishedAt) - Date.parse(session.createdAt);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

/** Safe text for a stored session error code (the code itself is never a raw message). */
export function sessionErrorText(code: string | null): string | null {
  if (!code) return null;
  if (code === 'CLIENT_DISCONNECTED')
    return 'Cancelled or the connection was closed before the answer.';
  return userMessage(code);
}
