import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../api/errors';
import { finalResponseSchema } from '../../api/schemas/stream';
import { answerStream, FakeHost, FIXTURE_ANSWER, sseFrame } from '../../test/fakeHost';
import { findMainAlert, renderApp } from '../../test/renderApp';
import { answerChart, answerText, formatAnswerCell, splitUnverified } from './answer';
import { AnswerView } from './AnswerView';
import { findSession, sessionTitleOf, titleMatches } from './useConversation';

async function openWorkspace(
  host = new FakeHost(),
  role: 'ADMIN' | 'DATA_ANALYST' | 'VIEWER' = 'DATA_ANALYST',
) {
  const view = renderApp('/workspace', { role, host });
  // The first render of a file also compiles the lazy page module, which can
  // take more than 5 s while the other test files run in parallel.
  await screen.findByRole(
    'heading',
    { level: 1, name: 'AI Analytics Workspace' },
    { timeout: 15_000 },
  );
  return { ...view, user: userEvent.setup() };
}

async function ask(user: ReturnType<typeof userEvent.setup>, text: string) {
  await user.type(screen.getByLabelText('Your question'), text);
  await user.click(screen.getByRole('button', { name: /Ask DataMind/ }));
}

describe('answer metadata', () => {
  const answer = (meta: Record<string, unknown>) =>
    finalResponseSchema.parse({
      ...FIXTURE_ANSWER,
      tableData: null,
      chartConfig: null,
      meta: { demoFallbackMode: false, ...meta },
    });

  it('names the provider by its label and the model that answered', () => {
    const { unmount } = render(
      <AnswerView result={answer({ llmProvider: 'xai', modelId: 'grok-example-1' })} />,
    );
    expect(screen.getByText('xAI (Grok) · grok-example-1')).toBeInTheDocument();
    unmount();
    render(
      <AnswerView
        result={answer({ llmProvider: 'local-rule', modelId: 'baseline-keyword-router-v1' })}
      />,
    );
    expect(
      screen.getByText('Offline rule engine (not a language model) · baseline-keyword-router-v1'),
    ).toBeInTheDocument();
  });

  it('shows the label alone when the Host sent no model id', () => {
    render(<AnswerView result={answer({ llmProvider: 'anthropic' })} />);
    expect(screen.getByText('Anthropic (Claude)')).toBeInTheDocument();
  });
});

describe('answer adapters', () => {
  it('the fixture answer is a valid contract result', () => {
    expect(finalResponseSchema.safeParse(FIXTURE_ANSWER).success).toBe(true);
  });

  it('formats cells, masks email-like columns and keeps unverified markers', () => {
    expect(formatAnswerCell('monthlySpend', 1234.5)).toBe('1,234.5');
    expect(formatAnswerCell('active', true)).toBe('Yes');
    expect(formatAnswerCell('contactEmail', 'alex@example.com')).toBe('a***@example.com');
    expect(formatAnswerCell('x', null)).toBe('—');
    expect(splitUnverified('Total 229 [unverified] today')).toEqual([
      { text: 'Total 229 ', unverified: false },
      { text: '[unverified]', unverified: true },
      { text: ' today', unverified: false },
    ]);
  });

  it('builds chart input with safe series keys and gaps for non-numbers', () => {
    const result = finalResponseSchema.parse({
      ...FIXTURE_ANSWER,
      tableData: {
        columns: [
          { key: 'name', label: 'Name' },
          { key: '__proto__', label: 'Odd' },
        ],
        rows: [{ name: 'A', __proto__: 'n/a' }],
      },
      chartConfig: { type: 'line', title: 'T', xKey: 'name', yKeys: ['__proto__'] },
    });
    const chart = answerChart(result);
    expect(chart?.series).toEqual([{ key: 's0', label: 'Odd' }]);
    expect(chart?.points[0]?.values.get('s0')).toBeNull();
  });

  it('copies the summary and the table as text', () => {
    const result = finalResponseSchema.parse(FIXTURE_ANSWER);
    expect(answerText(result).split('\n')).toEqual([
      FIXTURE_ANSWER.summary,
      '',
      'Company\tMonthly spend',
      'Example Analytics\t49',
      'Example Foods\t180',
    ]);
  });

  it('links a turn to its Host session only on an exact title match', () => {
    const at = Date.parse('2026-12-25T05:40:01.000Z');
    const sessions = [
      {
        id: 'a',
        question: 'Other',
        status: 'completed',
        errorCode: null,
        createdAt: '2026-12-25T05:40:01.120Z',
        finishedAt: null,
      },
      {
        id: 'b',
        question: 'Top   customers',
        status: 'completed',
        errorCode: null,
        createdAt: '2026-12-25T05:40:01.120Z',
        finishedAt: null,
      },
      {
        id: 'c',
        question: 'Top customers',
        status: 'completed',
        errorCode: null,
        createdAt: '2026-12-25T05:40:01.120Z',
        finishedAt: null,
      },
    ] as const;
    expect(sessionTitleOf('  Top\n customers ')).toBe('Top customers');
    expect(findSession(sessions, { prompt: 'Top customers', startedAt: at }, new Set())).toBe('c');
    expect(
      findSession(sessions, { prompt: 'Top customers', startedAt: at }, new Set(['c'])),
    ).toBeNull();
    expect(
      findSession(sessions, { prompt: 'Top customers', startedAt: at + 3_600_000 }, new Set()),
    ).toBeNull();
  });

  it('matches titles the Host masked (placeholders stand for prompt text)', () => {
    // Seen on the real Host: a 13-digit number was masked as a card number.
    expect(titleMatches('Top spend? (e2e [CARD ****2679])', 'Top spend? (e2e 1798264882679)')).toBe(
      true,
    );
    expect(
      titleMatches(
        'Mail [EMAIL] about [CARD ****1111] now',
        'Mail a@b.co about 4111111111111111 now',
      ),
    ).toBe(true);
    expect(
      titleMatches('Top spend? (e2e [CARD ****2679])', 'Other spend? (e2e 1798264882679)'),
    ).toBe(false);
    expect(titleMatches('Top spend? (e2e [CARD ****2679])', 'Top spend? (e2e )')).toBe(false);
    expect(titleMatches('Exact', 'Exact')).toBe(true);
    expect(titleMatches('x'.repeat(255), 'x'.repeat(300))).toBe(true);
  });
});

describe('AI Analytics Workspace', () => {
  it('shows the role tools from capabilities, suggestions and recent sessions', async () => {
    await openWorkspace(new FakeHost(), 'VIEWER');
    const tools = await screen.findByRole('region', { name: 'Tools for your role' });
    expect(await within(tools).findByText('get_customer_metrics')).toBeInTheDocument();
    expect(within(tools).getByText('retrieve_domain_context')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Suggested questions' })).toBeInTheDocument();
    const recent = screen.getByRole('region', { name: 'Recent sessions' });
    expect(
      await within(recent).findByText('Predict churn for our starter customers'),
    ).toBeInTheDocument();
    expect(within(recent).getByRole('link', { name: /Predict churn/ })).toHaveAttribute(
      'href',
      '/traces/6f0f8a0e-0000-4000-8000-000000000101',
    );
    expect(screen.getByText('No questions in this workspace yet')).toBeInTheDocument();
  });

  it('streams an answer: progress, tool calls with status and timing, summary, chart and table', async () => {
    const host = new FakeHost();
    const { user } = await openWorkspace(host);
    await ask(user, 'Monthly spend by company');
    expect(host.queryBodies).toEqual([{ prompt: 'Monthly spend by company' }]);
    const card = await screen.findByRole('article', { name: 'AI Analyst Response' });
    expect(await within(card).findByText(/Completed in .* • 1 MCP tool call/)).toBeInTheDocument();
    expect(
      within(card).getByText('Found 2 customers with total monthly spend of 229.00', {
        exact: false,
      }),
    ).toBeInTheDocument();
    expect(within(card).getByText('[unverified]')).toHaveClass('text-warning');
    const calls = within(card).getByRole('list', { name: 'Tool calls' });
    expect(within(calls).getByText('get_customer_metrics')).toBeInTheDocument();
    expect(within(calls).getByText('success')).toBeInTheDocument();
    expect(within(calls).getByText('51 ms')).toBeInTheDocument();
    expect(
      within(card).getByRole('region', { name: 'Monthly spend by company' }),
    ).toBeInTheDocument();
    const table = within(card).getByRole('table', { name: 'Answer data' });
    expect(within(table).getByText('Example Foods')).toBeInTheDocument();
    expect(
      within(card).getByText('Offline rule engine (not a language model)'),
    ).toBeInTheDocument();
    // The question is shown as the user's message.
    expect(
      within(card).getByText('Monthly spend by company', { selector: 'p' }),
    ).toBeInTheDocument();
  });

  it('links the answer to its Host session when the session list has it', async () => {
    const host = new FakeHost();
    host.overrides.set('analytics.sessions.list', {
      items: [
        {
          id: '6f0f8a0e-0000-4000-8000-000000000202',
          question: 'Monthly spend by company',
          status: 'completed',
          errorCode: null,
          createdAt: new Date().toISOString(),
          finishedAt: new Date().toISOString(),
        },
      ],
      nextCursor: null,
    });
    const { user } = await openWorkspace(host);
    await ask(user, 'Monthly spend by company');
    const card = await screen.findByRole('article', { name: 'AI Analyst Response' });
    expect(await within(card).findByRole('link', { name: /View execution trace/ })).toHaveAttribute(
      'href',
      '/traces/6f0f8a0e-0000-4000-8000-000000000202',
    );
  });

  it('shows the running state with the current step and cancels the run', async () => {
    const host = new FakeHost();
    host.streamGate = new Promise(() => undefined); // never sends the result
    const { user } = await openWorkspace(host);
    await ask(user, 'Slow question');
    const card = await screen.findByRole('article', { name: 'AI Analyst Response' });
    expect(await within(card).findAllByText('Step 2: writing the answer')).not.toHaveLength(0);
    expect(within(card).getByText('Running')).toBeInTheDocument();
    expect(screen.getByLabelText('Your question')).toBeDisabled();
    await user.click(within(card).getByRole('button', { name: 'Cancel' }));
    expect(await within(card).findByText(/Cancelled after/)).toBeInTheDocument();
    expect(within(card).getByText(/recorded it as aborted/)).toBeInTheDocument();
    expect(screen.getByLabelText('Your question')).toBeEnabled();
  });

  it('a failed run shows the safe message, the reference id and a retry that asks again', async () => {
    const host = new FakeHost();
    host.queryFailure = { status: 503, code: 'MCP_UNAVAILABLE' };
    const { user } = await openWorkspace(host);
    await ask(user, 'Will fail');
    const alert = await findMainAlert();
    expect(alert).toHaveTextContent(
      'The analytics service is unavailable right now. Try again shortly.',
    );
    expect(alert).toHaveTextContent('Reference: trace-error-0001');
    expect(alert).not.toHaveTextContent('raw server text');
    host.queryFailure = null;
    await user.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findAllByRole('article', { name: 'AI Analyst Response' })).toHaveLength(2);
    expect(host.queryBodies).toHaveLength(2);
  });

  it('an error frame after the stream opened ends the turn as failed', async () => {
    const host = new FakeHost();
    host.stream = [
      sseFrame('progress', { stage: 'started' }),
      sseFrame('error', {
        status: 504,
        error: { code: 'AGENT_DEADLINE_EXCEEDED', message: 'raw server text' },
        meta: { traceId: 'trace-stream-9', timestamp: '2026-12-22T10:00:00.000Z' },
      }),
    ];
    const { user } = await openWorkspace(host);
    await ask(user, 'Too long');
    const alert = await findMainAlert();
    expect(alert).toHaveTextContent('The question took too long to answer. Try narrowing it.');
    expect(alert).toHaveTextContent('Reference: trace-stream-9');
  });

  it('a malformed frame fails safely instead of showing a partial answer', async () => {
    const host = new FakeHost();
    host.stream = [sseFrame('progress', { stage: 'started' }), 'event: tool\ndata: {broken\n\n'];
    const { user } = await openWorkspace(host);
    await ask(user, 'Broken');
    expect(await findMainAlert()).toHaveTextContent('The server sent an unexpected answer.');
    expect(screen.queryByText('Executive summary')).not.toBeInTheDocument();
  });

  it('labels a demo answer', async () => {
    const host = new FakeHost();
    host.stream = answerStream({
      ...FIXTURE_ANSWER,
      meta: { demoFallbackMode: true, llmProvider: 'local-rule' },
    });
    const { user } = await openWorkspace(host);
    await ask(user, 'Demo question');
    const card = await screen.findByRole('article', { name: 'AI Analyst Response' });
    expect(await within(card).findByRole('note')).toHaveTextContent('Demo data');
  });

  it('respects the question length limit from capabilities', async () => {
    const host = new FakeHost();
    host.overrides.set('analytics.capabilities', {
      ...(host.payload('analytics.capabilities') as object),
      limits: {
        maxQuestionChars: 10,
        maxQuestionTokens: 1000,
        maxAgentSteps: 4,
        streamTimeoutMs: 90000,
        maxRows: 50,
        maxDateRangeDays: 365,
      },
    });
    const { user } = await openWorkspace(host);
    await screen.findByText(/\/ 10 characters/);
    await user.type(screen.getByLabelText('Your question'), 'eleven char');
    expect(screen.getByRole('button', { name: /Ask DataMind/ })).toBeDisabled();
    expect(screen.getByLabelText('Your question')).toHaveAttribute('aria-invalid', 'true');
  });

  it('copies the response with the Clipboard API', async () => {
    // user-event installs a Clipboard API stub on navigator.
    const { user } = await openWorkspace();
    await ask(user, 'Copy me');
    const card = await screen.findByRole('article', { name: 'AI Analyst Response' });
    await user.click(await within(card).findByRole('button', { name: 'Copy response' }));
    expect(await within(card).findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toContain('Example Foods\t180');
  });

  it('a suggestion fills the composer; Enter sends and Shift+Enter adds a line', async () => {
    const host = new FakeHost();
    const { user } = await openWorkspace(host);
    await user.click(screen.getByRole('button', { name: 'What was our revenue last month?' }));
    const box = screen.getByLabelText('Your question');
    expect(box).toHaveValue('What was our revenue last month?');
    expect(box).toHaveFocus();
    await user.keyboard('{Shift>}{Enter}{/Shift}');
    expect(box).toHaveValue('What was our revenue last month?\n');
    await user.keyboard('{Enter}');
    expect(host.queryBodies).toHaveLength(1);
    await screen.findByText(/Completed in/);
  });

  it('a 401 during the question refreshes once and asks again', async () => {
    const host = new FakeHost();
    const { user } = await openWorkspace(host);
    // Let the page's own requests finish first, so only the question meets the expired token.
    await screen.findByText('retrieve_domain_context');
    await screen.findByText('Predict churn for our starter customers');
    act(() => {
      host.expireAccessTokens();
    });
    await ask(user, 'After expiry');
    expect(await screen.findByText(/Completed in/)).toBeInTheDocument();
    expect(host.count('/auth/refresh')).toBe(2); // restore + one refresh
    expect(host.count('/analytics/query')).toBe(2);
  });

  it('never shows an ApiError message from the server', () => {
    expect(
      new ApiError({ kind: 'http', status: 500, code: 'INTERNAL_SERVER_ERROR' }).message,
    ).not.toMatch(/raw/);
  });
});

describe('data source selection and answer provenance (External Data Sources Extension)', () => {
  const EXTERNAL = '3f2b8c1e-7a4d-4e9b-8c21-5d6e7f8a9b0c';
  const answer = (meta: Record<string, unknown>) =>
    finalResponseSchema.parse({
      ...FIXTURE_ANSWER,
      tableData: null,
      chartConfig: null,
      meta: { demoFallbackMode: false, llmProvider: 'local-rule', ...meta },
    });

  it('labels an external answer with its source, mapping version and as-of time', () => {
    const { unmount } = render(
      <AnswerView
        result={answer({
          dataSource: {
            kind: 'external',
            id: EXTERNAL,
            label: 'Acme billing',
            mappingVersion: 3,
            asOf: '2026-12-28T10:00:00Z',
          },
        })}
      />,
    );
    const source = screen.getByTestId('answer-source');
    expect(within(source).getByText('External source: Acme billing')).toBeInTheDocument();
    expect(source).toHaveTextContent('mapping v3');
    unmount();
    render(<AnswerView result={answer({})} />);
    expect(screen.getByTestId('answer-source')).toHaveTextContent(
      'Source: DataMind internal dataset',
    );
  });

  it('refuses a provenance whose id does not match its kind', () => {
    expect(
      finalResponseSchema.safeParse({
        ...FIXTURE_ANSWER,
        meta: {
          demoFallbackMode: false,
          llmProvider: 'openai',
          dataSource: {
            kind: 'external',
            id: 'internal',
            label: 'x',
            mappingVersion: 1,
            asOf: '2026-12-28T10:00:00Z',
          },
        },
      }).success,
    ).toBe(false);
  });

  it('sends the selected source with each question and explains AI processing', async () => {
    const host = new FakeHost();
    host.overrides.set('analytics.dataSources', {
      items: [
        {
          id: 'internal',
          label: 'DataMind internal dataset',
          kind: 'internal',
          capabilities: [],
          aiProcessing: true,
        },
        {
          id: EXTERNAL,
          label: 'Acme billing',
          kind: 'external',
          capabilities: ['customer.list'],
          aiProcessing: false,
        },
      ],
    });
    const { user } = await openWorkspace(host);
    const picker = await screen.findByLabelText('Data source');
    expect(screen.getByText(/internal dataset/, { selector: 'p, span, div' })).toBeInTheDocument();
    await ask(user, 'How many customers per tier?');
    await screen.findByText('Answer received.');
    await user.selectOptions(picker, EXTERNAL);
    expect(screen.getByText(/AI processing is not allowed for this source/)).toBeInTheDocument();
    await ask(user, 'How many customers per tier?');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(host.queryBodies).toEqual([
      { prompt: 'How many customers per tier?' },
      { prompt: 'How many customers per tier?', dataSourceId: EXTERNAL },
    ]);
  });
});
