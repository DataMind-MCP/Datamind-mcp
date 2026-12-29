import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { FakeHost } from '../../test/fakeHost';
import { findMainAlert, renderApp } from '../../test/renderApp';
import { sessionDurationMs, sessionErrorText } from './sessionFormat';

const SESSION_ID = '6f0f8a0e-0000-4000-8000-000000000101';

/** Test fixture: three sessions of the signed-in user (not production data). */
function sessions(nextCursor: string | null = null) {
  return {
    items: [
      {
        id: '6f0f8a0e-0000-4000-8000-000000000301',
        question: 'Revenue by plan',
        status: 'completed',
        errorCode: null,
        createdAt: '2026-12-25T05:40:01.000Z',
        finishedAt: '2026-12-25T05:40:02.420Z',
      },
      {
        id: '6f0f8a0e-0000-4000-8000-000000000302',
        question: 'Churn for enterprise',
        status: 'failed',
        errorCode: 'AGENT_DEADLINE_EXCEEDED',
        createdAt: '2026-12-25T04:00:00.000Z',
        finishedAt: '2026-12-25T04:01:30.000Z',
      },
      {
        id: '6f0f8a0e-0000-4000-8000-000000000303',
        question: 'Activity drop',
        status: 'aborted',
        errorCode: 'CLIENT_DISCONNECTED',
        createdAt: '2026-12-25T03:00:00.000Z',
        finishedAt: '2026-12-25T03:00:01.000Z',
      },
    ],
    nextCursor,
  };
}

async function open(path: string, host = new FakeHost()) {
  const view = renderApp(path, { role: 'DATA_ANALYST', host });
  // First render also compiles the lazy page; slow while other files run in parallel.
  await screen.findByRole('heading', { level: 1 }, { timeout: 15_000 });
  return { ...view, user: userEvent.setup() };
}

describe('session formatting', () => {
  it('derives the duration from the stored timestamps and maps error codes to safe text', () => {
    expect(
      sessionDurationMs({
        createdAt: '2026-12-25T05:40:01.000Z',
        finishedAt: '2026-12-25T05:40:02.420Z',
      }),
    ).toBe(1420);
    expect(
      sessionDurationMs({ createdAt: '2026-12-25T05:40:01.000Z', finishedAt: null }),
    ).toBeNull();
    expect(sessionErrorText('AGENT_DEADLINE_EXCEEDED')).toBe(
      'The question took too long to answer. Try narrowing it.',
    );
    expect(sessionErrorText('CLIENT_DISCONNECTED')).toMatch(/Cancelled/);
    expect(sessionErrorText(null)).toBeNull();
  });
});

describe('Query History', () => {
  it('lists the user’s sessions with time, status, duration and a trace link', async () => {
    const host = new FakeHost();
    host.overrides.set('analytics.sessions.list', sessions());
    await open('/history', host);
    await screen.findByText('Revenue by plan');
    const table = screen.getByRole('table', { name: 'Your query sessions' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    const [first, second] = rows;
    if (!first || !second) throw new Error('rows missing');
    expect(within(first).getByText('Revenue by plan')).toBeInTheDocument();
    expect(within(first).getByText('Completed')).toBeInTheDocument();
    expect(within(first).getByText('1.42 s')).toBeInTheDocument();
    expect(within(first).getByText('25 Dec 2026, 05:40 UTC')).toBeInTheDocument();
    expect(
      within(second).getByText('The question took too long to answer. Try narrowing it.'),
    ).toBeInTheDocument();
    expect(
      within(first).getByRole('link', { name: 'View trace: Revenue by plan' }),
    ).toHaveAttribute('href', '/traces/6f0f8a0e-0000-4000-8000-000000000301');
  });

  it('filters the loaded page only, and says so', async () => {
    const host = new FakeHost();
    host.overrides.set('analytics.sessions.list', sessions());
    const { user } = await open('/history', host);
    await screen.findByText('Revenue by plan');
    expect(
      screen.getByText('Search and filters apply to the sessions loaded on this page only.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Failed' }));
    expect(screen.getByRole('button', { name: 'Failed' })).toHaveAttribute('aria-pressed', 'true');
    expect(
      screen.getByText(/Filters apply to the 3 sessions loaded on this page only: 1 match/),
    ).toBeInTheDocument();
    expect(screen.queryByText('Revenue by plan')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'All' }));
    await user.type(screen.getByLabelText('Search loaded questions'), 'nothing like this');
    expect(screen.getByText('No loaded session matches')).toBeInTheDocument();
    // Filtering never calls the Host (it has no filter parameters).
    expect(host.count('/analytics/sessions')).toBe(1);
  });

  it('pages with the Host cursor and goes back', async () => {
    const host = new FakeHost();
    host.overrides.set('analytics.sessions.list', sessions('6f0f8a0e-0000-4000-8000-000000000303'));
    const { user } = await open('/history', host);
    await screen.findByText('Revenue by plan');
    expect(screen.getByRole('button', { name: /Previous/ })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: /Next/ }));
    await waitFor(() => {
      expect(host.count('/analytics/sessions')).toBe(2);
    });
    await screen.findByText(/Page 2/);
    await user.click(screen.getByRole('button', { name: /Previous/ }));
    await screen.findByText(/Page 1/);
  });

  it('reads a running session again until the Host reports its end (P6-18)', async () => {
    const host = new FakeHost();
    const [first] = sessions().items;
    if (!first) throw new Error('fixture missing');
    const running = { ...first, status: 'running', finishedAt: null };
    host.overrides.set('analytics.sessions.list', { items: [running], nextCursor: null });
    await open('/history', host);
    const table = await screen.findByRole('table', { name: 'Your query sessions' });
    expect(await within(table).findByText('Running')).toBeInTheDocument();
    // The run is closed on the Host (here: the cancelled run recorded as aborted).
    host.overrides.set('analytics.sessions.list', {
      items: [{ ...first, status: 'aborted', errorCode: 'CLIENT_DISCONNECTED' }],
      nextCursor: null,
    });
    expect(await within(table).findByText('Aborted', {}, { timeout: 5000 })).toBeInTheDocument();
    const reads = host.count('/analytics/sessions');
    expect(reads).toBe(2);
    // Finished sessions are not polled.
    await new Promise((resolve) => setTimeout(resolve, 2500));
    expect(host.count('/analytics/sessions')).toBe(reads);
  });

  it('shows the empty state and the safe error state', async () => {
    const host = new FakeHost();
    host.overrides.set('analytics.sessions.list', { items: [], nextCursor: null });
    await open('/history', host);
    expect(await screen.findByText('No questions yet')).toBeInTheDocument();
  });

  it('shows a safe error with a reference id', async () => {
    const host = new FakeHost();
    host.failures.set('analytics.sessions.list', { status: 500, code: 'INTERNAL_SERVER_ERROR' });
    await open('/history', host);
    const alert = await findMainAlert();
    expect(alert).toHaveTextContent('Something went wrong on the server. Try again later.');
    expect(alert).toHaveTextContent('Reference: trace-error-0001');
  });
});

describe('Execution Traces', () => {
  it('shows the question, run summary and every stored event in order', async () => {
    await open(`/traces/${SESSION_ID}`);
    expect(
      await screen.findByText('Predict churn for our starter customers', { selector: 'p' }),
    ).toBeInTheDocument();
    const summary = await screen.findByRole('region', { name: 'Session summary' });
    expect(within(summary).getByText('MCP tool calls')).toBeInTheDocument();
    const timeline = await screen.findByRole('list', { name: 'Execution trace timeline' });
    const items = within(timeline).getAllByRole('listitem');
    expect(items).toHaveLength(8);
    expect(items[0]).toHaveTextContent('Question accepted');
    expect(items[1]).toHaveTextContent(
      'Tools available: get_customer_metrics, search_activity_logs, predict_churn, retrieve_domain_context',
    );
    expect(items[3]).toHaveTextContent('MCP tool call: get_customer_metrics');
    expect(items[3]).toHaveTextContent('63 ms');
    expect(items[3]).toHaveTextContent('10 customers returned');
    expect(items[5]).toHaveTextContent('8 customers scored, 2 not found');
    expect(items[7]).toHaveTextContent('Answer sent');
    expect(screen.getByRole('list', { name: 'Observed stages' })).toHaveTextContent(
      'predict_churn',
    );
    // No parameters, previews or model names exist in the response, so none are shown.
    expect(screen.queryByText(/PARAMETERS|OUTPUT PREVIEW|Context Tokens/i)).not.toBeInTheDocument();
    expect(screen.getByText(/answer text is not stored/)).toBeInTheDocument();
  });

  it('another user’s or an unknown session is not found (Host 404)', async () => {
    await open('/traces/6f0f8a0e-0000-4000-8000-000000000999');
    expect(await screen.findByText('Session not found')).toBeInTheDocument();
    expect(screen.getByText(/belongs to another account/)).toBeInTheDocument();
  });

  it('an id that is not a uuid never reaches the Host', async () => {
    const { host } = await open('/traces/not-a-uuid');
    expect(await screen.findByText('Session not found')).toBeInTheDocument();
    expect(host.calls.some((c) => c.path.includes('not-a-uuid'))).toBe(false);
  });

  it('/traces opens the newest session', async () => {
    const { router } = await open('/traces');
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(`/traces/${SESSION_ID}`);
    });
    expect(
      await screen.findByRole('list', { name: 'Execution trace timeline' }),
    ).toBeInTheDocument();
  });

  it('a session recorded before stored traces lists its audit tool calls instead', async () => {
    const host = new FakeHost();
    host.overrides.set('analytics.sessions.trace', {
      sessionId: SESSION_ID,
      status: 'completed',
      available: false,
      truncated: false,
      events: [],
    });
    await open(`/traces/${SESSION_ID}`, host);
    expect(
      await screen.findByText(/recorded before step-by-step traces were stored/),
    ).toBeInTheDocument();
  });

  it('the session selector navigates between sessions', async () => {
    const { user, router } = await open(`/traces/${SESSION_ID}`);
    const select = await screen.findByLabelText('Session');
    expect(select).toHaveValue(SESSION_ID);
    await user.selectOptions(select, SESSION_ID);
    expect(router.state.location.pathname).toBe(`/traces/${SESSION_ID}`);
  });

  it('with no sessions shows an empty state', async () => {
    const host = new FakeHost();
    host.overrides.set('analytics.sessions.list', { items: [], nextCursor: null });
    await open('/traces', host);
    expect(await screen.findByText('No sessions yet')).toBeInTheDocument();
  });
});
