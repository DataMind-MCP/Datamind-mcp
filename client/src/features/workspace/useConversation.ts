import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, isApiError } from '../../api/errors';
import { queryKeys } from '../../api/queries';
import type { SessionSummary } from '../../api/schemas/sessions';
import type { FinalResponse, ProgressFrame, ToolFrame } from '../../api/schemas/stream';
import { streamAnalyticsQuery } from '../../api/sse';
import { useServices } from '../../app/ServicesProvider';

export type TurnStatus = 'streaming' | 'completed' | 'failed' | 'cancelled';

/** One question and its answer, built only from validated stream frames. */
export interface Turn {
  readonly id: number;
  readonly prompt: string;
  readonly status: TurnStatus;
  /** `progress` frames in arrival order. */
  readonly stages: readonly ProgressFrame[];
  /** `tool` frames in arrival order (one per finished tool call). */
  readonly tools: readonly ToolFrame[];
  readonly result: FinalResponse | null;
  readonly error: ApiError | null;
  /** Wall-clock start (ms since epoch), used to find the Host session afterwards. */
  readonly startedAt: number;
  /** Time from sending the question to the terminal frame, measured in this browser. */
  readonly elapsedMs: number | null;
  /** The Host session of this question, once found in the session list (exact title match). */
  readonly sessionId: string | null;
  /** The source selected when the question was sent (the Host labels the answer itself). */
  readonly source: WorkspaceSource;
}

/** The workspace's source selection: the internal dataset or one external source. */
export interface WorkspaceSource {
  readonly id: string;
  readonly label: string;
}

export const INTERNAL_SOURCE: WorkspaceSource = {
  id: 'internal',
  label: 'DataMind internal dataset',
};

/** The Host stores the masked question, collapsed and cut to 255 characters (`toSessionTitle`). */
export const sessionTitleOf = (prompt: string) => prompt.replace(/\s+/g, ' ').trim().slice(0, 255);

/** Placeholders the Host's question masking writes, e.g. `[CARD ****2679]` or `[EMAIL]`. */
const PLACEHOLDER = /\[[A-Z][A-Z_ ]{0,20}[^\]]{0,24}\]/g;
const MAX_SESSION_TITLE = 255;

/**
 * True when a stored session title is this prompt: equal, or equal apart from
 * the masked placeholders (each stands for some text of the prompt). Literal
 * pieces must appear in order; a title cut at 255 characters only has to match
 * the start of the prompt. No regular expression is built from Host text.
 */
export function titleMatches(title: string, prompt: string): boolean {
  const text = sessionTitleOf(prompt);
  if (title === text) return true;
  const pieces = title.split(PLACEHOLDER);
  if (pieces.length === 1 || pieces.length > 6) return false;
  const cut = title.length >= MAX_SESSION_TITLE;
  const first = pieces[0] ?? '';
  const last = pieces.at(-1) ?? '';
  if (!text.startsWith(first)) return false;
  let at = first.length;
  for (const piece of pieces.slice(1, -1)) {
    // Each placeholder replaced at least one character.
    const found = text.indexOf(piece, at + 1);
    if (found < 0) return false;
    at = found + piece.length;
  }
  if (cut) return true;
  return text.length - last.length > at && text.endsWith(last);
}

/** A session belongs to a turn when its title is the (masked) prompt and it started around the same time. */
export function findSession(
  sessions: readonly SessionSummary[],
  turn: Pick<Turn, 'prompt' | 'startedAt'>,
  taken: ReadonlySet<string>,
): string | null {
  // Generous window for clock differences between this browser and the Host.
  const from = turn.startedAt - 5 * 60_000;
  const to = turn.startedAt + 5 * 60_000;
  const match = sessions
    .filter((s) => !taken.has(s.id) && titleMatches(s.question, turn.prompt))
    .filter((s) => {
      const at = Date.parse(s.createdAt);
      return at >= from && at <= to;
    })
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  return match?.id ?? null;
}

/**
 * The workspace conversation: one question at a time over the Stage 3 stream
 * reader (`streamAnalyticsQuery`: same-origin POST, Bearer token, one shared
 * refresh, strict frame validation). State lives in this component only and is
 * gone after sign-out; answers are not stored by the Host. After each run the
 * session list is refreshed and the turn is linked to its Host session when
 * the title matches exactly (the stream does not carry the session id).
 */
export function useConversation() {
  const { client, session, api, queryClient } = useServices();
  const [turns, setTurns] = useState<readonly Turn[]>([]);
  const controller = useRef<AbortController | null>(null);
  const nextId = useRef(1);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Leaving the page stops the run on the Host (it records the session as aborted).
      controller.current?.abort();
    };
  }, []);

  const update = useCallback((id: number, change: (turn: Turn) => Turn) => {
    if (!mounted.current) return;
    setTurns((all) => all.map((turn) => (turn.id === id ? change(turn) : turn)));
  }, []);

  const linkSession = useCallback(
    async (id: number, turn: Pick<Turn, 'prompt' | 'startedAt'>) => {
      await queryClient.invalidateQueries({ queryKey: ['dm', 'sessions'] });
      try {
        const list = await queryClient.query({
          queryKey: queryKeys.sessions({ limit: 20 }),
          queryFn: ({ signal }) => api.sessions({ limit: 20 }, signal),
        });
        setTurns((all) => {
          const taken = new Set(all.flatMap((t) => (t.sessionId ? [t.sessionId] : [])));
          const sessionId = findSession(list.items, turn, taken);
          return sessionId ? all.map((t) => (t.id === id ? { ...t, sessionId } : t)) : all;
        });
      } catch {
        // The answer is still shown; only the trace link is missing.
      }
    },
    [api, queryClient],
  );

  const ask = useCallback(
    async (prompt: string, source: WorkspaceSource = INTERNAL_SOURCE) => {
      const text = prompt.trim();
      if (!text || controller.current) return;
      const id = nextId.current++;
      const startedAt = Date.now();
      const started = performance.now();
      const abort = new AbortController();
      controller.current = abort;
      setTurns((all) => [
        ...all,
        {
          id,
          prompt: text,
          status: 'streaming',
          stages: [],
          tools: [],
          result: null,
          error: null,
          startedAt,
          elapsedMs: null,
          sessionId: null,
          source,
        },
      ]);
      const elapsed = () => Math.round(performance.now() - started);
      try {
        const result = await streamAnalyticsQuery(
          client,
          session,
          // The selection travels only as dataSourceId; the Host authorises it per question.
          source.id === 'internal' ? { prompt: text } : { prompt: text, dataSourceId: source.id },
          {
            signal: abort.signal,
            onFrame: (frame) => {
              update(id, (turn) =>
                frame.event === 'progress'
                  ? { ...turn, stages: [...turn.stages, frame.data] }
                  : { ...turn, tools: [...turn.tools, frame.data] },
              );
            },
          },
        );
        update(id, (turn) => ({ ...turn, status: 'completed', result, elapsedMs: elapsed() }));
      } catch (error) {
        const apiError = isApiError(error)
          ? error
          : new ApiError({ kind: 'invalid_response', code: 'UNEXPECTED' });
        const status: TurnStatus = apiError.kind === 'aborted' ? 'cancelled' : 'failed';
        update(id, (turn) => ({ ...turn, status, error: apiError, elapsedMs: elapsed() }));
      } finally {
        if (controller.current === abort) controller.current = null;
      }
      if (mounted.current) await linkSession(id, { prompt: text, startedAt });
    },
    [client, session, update, linkSession],
  );

  const cancel = useCallback(() => {
    controller.current?.abort();
  }, []);

  const clear = useCallback(() => {
    if (controller.current) return;
    setTurns([]);
  }, []);

  const streaming = turns.some((turn) => turn.status === 'streaming');
  return { turns, ask, cancel, clear, streaming };
}
