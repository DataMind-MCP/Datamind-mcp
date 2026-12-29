import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FakeHost } from '../../test/fakeHost';
import { findMainAlert, renderApp } from '../../test/renderApp';

async function open(role: 'ADMIN' | 'DATA_ANALYST' | 'VIEWER', host = new FakeHost()) {
  const view = renderApp('/', { role, host });
  // First render also compiles the lazy page; slow while other files run in parallel.
  await screen.findByRole('heading', { level: 1, name: 'Overview' }, { timeout: 15_000 });
  return view;
}

describe('Overview Dashboard', () => {
  it('shows the KPIs from /analytics/overview (contract example values)', async () => {
    await open('DATA_ANALYST');
    const kpis = await screen.findByRole('region', { name: 'Key figures' });
    expect(await within(kpis).findByText('2,000')).toBeInTheDocument();
    expect(within(kpis).getByText('1,500')).toBeInTheDocument();
    expect(within(kpis).getByText('75.0% of all customers')).toBeInTheDocument();
    expect(within(kpis).getByText('171')).toBeInTheDocument();
    expect(within(kpis).getByText('329 churned · 120 inactive')).toBeInTheDocument();
    expect(within(kpis).getByText('14.0%')).toBeInTheDocument();
    expect(
      within(kpis).getByText('among the 50 customers with a stored prediction'),
    ).toBeInTheDocument();
    // Live means a live database connection to the synthetic (D8) dataset.
    expect(screen.getByText('Live database connection')).toBeInTheDocument();
    expect(screen.getByText('Synthetic dataset')).toBeInTheDocument();
    expect(screen.queryByText('Live data')).not.toBeInTheDocument();
    expect(screen.getByText('As of 23 Dec 2026')).toBeInTheDocument();
  });

  it('draws revenue, segmentation, activity and risk charts from the response, with tables', async () => {
    await open('VIEWER');
    expect(await screen.findByText(/current MRR \$150,000\.00/)).toBeInTheDocument();
    const revenue = screen.getByRole('region', { name: 'Revenue' });
    expect(within(revenue).getByText(/2 points from Nov 2026 to Dec 2026/)).toBeInTheDocument();
    const segments = screen.getByRole('region', { name: 'Customer segmentation' });
    expect(
      within(segments).getByText(/Starter 1,100 \(55\.0%\)/, { selector: 'p' }),
    ).toBeInTheDocument();
    const activity = screen.getByRole('region', { name: 'Customer activity' });
    const legend = within(activity).getByRole('list', { name: 'Legend' });
    expect(
      within(legend)
        .getAllByRole('listitem')
        .map((i) => i.textContent),
    ).toEqual(['Login', 'Page view']);
    const risk = screen.getByRole('region', { name: 'Churn risk distribution' });
    expect(within(risk).getByText(/Low 1,200/, { selector: 'p' })).toBeInTheDocument();
    expect(
      screen.getByText(/1,621 by Rule_V1 \(rule-based band, not a prediction\)/),
    ).toBeInTheDocument();
    // Model version next to the risk bands (and in the model card).
    expect(screen.getAllByText('churn-rf-ds-6f4f387c9517-v1').length).toBeGreaterThanOrEqual(1);
  });

  it('shows the model status from /churn/model-metrics with the synthetic-data label', async () => {
    await open('DATA_ANALYST');
    const model = await screen.findByRole('region', { name: 'Churn model' });
    expect(await within(model).findByText('0.379')).toBeInTheDocument();
    expect(within(model).getByText('0.906')).toBeInTheDocument();
    expect(within(model).getByText('Synthetic data')).toBeInTheDocument();
    expect(within(model).getByText(/synthetic holdout set of 240 customers/)).toBeInTheDocument();
  });

  it('shows recent questions linked to their traces', async () => {
    await open('VIEWER');
    const recent = await screen.findByRole('region', { name: 'Recent AI questions' });
    expect(
      await within(recent).findByRole('link', { name: 'Predict churn for our starter customers' }),
    ).toHaveAttribute('href', '/traces/6f0f8a0e-0000-4000-8000-000000000101');
  });

  it('system status is shown to ADMIN only and is never requested for other roles', async () => {
    const admin = await open('ADMIN');
    const status = await screen.findByRole('region', { name: 'System status' });
    expect(await within(status).findByText('MCP server')).toBeInTheDocument();
    expect(within(status).getAllByText('Up').length).toBeGreaterThan(0);
    expect(within(status).getByText('Down')).toBeInTheDocument();
    expect(within(status).getByText('94 ms')).toBeInTheDocument();
    expect(admin.host.count('/system/status')).toBe(1);
    admin.unmount();

    for (const role of ['DATA_ANALYST', 'VIEWER'] as const) {
      const view = await open(role);
      await screen.findByRole('region', { name: 'Key figures' });
      expect(screen.queryByRole('region', { name: 'System status' })).not.toBeInTheDocument();
      expect(view.host.count('/system/status')).toBe(0);
      view.unmount();
    }
  });

  it('labels demo data and shows model metrics as not trained in demo mode', async () => {
    const host = new FakeHost();
    host.mode = 'demo';
    await open('DATA_ANALYST', host);
    expect(await screen.findByText('Demo data', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getAllByRole('note').some((n) => n.textContent.includes('Demo data'))).toBe(true);
    const model = await screen.findByRole('region', { name: 'Churn model' });
    expect(await within(model).findByText('No churn model is active')).toBeInTheDocument();
    expect(screen.queryByText('Live database connection')).not.toBeInTheDocument();
    expect(screen.queryByText('Synthetic dataset')).not.toBeInTheDocument();
  });

  it('shows empty chart states when the Host has no rows, never invented values', async () => {
    const host = new FakeHost();
    const base = host.payload('analytics.overview') as Record<string, unknown>;
    host.overrides.set('analytics.overview', {
      ...base,
      revenue: { currency: 'USD', currentMrr: 0, monthly: [] },
      segments: [],
      activity: { days: 30, daily: [] },
      churn: {
        source: 'rule',
        modelVersion: null,
        scoredAt: null,
        distribution: { low: 0, medium: 0, high: 0 },
        sourceCounts: { model: 0, rule: 0 },
        predictedChurnRate: null,
      },
    });
    await open('VIEWER', host);
    expect(await screen.findByText('No revenue months in this period')).toBeInTheDocument();
    expect(screen.getByText('No activity events in this period')).toBeInTheDocument();
    expect(screen.getAllByText('No data for this period')).toHaveLength(2);
    expect(screen.getByText('no stored model predictions')).toBeInTheDocument();
  });

  it('shows a safe error with a reference id when the overview fails', async () => {
    const host = new FakeHost();
    host.failures.set('analytics.overview', { status: 503, code: 'MCP_UNAVAILABLE' });
    await open('DATA_ANALYST', host);
    const alert = await findMainAlert();
    expect(alert).toHaveTextContent(
      'The analytics service is unavailable right now. Try again shortly.',
    );
    expect(alert).toHaveTextContent('Reference: trace-error-0001');
    expect(alert).not.toHaveTextContent('raw server text');
  });
});
