import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { FakeHost } from '../../test/fakeHost';
import { renderApp } from '../../test/renderApp';
import { parseCustomerIds } from './PredictPanel';

type Role = 'ADMIN' | 'DATA_ANALYST' | 'VIEWER';

/** Test fixture: analyst view of churn.overview with two stored predictions (not production data). */
function analystHost() {
  const host = new FakeHost();
  const base = host.payload('churn.overview') as Record<string, unknown>;
  host.overrides.set('churn.overview', {
    ...base,
    topAtRisk: [
      {
        customerId: 'CUST-0003',
        companyName: 'Example Logistics',
        planTier: 'starter',
        churnRisk: 'high',
        churnProbability: 0.2991,
      },
      {
        customerId: 'CUST-0011',
        companyName: '=Formula Co',
        planTier: 'growth',
        churnRisk: 'medium',
        churnProbability: 0.12,
      },
    ],
  });
  return host;
}

async function open(role: Role, host = new FakeHost()) {
  const view = renderApp('/churn', { role, host });
  await screen.findByRole('heading', { level: 1, name: 'Churn Prediction' });
  await screen.findByRole('region', { name: 'Risk bands' });
  return { ...view, user: userEvent.setup() };
}

describe('customer id parsing', () => {
  it('accepts unique contract ids separated by commas, spaces or lines', () => {
    expect(parseCustomerIds('cust-0001, CUST-0002\nCUST-0001 ;bad')).toEqual({
      ids: ['CUST-0001', 'CUST-0002'],
      invalid: ['BAD'],
    });
  });
});

describe('Churn Prediction', () => {
  it('shows the risk bands with shares and per-customer sources', async () => {
    await open('DATA_ANALYST');
    const bands = screen.getByRole('region', { name: 'Risk bands' });
    expect(within(bands).getByText('1,671')).toBeInTheDocument();
    expect(within(bands).getByText('50 by the model · 1,621 by Rule_V1')).toBeInTheDocument();
    expect(within(bands).getByText('121')).toBeInTheDocument();
    expect(within(bands).getByText('7.2% of evaluated')).toBeInTheDocument();
    expect(screen.getByText(/a fixed rule, not a model prediction/)).toBeInTheDocument();
  });

  it('shows the real model metrics, labelled as synthetic and uncalibrated', async () => {
    await open('VIEWER');
    const perf = await screen.findByRole('region', { name: 'Model performance' });
    expect(
      within(perf).getByText(
        /Holdout set of 240 customers; trained on 958 with 5-fold cross-validation/,
      ),
    ).toBeInTheDocument();
    expect(within(perf).getByText('0.379')).toBeInTheDocument();
    expect(within(perf).getByText('0.906')).toBeInTheDocument();
    expect(within(perf).getByText('0.500')).toBeInTheDocument();
    // The recorded values (0.7895 and 0.3659) with their full precision: 78.9% and 36.6% rounded.
    expect(within(perf).getByText('78.95%')).toBeInTheDocument();
    expect(within(perf).getByText('36.59%')).toBeInTheDocument();
    expect(
      within(perf).getByText(/Evaluated on synthetic data, not on production customers/),
    ).toBeInTheDocument();
    expect(within(perf).getByText(/are not calibrated/)).toBeInTheDocument();
    expect(
      within(perf).getByText(
        /Decision threshold 0\.1808; risk bands: medium from 0\.0904, high from 0\.1808/,
      ),
    ).toBeInTheDocument();
    expect(
      within(perf).getByRole('table', { name: 'Confusion matrix on the holdout set' }),
    ).toHaveTextContent('Churned154');
    expect(screen.getAllByText('churn-rf-ds-6f4f387c9517-v1').length).toBeGreaterThan(0);
    expect(screen.getByText('RandomForestClassifier')).toBeInTheDocument();
    expect(screen.getByText(/churned within 90 days/)).toBeInTheDocument();
    // Nothing the metadata does not hold.
    expect(screen.queryByText(/XGBoost|Retrain|Run Churn Scan|SHAP/i)).not.toBeInTheDocument();
  });

  it('lists ranked features with the method and no importance values', async () => {
    await open('DATA_ANALYST');
    const features = await screen.findByRole('region', { name: 'Feature importance' });
    const items = within(features).getAllByRole('listitem');
    expect(items.map((i) => i.textContent)).toEqual([
      '#1days_to_renewal',
      '#2history_days',
      '#3purchase_count',
      '#4last_login_days',
      '#5seats',
    ]);
    expect(
      within(features).getByText(/permutation importance \(average_precision\)/),
    ).toBeInTheDocument();
    expect(within(features).getByText(/Values are not published/)).toBeInTheDocument();
    const candidates = screen.getByRole('table', { name: 'Candidate models (cross-validation)' });
    expect(within(candidates).getByText('rule_v1')).toBeInTheDocument();
    expect(within(candidates).getByText('0.415 ± 0.155')).toBeInTheDocument();
  });

  it('draws the stored-prediction histogram and the risk-by-segment bars', async () => {
    await open('DATA_ANALYST');
    expect(screen.getByText('Stored predictions only: 50 customers.')).toBeInTheDocument();
    const hist = screen.getByRole('region', { name: 'Churn probability distribution' });
    expect(within(hist).getByText(/3 points from 0\.00–0\.10 to 0\.20–0\.30/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Risk by segment' })).toBeInTheDocument();
  });

  it('VIEWER: no ranked customer list and no scoring', async () => {
    const { host } = await open('VIEWER');
    expect(
      await screen.findByText(
        'The ranked list of customers is available to analysts and administrators.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Score customers' })).not.toBeInTheDocument();
    expect(host.predictBodies).toHaveLength(0);
  });

  it('analyst: ranked customers with a labelled id filter and a safe CSV export', async () => {
    let blob: Blob | undefined;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((value) => {
      blob = value as Blob;
      return 'blob:local/churn';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const { user } = await open('ADMIN', analystHost());
    const card = screen.getByRole('region', { name: 'Customers at highest risk' });
    expect(within(card).getByText('0.299')).toBeInTheDocument();
    await user.click(within(card).getByRole('button', { name: 'Export CSV' }));
    const csv = ((await blob?.text()) ?? '').replace('\uFEFF', '');
    expect(csv).toContain('CUST-0003,Example Logistics,Starter,0.2991,High');
    // A company name that starts with "=" cannot become a spreadsheet formula.
    expect(csv).toContain("CUST-0011,'=Formula Co,Growth,0.12,Medium");
    await user.type(within(card).getByLabelText('Filter by customer id (this list only)'), '0011');
    expect(within(card).queryByText('Example Logistics')).not.toBeInTheDocument();
    expect(within(card).getByText('=Formula Co')).toBeInTheDocument();
  });

  it('scores customers on request and lists the ids not found', async () => {
    const host = analystHost();
    const { user } = await open('DATA_ANALYST', host);
    const panel = screen.getByRole('region', { name: 'Score customers' });
    await user.type(within(panel).getByLabelText('Customer ids'), 'cust-0003, CUST-9999');
    await user.click(within(panel).getByRole('button', { name: 'Score' }));
    const table = await within(panel).findByRole('table', { name: 'Predictions' });
    expect(within(table).getByText('0.299')).toBeInTheDocument();
    expect(within(table).getByText('Yes')).toBeInTheDocument();
    expect(
      within(panel).getByText('Not found or already churned: CUST-DOES-NOT-EXIST'),
    ).toBeInTheDocument();
    expect(host.predictBodies).toEqual([{ customerIds: ['CUST-0003', 'CUST-9999'] }]);
  });

  it('validates ids before any request', async () => {
    const host = analystHost();
    const { user } = await open('DATA_ANALYST', host);
    const panel = screen.getByRole('region', { name: 'Score customers' });
    await user.type(within(panel).getByLabelText('Customer ids'), 'drop table');
    await user.click(within(panel).getByRole('button', { name: 'Score' }));
    expect(within(panel).getByRole('alert')).toHaveTextContent('Not a customer id: DROP, TABLE');
    await user.clear(within(panel).getByLabelText('Customer ids'));
    await user.click(within(panel).getByRole('button', { name: 'Score' }));
    expect(within(panel).getByRole('alert')).toHaveTextContent('Enter at least one customer id');
    expect(host.predictBodies).toHaveLength(0);
  });

  it('a model-unavailable scoring answer is explained without server text', async () => {
    const host = analystHost();
    host.failures.set('churn.predict', { status: 503, code: 'MODEL_UNAVAILABLE' });
    const { user } = await open('DATA_ANALYST', host);
    const panel = screen.getByRole('region', { name: 'Score customers' });
    await user.type(within(panel).getByLabelText('Customer ids'), 'CUST-0003');
    await user.click(within(panel).getByRole('button', { name: 'Score' }));
    expect(await within(panel).findByText('No churn model is active')).toBeInTheDocument();
  });

  it('demo mode: labelled, the demo formula is not presented as the trained model', async () => {
    const host = new FakeHost();
    host.mode = 'demo';
    await open('DATA_ANALYST', host);
    expect(screen.getByText(/fixed demo formula, not from the trained model/)).toBeInTheDocument();
    const perf = await screen.findByRole('region', { name: 'Model performance' });
    expect(within(perf).getByText('No churn model is active')).toBeInTheDocument();
    expect(screen.queryByText('RandomForestClassifier')).not.toBeInTheDocument();
    expect(screen.getByText('Demo data', { selector: 'span' })).toBeInTheDocument();
  });

  it('no stored predictions: an accurate empty histogram', async () => {
    const host = new FakeHost();
    const base = host.payload('churn.overview') as Record<string, unknown>;
    host.overrides.set('churn.overview', { ...base, probabilityHistogram: null, topAtRisk: [] });
    await open('ADMIN', host);
    expect(screen.getByText('Needs stored model predictions.')).toBeInTheDocument();
    expect(screen.getByText('No stored model predictions')).toBeInTheDocument();
    expect(screen.getAllByText('No stored predictions').length).toBeGreaterThan(0);
  });
});
